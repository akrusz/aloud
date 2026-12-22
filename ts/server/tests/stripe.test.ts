import { describe, it, expect } from 'vitest';
import { createHmac } from 'node:crypto';
import {
    parseCheckoutCompleted,
    parseChargeReversal,
    fetchPurchaseMetadata,
    verifyStripeSignature,
    packById,
    customPack,
    isValidCustomCredits,
    creditsForCents,
    centsForCredits,
    CREDIT_PACKS,
    MIN_CUSTOM_CREDITS,
    MAX_CUSTOM_CREDITS,
} from '../src/billing/stripe.js';
import { safeReturnPath } from '../src/routes/billing.js';

function sign(payload: string, secret: string, t: number): string {
    const v1 = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
    return `t=${t},v1=${v1}`;
}

describe('verifyStripeSignature', () => {
    const secret = 'whsec_test';
    const payload = '{"hello":"world"}';

    it('accepts a correctly signed, in-tolerance payload', () => {
        const now = 1_000_000;
        const header = sign(payload, secret, now);
        expect(verifyStripeSignature(payload, header, secret, 300, () => now)).toBe(true);
    });

    it('rejects a tampered payload', () => {
        const now = 1_000_000;
        const header = sign(payload, secret, now);
        expect(verifyStripeSignature('{"hello":"evil"}', header, secret, 300, () => now)).toBe(false);
    });

    it('rejects a stale timestamp (replay defense)', () => {
        const t = 1_000_000;
        const header = sign(payload, secret, t);
        expect(verifyStripeSignature(payload, header, secret, 300, () => t + 10_000)).toBe(false);
    });

    it('rejects a malformed header', () => {
        expect(verifyStripeSignature(payload, 'garbage', secret)).toBe(false);
    });
});

describe('parseCheckoutCompleted', () => {
    /** A paid checkout.session.completed event with overridable session fields. */
    function event(object: Record<string, unknown>) {
        return {
            type: 'checkout.session.completed',
            data: {
                object: {
                    id: 'cs_123',
                    client_reference_id: 'acct-1',
                    payment_status: 'paid',
                    ...object,
                },
            },
        };
    }

    it('extracts account + credits from a paid checkout event', () => {
        // 'plus' is the $10 pack → 88 credits on the curve.
        const out = parseCheckoutCompleted(event({ metadata: { pack_id: 'plus', credits: '88' } }));
        expect(out).toEqual({
            accountId: 'acct-1',
            credits: 88,
            packId: 'plus',
            stripeSessionId: 'cs_123',
        });
    });

    it('refuses a session whose payment is not (yet) paid', () => {
        const meta = { metadata: { pack_id: 'plus', credits: '110' } };
        expect(parseCheckoutCompleted(event({ ...meta, payment_status: 'unpaid' }))).toBeUndefined();
        expect(parseCheckoutCompleted(event({ ...meta, payment_status: undefined }))).toBeUndefined();
    });

    it('re-derives preset-pack credits server-side, ignoring metadata credits', () => {
        // A tampered metadata blob can't inflate the grant — 'plus' is 88,
        // re-derived from the server pack table.
        const out = parseCheckoutCompleted(event({ metadata: { pack_id: 'plus', credits: '999999' } }));
        expect(out?.credits).toBe(88);
    });

    it('refuses an unknown pack id', () => {
        expect(parseCheckoutCompleted(event({ metadata: { pack_id: 'nope', credits: '110' } }))).toBeUndefined();
    });

    it('accepts custom-pack credits only within the checkout bounds', () => {
        const ok = parseCheckoutCompleted(event({ metadata: { pack_id: 'custom', credits: '75' } }));
        expect(ok?.credits).toBe(75);
        // Out of bounds / non-integer custom amounts are refused outright.
        expect(
            parseCheckoutCompleted(event({ metadata: { pack_id: 'custom', credits: String(MAX_CUSTOM_CREDITS + 1) } }))
        ).toBeUndefined();
        expect(parseCheckoutCompleted(event({ metadata: { pack_id: 'custom', credits: '80.5' } }))).toBeUndefined();
    });

    it('ignores unrelated event types', () => {
        expect(parseCheckoutCompleted({ type: 'payment_intent.created' })).toBeUndefined();
    });
});

describe('custom amounts', () => {
    it('floors at the smallest preset and caps at the ceiling', () => {
        const smallestPreset = Math.min(...CREDIT_PACKS.map((p) => p.credits));
        expect(MIN_CUSTOM_CREDITS).toBe(smallestPreset);
        expect(isValidCustomCredits(MIN_CUSTOM_CREDITS)).toBe(true);
        expect(isValidCustomCredits(MIN_CUSTOM_CREDITS - 1)).toBe(false); // below smallest pack
        expect(isValidCustomCredits(MAX_CUSTOM_CREDITS)).toBe(true);
        expect(isValidCustomCredits(MAX_CUSTOM_CREDITS + 1)).toBe(false);
        expect(isValidCustomCredits(80.5)).toBe(false); // whole credits only
    });

    it('prices on the shared volume curve (matches the anchors)', () => {
        // Anchors are exact: $5 → 40, $20 → 190, $40 → 420.
        expect(customPack(40)).toMatchObject({ id: 'custom', credits: 40, priceUsdCents: 500 });
        expect(customPack(190)).toMatchObject({ id: 'custom', credits: 190, priceUsdCents: 2000 });
        expect(customPack(420)).toMatchObject({ id: 'custom', credits: 420, priceUsdCents: 4000 });
        // A custom amount is never priced above the entry rate (12.5¢).
        expect(customPack(120).priceUsdCents).toBeLessThanOrEqual(Math.ceil(120 * 12.5));
    });
});

describe('pricing curve', () => {
    it('steps credits-per-dollar up across the tiers (40 / 88 / 190)', () => {
        expect(creditsForCents(500)).toBe(40); // $5 → 40 (12.5¢/cr)
        expect(creditsForCents(1000)).toBe(88); // $10 → 88 (11.4¢/cr)
        expect(creditsForCents(2000)).toBe(190); // $20 → 190 (10.5¢/cr)
        // Strictly better per-credit each tier (the incentive to step up).
        expect(500 / 40).toBeGreaterThan(1000 / 88);
        expect(1000 / 88).toBeGreaterThan(2000 / 190);
    });

    it('runs a straight line in credits from $20 to the $40 tier', () => {
        expect(creditsForCents(2500)).toBe(248); // 190 + 11.5 × 5 = 247.5, rounds up
        expect(creditsForCents(3000)).toBe(305); // 190 + 11.5 × 10
        expect(creditsForCents(4000)).toBe(420); // $40 → 420 (9.5¢/cr)
        // Credits per dollar keeps rising along the line: 9.5 → ~10.17 → 10.5.
        expect(190 / 20).toBeLessThan(305 / 30);
        expect(305 / 30).toBeLessThan(420 / 40);
        // The $40 tier beats the $20 one per credit.
        expect(2000 / 190).toBeGreaterThan(4000 / 420);
    });

    it('holds the best rate flat beyond the $40 cap', () => {
        expect(creditsForCents(5000)).toBe(525); // $50 → 10.5 credits/$
        expect(creditsForCents(10_000)).toBe(1050); // $100
    });

    it('regenerates the preset packs from the curve', () => {
        expect(CREDIT_PACKS.map((p) => p.id)).toEqual(['starter', 'plus', 'pro', 'max']);
        expect(packById('starter')).toMatchObject({ credits: 40, priceUsdCents: 500 });
        expect(packById('plus')).toMatchObject({ credits: 88, priceUsdCents: 1000 });
        expect(packById('pro')).toMatchObject({ credits: 190, priceUsdCents: 2000 });
        expect(packById('max')).toMatchObject({ credits: 420, priceUsdCents: 4000, label: '420 credits - $40' });
    });

    it('keeps creditsForCents and centsForCredits consistent at the anchors', () => {
        expect(centsForCredits(40)).toBe(500);
        expect(centsForCredits(88)).toBe(1000);
        expect(centsForCredits(190)).toBe(2000); // quadratic → line
        expect(centsForCredits(305)).toBe(3000); // on the line
        expect(centsForCredits(420)).toBe(4000); // line → flat
        expect(centsForCredits(1050)).toBe(10_000); // beyond the cap
    });

    it('inverts exactly on every segment, either side of each join', () => {
        // Whole credits → cents → the same credits back.
        for (const credits of [40, 41, 60, 88, 150, 189, 190, 191, 248, 305, 400, 419, 420, 421, 525, 1000, 5000]) {
            expect(creditsForCents(centsForCredits(credits))).toBe(credits);
        }
        // A spend that buys whole credits on the nose → its credits → the same spend back.
        for (const dollars of [5, 10, 15, 20, 22, 30, 38, 40, 42, 50, 100]) {
            expect(centsForCredits(creditsForCents(dollars * 100))).toBe(dollars * 100);
        }
    });

    it('never sells a credit dearer for buying more', () => {
        // Within rounding to whole credits, which past the cap wobbles the
        // per-credit price by ~0.01¢ from one dollar to the next.
        let last = Infinity;
        for (let cents = 500; cents <= 20_000; cents += 100) {
            const perCredit = cents / creditsForCents(cents);
            expect(perCredit).toBeLessThanOrEqual(last + 0.02);
            last = perCredit;
        }
    });
});

describe('safeReturnPath (open-redirect guard)', () => {
    it('keeps a clean app-relative path and ensures a trailing slash', () => {
        expect(safeReturnPath('/app/')).toBe('/app/');
        expect(safeReturnPath('/app')).toBe('/app/');
        expect(safeReturnPath('/')).toBe('/');
    });

    it('strips any client-supplied query/hash (server owns ?purchase)', () => {
        expect(safeReturnPath('/app/?evil=1#x')).toBe('/app/');
    });

    it('falls back to "/" for absolute, scheme-relative, or missing paths', () => {
        expect(safeReturnPath('https://evil.example/app/')).toBe('/');
        expect(safeReturnPath('//evil.example')).toBe('/');
        expect(safeReturnPath('app/')).toBe('/'); // no leading slash
        expect(safeReturnPath(undefined)).toBe('/');
    });
});

describe('parseChargeReversal', () => {
    it('full refund → fraction 1, keyed on the charge', () => {
        const r = parseChargeReversal({
            type: 'charge.refunded',
            data: { object: { id: 'ch_1', payment_intent: 'pi_1', amount: 1200, amount_refunded: 1200 } },
        });
        expect(r).toEqual({ kind: 'refund', paymentIntentId: 'pi_1', ref: 'refund:ch_1', fraction: 1 });
    });

    it('partial refund → proportional fraction', () => {
        const r = parseChargeReversal({
            type: 'charge.refunded',
            data: { object: { id: 'ch_2', payment_intent: 'pi_2', amount: 1200, amount_refunded: 600 } },
        });
        expect(r?.fraction).toBeCloseTo(0.5);
    });

    it('dispute → full clawback keyed on the dispute id', () => {
        const r = parseChargeReversal({
            type: 'charge.dispute.created',
            data: { object: { id: 'dp_1', payment_intent: 'pi_3' } },
        });
        expect(r).toEqual({ kind: 'dispute', paymentIntentId: 'pi_3', ref: 'dispute:dp_1', fraction: 1 });
    });

    it('ignores unrelated events and no-op (zero-refund) charges', () => {
        expect(
            parseChargeReversal({ type: 'checkout.session.completed', data: { object: {} } })
        ).toBeUndefined();
        expect(
            parseChargeReversal({
                type: 'charge.refunded',
                data: { object: { id: 'ch', payment_intent: 'pi', amount: 1000, amount_refunded: 0 } },
            })
        ).toBeUndefined();
    });
});

describe('fetchPurchaseMetadata', () => {
    const okFetch = (metadata: Record<string, string>) =>
        (async () => new Response(JSON.stringify({ metadata }), { status: 200 })) as unknown as typeof fetch;

    it('reads accountId + credits + gift flag from the PI metadata', async () => {
        const meta = await fetchPurchaseMetadata(
            'pi_1',
            'sk_test',
            okFetch({ account_id: 'acct-9', credits: '110', gift: '1' })
        );
        expect(meta).toEqual({ accountId: 'acct-9', credits: 110, isGift: true });
    });

    it('returns undefined for an unknown payment or missing fields', async () => {
        const bad = (async () => new Response('nope', { status: 404 })) as unknown as typeof fetch;
        expect(await fetchPurchaseMetadata('pi_x', 'sk', bad)).toBeUndefined();
        expect(await fetchPurchaseMetadata('pi_x', 'sk', okFetch({}))).toBeUndefined();
    });

    it('throws when Stripe does not answer, so the webhook is delivered again', async () => {
        const busy = (async () => new Response('slow down', { status: 429 })) as unknown as typeof fetch;
        await expect(fetchPurchaseMetadata('pi_x', 'sk', busy)).rejects.toThrow(/429/);
    });
});
