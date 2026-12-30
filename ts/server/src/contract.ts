/**
 * The wire contract between the aloud client (ts/ui, Capacitor) and aloud cloud.
 * This is the ENTIRE coupling surface between the two; everything else here is
 * server-private. Keep it small and stable.
 *
 * The client half lives in ts/ui/src/adapters/ (cloud-llm.ts, cloud-tts.ts).
 * Mirrored by hand for now (the surface is small enough); a shared
 * @aloud/contract package is the natural home if the workspace ever splits.
 *
 * Tickets: meditation-pal-vd3 (this server), meditation-pal-8sj (credits),
 * meditation-pal-rfb (auth), meditation-pal-2yb (quota).
 */

import type { Message } from '@aloud/core/llm';
import type { JudgeId } from '@aloud/core/facilitation';

/** Providers aloud cloud will forward to. On-device and bring-your-own-key
 *  sessions call their provider directly and never touch this contract. */
export type ProviderId = 'anthropic' | 'groq' | 'openrouter' | 'google' | 'openai';

/** Channel a credit purchase flowed through. Drives the commission lookup; see
 *  pricing/commission.ts and the meditation-pal-8sj addendum. `x402` is the
 *  on-chain USDC channel (meditation-pal-du9): pay-per-pack over x402 on Base,
 *  ~0 commission. */
export type PurchaseChannel = 'web_stripe' | 'iap_apple' | 'iap_google' | 'x402';

// ---- POST /cloud/v1/llm/complete --------------------------------------------------

export interface CompleteRequest {
    provider: ProviderId;
    /** Provider-native model id (e.g. "claude-sonnet-5-5"). Validated server-side
     *  against an allowlist, so a client can't bill a user for an arbitrary
     *  expensive model. */
    model: string;
    messages: Message[];
    system?: string;
    maxTokens?: number;
    /** When true, the response is an SSE stream of CompleteChunk events
     *  terminated by a final event carrying usage + cost. */
    stream?: boolean;
    /** Opaque client-generated id grouping one meditation session's metered
     *  calls, so the admin cost report attributes them exactly instead of
     *  inferring boundaries by time gaps. A random per-session token: no PII, no
     *  content, aggregate stats only. */
    sessionId?: string;
    /** 'utility' for the background calls (classifiers, noting labels,
     *  recaps), so the cost report can tell them from facilitator turns.
     *  Telemetry only: billing is the same either way. */
    purpose?: 'facilitation' | 'utility';
}

/** Non-streaming response, or the shape carried by the terminal SSE event. */
export interface CompleteResponse {
    text: string;
    finishReason: string | null;
    /** What this turn cost the user, in credits, already debited
     *  (meditation-pal-14s). */
    creditsCharged: number;
    /** Remaining balance after the debit, so the client can update the UI
     *  without a second round-trip. */
    creditsRemaining: number;
}

/** One SSE delta. `text` is the incremental delta only (matches core's
 *  StreamChunk). The final event has `done: true` and carries `result`. */
export interface CompleteChunk {
    text: string;
    done: boolean;
    result?: CompleteResponse;
}

// ---- POST /cloud/v1/llm/keepalive -------------------------------------------------

/** The session's last facilitation request again, as CompleteRequest sent it
 *  and without the reply, for a max_tokens 0 read of the prompt-cache entry it
 *  left (core keep-alive.ts). Its own path rather than a flag on
 *  /llm/complete, which takes maxTokens 0 as "not specified": a server older
 *  than this route answers 404, not a full billed reply. */
export interface KeepAliveRequest {
    provider: ProviderId;
    model: string;
    messages: Message[];
    system?: string;
    /** See CompleteRequest.sessionId. */
    sessionId?: string;
}

export interface KeepAliveResponse {
    /** True when the ping read the session's cache entry. False when nothing
     *  went upstream (a provider whose cache a read doesn't keep, a paused or
     *  empty account) or the read found no entry; the client stops pinging. */
    kept: boolean;
    creditsCharged: number;
    /** Absent when the answer looked at no account. */
    creditsRemaining?: number;
}

// ---- POST /cloud/v1/judge ---------------------------------------------------------

export interface JudgeRequest {
    /** Which judgment: a silence classifier, the trouble check, the crisis
     *  card's second look, a command or the setup screen's. The questions are
     *  server-side (core judgeSpec). */
    classifier: JudgeId;
    /** One utterance. */
    text: string;
    /** `resume`: earlier utterances from the same hold, oldest first.
     *  `crisis-card`: the session's last lines, each led by who said it (core
     *  crisisCardContext). Ignored for every other id. The server clamps count
     *  and length (core clampEarlier). */
    earlier?: string[];
    /** `command` only: what was said right before `text`, for a request that
     *  points back at it. The server clips each side (core clampBefore). */
    before?: { facilitator?: string; meditator?: string };
    /** See CompleteRequest.sessionId. */
    sessionId?: string;
}

export interface JudgeResponse {
    /** P(yes), 0..1, per ask of the classifier (core JUDGE_SPECS[id].asks). The
     *  client applies the thresholds; a command's score under the server's own
     *  comes as 0. */
    answers: Record<string, number>;
    model: string;
    /** Server-to-TypeSafe round trip, so the A/B can split it from the client's. */
    latencyMs: number;
}

// ---- POST /cloud/v1/stt -----------------------------------------------------------
// Request body is raw mono PCM (Int16 with `format=i16`, else Float32), with the
// sample rate in the `sample_rate` query param (plus an optional `session_id`,
// see CompleteRequest.sessionId). The server computes duration from the byte
// length (authoritative: the client can't under-report to underpay), wraps it to
// WAV, and forwards to the configured Whisper backend (gpt-transcribe by
// default). An optional `x-stt-prior` header carries the turn's transcript up
// to where the clip begins, percent-encoded (encodeURIComponent), which that
// backend gets as its prompt (routes/stt.ts sttPrior).

/** Why a request for Parakeet was answered by, or also sent to,
 *  gpt-transcribe (providers/stt-hybrid.ts): a short clip sent there instead,
 *  a retry there after Parakeet failed, or a second request there after
 *  Parakeet's deadline. */
export type SttRoute = 'reroute' | 'fallback' | 'hedge';

export interface TranscribeResponse {
    text: string;
    /** Fractional credits this transcription cost (priced by audio seconds). */
    creditsCharged: number;
    creditsRemaining: number;
    /** The model that wrote `text`, which for a Parakeet request can be
     *  gpt-transcribe. Servers before it sent none. */
    model: string;
    /** Present when the request did not simply go to the model it asked for.
     *  After a hedge either model may have answered: `model` says which. */
    route?: SttRoute;
}

// ---- POST /cloud/v1/tts -----------------------------------------------------------

/** Longest text a single /cloud/v1/tts call will synthesize: the tightest
 *  upstream limit (Inworld refuses over 2000 characters; Google takes 5000
 *  input bytes). No facilitation sentence comes near it, so the cap turns a
 *  client bug into a clean 400 instead of a charge-shaped provider error. */
export const MAX_TTS_CHARS = 2000;

export interface SpeakRequest {
    text: string;
    /** A curated voice's name (CloudVoice.name) or one it had before; anything
     *  else, or none, speaks the server's default voice. */
    voice?: string;
    /** Speaking rate multiplier (1.0 = normal). */
    rate?: number;
    /** Opaque per-session grouping id (see CompleteRequest.sessionId). No PII or
     *  content. */
    sessionId?: string;
    /** Character offsets into `text` where a sentence after the first
     *  begins, ascending: a whole reply sent as one request
     *  (CloudVoice.wholeReply). The response then says in X-Mark-Times where
     *  each begins in the audio. */
    marks?: number[];
}

/** Audio is returned as the raw response body (audio/mpeg); cost is reported in
 *  headers (X-Credits-Charged / X-Credits-Remaining) so the body stays a clean
 *  audio stream the client can hand straight to an <audio> element. A request
 *  with `marks` gets X-Mark-Times too: for each mark, comma-separated, the
 *  second of the audio from which its sentence counts as heard
 *  (providers/mp3-marks.ts). Absent when they could not be found, for a voice
 *  other than Azure's, and from a server older than the field. */
export const MARK_TIMES_HEADER = 'X-Mark-Times';

/** GET /cloud/v1/voices, public. The curated hosted voices the server can speak
 *  (empty when TTS isn't configured). The client stores `name` and sends it back
 *  as the /cloud/v1/tts `voice`. */
export interface CloudVoice {
    name: string;
    /** Names this voice had before (CuratedVoice.formerly): a pick stored
     *  under one of them is this voice. */
    formerly?: string[];
    gender: 'female' | 'male' | 'androgynous';
    /** Quality/placement bucket (voice-catalog VoiceTier): 'premium' leads the
     *  picker, 'value' sits one rung below it. Not the price: see
     *  creditsPerHourTypical. */
    tier: 'premium' | 'value';
    /** One rung further down than `value`, which is what `tier` says beside
     *  it: a client older than this field lists a tier it doesn't know as
     *  the best. */
    good?: boolean;
    /** Estimated credits/hr at a typical talk profile, from the same pricing the
     *  meter bills with, so the picker can show a concrete "~N cr/hr". */
    creditsPerHourTypical: number;
    /** Speaks languages beyond English natively (CuratedVoice.multilingual);
     *  the picker dims voices without it in a non-English session. */
    multilingual?: boolean;
    /** Native-quality Chinese to a native ear (CuratedVoice.zhNative); zh
     *  sessions default to and surface these first. */
    zhNative?: boolean;
    /** The voice's pace is fixed server-side: styled voices always synthesize
     *  at rate 1 because a prosody tag would strip the style (routes/tts.ts
     *  effectiveRate). The client grays its speed control out. */
    fixedPace?: boolean;
    /** The voice the server speaks when a request names none
     *  (voice-catalog defaultVoice, given the providers with keys). The client
     *  needs it to know which voice's `promptNote` applies to a no-voice pick. */
    default?: boolean;
    /** A rule for the LLM about the text this voice will read
     *  (CuratedVoice.promptNote): appended to the system prompt while the
     *  voice is the effective one. */
    promptNote?: string;
    /** Send a whole reply as one /cloud/v1/tts request, with `marks`, rather
     *  than a sentence per request (CuratedVoice.wholeReply). Absent: a
     *  sentence per request, which is all an older server's voices get. */
    wholeReply?: boolean;
    /** An Easter-egg voice (CuratedVoice.novelty), listed only when the
     *  request asks with `?novelty=1`: the client sorts it last and never
     *  picks it for anyone. */
    novelty?: boolean;
}

// ---- GET /cloud/v1/config -----------------------------------------------------

/** Platforms a release can cut off below a version (min-client-version.ts).
 *  The hosted web app is always the last release, so it has none. */
export type MinVersionPlatform = 'desktop' | 'android' | 'ios';

/** Where a client runs, as it names itself on GET /cloud/v1/me. */
export type ClientPlatform = MinVersionPlatform | 'web';

/** POST /cloud/v1/ai-reports, public: a facilitator line flagged from a
 *  session (meditation-pal-3xit). 204 when kept. Carries no account or
 *  session id, and the server ignores a bearer token, so a report stays
 *  unlinked. */
export interface AiReportRequest {
    /** The line as shown. Required; the server keeps at most 2000 characters. */
    text: string;
    /** The session's LLM source as the app names it, and its model. */
    provider?: string;
    model?: string;
    /** Mode id, and the session language. */
    mode?: string;
    language?: string;
    /** The build, as on GET /cloud/v1/me; dropped unless both parse. */
    version?: string;
    platform?: ClientPlatform;
}

/** Public, read before sign-in. */
export interface ConfigResponse {
    googleClientId: string;
    appleClientId: string;
    googleDesktopClientId: string;
    /** The oldest version still served, per platform; '0.0.0' is no cutoff.
     *  Absent from servers older than the field, which clients read as none. */
    minClientVersion: Record<MinVersionPlatform, string>;
}

// ---- Auth & account ---------------------------------------------------------

/** POST /cloud/v1/auth/google: exchange a Google ID token for an aloud session. */
export interface GoogleAuthRequest {
    /** The ID token (JWT) from Google Sign-In on the client. */
    idToken: string;
}

/** POST /cloud/v1/auth/google/desktop: finish the desktop (Tauri) loopback PKCE
 *  flow. The app sends the code it caught on the loopback; the server holds the
 *  client secret and does the exchange, so no secret ships in the desktop
 *  binary. (meditation-pal-fae) */
export interface GoogleDesktopAuthRequest {
    /** Authorization code from the loopback redirect. */
    code: string;
    /** PKCE verifier paired with the challenge sent to the auth endpoint. */
    codeVerifier: string;
    /** The exact loopback redirect_uri used in the auth request (must match at
     *  the token endpoint). */
    redirectUri: string;
}

/** POST /cloud/v1/auth/apple: exchange a Sign in with Apple ID token. */
export interface AppleAuthRequest {
    /** The identity token (JWT) from Sign in with Apple on the client. */
    idToken: string;
}

/** POST /cloud/v1/auth/email/{signup,login}: local email/password sign-in. Email
 *  accounts get NO free credits until they connect Google/Apple
 *  (meditation-pal-116). */
export interface EmailAuthRequest {
    email: string;
    password: string;
    /** Signup only: the "email me occasional updates" checkbox. Opt-in, defaults
     *  false; ignored on login. */
    emailUpdates?: boolean;
}

/** POST /cloud/v1/auth/email/set-password: add or change the password on the
 *  already-signed-in account (bearer required). The email is the account's own,
 *  so only the password travels. */
export interface SetPasswordRequest {
    password: string;
}

export interface AuthResponse {
    /** Bearer token for subsequent requests (our own session JWT). */
    token: string;
    account: AccountView;
    /** True only on the request that created the account, so the client can show
     *  a "here are your free credits" welcome. */
    isNewAccount: boolean;
    /** Free credits this sign-in added, so the client can say thanks for them.
     *  Present only when it added some. */
    granted?: SignInGrants;
}

/** What a sign-in granted, by cause: `connect` for connecting Google/Apple
 *  (meditation-pal-116), `beta` for the store-beta bonus (meditation-pal-bb4k). */
export interface SignInGrants {
    connect: number;
    beta: number;
}

/** GET /cloud/v1/me: current account + balance. A client adds
 *  `?v=<version>&platform=<ClientPlatform>` to its first call of an app load,
 *  which the account keeps as the build it was last seen on. */
export interface AccountView {
    id: string;
    email: string;
    /** Whether a trusted provider marked the email verified. */
    emailVerified: boolean;
    creditsRemaining: number;
    /** Sign-in methods linked to this account, so the UI offers "connect
     *  Google/Apple to claim free credits" only when no trusted identity is
     *  linked yet (meditation-pal-116). Mirrors store.ts IdentityProvider. */
    providers: SignInProvider[];
    /** True when an active retreat pass (meditation-pal-414) covers this account:
     *  usage is free for the window. The UI drops the spend prompts and
     *  cloud-cost estimates these users shouldn't see. */
    retreatCovered: boolean;
    /** Opted in to occasional product-update emails. Never shared or sold;
     *  toggled via PATCH /cloud/v1/me. */
    emailUpdates: boolean;
}

/** PATCH /cloud/v1/me: update account preferences. */
export interface UpdateMeRequest {
    emailUpdates?: boolean;
}

/** Sign-in method linked to an account (mirrors store.ts IdentityProvider). */
export type SignInProvider = 'google' | 'apple' | 'email';

// ---- Billing ----------------------------------------------------------------

/** POST /cloud/v1/billing/checkout: start a credit purchase. Returns a URL the
 *  client opens (web: redirect; mobile: external link, per meditation-pal-czr). */
export interface CheckoutRequest {
    /** A preset pack id. Omit when buying a custom amount (see `credits`). */
    packId?: string;
    /** A custom credit quantity at the flat list rate, instead of a preset pack.
     *  Must be a whole number at or above the smallest preset. The server prices
     *  it; a client-sent price is never trusted. */
    credits?: number;
    channel: PurchaseChannel;
    /** ISO 3166-1 alpha-2; selects the commission rate (US vs EU differ). */
    jurisdiction?: string;
    /** App-relative path (must start with '/') to return to after checkout, e.g.
     *  '/app/' for the GitHub-Pages subpath build. The server appends
     *  `?purchase=success|cancel` and prefixes its own validated origin, so
     *  Stripe bounces the user back into the app instead of the marketing root.
     *  Ignored unless it's a clean relative path. */
    returnPath?: string;
    /** When set, this purchase is a GIFT to that email (meditation-pal-bd5): the
     *  payment clears immediately, but the clouds become a pending gift the
     *  recipient accepts on next sign-in (declined/unclaimed → held for the buyer
     *  to re-gift or claim). */
    giftToEmail?: string;
}

/** A pending gift addressed to the signed-in account (GET /cloud/v1/gifts). */
export interface GiftView {
    id: string;
    credits: number;
    /** Buyer's email, for "a gift from …". Omitted if unknown. */
    fromEmail?: string;
    createdAt: number;
}

/** A returned (bounced) gift the signed-in BUYER can re-gift or claim.
 *  GET /cloud/v1/gifts/returned; meditation-pal-bd5. */
export interface ReturnedGiftView {
    id: string;
    credits: number;
    /** Who it was last addressed to, for "your gift to … came back". */
    toEmail: string;
    createdAt: number;
}

/** Body for POST /cloud/v1/gifts/:id/regift: the new recipient. */
export interface RegiftRequest {
    email: string;
}

export interface CheckoutResponse {
    checkoutUrl: string;
}

/** A pack sold through a phone store (GET /cloud/v1/me/packs `store`). The
 *  price is the store's, read on the device. */
export interface StorePackView {
    productId: string;
    credits: number;
}

/** POST /cloud/v1/billing/apple/transactions: a StoreKit 2 transaction as the
 *  app got it (`VerificationResult.jwsRepresentation`), relayed for credit.
 *  The app finishes the transaction on 200 or 422 and keeps it otherwise. */
export interface AppleTransactionRequest {
    signedTransaction: string;
}

export interface StoreCreditResponse {
    /** credited: added now. duplicate: already credited before. refunded /
     *  revoked: the store took the money back first, nothing added. */
    status: 'credited' | 'duplicate' | 'refunded' | 'revoked';
    productId: string;
    credits: number;
    /** The caller's balance, present when the transaction was for the
     *  caller's own account. */
    creditsRemaining?: number;
}

// ---- Errors -----------------------------------------------------------------

export type ErrorCode =
    | 'unauthenticated'
    | 'forbidden'
    | 'email_unverified'
    | 'insufficient_credits'
    | 'quota_exceeded'
    | 'model_not_allowed'
    | 'provider_error'
    | 'provider_unavailable'
    | 'bad_request'
    | 'internal';

export interface ApiError {
    error: {
        code: ErrorCode;
        message: string;
    };
}

export function apiError(code: ErrorCode, message: string): ApiError {
    return { error: { code, message } };
}

/** HTTP status per error code: single source of truth so routes stay consistent.
 *  `as const` keeps the values literal so Hono accepts them as
 *  ContentfulStatusCode. */
export const ERROR_STATUS = {
    unauthenticated: 401,
    /** A valid credential that may not do this (the read-only admin token on
     *  any admin route not marked readable). */
    forbidden: 403,
    email_unverified: 403,
    insufficient_credits: 402,
    quota_exceeded: 429,
    model_not_allowed: 400,
    provider_error: 502,
    /** The upstream refused OUR account (key revoked, trial or quota ended):
     *  not transient, so clients say "unavailable", not "try again". */
    provider_unavailable: 503,
    bad_request: 400,
    internal: 500,
} as const satisfies Record<ErrorCode, number>;
