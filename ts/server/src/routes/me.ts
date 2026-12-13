/**
 * GET /cloud/v1/me: the signed-in account and its live credit balance (and,
 * once per app load, the build the client runs on), plus what a client needs
 * to render its model picker and store transparently (/me/models, /me/packs,
 * /me/estimates).
 */

import { Hono } from 'hono';
import type { StorePackView, UpdateMeRequest } from '../contract.js';
import type { Deps } from '../deps.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import { buildAccountView, deleteAccount } from '../auth/identity.js';
import { USD_PER_CREDIT, PACK_MARKUP } from '../pricing/meter.js';
import {
    CREDIT_PACKS,
    MIN_CUSTOM_CREDITS,
    MAX_CUSTOM_CREDITS,
    BASE_CENTS_PER_CREDIT,
    CURVE_A,
    CURVE_B,
    CURVE_C,
    LINE_FROM_CENTS,
    CAP_SPEND_CENTS,
    CAP_CREDITS_PER_DOLLAR,
} from '../billing/stripe.js';
import { x402Configured } from '../billing/x402.js';
import { appleConfigured } from '../billing/apple.js';
import { STORE_PACKS } from '../billing/store-packs.js';
import {
    TYPICAL_SESSION_MINUTES,
    estimateModels,
    estimateStt,
    UTILITY_CREDITS_PER_HOUR,
    estimateVoices,
} from '../pricing/estimate.js';
import { errorJson } from '../http.js';
import { DEFAULT_STT_MODEL } from '../pricing/providers.js';
import { OPENROUTER_STT_MODELS } from '../providers/stt.js';
import { parseClientReport } from '../min-client-version.js';
import { log } from '../logger.js';

export function meRoutes(deps: Deps): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();

    app.get('/', requireAuth(deps), async (c) => {
        const account = c.get('account');
        // Lazy orphan-hold cleanup: a turn that died between hold and settle
        // (client disconnect, crash) parks credits in a hold nobody will close.
        // Sweeping here means the balance the user sees has already recovered
        // them. placeHold does the same on the spend path.
        await deps.ledger.releaseStaleHolds(account.id);
        // The client's first call of an app load names its build
        // (`?v=&platform=`), kept for the admin accounts list. Best-effort: a
        // failed write must not cost anyone their account view.
        const client = parseClientReport(c.req.query('v'), c.req.query('platform'));
        if (client) {
            try {
                await deps.store.setAccountLastClient(account.id, { ...client, seenAt: Date.now() / 1000 });
            } catch (err) {
                log.warn('last client write failed', { accountId: account.id, error: String(err) });
            }
        }
        return c.json(await buildAccountView(deps, account));
    });

    // Update account preferences. Today that's just the email-updates opt-in
    // (occasional product news; strictly opt-in, the address is never shared or
    // sold). Returns the refreshed account view.
    app.patch('/', requireAuth(deps), async (c) => {
        const body = (await c.req.json().catch(() => ({}))) as UpdateMeRequest;
        if (typeof body.emailUpdates !== 'boolean') return errorJson(c, 'bad_request', 'nothing to update');
        const account = c.get('account');
        await deps.store.setAccountEmailUpdates(account.id, body.emailUpdates);
        return c.json(await buildAccountView(deps, { ...account, emailUpdates: body.emailUpdates }));
    });

    // Delete the signed-in account (meditation-pal-8jc). Soft-delete: anonymize +
    // tombstone, free the identities, forfeit any remaining balance. Irreversible;
    // the client confirms first. The token dies with it (requireAuth rejects a
    // tombstoned account), so the client clears it and signs out.
    app.delete('/', requireAuth(deps), async (c) => {
        await deleteAccount(deps, c.get('account'));
        return c.json({ deleted: true });
    });

    // Public pricing transparency, no auth: the margin is published. Each model
    // carries its typical-session creditsPerHour so the model dropdown can show
    // the cloud-rate badge ("N☁"). Only models the liveness sweep hasn't
    // proven retired are offered (pricing/liveness.ts, fail-open) - the picker
    // never lists an id the provider would 404.
    app.get('/models', (c) => {
        const ratePerHour = new Map(
            estimateModels().map((e) => [`${e.provider}:${e.model}`, e.creditsPerHour])
        );
        return c.json({
            // Credits debit at provider COST, an account's LLM calls at least
            // the minimum (meter.ts llmFloorUsd); margin is added at purchase.
            // So a client can't derive a model's credits from its token rates
            // and this alone: use creditsPerHour.
            usdPerCredit: USD_PER_CREDIT,
            packMarkup: PACK_MARKUP,
            // The hosted STT leg is included here: it has no catalog of its own (the
            // choices are static client-side), but the setup footer composes
            // model + stt + voice, and a client-side copy of this number drifts
            // the moment STT pricing moves. Unrounded, like the model rates.
            sttCreditsPerHour: estimateStt().creditsPerHour,
            // Per hosted model, keyed by the id a client sends as /stt?model=.
            // sttCreditsPerHour above stays for installed builds (the default's rate).
            sttCreditsPerHourByModel: Object.fromEntries(
                [DEFAULT_STT_MODEL, ...Object.keys(OPENROUTER_STT_MODELS)].map((m) => [
                    m,
                    estimateStt(m, deps.config.sttConfig).creditsPerHour,
                ])
            ),
            // The background-assistant leg (Haiku classifiers/summaries + the
            // recap model) every aloud-cloud session carries on top of the
            // picked model's badge. The setup footer adds it to the composed
            // estimate; it stays off the per-model badges (nrj6).
            utilityCreditsPerHour: UTILITY_CREDITS_PER_HOUR,
            models: deps.liveness
                .liveModels()
                .filter((m) => !m.unlisted)
                .map((m) => ({
                    ...m,
                    creditsPerHour: ratePerHour.get(`${m.provider}:${m.model}`) ?? null,
                })),
        });
    });

    // Packs for sale, plus whether the x402 (USDC-on-Base) channel is available
    // so the buy-credits UI knows to offer "Pay with USDC" and which network to
    // sign for. Off → card-only. (meditation-pal-du9 Phase 2.)
    app.get('/packs', (c) => {
        const x402 = x402Configured(deps);
        const apple: StorePackView[] | undefined = appleConfigured(deps)
            ? STORE_PACKS.map(({ productId, credits }) => ({ productId, credits }))
            : undefined;
        return c.json({
            packs: CREDIT_PACKS,
            x402: x402 ? { enabled: true, network: x402.network } : { enabled: false },
            // The phone stores' packs, per store, present once that store's
            // channel is configured (billing/store-packs.ts). Each store app
            // reads its own list and its prices from the store.
            ...(apple ? { store: { apple } } : {}),
            // Backs the "type your own amount" field (card checkout only),
            // priced on the shared volume curve. The client previews the price
            // from these params; the server re-prices authoritatively at
            // checkout. `base` is the entry rate for the discount-vs-base hint;
            // `curve` is the quadratic (in dollars) up to `lineFromCents`, a
            // straight line from there to the cap, and the flat rate beyond
            // it. A build from before the line ignores `lineFromCents` and
            // runs the quadratic up to the cap, which it tracks to within
            // ~1.5% there; the server's price is the one charged.
            custom: {
                baseCentsPerCredit: BASE_CENTS_PER_CREDIT,
                curve: {
                    a: CURVE_A,
                    b: CURVE_B,
                    c: CURVE_C,
                    lineFromCents: LINE_FROM_CENTS,
                    capSpendCents: CAP_SPEND_CENTS,
                    capCreditsPerDollar: CAP_CREDITS_PER_DOLLAR,
                },
                minCredits: MIN_CUSTOM_CREDITS,
                maxCredits: MAX_CUSTOM_CREDITS,
            },
        });
    });

    // Public credit-use estimates for the UI ("Opus ~N credits/hr", per-voice
    // cost lines), seeded from one measured session. The client composes a
    // session estimate as model + stt + chosen voice.
    app.get('/estimates', (c) =>
        c.json({
            usdPerCredit: USD_PER_CREDIT,
            packMarkup: PACK_MARKUP,
            basis: {
                source: 'one measured ~50-min session, history-caching on',
                sessionMinutes: TYPICAL_SESSION_MINUTES,
                confidence: 'order-of-magnitude (±~35%); validate before launch',
                voiceBand: 'TTS cost is a band (spacious/typical/engaged/talkative) - it tracks facilitator verbosity, user share length and pace, and model chattiness; local voices are free',
            },
            models: estimateModels(),
            stt: estimateStt(),
            utilityCreditsPerHour: UTILITY_CREDITS_PER_HOUR,
            voices: estimateVoices(),
        })
    );

    return app;
}
