/**
 * Gift-clouds (meditation-pal-gift). The money invariant under test: a cleared
 * payment grants the clouds EXACTLY ONCE — to the recipient on accept, or back
 * to the buyer on decline/expiry — with no refund, no double-grant, no loss.
 */

import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { createHmac, randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import type { Deps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';
import {
    acceptGift,
    declineGift,
    regiftReturned,
    claimReturned,
    reconcileExpiredGifts,
    pendingGiftsForAccount,
    giftsAwaitingVerification,
    GIFT_EXPIRY_SECONDS,
} from '../src/credits/gifts.js';
import type { Account } from '../src/credits/store.js';

function deps(env: Record<string, string> = {}): Deps {
    return buildDeps(loadConfig({ ANTHROPIC_API_KEY: 'sk-test', ...env }));
}

async function account(d: Deps, email: string): Promise<Account> {
    const a: Account = { id: randomUUID(), email, emailVerified: true, createdAt: 1000 };
    await d.store.createAccount(a);
    return a;
}

async function gift(d: Deps, buyer: Account, toEmail: string, credits = 50, createdAt = 2000) {
    const g = {
        id: randomUUID(),
        buyerAccountId: buyer.id,
        recipientEmail: toEmail.toLowerCase(),
        credits,
        stripeSessionId: `cs_${randomUUID()}`,
        status: 'pending' as const,
        createdAt,
    };
    await d.store.createGift(g);
    return g;
}

const NOW = 1_000_000;

describe('accept', () => {
    it('grants the clouds to the recipient, not the buyer', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const recip = await account(d, 'recip@e.com');
        const g = await gift(d, buyer, 'recip@e.com', 50);

        const r = await acceptGift(d, recip, g.id, NOW);
        expect(r).toEqual({ ok: true, credits: 50 });
        expect(await d.ledger.balance(recip.id)).toBe(50);
        expect(await d.ledger.balance(buyer.id)).toBe(0);
    });

    it('matches case-insensitively on email', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const recip = await account(d, 'Mixed@E.com');
        const g = await gift(d, buyer, 'mixed@e.com');
        expect((await acceptGift(d, recip, g.id, NOW)).ok).toBe(true);
    });

    it('cannot be accepted by a different recipient', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const other = await account(d, 'other@e.com');
        const g = await gift(d, buyer, 'intended@e.com');
        const r = await acceptGift(d, other, g.id, NOW);
        expect(r).toEqual({ ok: false, reason: 'wrong_recipient' });
        expect(await d.ledger.balance(other.id)).toBe(0);
    });

    it('cannot be accepted twice (no double-grant)', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const recip = await account(d, 'r@e.com');
        const g = await gift(d, buyer, 'r@e.com', 50);
        await acceptGift(d, recip, g.id, NOW);
        const second = await acceptGift(d, recip, g.id, NOW);
        expect(second.ok).toBe(false);
        expect(await d.ledger.balance(recip.id)).toBe(50); // not 100
    });
});

describe('decline → returned (held for the buyer, no auto-credit)', () => {
    it('credits nobody and holds the gift as returned for the buyer', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const recip = await account(d, 'recip@e.com');
        const g = await gift(d, buyer, 'recip@e.com', 50);

        const r = await declineGift(d, recip, g.id, NOW);
        expect(r).toEqual({ ok: true, credits: 50 });
        expect(await d.ledger.balance(buyer.id)).toBe(0); // not auto-credited
        expect(await d.ledger.balance(recip.id)).toBe(0);
        const returned = await d.store.getReturnedGiftsForBuyer(buyer.id);
        expect(returned.map((x) => x.id)).toContain(g.id);
    });

    it('accept after decline fails (no longer pending)', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const recip = await account(d, 'r@e.com');
        const g = await gift(d, buyer, 'r@e.com', 50);
        await declineGift(d, recip, g.id, NOW);
        expect((await acceptGift(d, recip, g.id, NOW)).ok).toBe(false);
        expect(await d.ledger.balance(recip.id)).toBe(0);
    });
});

describe('expiry → returned', () => {
    it('bounces to returned past expiry, hidden from the recipient, buyer not yet credited', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const recip = await account(d, 'recip@e.com');
        const old = NOW - GIFT_EXPIRY_SECONDS - 1;
        const g = await gift(d, buyer, 'recip@e.com', 50, old);

        const live = await pendingGiftsForAccount(d, recip, NOW);
        expect(live).toHaveLength(0);
        expect(await d.ledger.balance(buyer.id)).toBe(0); // held, not credited
        const returned = await d.store.getReturnedGiftsForBuyer(buyer.id);
        expect(returned.map((x) => x.id)).toContain(g.id);
    });

    it('the sweep returns each expired gift exactly once', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const old = NOW - GIFT_EXPIRY_SECONDS - 1;
        await gift(d, buyer, 'x@e.com', 30, old);
        expect(await reconcileExpiredGifts(d, NOW)).toBe(1);
        expect(await reconcileExpiredGifts(d, NOW)).toBe(0); // already returned
        expect(await d.ledger.balance(buyer.id)).toBe(0);
        expect(await d.store.getReturnedGiftsForBuyer(buyer.id)).toHaveLength(1);
    });

    it('does not expire a gift that is still within the window', async () => {
        const d = deps();
        const buyer = await account(d, 'b@e.com');
        const recip = await account(d, 'r@e.com');
        await gift(d, buyer, 'r@e.com', 50, NOW - 1000);
        expect(await pendingGiftsForAccount(d, recip, NOW)).toHaveLength(1);
        expect(await d.ledger.balance(buyer.id)).toBe(0);
    });
});

describe('returned gifts: claim and re-gift (meditation-pal-bd5)', () => {
    /** Decline a fresh gift so it lands in 'returned' for the buyer. */
    async function returnedGift(d: Deps, buyer: Account, credits = 50) {
        const recip = await account(d, 'recip@e.com');
        const g = await gift(d, buyer, 'recip@e.com', credits);
        await declineGift(d, recip, g.id, NOW);
        return g;
    }

    it('claim credits the buyer once, no double-credit', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const g = await returnedGift(d, buyer, 50);

        expect(await claimReturned(d, buyer, g.id, NOW)).toEqual({ ok: true, credits: 50 });
        expect(await d.ledger.balance(buyer.id)).toBe(50);
        // Second claim loses the race / wrong state — no extra credit.
        expect((await claimReturned(d, buyer, g.id, NOW)).ok).toBe(false);
        expect(await d.ledger.balance(buyer.id)).toBe(50);
    });

    it('re-gift spawns a fresh pending gift to a new email, no new charge', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const g = await returnedGift(d, buyer, 50);

        expect(await regiftReturned(d, buyer, g.id, 'New@E.com', NOW)).toEqual({ ok: true, credits: 50 });
        expect(await d.ledger.balance(buyer.id)).toBe(0); // re-gift doesn't credit the buyer
        expect(await d.store.getReturnedGiftsForBuyer(buyer.id)).toHaveLength(0); // moved on

        // The new recipient now has a live pending gift and can accept it.
        const newRecip = await account(d, 'new@e.com');
        const pending = await pendingGiftsForAccount(d, newRecip, NOW);
        expect(pending).toHaveLength(1);
        expect(pending[0]?.credits).toBe(50);
        expect((await acceptGift(d, newRecip, pending[0]!.id, NOW)).ok).toBe(true);
        expect(await d.ledger.balance(newRecip.id)).toBe(50);
    });

    it('only the buyer can claim or re-gift', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const stranger = await account(d, 'stranger@e.com');
        const g = await returnedGift(d, buyer, 50);

        expect(await claimReturned(d, stranger, g.id, NOW)).toEqual({ ok: false, reason: 'not_owner' });
        expect(await regiftReturned(d, stranger, g.id, 'x@e.com', NOW)).toEqual({ ok: false, reason: 'not_owner' });
        expect(await d.ledger.balance(stranger.id)).toBe(0);
    });

    it('rejects a bad re-gift email', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const g = await returnedGift(d, buyer, 50);
        expect(await regiftReturned(d, buyer, g.id, 'not-an-email', NOW)).toEqual({ ok: false, reason: 'bad_email' });
    });

    it('cannot claim after re-gift (state moved on)', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const g = await returnedGift(d, buyer, 50);
        await regiftReturned(d, buyer, g.id, 'new@e.com', NOW);
        expect(await claimReturned(d, buyer, g.id, NOW)).toEqual({ ok: false, reason: 'not_returned' });
        expect(await d.ledger.balance(buyer.id)).toBe(0);
    });
});

function sign(payload: string, secret: string, t: number): string {
    const v1 = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
    return `t=${t},v1=${v1}`;
}

describe('webhook records a gift instead of crediting the buyer', () => {
    it('creates one pending gift (idempotent) and leaves the buyer uncredited', async () => {
        const d = deps({ STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test' });
        const buyer = await account(d, 'buyer@e.com');
        const app = createApp(d);
        const event = JSON.stringify({
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_gift_1',
                    client_reference_id: buyer.id,
                    payment_status: 'paid',
                    metadata: { pack_id: 'starter', credits: '40', gift_to_email: 'Friend@E.com' },
                },
            },
        });
        const post = () =>
            app.request('/cloud/v1/billing/webhook', {
                method: 'POST',
                headers: { 'stripe-signature': sign(event, 'whsec_test', Math.floor(Date.now() / 1000)) },
                body: event,
            });

        expect((await post()).status).toBe(200);
        expect((await post()).status).toBe(200); // retry — must not duplicate

        const pending = await d.store.getPendingGiftsForEmail('friend@e.com');
        expect(pending).toHaveLength(1);
        expect(pending[0]?.credits).toBe(40); // starter re-derived from the pack table
        expect(await d.ledger.balance(buyer.id)).toBe(0); // buyer not credited; clouds await acceptance
    });
});

describe('an unverified address claims nothing', () => {
    // An email/password signup can name any mailbox. A gift is paid for and
    // addressed to one, so only an account that has proven the address acts on it.
    async function squatter(d: Deps, email: string): Promise<Account> {
        const a: Account = { id: randomUUID(), email, emailVerified: false, createdAt: 1000 };
        await d.store.createAccount(a);
        return a;
    }

    it('cannot list, accept or decline a gift sent to the address it signed up with', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const squat = await squatter(d, 'recip@e.com');
        const g = await gift(d, buyer, 'recip@e.com', 50, NOW - 10);

        expect(await pendingGiftsForAccount(d, squat, NOW)).toEqual([]);
        expect(await acceptGift(d, squat, g.id, NOW)).toEqual({ ok: false, reason: 'wrong_recipient' });
        expect(await declineGift(d, squat, g.id, NOW)).toEqual({ ok: false, reason: 'wrong_recipient' });
        expect(await d.ledger.balance(squat.id)).toBe(0);
        expect((await d.store.getGiftById(g.id))!.status).toBe('pending');
    });

    it('is told only how many gifts are waiting, and only while they are live', async () => {
        const d = deps();
        const buyer = await account(d, 'buyer@e.com');
        const squat = await squatter(d, 'recip@e.com');
        await gift(d, buyer, 'recip@e.com', 50, NOW - 10);
        await gift(d, buyer, 'recip@e.com', 50, NOW - GIFT_EXPIRY_SECONDS - 1); // expired
        expect(await giftsAwaitingVerification(d, squat, NOW)).toBe(1);
        // A verified account sees its gifts directly instead.
        const verified = await account(d, 'other@e.com');
        await gift(d, buyer, 'other@e.com', 50, NOW - 10);
        expect(await giftsAwaitingVerification(d, verified, NOW)).toBe(0);
    });

    it('GET /gifts carries the count and no gift', async () => {
        const d = deps();
        const a = createApp(d);
        const res = await a.request('/cloud/v1/auth/email/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ email: 'recip@e.com', password: 'hunter2hunter2' }),
        });
        const { token } = (await res.json()) as { token: string };
        const buyer = await account(d, 'buyer@e.com');
        await gift(d, buyer, 'recip@e.com', 50, Date.now() / 1000 - 10);

        const list = await a.request('/cloud/v1/gifts', { headers: { authorization: `Bearer ${token}` } });
        expect(await list.json()).toEqual({ gifts: [], awaitingVerification: 1 });
    });
});

describe("webhook undoes a gift when its payment is taken back", () => {
    const realFetch = globalThis.fetch;
    let stripeStatus = 200;
    let gifted = true;
    let sessionId = '';
    let buyerId = '';

    beforeEach(() => {
        stripeStatus = 200;
        gifted = true;
        globalThis.fetch = (async (url: string) => {
            if (stripeStatus !== 200) return new Response('nope', { status: stripeStatus });
            if (url === 'https://api.stripe.com/v1/payment_intents/pi_1') {
                const metadata = gifted ? { account_id: buyerId, credits: '50', gift: '1' } : {};
                return new Response(JSON.stringify({ metadata }));
            }
            expect(url).toBe('https://api.stripe.com/v1/checkout/sessions?limit=1&payment_intent=pi_1');
            return new Response(JSON.stringify({ data: sessionId ? [{ id: sessionId }] : [] }));
        }) as unknown as typeof fetch;
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
    });

    async function setup() {
        const d = buildDeps(loadConfig({ STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test' }), {
            store: new SqliteCreditsStore(':memory:'),
        });
        const buyer = await account(d, 'buyer@e.com');
        buyerId = buyer.id;
        const recip = await account(d, 'recip@e.com');
        const g = await gift(d, buyer, 'recip@e.com', 50);
        sessionId = g.stripeSessionId;
        const app = createApp(d);
        const post = async (type: string, object: Record<string, unknown>) => {
            const event = JSON.stringify({ type, data: { object: { payment_intent: 'pi_1', ...object } } });
            const res = await app.request('/cloud/v1/billing/webhook', {
                method: 'POST',
                headers: { 'stripe-signature': sign(event, 'whsec_test', Math.floor(Date.now() / 1000)) },
                body: event,
            });
            return res.status;
        };
        const refund = (amount_refunded = 1000) => post('charge.refunded', { id: 'ch_1', amount: 1000, amount_refunded });
        const dispute = () => post('charge.dispute.created', { id: 'dp_1' });
        const status = async (id = g.id) => (await d.store.getGiftById(id))?.status;
        const incidents = async () => (await d.store.incidentsSince(0)).map((i) => i.detail);
        return { d, buyer, recip, g, refund, dispute, status, incidents };
    }

    it('voids one nobody accepted, and says so', async () => {
        const { d, recip, g, refund, status, incidents } = await setup();
        expect(await refund()).toBe(200);
        expect(await status()).toBe('reversed');
        expect(await pendingGiftsForAccount(d, recip, 3000)).toEqual([]);
        expect((await acceptGift(d, recip, g.id, NOW)).ok).toBe(false);
        expect(await incidents()).toEqual(['refund:ch_1: 50-credit gift voided, 50 recovered']);
        expect(await refund()).toBe(200); // redelivered
        expect(await incidents()).toHaveLength(1);
    });

    it('voids one waiting for the buyer, who can no longer claim or re-send it', async () => {
        const { d, buyer, recip, g, dispute, status } = await setup();
        await declineGift(d, recip, g.id, NOW);
        expect(await dispute()).toBe(200);
        expect(await status()).toBe('reversed');
        expect((await claimReturned(d, buyer, g.id, NOW)).ok).toBe(false);
        expect((await regiftReturned(d, buyer, g.id, 'x@e.com', NOW)).ok).toBe(false);
    });

    it('takes an accepted one back from the recipient, once', async () => {
        const { d, buyer, recip, g, dispute, refund, status } = await setup();
        await d.ledger.purchase(recip.id, 20, 'purchase:own');
        await acceptGift(d, recip, g.id, NOW);
        expect(await dispute()).toBe(200);
        expect(await d.ledger.balance(recip.id)).toBe(20);
        expect(await status()).toBe('reversed');
        expect(await dispute()).toBe(200);
        expect(await refund()).toBe(200); // the refund that settles the dispute
        expect(await d.ledger.balance(recip.id)).toBe(20);
        expect(await d.ledger.balance(buyer.id)).toBe(0);
    });

    it('never leaves the recipient owing for credits they already used', async () => {
        const { d, recip, g, dispute, incidents } = await setup();
        await acceptGift(d, recip, g.id, NOW);
        await d.ledger.debit(recip.id, 35, 'llm');
        expect(await dispute()).toBe(200);
        expect(await d.ledger.balance(recip.id)).toBe(0);
        expect(await incidents()).toEqual(['dispute:dp_1: 50-credit gift taken_back, 15 recovered']);
    });

    it('takes all of a claimed one from the buyer, used or not', async () => {
        const { d, buyer, recip, g, refund } = await setup();
        await declineGift(d, recip, g.id, NOW);
        await claimReturned(d, buyer, g.id, NOW);
        await d.ledger.debit(buyer.id, 35, 'llm');
        expect(await refund()).toBe(200);
        expect(await d.ledger.balance(buyer.id)).toBe(-35);
    });

    it('follows a re-gift to whoever has it now', async () => {
        const { d, buyer, recip, g, refund } = await setup();
        await declineGift(d, recip, g.id, NOW);
        await regiftReturned(d, buyer, g.id, 'third@e.com', NOW);
        const third = await account(d, 'third@e.com');
        const fresh = (await d.store.getPendingGiftsForEmail('third@e.com'))[0]!;
        await acceptGift(d, third, fresh.id, NOW);
        expect(await refund()).toBe(200);
        expect(await d.ledger.balance(third.id)).toBe(0);
        expect((await d.store.getGiftById(fresh.id))?.status).toBe('reversed');
    });

    it('leaves a partly refunded one alone, flagged', async () => {
        const { refund, status, incidents } = await setup();
        expect(await refund(400)).toBe(200);
        expect(await status()).toBe('pending');
        expect(await incidents()).toEqual(['refund:ch_1: partial refund on a 50-credit gift, left as it is']);
    });

    it('fails the delivery when Stripe or the gift cannot be read, so it comes again', async () => {
        const { refund, status } = await setup();
        stripeStatus = 429;
        expect(await refund()).toBe(500);
        stripeStatus = 200;
        const known = sessionId;
        for (const unknown of ['', 'cs_other']) {
            sessionId = unknown;
            expect(await refund()).toBe(500);
        }
        expect(await status()).toBe('pending');
        sessionId = known;
        expect(await refund()).toBe(200);
        expect(await status()).toBe('reversed');
    });

    it('accepts a reversal that is not one of ours, flagged', async () => {
        const { refund, status, incidents } = await setup();
        gifted = false;
        expect(await refund()).toBe(200);
        expect(await status()).toBe('pending');
        expect(await incidents()).toEqual(['refund:ch_1: no aloud purchase behind pi_1']);
    });
});
