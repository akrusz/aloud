/**
 * Hono app factory: CORS, health check, and routes over an injected Deps. Free
 * of process/network side effects so tests drive it with `app.request(...)`
 * against an in-memory store (see tests/).
 *
 * `/cloud/v1/*` is the signed-in, billed cloud service (auth, account, billing,
 * metered LLM/STT/TTS forwarding). `/app/v1/*` is the app's own backend
 * (provider/voice catalogs, system info, on-device inference): the Rust shell
 * on desktop, mirrored here for the web build (bkg).
 */

import { Hono } from 'hono';
import type { Context } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import type { Deps } from './deps.js';
import { configuredProviders } from './config.js';
import { authRoutes } from './routes/auth.js';
import { meRoutes } from './routes/me.js';
import { llmRoutes } from './routes/llm.js';
import { sttRoutes } from './routes/stt.js';
import { ttsRoutes } from './routes/tts.js';
import { judgeRoutes } from './routes/judge.js';
import { CURATED_VOICES, defaultVoice } from './providers/voice-catalog.js';
import { voiceCreditsPerHourTypical } from './pricing/estimate.js';
import { billingRoutes } from './routes/billing.js';
import { giftRoutes } from './routes/gifts.js';
import { incidentRoutes } from './routes/incidents.js';
import { aiReportRoutes } from './routes/ai-reports.js';
import { adminRoutes } from './routes/admin.js';
import { appBackendRoutes } from './routes/app.js';
import { MARK_TIMES_HEADER, apiError, type CloudVoice, type ConfigResponse } from './contract.js';
import { MIN_CLIENT_VERSION } from './min-client-version.js';

/** Largest request body read into memory. Nothing else bounds it: the routes
 *  parse first and validate after, several of them before any sign-in (the
 *  auth routes, the Stripe webhook ahead of its signature check), and the
 *  server is one small machine.
 *
 *  JSON: the biggest real one is a late turn of a long sit, a system prompt
 *  plus the whole log, in the hundreds of KB. 2 MB clears that several times
 *  over.
 *
 *  STT: raw PCM, where the client caps an utterance at 120 s (whisper-pcm-stt
 *  maxUtteranceMs). Current clients send 16 kHz Int16 (3.8 MB); the limit
 *  leaves room for the older Float32 wire format at 48 kHz (23 MB). */
const JSON_BODY_LIMIT_BYTES = 2 * 1024 * 1024;
const STT_BODY_LIMIT_BYTES = 32 * 1024 * 1024;

export function createApp(deps: Deps): Hono {
    const app = new Hono();

    // Allowlist match is trailing-slash tolerant on both sides: browsers send
    // Origin without one, but a configured `https://aloud.rest/` is an easy
    // mistake. Normalizing both avoids silently dropping the CORS header, which
    // surfaces only as an opaque "Access-Control-Allow-Origin missing". With no
    // origins configured we fall open to '*' for zero-config local dev.
    const allowedOrigins = deps.config.corsOrigins.map(stripTrailingSlash);
    app.use(
        '*',
        cors({
            origin:
                allowedOrigins.length === 0
                    ? '*'
                    : (origin) => (allowedOrigins.includes(stripTrailingSlash(origin)) ? origin : null),
            // PATCH/DELETE are the /cloud/v1/me verbs (email-updates opt-in,
            // account deletion). Both preflight, and a missing verb here fails
            // the preflight, not the request - the client only ever sees an
            // opaque "Load failed" (meditation-pal-bozr).
            allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
            // Same failure mode for a request header missing here. x-stt-prior:
            // incremental transcription's turn-so-far (routes/stt.ts).
            // x-provider-key: the BYOK key on the hosted app's live model-list
            // lookup (routes/app.ts), cross-origin like everything else.
            allowHeaders: ['authorization', 'content-type', 'x-stt-prior', 'x-provider-key'],
            // So the browser can read per-request cost off the /cloud/v1/tts
            // response, and where a whole reply's sentences begin; one left out
            // reads as absent, not as an error.
            exposeHeaders: ['X-Credits-Charged', 'X-Credits-Remaining', 'X-Session-Refresh', MARK_TIMES_HEADER],
        })
    );

    const tooLarge = (c: Context) => c.json(apiError('bad_request', 'request body too large'), 413);
    const jsonLimit = bodyLimit({ maxSize: JSON_BODY_LIMIT_BYTES, onError: tooLarge });
    const sttLimit = bodyLimit({ maxSize: STT_BODY_LIMIT_BYTES, onError: tooLarge });
    app.use('*', (c, next) => (c.req.path.startsWith('/cloud/v1/stt') ? sttLimit : jsonLimit)(c, next));

    // Liveness + a peek at what's wired, without leaking secrets.
    app.get('/health', (c) =>
        c.json({
            ok: true,
            providers: configuredProviders(deps.config),
            billing: Boolean(deps.config.stripeSecretKey),
            // Which media capabilities the client can route here (vs native).
            stt: Boolean(deps.config.sttConfig),
            tts: Boolean(
                deps.config.googleTtsApiKey ||
                    deps.config.azureSpeechKey ||
                    deps.config.inworldApiKey
            ),
            judge: Boolean(deps.config.typesafeApiKey),
        })
    );

    // Public: what a client needs *before* sign-in, chiefly the Google OAuth web
    // client id. It's public by design (it already ships in the hosted bundle),
    // so any install pointed at this server can render the sign-in button without
    // baking the id in at build time. Empty when GOOGLE_CLIENT_IDS is unset; the
    // client then keeps its dev-sign-in fallback. (meditation-pal-rfb)
    // Also the oldest app version still served per platform, which a client
    // checks at load (min-client-version.ts).
    app.get('/cloud/v1/config', (c) => {
        const body: ConfigResponse = {
            googleClientId: deps.config.googleClientIds[0] ?? '',
            appleClientId: deps.config.appleClientIds[0] ?? '',
            // Desktop (Tauri) uses a separate "Desktop app" OAuth client for the
            // loopback PKCE flow. The id is public (it appears in the auth URL the
            // user sees); the secret stays server-side. Empty disables it.
            googleDesktopClientId: deps.config.googleDesktopClientId ?? '',
            minClientVersion: { ...MIN_CLIENT_VERSION },
        };
        return c.json(body);
    });

    // Public: the curated hosted voices, or [] when TTS isn't configured. The
    // client merges these into its voice picker.
    app.get('/cloud/v1/voices', (c) => {
        // A provider's voices appear only when its key is configured, so the
        // picker never offers a voice the server can't synthesize.
        const hasKey = {
            google: Boolean(deps.config.googleTtsApiKey),
            azure: Boolean(deps.config.azureSpeechKey),
            inworld: Boolean(deps.config.inworldApiKey),
        };
        const available = new Set(
            (Object.keys(hasKey) as (keyof typeof hasKey)[]).filter((k) => hasKey[k])
        );
        const fallback = defaultVoice(available).name;
        const lang = c.req.query('lang');
        const novelty = c.req.query('novelty') === '1';
        const listed = CURATED_VOICES.filter(
            (v) => hasKey[v.provider] && (!v.only || v.only === lang) && (!v.novelty || novelty)
        );
        const voices: CloudVoice[] = listed.map((v) => ({
            name: v.name,
            ...(v.formerly ? { formerly: [...v.formerly] } : {}),
            gender: v.gender,
            tier: v.tier,
            creditsPerHourTypical: voiceCreditsPerHourTypical(v.provider, v.providerVoiceId, v),
            ...(v.multilingual ? { multilingual: true } : {}),
            ...(v.zhNative ? { zhNative: true } : {}),
            ...(v.style ? { fixedPace: true } : {}),
            ...(v.name === fallback ? { default: true } : {}),
            ...(v.promptNote ? { promptNote: v.promptNote } : {}),
            ...(v.wholeReply ? { wholeReply: true } : {}),
            ...(v.novelty ? { novelty: true } : {}),
        }));
        return c.json(voices);
    });

    app.route('/cloud/v1/auth', authRoutes(deps));
    app.route('/cloud/v1/me', meRoutes(deps));
    app.route('/cloud/v1/llm', llmRoutes(deps));
    app.route('/cloud/v1/stt', sttRoutes(deps));
    app.route('/cloud/v1/tts', ttsRoutes(deps));
    app.route('/cloud/v1/judge', judgeRoutes(deps));
    app.route('/cloud/v1/billing', billingRoutes(deps));
    app.route('/cloud/v1/gifts', giftRoutes(deps));
    app.route('/cloud/v1/incidents', incidentRoutes(deps));
    app.route('/cloud/v1/ai-reports', aiReportRoutes(deps));
    app.route('/cloud/v1/admin', adminRoutes(deps));

    // The app's own backend for the web build (desktop serves these natively).
    // Non-inference only; see routes/app.ts.
    app.route('/app/v1', appBackendRoutes(deps));

    return app;
}

/** Drop trailing slashes so origin comparison is robust to `https://x/` vs the
 *  `https://x` a browser sends. Empty string stays empty. */
function stripTrailingSlash(origin: string): string {
    return origin.replace(/\/+$/, '');
}
