/**
 * App Store credit packs, the page's half (meditation-pal-6g32). The native
 * StoreBilling plugin (ios/App/App/StoreBillingPlugin.swift) runs StoreKit 2;
 * aloud cloud verifies each transaction and credits the account named in its
 * appAccountToken (the account id). This module relays every transaction to
 * the server and finishes it on 200 or 422 (credited, or refused for good),
 * and keeps it on a network error, 401 or 5xx, so StoreKit hands it back:
 * at boot, when the app returns to the foreground, and on the plugin's
 * "transaction" event (Ask to Buy approved later, a purchase made elsewhere).
 *
 * The packs on offer are the server's list (GET /me/packs `store.apple`), so a
 * new pack needs no app release; the prices are the store's, read on the
 * device. Play Billing would be a second plugin behind the same relay.
 */

import { capacitorPlatform } from './is-desktop.js';
import { cloudUrl } from './cloud-base.js';
import { getCloudToken } from './cloud-auth.js';
import { setKnownBalance } from './cloud-balance.js';
import { fetchPacks, type StorePack } from './cloud-billing.js';
import { showSuccessToast } from './toast.js';
import { t } from './i18n.js';

export interface StoreOffer extends StorePack {
    /** The store's localized price, e.g. "$5.99" or "¥45". */
    displayPrice: string;
}

/** A transaction as the plugin reports it. */
export interface StoreTransaction {
    id: string;
    productId: string;
    jws: string;
}

/** Mirrors the server's StoreCreditResponse (ts/server/src/contract.ts). */
export interface StoreCreditResponse {
    status: 'credited' | 'duplicate' | 'refunded' | 'revoked';
    productId: string;
    credits: number;
    creditsRemaining?: number;
}

interface StoreBillingPlugin {
    products(options: { ids: string[] }): Promise<{
        products: { id: string; displayName: string; displayPrice: string }[];
    }>;
    purchase(options: { id: string; accountToken: string }): Promise<{
        status: 'purchased' | 'pending' | 'cancelled';
        transaction?: StoreTransaction;
    }>;
    pending(): Promise<{ transactions: StoreTransaction[] }>;
    finish(options: { id: string }): Promise<{ finished: boolean }>;
    addListener(event: 'transaction', listener: (tx: StoreTransaction) => void): Promise<unknown>;
}

// Never `await` or resolve a promise with this: a Capacitor plugin proxy
// answers every property read, `then` included (screen-dim.ts).
let plugin: StoreBillingPlugin | null = null;

async function loadPlugin(): Promise<void> {
    plugin ??= (await import('@capacitor/core')).registerPlugin<StoreBillingPlugin>('StoreBilling');
}

let packs: readonly StorePack[] = [];

/** Take the server's store list (`store.apple` from GET /me/packs). */
export function adoptStorePacks(list: readonly StorePack[] | undefined): void {
    packs = (list ?? []).filter(
        (p) => typeof p?.productId === 'string' && p.productId !== '' && Number.isFinite(p.credits) && p.credits > 0
    );
}

/** Whether the server offers store packs. purchaseChannel() adds the platform. */
export function storePacksOffered(): boolean {
    return packs.length > 0;
}

/** The server's packs the store also knows, in the server's order, each with
 *  the store's price. Throws when the store can't be reached. */
export async function storeOffers(): Promise<StoreOffer[]> {
    if (packs.length === 0) return [];
    await loadPlugin();
    const { products } = await plugin!.products({ ids: packs.map((p) => p.productId) });
    const price = new Map(products.map((p) => [p.id, p.displayPrice]));
    return packs.flatMap((p) => {
        const displayPrice = price.get(p.productId);
        return displayPrice ? [{ ...p, displayPrice }] : [];
    });
}

// ---- Relay -------------------------------------------------------------------

/** finished: the server answered 200 and the transaction is finished.
 *  refused: 422, finished too, nothing credited. kept: try again later. */
export type RelayOutcome =
    | { kind: 'finished'; response: StoreCreditResponse }
    | { kind: 'refused' }
    | { kind: 'kept' };

export interface RelayIo {
    post(signedTransaction: string): Promise<{ status: number; body?: StoreCreditResponse }>;
    finish(id: string): Promise<void>;
    setBalance(credits: number): void;
}

/** One relay per transaction at a time: boot, the event and a purchase can
 *  all hand over the same one. */
export function createStoreRelay(io: RelayIo): (tx: StoreTransaction) => Promise<RelayOutcome> {
    const inFlight = new Map<string, Promise<RelayOutcome>>();
    const run = async (tx: StoreTransaction): Promise<RelayOutcome> => {
        let answer: { status: number; body?: StoreCreditResponse };
        try {
            answer = await io.post(tx.jws);
        } catch {
            return { kind: 'kept' };
        }
        if (answer.status === 422) {
            await io.finish(tx.id);
            return { kind: 'refused' };
        }
        if (answer.status !== 200 || !answer.body) return { kind: 'kept' };
        await io.finish(tx.id);
        if (typeof answer.body.creditsRemaining === 'number') io.setBalance(answer.body.creditsRemaining);
        return { kind: 'finished', response: answer.body };
    };
    return (tx) => {
        const running = inFlight.get(tx.id);
        if (running) return running;
        const job = run(tx).finally(() => inFlight.delete(tx.id));
        inFlight.set(tx.id, job);
        return job;
    };
}

async function postTransaction(signedTransaction: string): Promise<{ status: number; body?: StoreCreditResponse }> {
    const token = await getCloudToken();
    // Signed out: keep it until someone signs in on this device.
    if (!token) return { status: 401 };
    const res = await fetch(cloudUrl('/billing/apple/transactions'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ signedTransaction }),
    });
    if (!res.ok) return { status: res.status };
    return { status: res.status, body: (await res.json()) as StoreCreditResponse };
}

const relay = createStoreRelay({
    post: postTransaction,
    finish: async (id) => {
        await loadPlugin();
        await plugin!.finish({ id });
    },
    setBalance: setKnownBalance,
});

/** How long a purchase made in the buy modal keeps asking the server before
 *  it is left for the next foreground: 15 s in all. */
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000];

/** Relay, and while the answer is "kept" try again after each delay.
 *  `onKept` fires once, on the first miss. */
export async function relayWithRetries(
    relayOnce: (tx: StoreTransaction) => Promise<RelayOutcome>,
    tx: StoreTransaction,
    delaysMs: readonly number[],
    sleep: (ms: number) => Promise<void>,
    onKept?: () => void
): Promise<RelayOutcome> {
    let outcome = await relayOnce(tx);
    if (outcome.kind === 'kept') onKept?.();
    for (const ms of delaysMs) {
        if (outcome.kind !== 'kept') break;
        await sleep(ms);
        outcome = await relayOnce(tx);
    }
    return outcome;
}

// ---- Buying ------------------------------------------------------------------

/** credited: on the account now (credits may be 0 for a capped sandbox buy).
 *  paid: charged, and the credit is still on its way after the retries (kept
 *  for the next foreground).
 *  pending: waiting on an approval; it arrives later by itself.
 *  refused: the server will never credit it. */
export type StoreBuyResult =
    | { status: 'credited'; credits: number; creditsRemaining?: number }
    | { status: 'paid' | 'pending' | 'cancelled' | 'refused' };

let purchasing = false;

/** Buy one pack for the signed-in account `accountId`, then relay it.
 *  `onPaid` fires when the store has charged and the server has not answered
 *  yet; the relay is then retried before this settles for 'paid'. */
export async function buyStorePack(productId: string, accountId: string, onPaid?: () => void): Promise<StoreBuyResult> {
    await loadPlugin();
    purchasing = true;
    try {
        const result = await plugin!.purchase({ id: productId, accountToken: accountId });
        if (result.status === 'pending') return { status: 'pending' };
        if (result.status !== 'purchased' || !result.transaction) return { status: 'cancelled' };
        const outcome = await relayWithRetries(
            relay,
            result.transaction,
            RETRY_DELAYS_MS,
            (ms) => new Promise((r) => setTimeout(r, ms)),
            onPaid
        );
        if (outcome.kind === 'kept') return { status: 'paid' };
        if (outcome.kind === 'refused') return { status: 'refused' };
        const { status, credits, creditsRemaining } = outcome.response;
        if (status === 'refunded' || status === 'revoked') return { status: 'refused' };
        return { status: 'credited', credits, ...(typeof creditsRemaining === 'number' ? { creditsRemaining } : {}) };
    } finally {
        purchasing = false;
    }
}

async function relayQuietly(tx: StoreTransaction): Promise<void> {
    const outcome = await relay(tx).catch((): RelayOutcome => ({ kind: 'kept' }));
    // The buy modal says it in place for a purchase made there.
    if (!purchasing && outcome.kind === 'finished' && outcome.response.status === 'credited' && outcome.response.credits > 0) {
        showSuccessToast(t('Payment received. Your credits have been added.'));
    }
}

async function relayPending(): Promise<void> {
    try {
        await loadPlugin();
        const { transactions } = await plugin!.pending();
        for (const tx of transactions) await relayQuietly(tx);
    } catch {
        // StoreKit unreachable: the next foreground tries again.
    }
}

let started = false;

/** The iOS app's boot step: learn whether the server sells store packs, and
 *  if so relay whatever StoreKit still holds, now and on every return to the
 *  foreground. A boot that couldn't reach the server asks again then. */
export function startStoreBilling(): void {
    if (started || capacitorPlatform() !== 'ios') return;
    started = true;
    let answered = false;
    let listening = false;
    const step = async (): Promise<void> => {
        if (!answered) {
            try {
                adoptStorePacks((await fetchPacks()).store?.apple);
                answered = true;
            } catch {
                return;
            }
        }
        if (!storePacksOffered()) return;
        if (!listening) {
            listening = true;
            await loadPlugin();
            void plugin!.addListener('transaction', (tx) => void relayQuietly(tx));
        }
        await relayPending();
    };
    void step();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void step();
    });
}
