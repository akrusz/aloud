/**
 * Stripe integration (meditation-pal-8sj): credit packs sold via Checkout,
 * fulfilled on a verified webhook. No `stripe` SDK - REST via fetch, webhook
 * signatures via node:crypto, so the signature check is here in the open.
 *
 * Optional: with STRIPE_SECRET_KEY unset the routes report "billing not
 * configured" rather than crashing, so dev runs on the free-tier grant alone.
 *
 * Channel/jurisdiction commission (meditation-pal-czr addendum) is applied at
 * the pricing layer, not here; this module only moves money and credits the
 * account on confirmed payment.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

/** A purchasable credit pack. Price embeds the margin (Model B, see meter.ts):
 *  credits debit at COST, so the price funds the provider cost its credits buy
 *  times the markup. Sales tax/VAT is added on top at checkout (Stripe Tax). */
export interface CreditPack {
    id: string;
    credits: number;
    priceUsdCents: number;
    label: string;
}

// ---- Pricing curve ----------------------------------------------------------
// One curve drives BOTH the preset packs and the custom "type your own" amount,
// so a custom amount is never out of line with a pack. Credits-per-dollar steps
// up with spend, so each tier is a per-credit win:
//
//     $5 → 40 (12.5¢/cr) · $10 → 90 (11.1¢/cr) · $20 → 190 (10.5¢/cr)
//     · $40 → 420 (9.5¢/cr)
//
// Three segments (d = dollars):
//   - $5 to $20: the quadratic credits = A·d² + B·d + C, fit through the first
//     three anchors.
//   - $20 to $40: a straight line in credits from the $20 anchor to the $40 one
//     (LINE_CREDITS_PER_DOLLAR more credits per extra dollar), so
//     credits-per-dollar keeps rising: 9.5 at $20, ~10.17 at $30, 10.5 at $40.
//   - beyond $40: held flat at the $40 rate (CAP_CREDITS_PER_DOLLAR), so bigger
//     buys don't run past solvency.
// Credits round to nearest (fair both ways). Tunable (calibration: 7xl).
// 40/90/190 is a straight line, but A must not be 0: installed clients divide by
// it (customPriceCents). A power of two keeps the $5 and $20 anchors exact.
export const CURVE_A = 1 / 2048;
export const CURVE_B = 10 - 25 * CURVE_A;
export const CURVE_C = -10 + 100 * CURVE_A;
/** Entry tier / custom floor: $5. The curve isn't defined below this. */
export const MIN_SPEND_CENTS = 500; // $5
/** Where the quadratic ends and the straight line to the cap starts: the $20 tier. */
export const LINE_FROM_CENTS = 2_000; // $20
/** Best rate caps here; beyond it credits-per-dollar is held flat. */
export const CAP_SPEND_CENTS = 4_000; // $40
/** Credits the cap buys: the $40 tier, an anchor of its own (off the quadratic). */
export const CAP_CREDITS = 420;
/** Credits per dollar at (and beyond) the cap: the $40 tier's rate, held flat. */
export const CAP_CREDITS_PER_DOLLAR = CAP_CREDITS / (CAP_SPEND_CENTS / 100); // 10.5

function quadraticCredits(dollars: number): number {
    return CURVE_A * dollars * dollars + CURVE_B * dollars + CURVE_C;
}

/** Credits at the $20 anchor, where the line starts (190). */
const LINE_FROM_CREDITS = quadraticCredits(LINE_FROM_CENTS / 100);
/** The line's slope: credits each dollar past $20 adds, up to the cap (11.5). */
const LINE_CREDITS_PER_DOLLAR =
    (CAP_CREDITS - LINE_FROM_CREDITS) / ((CAP_SPEND_CENTS - LINE_FROM_CENTS) / 100);

/** The entry (smallest, priciest) per-credit rate, for the UI's discount hint. */
export const BASE_CENTS_PER_CREDIT = MIN_SPEND_CENTS / quadraticCredits(MIN_SPEND_CENTS / 100); // 12.5¢

/** Credits a spend of `cents` buys on the volume curve, rounded to nearest.
 *  Canonical: presets are points on it. */
export function creditsForCents(cents: number): number {
    const d = cents / 100;
    if (cents <= LINE_FROM_CENTS) return Math.round(quadraticCredits(d));
    if (cents <= CAP_SPEND_CENTS) {
        return Math.round(LINE_FROM_CREDITS + LINE_CREDITS_PER_DOLLAR * (d - LINE_FROM_CENTS / 100));
    }
    return Math.round(CAP_CREDITS_PER_DOLLAR * d);
}

/** Inverse of the curve for the custom field (buyer types credits, we price
 *  them): the cents that buy `credits`. The exact inverse of each segment
 *  (closed-form quadratic root, the line, the flat rate), derived from the same
 *  constants so it can't drift from creditsForCents. Rounds the price to the
 *  nearest cent. */
export function centsForCredits(credits: number): number {
    if (credits >= CAP_CREDITS) {
        return Math.round((credits / CAP_CREDITS_PER_DOLLAR) * 100);
    }
    if (credits >= LINE_FROM_CREDITS) {
        return Math.round((LINE_FROM_CENTS / 100 + (credits - LINE_FROM_CREDITS) / LINE_CREDITS_PER_DOLLAR) * 100);
    }
    // On the quadratic: solve A·d² + B·d + (C − credits) = 0 for dollars d.
    const d =
        (-CURVE_B + Math.sqrt(CURVE_B * CURVE_B - 4 * CURVE_A * (CURVE_C - credits))) /
        (2 * CURVE_A);
    return Math.round(d * 100);
}

/** The preset packs: points on the curve at $5 / $10 / $20 / $40, regenerated
 *  from it so they always match it (and the custom amount). */
export const CREDIT_PACKS: CreditPack[] = [
    { id: 'starter', cents: 500 },
    { id: 'plus', cents: 1000 },
    { id: 'pro', cents: 2000 },
    { id: 'max', cents: 4000 },
].map(({ id, cents }) => {
    const credits = creditsForCents(cents);
    const dollars = cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
    return {
        id,
        credits,
        priceUsdCents: cents,
        label: `${credits} credits - ${dollars}`,
    };
});

export function packById(id: string): CreditPack | undefined {
    return CREDIT_PACKS.find((p) => p.id === id);
}

// ---- Custom amounts (type-your-own credits) ---------------------------------
// Any whole-credit amount instead of a preset, priced on the SAME curve
// (centsForCredits), so it gets the same volume discount and is never a
// premium. Server-priced; the client number is only a preview.

/** Floor: never below the smallest preset pack (kept in sync with CREDIT_PACKS). */
export const MIN_CUSTOM_CREDITS = Math.min(...CREDIT_PACKS.map((p) => p.credits));
/** Ceiling: a sanity cap so a typo can't trigger a four-figure charge. */
export const MAX_CUSTOM_CREDITS = 10_000;

export function isValidCustomCredits(credits: number): boolean {
    return (
        Number.isInteger(credits) &&
        credits >= MIN_CUSTOM_CREDITS &&
        credits <= MAX_CUSTOM_CREDITS
    );
}

/** Synthetic pack for a custom amount, so the checkout/webhook path is
 *  identical to a preset. Priced on the curve via centsForCredits. */
export function customPack(credits: number): CreditPack {
    return {
        id: 'custom',
        credits,
        priceUsdCents: centsForCredits(credits),
        label: `${credits} credits`,
    };
}

/**
 * Verify a Stripe webhook signature (the `Stripe-Signature` header).
 * Implements Stripe's documented scheme: HMAC-SHA256 over `${t}.${payload}`
 * keyed by the webhook secret, compared constant-time against the `v1=` value,
 * with a timestamp tolerance to defeat replay.
 */
export function verifyStripeSignature(
    payload: string,
    sigHeader: string,
    secret: string,
    toleranceSec = 300,
    now: () => number = () => Date.now() / 1000
): boolean {
    const parts = Object.fromEntries(
        sigHeader.split(',').map((kv) => kv.split('=') as [string, string])
    );
    const t = Number(parts['t']);
    const v1 = parts['v1'];
    if (!t || !v1) return false;
    if (Math.abs(now() - t) > toleranceSec) return false;

    const expected = createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
    const a = Buffer.from(expected);
    const b = Buffer.from(v1);
    return a.length === b.length && timingSafeEqual(a, b);
}

export interface CheckoutParams {
    pack: CreditPack;
    accountId: string;
    successUrl: string;
    cancelUrl: string;
    /** When set, the payment funds a GIFT to this email rather than crediting the
     *  buyer directly (meditation-pal-bd5). Rides in metadata for the webhook. */
    giftToEmail?: string;
}

/**
 * Create a Stripe Checkout Session and return its URL. The accountId is passed in
 * client_reference_id so the webhook can credit the right ledger on payment.
 */
export async function createCheckoutSession(
    params: CheckoutParams,
    secretKey: string,
    fetchImpl: typeof fetch = fetch
): Promise<string> {
    const form = new URLSearchParams({
        mode: 'payment',
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        client_reference_id: params.accountId,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'usd',
        'line_items[0][price_data][unit_amount]': String(params.pack.priceUsdCents),
        'line_items[0][price_data][product_data][name]': params.pack.label,
        'metadata[pack_id]': params.pack.id,
        'metadata[credits]': String(params.pack.credits),
        ...(params.giftToEmail ? { 'metadata[gift_to_email]': params.giftToEmail } : {}),
        // Also stamp the PaymentIntent so a later charge.refunded / dispute event
        // (whose object is a charge/dispute, NOT the session) can recover the
        // buyer + amount to claw back (meditation-pal-7tl). 'gift' marks a gift
        // purchase: those credited a gift record, not the buyer, so the reversal
        // path must NOT debit the buyer, it undoes the gift (reverseGift).
        'payment_intent_data[metadata][account_id]': params.accountId,
        'payment_intent_data[metadata][credits]': String(params.pack.credits),
        'payment_intent_data[metadata][pack_id]': params.pack.id,
        ...(params.giftToEmail ? { 'payment_intent_data[metadata][gift]': '1' } : {}),
    });

    const res = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
            authorization: `Bearer ${secretKey}`,
            'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
    });
    if (!res.ok) {
        const detail = await res.text().catch(() => '');
        throw new Error(`Stripe checkout creation failed (${res.status}): ${detail.slice(0, 200)}`);
    }
    const data = (await res.json()) as { url?: string };
    if (!data.url) throw new Error('Stripe checkout session had no url');
    return data.url;
}

/** Parse the bits we need from a checkout.session.completed event. */
export interface FulfilledPurchase {
    accountId: string;
    credits: number;
    packId: string;
    stripeSessionId: string;
    /** Present when the purchase was a gift (metadata[gift_to_email]); the webhook
     *  then records a pending gift instead of crediting the buyer. */
    giftToEmail?: string;
}

export function parseCheckoutCompleted(event: unknown): FulfilledPurchase | undefined {
    const e = event as {
        type?: string;
        data?: { object?: Record<string, unknown> };
    };
    if (e.type !== 'checkout.session.completed') return undefined;
    const obj = e.data?.object ?? {};
    // `checkout.session.completed` also fires for pending/unpaid sessions (e.g.
    // delayed payment methods); only a session Stripe marks `paid` may mint
    // credits. We don't sell via delayed methods, so this is the whole gate.
    if (obj['payment_status'] !== 'paid') return undefined;
    const accountId = typeof obj['client_reference_id'] === 'string' ? obj['client_reference_id'] : '';
    const meta = (obj['metadata'] as Record<string, string> | undefined) ?? {};
    const packId = meta['pack_id'] ?? '';
    const stripeSessionId = typeof obj['id'] === 'string' ? obj['id'] : '';
    // Defense in depth: the metadata is our own write at checkout-creation time,
    // but re-derive the credit amount from the server-side pack table anyway so
    // a tampered metadata blob can't inflate the grant. Only the custom pack has
    // no table row; there the metadata number is the source, re-run through the
    // same bounds check the checkout route applied. (The volume discount is
    // already baked into a pack's credits and into the custom amount the buyer
    // chose, so the grant is simply that credit count.)
    let credits: number;
    if (packId === 'custom') {
        credits = Number(meta['credits']);
        if (!isValidCustomCredits(credits)) return undefined;
    } else {
        const pack = packById(packId);
        if (!pack) return undefined;
        credits = pack.credits;
    }
    if (!accountId || !credits) return undefined;
    const giftToEmail = typeof meta['gift_to_email'] === 'string' ? meta['gift_to_email'] : '';
    return { accountId, credits, packId, stripeSessionId, ...(giftToEmail ? { giftToEmail } : {}) };
}

/** A refund or chargeback to claw back (meditation-pal-7tl). The triggering
 *  object is a charge (charge.refunded) or a dispute (charge.dispute.created),
 *  neither of which carries our session metadata, only a payment_intent id, so
 *  the caller resolves the buyer/credits via fetchPurchaseMetadata below. */
export interface ChargeReversal {
    kind: 'refund' | 'dispute';
    paymentIntentId: string;
    /** Stable idempotency ref for the clawback ledger entry. */
    ref: string;
    /** Fraction of the original purchase to claw back (1 = full). */
    fraction: number;
}

export function parseChargeReversal(event: unknown): ChargeReversal | undefined {
    const e = event as { type?: string; data?: { object?: Record<string, unknown> } };
    const obj = e.data?.object ?? {};
    const pi = (k: string): string => (typeof obj[k] === 'string' ? (obj[k] as string) : '');

    if (e.type === 'charge.refunded') {
        const paymentIntentId = pi('payment_intent');
        const chargeId = pi('id');
        const amount = Number(obj['amount']);
        const amountRefunded = Number(obj['amount_refunded']);
        if (!paymentIntentId || !chargeId || !(amount > 0)) return undefined;
        // Proportional clawback (full refund → 1). Keyed on the charge, so a
        // sequence of *partial* refunds on one charge only claws the first;
        // full refunds (the common case) and webhook retries are exact.
        const fraction = Math.min(1, Math.max(0, amountRefunded / amount));
        if (fraction <= 0) return undefined;
        return { kind: 'refund', paymentIntentId, ref: `refund:${chargeId}`, fraction };
    }

    if (e.type === 'charge.dispute.created') {
        const paymentIntentId = pi('payment_intent');
        const disputeId = pi('id');
        if (!paymentIntentId || !disputeId) return undefined;
        // A chargeback claws back the whole purchase (funds are held/lost).
        return { kind: 'dispute', paymentIntentId, ref: `dispute:${disputeId}`, fraction: 1 };
    }

    return undefined;
}

/** Resolve the buyer + granted credits behind a payment_intent, from the
 *  metadata stamped at checkout (payment_intent_data[metadata]). Undefined when
 *  the payment isn't one of ours, for the caller to flag; throws when Stripe
 *  didn't answer, so the webhook fails and is delivered again. `isGift`
 *  purchases credited a gift record, not the buyer. */
export async function fetchPurchaseMetadata(
    paymentIntentId: string,
    secretKey: string,
    fetchImpl: typeof fetch = fetch
): Promise<{ accountId: string; credits: number; isGift: boolean } | undefined> {
    const res = await fetchImpl(`https://api.stripe.com/v1/payment_intents/${paymentIntentId}`, {
        headers: { authorization: `Bearer ${secretKey}` },
    });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`Stripe payment_intent lookup failed (${res.status})`);
    const pi = (await res.json()) as { metadata?: Record<string, string> };
    const meta = pi.metadata ?? {};
    const accountId = typeof meta['account_id'] === 'string' ? meta['account_id'] : '';
    const credits = Number(meta['credits']);
    if (!accountId || !(credits > 0)) return undefined;
    return { accountId, credits, isGift: meta['gift'] === '1' };
}

/** The checkout session behind a payment_intent, which is what a gift is keyed
 *  on (Gift.stripeSessionId). Throws if there is none to be had. */
export async function fetchCheckoutSessionId(
    paymentIntentId: string,
    secretKey: string,
    fetchImpl: typeof fetch = fetch
): Promise<string> {
    const res = await fetchImpl(
        `https://api.stripe.com/v1/checkout/sessions?limit=1&payment_intent=${encodeURIComponent(paymentIntentId)}`,
        { headers: { authorization: `Bearer ${secretKey}` } }
    );
    if (!res.ok) throw new Error(`Stripe checkout session lookup failed (${res.status})`);
    const id = ((await res.json()) as { data?: Array<{ id?: string }> }).data?.[0]?.id;
    if (!id) throw new Error('Stripe has no checkout session for this payment_intent');
    return id;
}
