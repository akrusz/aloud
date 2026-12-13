/**
 * App Store credit packs (meditation-pal-6g32). The money invariant under
 * test: a transaction Apple signed credits the account its appAccountToken
 * names exactly once, however many times the app and Apple deliver it; a
 * refund takes back what was credited; sandbox buys are capped; and with no
 * Apple configuration nothing is offered or credited.
 *
 * Apple's library is replaced by a fake verifier that "verifies" a JSON
 * transaction, except in the last two blocks: the Production-then-Sandbox
 * order around stand-ins for the library's verifiers, and the real library
 * fed a forged chain (no network: it fails before any OCSP check).
 */

import { describe, it, expect, vi } from 'vitest';
import { VerificationException, VerificationStatus } from '@apple/app-store-server-library';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { buildDeps, type Deps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { issueSessionToken } from '../src/auth/session.js';
import {
    AppleVerifyError,
    appleRootCaG3,
    appleVerifierFrom,
    createAppleVerifier,
    type AppleNotification,
    type AppleTransaction,
    type AppleVerifier,
} from '../src/billing/apple.js';
import { STORE_PACKS } from '../src/billing/store-packs.js';
import { buildMetrics } from '../src/admin/metrics.js';
import type { Account } from '../src/credits/store.js';
import type { StoreCreditResponse } from '../src/contract.js';

const BUNDLE = 'app.aloud.meditation';
// loadConfig's dev fallback secret, which the test app signs sessions with.
const SECRET = 'dev-insecure-secret';

/** Treats the JWS as JSON: 'retry' and 'bad' stand for Apple's two failure kinds. */
const fakeVerifier: AppleVerifier = {
    async transaction(jws) {
        if (jws === 'retry') throw new AppleVerifyError('ocsp unreachable', true);
        if (jws === 'bad') throw new AppleVerifyError('bad chain', false);
        return JSON.parse(jws) as AppleTransaction;
    },
    async notification(payload) {
        if (payload === 'retry') throw new AppleVerifyError('ocsp unreachable', true);
        if (payload === 'bad') throw new AppleVerifyError('bad chain', false);
        return JSON.parse(payload) as AppleNotification;
    },
};

function setup(env: Record<string, string> = {}) {
    const deps: Deps = buildDeps(
        loadConfig({
            ANTHROPIC_API_KEY: 'sk-test',
            APPLE_APP_STORE_ID: '6700000000',
            ALOUD_TESTER_EMAILS: 'reviewer@example.com',
            ALOUD_ADMIN_EMAILS: 'admin@example.com',
            ...env,
        })
    );
    if (deps.appleVerifier) deps.appleVerifier = fakeVerifier;
    return { deps, app: createApp(deps) };
}

async function account(d: Deps, email = `${randomUUID()}@example.com`, emailVerified = true): Promise<Account> {
    const a: Account = { id: randomUUID(), email, emailVerified, createdAt: 1000 };
    await d.store.createAccount(a);
    return a;
}

let txSeq = 1000;
function tx(owner: Account | string | undefined, over: Partial<AppleTransaction> = {}): AppleTransaction {
    const token = typeof owner === 'string' ? owner : owner?.id;
    return {
        transactionId: String(txSeq++),
        productId: 'clouds_40',
        bundleId: BUNDLE,
        environment: 'Production',
        ...(token ? { appAccountToken: token } : {}),
        ...over,
    };
}

async function relay(app: ReturnType<typeof createApp>, caller: Account, t: AppleTransaction | string) {
    const token = await issueSessionToken(caller.id, SECRET);
    return app.request('/cloud/v1/billing/apple/transactions', {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ signedTransaction: typeof t === 'string' ? t : JSON.stringify(t) }),
    });
}

function notify(app: ReturnType<typeof createApp>, n: AppleNotification | string) {
    return app.request('/cloud/v1/billing/apple/notifications', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signedPayload: typeof n === 'string' ? n : JSON.stringify(n) }),
    });
}

describe('POST /cloud/v1/billing/apple/transactions', () => {
    it('credits a verified purchase to the account and answers 200 with the balance', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const res = await relay(app, buyer, tx(buyer));
        expect(res.status).toBe(200);
        const body = (await res.json()) as StoreCreditResponse;
        expect(body).toEqual({ status: 'credited', productId: 'clouds_40', credits: 40, creditsRemaining: 40 });
        expect(await deps.ledger.balance(buyer.id)).toBe(40);
        const [entry] = await deps.store.listEntries(buyer.id);
        expect(entry?.reason).toMatch(/^purchase:clouds_40:apple:\d+$/);
    });

    it('keeps a verified transaction for another bundle (503, a config mistake), credits nothing, and says so', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const res = await relay(app, buyer, tx(buyer, { bundleId: 'com.example.other' }));
        expect(res.status).toBe(503);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
        const incidents = await deps.store.incidentsSince(0);
        expect(incidents.map((i) => [i.kind, i.provider, i.accountId])).toEqual([['billing_error', 'apple', buyer.id]]);
    });

    it('refuses an appAccountToken that names no account, or none at all', async () => {
        const { deps, app } = setup();
        const caller = await account(deps);
        expect((await relay(app, caller, tx(randomUUID()))).status).toBe(422);
        expect((await relay(app, caller, tx(undefined))).status).toBe(422);
        expect(await deps.ledger.balance(caller.id)).toBe(0);
    });

    it('refuses a deleted account named by the token', async () => {
        const { deps, app } = setup();
        const caller = await account(deps);
        const gone = await account(deps);
        await deps.store.markAccountDeleted(gone.id, 2000, 'deleted@invalid');
        expect((await relay(app, caller, tx(gone))).status).toBe(422);
        expect(await deps.ledger.balance(gone.id)).toBe(0);
    });

    it("credits the token's account, not the caller's, and keeps that balance private", async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const other = await account(deps);
        const res = await relay(app, other, tx(buyer));
        expect(res.status).toBe(200);
        expect((await res.json()) as StoreCreditResponse).toEqual({
            status: 'credited',
            productId: 'clouds_40',
            credits: 40,
        });
        expect(await deps.ledger.balance(buyer.id)).toBe(40);
        expect(await deps.ledger.balance(other.id)).toBe(0);
    });

    it('credits a replayed transaction once, whether the app or Apple repeats it', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer, { productId: 'clouds_88' });
        // The relay and Apple's notification racing.
        const [a, b] = await Promise.all([
            relay(app, buyer, t),
            notify(app, { notificationType: 'ONE_TIME_CHARGE', transaction: t }),
        ]);
        expect([a.status, b.status]).toEqual([200, 200]);
        const again = await relay(app, buyer, t);
        expect(((await again.json()) as StoreCreditResponse).status).toBe('duplicate');
        await notify(app, { notificationType: 'ONE_TIME_CHARGE', transaction: t });
        expect(await deps.ledger.balance(buyer.id)).toBe(88);
    });

    it('credits nothing for a transaction Apple already revoked, but answers 200 so it is finished', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const res = await relay(app, buyer, tx(buyer, { revocationDate: Date.now() }));
        expect(res.status).toBe(200);
        expect(((await res.json()) as StoreCreditResponse).status).toBe('revoked');
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
    });

    it('refuses an unknown product id', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        expect((await relay(app, buyer, tx(buyer, { productId: 'clouds_9999' }))).status).toBe(422);
    });

    it('answers 503 when Apple could not be reached (the app keeps it) and 422 when it did not verify', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        expect((await relay(app, buyer, 'retry')).status).toBe(503);
        expect((await relay(app, buyer, 'bad')).status).toBe(422);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
    });

    it('needs a signed-in caller', async () => {
        const { app } = setup();
        const res = await app.request('/cloud/v1/billing/apple/transactions', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ signedTransaction: '{}' }),
        });
        expect(res.status).toBe(401);
    });
});

describe('sandbox purchases', () => {
    it('stop adding credits at the lifetime cap', async () => {
        const { deps, app } = setup();
        const tester = await account(deps);
        const sandbox = { environment: 'Sandbox' as const };
        const amounts: number[] = [];
        for (const productId of ['clouds_88', 'clouds_40', 'clouds_40']) {
            const res = await relay(app, tester, tx(tester, { ...sandbox, productId }));
            expect(res.status).toBe(200);
            amounts.push(((await res.json()) as StoreCreditResponse).credits);
        }
        expect(amounts).toEqual([88, 12, 0]);
        expect(await deps.ledger.balance(tester.id)).toBe(100);
        const reasons = (await deps.store.listEntries(tester.id)).map((e) => e.reason);
        expect(reasons.every((r) => r.includes(':apple-sandbox:'))).toBe(true);
    });

    it('follow APPLE_SANDBOX_CREDIT_CAP', async () => {
        const { deps, app } = setup({ APPLE_SANDBOX_CREDIT_CAP: '0' });
        const tester = await account(deps);
        await relay(app, tester, tx(tester, { environment: 'Sandbox' }));
        expect(await deps.ledger.balance(tester.id)).toBe(0);
    });

    it('are uncapped for tester emails and verified admin emails', async () => {
        const { deps, app } = setup();
        const reviewer = await account(deps, 'Reviewer@Example.com', false);
        const admin = await account(deps, 'admin@example.com');
        for (const who of [reviewer, admin]) {
            for (let i = 0; i < 3; i++) {
                await relay(app, who, tx(who, { environment: 'Sandbox', productId: 'clouds_88' }));
            }
            expect(await deps.ledger.balance(who.id)).toBe(264);
        }
    });

    it('leave an unverified admin email capped', async () => {
        const { deps, app } = setup();
        const squatter = await account(deps, 'admin@example.com', false);
        await relay(app, squatter, tx(squatter, { environment: 'Sandbox', productId: 'clouds_190' }));
        expect(await deps.ledger.balance(squatter.id)).toBe(100);
    });

    it('count as neither purchases nor revenue in the admin metrics', async () => {
        const { deps, app } = setup();
        const tester = await account(deps);
        const payer = await account(deps);
        await relay(app, tester, tx(tester, { environment: 'Sandbox' }));
        await relay(app, payer, tx(payer, { productId: 'clouds_88' }));
        const m = buildMetrics(await deps.store.allAccounts(), await deps.store.allEntries(), [], 2e9, 0);
        expect(m.totals.creditsPurchased).toBe(88);
        // A store pack books its store price, not the web curve's.
        expect(m.totals.estGrossRevenueUsd).toBe(11.99);
    });
});

describe('POST /cloud/v1/billing/apple/notifications', () => {
    it('claws back a refunded purchase once, even past zero', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer);
        await relay(app, buyer, t);
        await deps.ledger.debit(buyer.id, 30, 'llm:test');
        const refund = { notificationType: 'REFUND', transaction: { ...t, revocationDate: Date.now() } };
        expect((await notify(app, refund)).status).toBe(200);
        expect((await notify(app, refund)).status).toBe(200);
        expect(await deps.ledger.balance(buyer.id)).toBe(-30);
        const kinds = (await deps.store.listEntries(buyer.id)).map((e) => [e.kind, e.reason]);
        expect(kinds).toContainEqual(['refund', `refund:apple:${t.transactionId}`]);
    });

    it('claws back the refunded share of a prorated refund', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer);
        await relay(app, buyer, t);
        await notify(app, {
            notificationType: 'REFUND',
            transaction: { ...t, revocationType: 'REFUND_PRORATED', revocationPercentage: 50_000 },
        });
        expect(await deps.ledger.balance(buyer.id)).toBe(20);
    });

    it('claws back only what a capped sandbox purchase added', async () => {
        const { deps, app } = setup();
        const tester = await account(deps);
        await relay(app, tester, tx(tester, { environment: 'Sandbox', productId: 'clouds_88' }));
        const t = tx(tester, { environment: 'Sandbox', productId: 'clouds_40' });
        await relay(app, tester, t); // 12 under the cap
        await notify(app, { notificationType: 'REFUND', transaction: t });
        expect(await deps.ledger.balance(tester.id)).toBe(88);
    });

    it('refuses a later credit for a transaction refunded before it was credited', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer);
        await notify(app, { notificationType: 'REFUND', transaction: { ...t, revocationDate: Date.now() } });
        const res = await relay(app, buyer, t);
        expect(res.status).toBe(200);
        expect(((await res.json()) as StoreCreditResponse).status).toBe('refunded');
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
    });

    it('gives back the clawed credits when Apple reverses the refund', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer);
        await relay(app, buyer, t);
        await notify(app, { notificationType: 'REFUND', transaction: t });
        await notify(app, { notificationType: 'REFUND_REVERSED', transaction: t });
        await notify(app, { notificationType: 'REFUND_REVERSED', transaction: t });
        expect(await deps.ledger.balance(buyer.id)).toBe(40);
    });

    it('credits a purchase whose refund came first, once the refund is reversed', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        const t = tx(buyer);
        await notify(app, { notificationType: 'REFUND', transaction: t });
        await notify(app, { notificationType: 'REFUND_REVERSED', transaction: t });
        expect(await deps.ledger.balance(buyer.id)).toBe(40);
    });

    it('credits on ONE_TIME_CHARGE, for a purchase the app never relayed', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        await notify(app, { notificationType: 'ONE_TIME_CHARGE', transaction: tx(buyer, { productId: 'clouds_190' }) });
        expect(await deps.ledger.balance(buyer.id)).toBe(190);
    });

    it('acknowledges a TEST notification and one for another app without touching the ledger', async () => {
        const { deps, app } = setup();
        const buyer = await account(deps);
        expect((await notify(app, { notificationType: 'TEST' })).status).toBe(200);
        const foreign = { notificationType: 'ONE_TIME_CHARGE', transaction: tx(buyer, { bundleId: 'com.example.other' }) };
        expect((await notify(app, foreign)).status).toBe(200);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
    });

    it('answers 401 for a payload that does not verify and 503 when Apple could not be reached', async () => {
        const { app } = setup();
        expect((await notify(app, 'bad')).status).toBe(401);
        expect((await notify(app, 'retry')).status).toBe(503);
    });
});

describe('with no Apple configuration', () => {
    it('answers "not configured" on both routes and offers no store packs', async () => {
        const { deps, app } = setup({ APPLE_APP_STORE_ID: '' });
        expect(deps.appleVerifier).toBeUndefined();
        const buyer = await account(deps);
        const relayed = await relay(app, buyer, tx(buyer));
        expect(relayed.status).toBe(500);
        expect(((await relayed.json()) as { error: { message: string } }).error.message).toMatch(/not configured/);
        expect((await notify(app, { notificationType: 'ONE_TIME_CHARGE', transaction: tx(buyer) })).status).toBe(500);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
        const packs = (await (await app.request('/cloud/v1/me/packs')).json()) as Record<string, unknown>;
        expect(packs).not.toHaveProperty('store');
        expect(packs).toHaveProperty('packs');
    });

    it('lists the store packs, ids and credits only, once configured', async () => {
        const { app } = setup();
        const packs = (await (await app.request('/cloud/v1/me/packs')).json()) as {
            store?: { apple?: unknown[] };
        };
        expect(packs.store?.apple).toEqual(STORE_PACKS.map(({ productId, credits }) => ({ productId, credits })));
        expect(packs.store?.apple?.map((p) => (p as { productId: string }).productId)).toEqual([
            'clouds_40',
            'clouds_88',
            'clouds_190',
            'clouds_420',
        ]);
    });
});

describe('Production, then Sandbox', () => {
    const decoded = (environment: string) => ({
        transactionId: '7',
        productId: 'clouds_40',
        bundleId: BUNDLE,
        environment,
    });
    const refuses = (status: VerificationStatus) =>
        vi.fn(async (): Promise<never> => {
            throw new VerificationException(status);
        });

    it('asks the Sandbox verifier about what Production calls another environment or app', async () => {
        for (const status of [VerificationStatus.INVALID_ENVIRONMENT, VerificationStatus.INVALID_APP_IDENTIFIER]) {
            const sandbox = {
                verifyAndDecodeTransaction: vi.fn(async () => decoded('Sandbox')),
                verifyAndDecodeNotification: vi.fn(async () => ({
                    notificationType: 'REFUND',
                    data: { signedTransactionInfo: 'inner' },
                })),
            };
            const production = { verifyAndDecodeTransaction: refuses(status), verifyAndDecodeNotification: refuses(status) };
            const v = appleVerifierFrom(production, sandbox);
            expect((await v.transaction('jws')).environment).toBe('Sandbox');
            const n = await v.notification('payload');
            expect(n.notificationType).toBe('REFUND');
            // The inner transaction is checked by the verifier that took the notification.
            expect(sandbox.verifyAndDecodeTransaction).toHaveBeenLastCalledWith('inner');
            expect(n.transaction?.environment).toBe('Sandbox');
        }
    });

    it('stops at Production for a bad signature or an unreachable Apple', async () => {
        const sandbox = {
            verifyAndDecodeTransaction: vi.fn(async () => decoded('Sandbox')),
            verifyAndDecodeNotification: vi.fn(async () => ({ notificationType: 'TEST' })),
        };
        for (const [status, retryable] of [
            [VerificationStatus.VERIFICATION_FAILURE, false],
            [VerificationStatus.RETRYABLE_VERIFICATION_FAILURE, true],
        ] as const) {
            const v = appleVerifierFrom(
                { verifyAndDecodeTransaction: refuses(status), verifyAndDecodeNotification: refuses(status) },
                sandbox
            );
            const err = await v.transaction('jws').catch((e: unknown) => e);
            expect(err).toBeInstanceOf(AppleVerifyError);
            expect((err as AppleVerifyError).retryable).toBe(retryable);
        }
        expect(sandbox.verifyAndDecodeTransaction).not.toHaveBeenCalled();
    });

    it('refuses an Xcode-signed transaction even if a verifier passed it', async () => {
        const v = appleVerifierFrom(
            {
                verifyAndDecodeTransaction: vi.fn(async () => decoded('Xcode')),
                verifyAndDecodeNotification: refuses(VerificationStatus.FAILURE),
            },
            {
                verifyAndDecodeTransaction: refuses(VerificationStatus.FAILURE),
                verifyAndDecodeNotification: refuses(VerificationStatus.FAILURE),
            }
        );
        const err = await v.transaction('jws').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(AppleVerifyError);
        expect((err as AppleVerifyError).retryable).toBe(false);
    });
});

describe('a wrong APPLE_APP_STORE_ID', () => {
    // Production refuses a real purchase as another app's, then Sandbox as
    // another environment's: what a wrong app id looks like on a live buy.
    const misconfigured = (): AppleVerifier => {
        const refuses = (status: VerificationStatus) => async (): Promise<never> => {
            throw new VerificationException(status);
        };
        return appleVerifierFrom(
            {
                verifyAndDecodeTransaction: refuses(VerificationStatus.INVALID_APP_IDENTIFIER),
                verifyAndDecodeNotification: refuses(VerificationStatus.INVALID_APP_IDENTIFIER),
            },
            {
                verifyAndDecodeTransaction: refuses(VerificationStatus.INVALID_ENVIRONMENT),
                verifyAndDecodeNotification: refuses(VerificationStatus.INVALID_ENVIRONMENT),
            }
        );
    };

    it('keeps the relayed transaction (503), credits nothing, and records an incident for the caller', async () => {
        const { deps, app } = setup();
        deps.appleVerifier = misconfigured();
        const buyer = await account(deps);
        const res = await relay(app, buyer, 'eyJ.real.purchase');
        expect(res.status).toBe(503);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
        const [incident, ...rest] = await deps.store.incidentsSince(0);
        expect(rest).toEqual([]);
        expect(incident).toMatchObject({ kind: 'billing_error', provider: 'apple', accountId: buyer.id });
        expect(incident?.detail).toMatch(/INVALID_ENVIRONMENT/);
    });

    it('answers a notification 503, so Apple sends it again, and records an incident', async () => {
        const { deps, app } = setup();
        deps.appleVerifier = misconfigured();
        expect((await notify(app, 'signed.payload.here')).status).toBe(503);
        const incidents = await deps.store.incidentsSince(0);
        expect(incidents.map((i) => [i.kind, i.provider])).toEqual([['billing_error', 'apple']]);
    });
});

/** A JWS whose chain ends at Apple Root CA G3 three times over: no App Store
 *  signing certificate, so forged. */
function forgedJws(): string {
    const g3 = appleRootCaG3().toString('base64');
    const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
    return [
        b64url({ alg: 'ES256', x5c: [g3, g3, g3] }),
        b64url({
            transactionId: '1',
            productId: 'clouds_190',
            bundleId: BUNDLE,
            environment: 'Production',
            appAccountToken: randomUUID(),
            signedDate: Date.now(),
        }),
        'c2lnbmF0dXJl',
    ].join('.');
}

describe("Apple's verifier, for real", () => {
    it('trusts Apple Root CA - G3 and nothing else', () => {
        const der = appleRootCaG3();
        const fingerprint = createHash('sha256').update(der).digest('hex');
        expect(fingerprint).toBe('63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179');
        expect(new X509Certificate(der).subject).toContain('CN=Apple Root CA - G3');
    });

    it('refuses a chain that ends at G3 without the App Store signing certificate', async () => {
        const verifier = createAppleVerifier({ appStoreId: 6700000000, bundleId: BUNDLE });
        const err = await verifier.transaction(forgedJws()).then(
            () => null,
            (e: unknown) => e
        );
        expect(err).toBeInstanceOf(AppleVerifyError);
        expect((err as AppleVerifyError).retryable).toBe(false);
        expect((err as AppleVerifyError).misconfigured).toBe(false);
        expect((err as AppleVerifyError).message).toMatch(/VERIFICATION_FAILURE/);
    });

    it('turns a forged transaction away for good on both routes (422 and 401)', async () => {
        const { deps, app } = setup();
        deps.appleVerifier = createAppleVerifier({ appStoreId: 6700000000, bundleId: BUNDLE });
        const buyer = await account(deps);
        expect((await relay(app, buyer, forgedJws())).status).toBe(422);
        expect((await notify(app, forgedJws())).status).toBe(401);
        expect(await deps.ledger.balance(buyer.id)).toBe(0);
    });
});
