/**
 * Billing routes (meditation-pal-8sj). Credit packs sold via Stripe Checkout,
 * fulfilled on a signature-verified webhook. Degrades when Stripe isn't
 * configured (dev runs on the free-tier grant alone). The x402 and App Store
 * channels mount their own sub-apps below.
 *
 * The webhook is the trust boundary: credits reach the ledger ONLY here, after
 * Stripe confirms payment and the signature verifies. Checkout just starts it.
 */

import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { CheckoutRequest, CheckoutResponse } from '../contract.js';
import type { Deps } from '../deps.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import {
    createCheckoutSession,
    customPack,
    fetchCheckoutSessionId,
    fetchPurchaseMetadata,
    isValidCustomCredits,
    packById,
    parseChargeReversal,
    parseCheckoutCompleted,
    verifyStripeSignature,
    MIN_CUSTOM_CREDITS,
    MAX_CUSTOM_CREDITS,
} from '../billing/stripe.js';
import { x402Configured, x402Routes } from '../billing/x402.js';
import { appleRoutes } from '../billing/apple.js';
import { EMAIL_RE } from '../auth/email-key.js';
import { log } from '../logger.js';
import { reverseGift } from '../credits/gifts.js';
import { recordIncident } from '../credits/incidents.js';
import { errorJson } from '../http.js';

/** A client-supplied post-checkout return path, sanitised to one clean relative
 *  path ending in '/'. Anything not starting with a single '/' (absolute URLs,
 *  scheme-relative '//host', missing) falls back to '/'. The caller adds the
 *  '?purchase' param. */
export function safeReturnPath(raw: string | undefined): string {
    if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return '/';
    // Strip any query/hash the client tacked on; we own the ?purchase param.
    const path = raw.split(/[?#]/)[0] ?? '/';
    return path.endsWith('/') ? path : `${path}/`;
}

export function billingRoutes(deps: Deps): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();

    app.post('/checkout', requireAuth(deps), async (c) => {
        const secret = deps.config.stripeSecretKey;
        if (!secret) return errorJson(c, 'internal', 'billing not configured on this server');
        const account = c.get('account');
        const body = (await c.req.json().catch(() => ({}))) as Partial<CheckoutRequest>;
        // A custom amount (server-priced) takes precedence over a preset pack id.
        let pack;
        if (body.credits !== undefined) {
            if (!isValidCustomCredits(body.credits)) {
                const range = `${MIN_CUSTOM_CREDITS} to ${MAX_CUSTOM_CREDITS}`;
                return errorJson(c, 'bad_request', `credits must be a whole number from ${range}`);
            }
            pack = customPack(body.credits);
        } else {
            pack = body.packId ? packById(body.packId) : undefined;
            if (!pack) return errorJson(c, 'bad_request', 'unknown packId');
        }
        // Validate the gift recipient now so a typo fails at checkout rather than
        // minting an undeliverable gift after payment.
        const giftToEmail = body.giftToEmail ? body.giftToEmail.trim().toLowerCase() : '';
        if (giftToEmail && !EMAIL_RE.test(giftToEmail)) {
            return errorJson(c, 'bad_request', 'gift recipient email is not valid');
        }
        const origin = deps.config.corsOrigins[0] ?? '';
        // Where Stripe returns the user. The client passes its own app path (e.g.
        // '/app/' on the Pages subpath build) so the redirect returns to the app,
        // not the marketing root. We honour only a clean relative path (leading
        // '/', no scheme-relative '//') and always prefix our own origin, so this
        // can't become an open redirect.
        const returnBase = `${origin}${safeReturnPath(body.returnPath)}`;
        try {
            const url = await createCheckoutSession(
                {
                    pack,
                    accountId: account.id,
                    successUrl: `${returnBase}?purchase=success`,
                    cancelUrl: `${returnBase}?purchase=cancel`,
                    ...(giftToEmail ? { giftToEmail } : {}),
                },
                secret
            );
            return c.json({ checkoutUrl: url } satisfies CheckoutResponse);
        } catch (err) {
            log.error('checkout failed', { err: String(err) });
            void recordIncident(deps.store, {
                accountId: account.id,
                kind: 'billing_error',
                source: 'server',
                provider: 'stripe',
                model: pack.id,
                detail: `checkout: ${String(err)}`,
            });
            return errorJson(c, 'internal', 'could not start checkout');
        }
    });

    // Stripe calls this: no user auth, trust comes from signature verification.
    app.post('/webhook', async (c) => {
        const secret = deps.config.stripeWebhookSecret;
        if (!secret) return errorJson(c, 'internal', 'webhook not configured');

        const sig = c.req.header('stripe-signature');
        const payload = await c.req.text();
        if (!sig || !verifyStripeSignature(payload, sig, secret)) {
            return errorJson(c, 'unauthenticated', 'bad signature');
        }

        const event = JSON.parse(payload) as unknown;
        const purchase = parseCheckoutCompleted(event);
        if (purchase && purchase.giftToEmail) {
            // A GIFT: the payment cleared, but the credits become a pending gift
            // the recipient accepts on next sign-in (declined/expired → held for
            // the buyer to re-gift or claim). createGift is idempotent on the
            // session id, so a webhook retry is safe.
            await deps.store.createGift({
                id: randomUUID(),
                buyerAccountId: purchase.accountId,
                // Normalize here too: matching (accept/list) is all lower-cased,
                // so the stored address must be, however it arrived.
                recipientEmail: purchase.giftToEmail.trim().toLowerCase(),
                credits: purchase.credits,
                stripeSessionId: purchase.stripeSessionId,
                status: 'pending',
                createdAt: Date.now() / 1000,
            });
            // No recipient address: the logs never carry one (the gift row does).
            log.info('gift purchased', {
                buyerAccountId: purchase.accountId,
                credits: purchase.credits,
            });
        } else if (purchase) {
            await deps.ledger.purchase(
                purchase.accountId,
                purchase.credits,
                `purchase:${purchase.packId}:${purchase.stripeSessionId}`
            );
            log.info('purchase fulfilled', {
                accountId: purchase.accountId,
                credits: purchase.credits,
                packId: purchase.packId,
            });
        } else {
            // Refund / chargeback → claw back the credits (meditation-pal-7tl).
            // The charge/dispute object carries only a payment_intent, so the
            // buyer + amount come from the PI metadata stamped at checkout.
            const reversal = parseChargeReversal(event);
            if (reversal) {
                const apiKey = deps.config.stripeSecretKey;
                if (!apiKey) throw new Error('STRIPE_SECRET_KEY is unset: cannot map a reversal');
                const flag = (accountId: string, detail: string) =>
                    recordIncident(deps.store, {
                        accountId,
                        kind: 'billing_error',
                        source: 'server',
                        provider: 'stripe',
                        detail: `${reversal.ref}: ${detail}`,
                    });
                const meta = await fetchPurchaseMetadata(reversal.paymentIntentId, apiKey);
                if (meta && meta.isGift && reversal.fraction < 1) {
                    log.error('partial refund on a gift, left as it is', { ref: reversal.ref });
                    await flag(meta.accountId, `partial refund on a ${meta.credits}-credit gift, left as it is`);
                } else if (meta && meta.isGift) {
                    // The credits are on a gift record or whoever took it, not
                    // the buyer.
                    const sessionId = await fetchCheckoutSessionId(reversal.paymentIntentId, apiKey);
                    const { outcome, credits } = await reverseGift(deps, sessionId, reversal.ref, Date.now() / 1000);
                    log.error('gift reversed', { kind: reversal.kind, ref: reversal.ref, outcome, credits });
                    if (outcome !== 'done') {
                        await flag(meta.accountId, `${meta.credits}-credit gift ${outcome}, ${credits} recovered`);
                    }
                } else if (meta) {
                    const claw = Math.round(meta.credits * reversal.fraction);
                    if (claw > 0) {
                        await deps.ledger.refund(meta.accountId, claw, reversal.ref);
                    }
                    // error-level: a refund/chargeback is money out and (for
                    // disputes) needs a human response, so it should page.
                    log.error('credits clawed back on reversal', {
                        kind: reversal.kind,
                        accountId: meta.accountId,
                        credits: claw,
                        ref: reversal.ref,
                    });
                } else {
                    log.error('reversal could not be mapped to a purchase - manual review needed', {
                        kind: reversal.kind,
                        ref: reversal.ref,
                        paymentIntentId: reversal.paymentIntentId,
                    });
                    await flag('', `no aloud purchase behind ${reversal.paymentIntentId}`);
                }
            }
        }
        return c.json({ received: true });
    });

    // App Store packs (meditation-pal-6g32). Always mounted; each route answers
    // "not configured" until APPLE_APP_STORE_ID is set.
    app.route('/apple', appleRoutes(deps));

    // x402 channel (meditation-pal-du9): USDC-on-Base credit purchases. Mounted
    // only when configured; otherwise the buy path reports not-configured so the
    // surface stays discoverable (as /checkout does without a Stripe key).
    const x402 = x402Configured(deps);
    if (x402) {
        app.route('/x402', x402Routes(deps, x402));
    } else {
        app.post('/x402/buy/:packId', (c) =>
            errorJson(c, 'internal', 'x402 billing not configured on this server')
        );
    }

    return app;
}
