/**
 * POST /cloud/v1/tts, metered text-to-speech. Takes JSON
 * { text, voice?, rate? }, synthesizes via the resolved voice's provider
 * (Google, Azure, or Inworld), debits fractional credits by billed character
 * count, returns MP3 bytes (audio/mpeg). Cost is reported in X-Credits-Charged /
 * X-Credits-Remaining so the body stays a clean audio stream the client hands
 * straight to an <audio> element.
 *
 * POST (not GET) keeps the meditation text out of URL query strings, which
 * intermediaries/access logs could capture; the body is never logged
 * (logger.ts privacy invariant).
 */

import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Hono } from 'hono';
import { MARK_TIMES_HEADER, MAX_TTS_CHARS, type SpeakRequest } from '../contract.js';
import type { Deps } from '../deps.js';
import type { Config } from '../config.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import { priceTtsChars } from '../pricing/meter.js';
import { serverIncidents, throttledIncidents } from '../credits/incidents.js';
import { chargeUpfront, gateUpfront } from './upfront-charge.js';
import {
    azureBilledChars,
    isProviderAccountFailure,
    synthesizeWithAzure,
    synthesizeWithGoogle,
    synthesizeWithInworld,
} from '../providers/tts.js';
import { withLeadSilence } from '../providers/mp3-lead-silence.js';
import { withGain } from '../providers/mp3-gain.js';
import { trimLead, type LeadExpect } from '../providers/mp3-lead-trim.js';
import { sentenceMarkTimes } from '../providers/mp3-marks.js';
import {
    CURATED_VOICES,
    curatedVoice,
    resolveVoice,
    type CuratedVoice,
    type ResolvedVoice,
    type TtsProvider,
} from '../providers/voice-catalog.js';
import {
    PREVIEW_CLIPS_DIR,
    STORED_PREVIEW_RATE,
    previewClipFile,
    previewPhrase,
    type PreviewLang,
} from '../providers/preview-clips.js';
import { CANNED_MESSAGES, type CannedReason } from '../admin/runtime-config.js';
import { log } from '../logger.js';
import { errorJson, sessionIdOf, tooManyRequests } from '../http.js';
import type { Context } from 'hono';

/** MP3 bytes for `text`. `extraBilled` hears the billed characters of any
 *  provider call beyond the one billedCharsFor priced (a led take rolled
 *  again, or the text said without its lead), so a metered caller can bill
 *  what the provider bills. */
type SynthFn = (text: string, rate: number, extraBilled?: (chars: number) => void) => Promise<Uint8Array>;

/** The lead a voice speaks ahead of `text` (CuratedVoice.lead), or null.
 *  Only before a consonant-initial opening: a vowel-initial one was never
 *  lost (0 of 48 on Harper, 2026-11-16), and the lead adds to the wait.
 *  "One" and "once" open on a consonant sound. Text that does not open on a
 *  Latin letter or a digit (Chinese) gets none. */
export function leadFor(resolved: ResolvedVoice, text: string): string | null {
    if (!resolved.lead || resolved.provider !== 'azure') return null;
    const opening = /^[^\p{L}\p{N}]*([\p{L}\p{N}]+)/u.exec(text)?.[1];
    if (!opening || !/^[A-Za-z0-9]/.test(opening)) return null;
    if (/^[aeio]/i.test(opening) && !/^(one|once)$/i.test(opening)) return null;
    return resolved.lead;
}

/** Below this length an input is short (the client's MIN_TTS_SENTENCE_CHARS,
 *  ui/src/streaming-tts.ts): softvoice voices such an input, the lead
 *  included, twice now and then (meditation-pal-1c9h). */
const SHORT_INPUT_CHARS = 24;

/** A phrase of at most this many letters and digits can be said in under
 *  LEAD_TRIM.maxLeadS, and so comes back as a short burst of its own: behind
 *  the lead, Harper said "Take your time." in 0.82-0.98s and "That makes
 *  sense." in 0.72-1.06s, and her fastest speech runs about 50ms a letter
 *  (2026-11-19). */
const SHORT_PHRASE_CHARS = 20;

/** What the speech behind the lead should look like for `text` (LeadExpect):
 *  one burst for a short input, otherwise one short opening burst for each
 *  short phrase (SHORT_PHRASE_CHARS, up to a mark) it opens with, short of
 *  its last, and the letters of its first phrase. */
export function leadExpect(text: string): LeadExpect {
    if (text.length < SHORT_INPUT_CHARS) return 'one-burst';
    const phrases = text.trim().split(/(?<=[,.;:!?\u2026\u2013\u2014])\s+/);
    const letters = (phrase: string) => phrase.match(/[\p{L}\p{N}]/gu)?.length ?? 0;
    let shortOpenings = 0;
    while (shortOpenings < phrases.length - 1 && letters(phrases[shortOpenings]!) <= SHORT_PHRASE_CHARS) shortOpenings++;
    return { shortOpenings, openingLetters: letters(phrases[0]!) };
}

/** The rate actually synthesized: the caller's request scaled by the curated
 *  voice's pace normalization, so the speed slider means about the same
 *  words-per-minute on every voice (CuratedVoice.paceBias).
 *
 *  EXCEPT a styled voice, which is always rate 1: on MAI-Voice-2 ANY
 *  <prosody> tag silently reverts the mstts express-as style to the standard
 *  voice (either nesting order, even rate 1.05 - measured 2026-08-31, bead
 *  p23f), so a styled voice with a rate is a contradiction - the style IS the
 *  pacing, and its natural pace (~1.5x slower) is the sound these voices were
 *  curated for. The speed slider therefore no-ops on styled voices. */
function effectiveRate(resolved: ResolvedVoice, rate: number): number {
    if (ignoresRate(resolved)) return 1;
    return rate * (resolved.paceBias ?? 1);
}

/** A voice synthesized at rate 1 whatever is asked (effectiveRate). */
function ignoresRate(voice: Pick<ResolvedVoice, 'style'>): boolean {
    return Boolean(voice.style);
}

/** Providers with a key configured here, so a no-voice request's default can
 *  fall through to one that will actually synthesize (defaultVoice's chain). */
function availableProviders(deps: Deps): ReadonlySet<TtsProvider> {
    const s = new Set<TtsProvider>();
    if (deps.config.googleTtsApiKey) s.add('google');
    if (deps.config.azureSpeechKey) s.add('azure');
    if (deps.config.inworldApiKey) s.add('inworld');
    return s;
}

type TtsKeys = Pick<Config, 'googleTtsApiKey' | 'azureSpeechKey' | 'azureSpeechRegion' | 'inworldApiKey'>;

/** A bound synth call for a resolved voice, or null when that voice's provider
 *  has no key configured (callers map null to provider_error). One dispatch
 *  for all three routes below: any curated voice works once its provider key
 *  is present. Exported for scripts/preview-voices.ts, whose "as shipped"
 *  clips have to be exactly what a session hears. */
export function synthFor(config: TtsKeys, resolved: ResolvedVoice): SynthFn | null {
    const level = (mp3: Uint8Array) => (resolved.gainDb ? withGain(mp3, resolved.gainDb) : mp3);
    if (resolved.provider === 'azure') {
        const key = config.azureSpeechKey;
        if (!key) return null;
        const azure = (text: string, rate: number) =>
            synthesizeWithAzure(text, resolved.voiceId, effectiveRate(resolved, rate), key, config.azureSpeechRegion, resolved.style);
        return async (text, rate, extraBilled) => {
            const lead = leadFor(resolved, text);
            if (lead) {
                const led = `${lead} ${text}`;
                // A take that doesn't look as expected is rolled again once.
                const expect = leadExpect(text);
                for (let attempt = 0; attempt < 2; attempt++) {
                    if (attempt) extraBilled?.(azureBilledChars(led, effectiveRate(resolved, rate), resolved.style));
                    // A trimmed clip starts in the voice's own silence, long
                    // enough to stand in for the lead-silence pad (LEAD_TRIM.keepS).
                    const trimmed = trimLead(await azure(led, rate), expect);
                    if (trimmed) return level(trimmed);
                }
                // Two takes without a clean cut: speak the text without the
                // lead. It may lose its opening word, but the lead is never
                // heard, which is the worse fault (the dev's call, 2026-11-16).
                log.info('tts lead not trimmed, synthesizing without it', { voice: resolved.voiceId });
                extraBilled?.(azureBilledChars(text, effectiveRate(resolved, rate), resolved.style));
            }
            return level(withLeadSilence(await azure(text, rate)));
        };
    }
    if (resolved.provider === 'inworld') {
        const key = config.inworldApiKey;
        return key
            ? (text, rate) =>
                  synthesizeWithInworld(text, resolved.voiceId, effectiveRate(resolved, rate), key)
                      .then(withLeadSilence)
                      .then(level)
            : null;
    }
    const key = config.googleTtsApiKey;
    return key
        ? (text, rate) =>
              synthesizeWithGoogle(text, resolved.voiceId, effectiveRate(resolved, rate), key, resolved.pitch).then(level)
        : null;
}

/** Characters the provider will actually bill for this synthesis. Google and
 *  Inworld bill the plain text; Azure bills the SSML body we send (markup +
 *  expanded escapes) and counts each CJK character twice, so its count runs
 *  higher than text.length. The meter, the up-front balance gate, and the
 *  usage record all take THIS number - billing text.length would under-charge
 *  every Azure synthesis (roughly 2x on Chinese text). */
export function billedCharsFor(resolved: ResolvedVoice, text: string, rate: number): number {
    // Same effective rate as synthFor, or the billed SSML disagrees with the
    // SSML actually sent (a pace-biased voice carries a prosody wrapper even
    // at slider-neutral rate 1).
    if (resolved.provider !== 'azure') return text.length;
    const lead = leadFor(resolved, text);
    return azureBilledChars(lead ? `${lead} ${text}` : text, effectiveRate(resolved, rate), resolved.style);
}

/** Most marks one request may ask about: a reply of this many sentences is
 *  far past any the facilitator writes. */
const MAX_MARKS = 64;

/** Where each of a whole reply's sentences begins in `audio`
 *  (SpeakRequest.marks, X-Mark-Times), or null when the request asked about
 *  none, asked badly, or they can't be found. The marks count from the text
 *  as sent, `trimmed` characters ahead of the text synthesized. Azure only:
 *  the finder reads level off the frames' gain, measured on Azure's stream. */
export function markTimesFor(
    resolved: ResolvedVoice,
    audio: Uint8Array,
    text: string,
    marks: unknown,
    trimmed = 0
): number[] | null {
    if (resolved.provider !== 'azure' || !Array.isArray(marks) || !marks.length || marks.length > MAX_MARKS) return null;
    if (!marks.every((m): m is number => typeof m === 'number')) return null;
    return sentenceMarkTimes(audio, text, marks.map((m) => m - trimmed), resolved.gainDb);
}

/** Synthesized canned-apology audio, keyed `${reason}:${provider}:${voiceId}`.
 *  The texts are fixed and server-owned, so each (reason, voice) pair is
 *  synthesized once per process and served free thereafter: no per-user
 *  provider cost. Re-warmed lazily after a restart. */
const CANNED_AUDIO = new Map<string, Uint8Array>();

/** Synthesized voice-preview audio, keyed `${provider}:${voiceId}:${style}:${rate}:${lang}`.
 *  Same rationale as CANNED_AUDIO: the phrase is fixed (PREVIEW_PHRASE), the
 *  voice must be curated and the rate is quantized (previewRate), so each is
 *  synthesized at most once per process and then served free to anyone: a
 *  handful of short clips per voice per deploy. */
const PREVIEW_AUDIO = new Map<string, Uint8Array>();

/** Stored preview takes read so far, by path: the bytes, or null for one
 *  missing or not an MP3, which the route then synthesizes live. Read once
 *  per process, like PREVIEW_AUDIO. */
const STORED_PREVIEWS = new Map<string, Promise<Uint8Array | null>>();

const looksLikeMp3 = (b: Uint8Array) =>
    b.length > 4 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0));

/** The stored take for this preview (providers/preview-clips.ts), or null
 *  when there is none: not a house voice, a language or speed step it has no
 *  take for, or a file missing or unreadable. A voice that ignores the rate
 *  plays its take at every speed, the same request as a live one. Never
 *  throws. */
export function storedPreview(
    dir: string,
    voice: CuratedVoice,
    lang: PreviewLang,
    rate: number
): Promise<Uint8Array | null> {
    const file = rate === STORED_PREVIEW_RATE || ignoresRate(voice) ? previewClipFile(voice, lang) : null;
    if (!file) return Promise.resolve(null);
    const path = resolve(dir, file);
    let read = STORED_PREVIEWS.get(path);
    if (!read) {
        read = readFile(path).then(
            (buf) => {
                if (looksLikeMp3(buf)) return new Uint8Array(buf);
                log.warn('stored voice preview is not an MP3, synthesizing live', { file });
                return null;
            },
            (err: unknown) => {
                log.warn('stored voice preview unreadable, synthesizing live', { file, err: String(err) });
                return null;
            }
        );
        STORED_PREVIEWS.set(path, read);
    }
    return read;
}

/** The cached clip for `key`, synthesized on first use. Throws what the
 *  synthesis threw. */
async function cachedClip(
    cache: Map<string, Uint8Array>,
    key: string,
    synthesize: () => Promise<Uint8Array>
): Promise<Uint8Array> {
    let audio = cache.get(key);
    if (!audio) {
        audio = await synthesize();
        cache.set(key, audio);
    }
    return audio;
}

/** A failed synthesis as the client's error: provider_unavailable (503) when
 *  the provider refused our account, so the app says the voice is
 *  unavailable instead of "try again"; provider_error (502) otherwise. */
function synthFailure(c: Context<any>, err: unknown) {
    return isProviderAccountFailure(err)
        ? errorJson(c, 'provider_unavailable', 'this voice is unavailable right now')
        : errorJson(c, 'provider_error', 'TTS upstream error');
}

/** The preview's speed step, so the free endpoint can honor the speed slider
 *  (a session at 0.8 should audition at 0.8: Google paces slow speech
 *  differently, it doesn't stretch it) without letting a caller mint unbounded
 *  distinct free syntheses. Takes the client's WPM (>5, ≈160 neutral, the same
 *  convention as the app backend's GET preview) or a multiplier, clamps to
 *  the providers' floor and the slider's top (240 wpm, voice-picker.ts) and
 *  snaps to PREVIEW_RATE_STEP: at most 17 clips per voice. Absent or
 *  unparseable means neutral.
 *
 *  The step is the speed slider's own (10 wpm), so every stop auditions at
 *  the speed a session will use. A quarter was too coarse: it rounded the
 *  default 140 wpm (0.875) up to 1, and the picker played every voice an
 *  eighth faster than the session that followed. */
const PREVIEW_RATE_STEP = 10 / 160;
export function previewRate(raw: string | undefined): number {
    const n = Number(raw);
    if (!raw || !Number.isFinite(n) || n <= 0) return 1;
    const multiplier = n > 5 ? n / 160 : n;
    const clamped = Math.min(1.5, Math.max(0.5, multiplier));
    return Math.round(clamped / PREVIEW_RATE_STEP) * PREVIEW_RATE_STEP;
}

export function ttsRoutes(deps: Deps): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();
    // The free clip routes (preview is public, canned has no meter) fail for
    // everyone at once when a provider goes down, so their rows are throttled.
    const noteClipFailure = throttledIncidents(deps.store);

    // Voice the fixed out-of-credits / paused apology. UNMETERED with NO balance
    // gate by design: the point is to speak gracefully to an account that has
    // run out (the metered POST / below would 402). Safe to give away because
    // the text is one of a few server-owned constants, so a caller can't turn
    // this into free synthesis of arbitrary input.
    app.post('/canned', requireAuth(deps), async (c) => {
        const account = c.get('account');
        if (!deps.rateGuard.allow(account.id)) return tooManyRequests(c);

        const body = (await c.req.json().catch(() => ({}))) as { reason?: string; voice?: string };
        const reason = body.reason as CannedReason;
        const message = Object.hasOwn(CANNED_MESSAGES, reason) ? CANNED_MESSAGES[reason] : undefined;
        if (!message) return errorJson(c, 'bad_request', 'unknown canned reason');
        // Curated voices only, anything else the default: the clip is free and
        // kept for the life of the process, so a raw provider id here would buy
        // one free synthesis and one cache entry per voice the provider has.
        const resolved = resolveVoice(curatedVoice(body.voice)?.name, availableProviders(deps));
        const synth = synthFor(deps.config, resolved);
        if (!synth) return errorJson(c, 'provider_error', 'TTS is not configured on this server');
        const cacheKey = `${reason}:${resolved.provider}:${resolved.voiceId}`;
        let audio: Uint8Array;
        try {
            audio = await cachedClip(CANNED_AUDIO, cacheKey, () => synth(message, 1));
        } catch (err) {
            log.error('canned tts synth failed', { err: String(err) });
            noteClipFailure({
                accountId: account.id,
                kind: 'tts_error',
                source: 'server',
                provider: resolved.provider,
                model: resolved.voiceId,
                detail: `canned ${reason}: ${String(err)}`,
            });
            return synthFailure(c, err);
        }
        c.header('content-type', 'audio/mpeg');
        return c.body(audio.buffer as ArrayBuffer);
    });

    // Public, UNAUTHENTICATED, UNMETERED preview of a curated voice. No sign-in
    // and no balance gate by design: the spoken text is the server-owned
    // PREVIEW_PHRASE and the voice must be curated, so a caller can't turn this
    // into free synthesis of arbitrary input, and `rate` is snapped to a few
    // steps (previewRate). A house voice at the default speed plays its stored
    // take (storedPreview); anything else is synthesized and cached in
    // PREVIEW_AUDIO, so signed-out visitors audition voices for a few short
    // clips per deploy. Real metered synthesis stays on the authed POST /
    // below. GET so the result is cacheable downstream.
    app.get('/preview', async (c) => {
        const curated = CURATED_VOICES.find((v) => v.name === (c.req.query('voice') ?? ''));
        if (!curated) return errorJson(c, 'bad_request', 'unknown preview voice');
        // resolveVoice(name), not a hand-built ResolvedVoice: a curated voice
        // can carry a style, and a preview without it isn't the voice.
        const resolved = resolveVoice(curated.name);
        const synth = synthFor(deps.config, resolved);
        if (!synth) return errorJson(c, 'provider_error', 'TTS is not configured on this server');

        const rate = previewRate(c.req.query('rate'));
        // Chinese only from a voice flagged as able to speak it: the rest
        // glitch on it (voice-catalog `multilingual`), and English is what
        // they'd be picked for anyway.
        const lang: PreviewLang = c.req.query('lang') === 'zh' && curated.multilingual === true ? 'zh' : 'en';
        const audioResponse = (audio: Uint8Array, take: 'stored' | 'live') => {
            c.header('content-type', 'audio/mpeg');
            // Short-lived: the phrase is fixed but a voice's server-side treatment
            // (style, pace) can change under the same URL, and a day-long max-age
            // held pre-fix clips in webview caches long past a deploy. PREVIEW_AUDIO
            // absorbs the refetches; the client also versions the URL (cloud-tts
            // PREVIEW_CACHE_REV) to evict entries cached under the old policy.
            c.header('cache-control', 'public, max-age=300');
            c.header('x-preview-take', take);
            return c.body(audio.buffer as ArrayBuffer);
        };

        const stored = await storedPreview(deps.previewClipsDir ?? PREVIEW_CLIPS_DIR, curated, lang, rate);
        if (stored) return audioResponse(stored, 'stored');

        const cacheKey = `${resolved.provider}:${resolved.voiceId}:${resolved.style ?? ''}:${rate}:${lang}`;
        let audio: Uint8Array;
        try {
            audio = await cachedClip(PREVIEW_AUDIO, cacheKey, () => synth(previewPhrase(lang), rate));
        } catch (err) {
            log.error('preview tts synth failed', { err: String(err) });
            // No account: the route is public.
            noteClipFailure({
                accountId: '',
                kind: 'tts_error',
                source: 'server',
                provider: resolved.provider,
                model: resolved.voiceId,
                detail: `preview: ${String(err)}`,
            });
            return synthFailure(c, err);
        }
        return audioResponse(audio, 'live');
    });

    app.post('/', requireAuth(deps), async (c) => {
        const account = c.get('account');

        if (!deps.rateGuard.allow(account.id)) return tooManyRequests(c);

        const body = (await c.req.json().catch(() => ({}))) as Partial<SpeakRequest>;
        const raw = typeof body.text === 'string' ? body.text : '';
        const text = raw.trim();
        if (!text) return errorJson(c, 'bad_request', 'text required');
        // Refuse before pricing/synthesis: a facilitation turn is never this
        // long, so anything over the cap is a client bug, and the balance gate
        // below would happily spend on it.
        if (text.length > MAX_TTS_CHARS) {
            return errorJson(c, 'bad_request', `text too long (${text.length} chars; max ${MAX_TTS_CHARS})`);
        }

        // Resolve once and reuse for synthesis, pricing (the rate is
        // provider/tier-specific), and telemetry, so the charge matches the
        // voice actually synthesized. Null synth = the resolved provider has no
        // key configured here.
        const resolved = resolveVoice(body.voice, availableProviders(deps));
        const synth = synthFor(deps.config, resolved);
        if (!synth) return errorJson(c, 'provider_error', 'TTS is not configured on this server');

        const rate = body.rate ?? 1;
        const billedChars = billedCharsFor(resolved, text, rate);
        const cost = priceTtsChars(billedChars, { provider: resolved.provider, voiceId: resolved.voiceId });
        const sessionId = sessionIdOf(body.sessionId);
        const incident = serverIncidents(deps.store, {
            accountId: account.id,
            provider: resolved.provider,
            model: resolved.voiceId,
            sessionId,
        });
        const gate = await gateUpfront(deps, account.id, cost);
        if (!gate.fits) {
            incident(
                'insufficient_credits',
                `tts: ${billedChars}c needs ${cost.credits.toFixed(2)} > balance ${gate.balance.toFixed(2)}`
            );
            return errorJson(c, 'insufficient_credits', 'out of credits');
        }

        let audio: Uint8Array;
        let extraChars = 0;
        try {
            audio = await synth(text, rate, (chars) => {
                extraChars += chars;
            });
        } catch (err) {
            gate.release();
            log.error('tts forward failed', { err: String(err) });
            incident('tts_error', `${billedChars}c: ${String(err)}`);
            return synthFailure(c, err);
        }
        const billed = billedChars + extraChars;
        const finalCost = extraChars
            ? priceTtsChars(billed, { provider: resolved.provider, voiceId: resolved.voiceId })
            : cost;

        const charged = await chargeUpfront(deps, gate, finalCost, `tts:${resolved.provider}:${billed}c`, {
            accountId: account.id,
            sessionId,
            kind: 'tts',
            provider: resolved.provider,
            model: resolved.voiceId,
            // Billed chars, not text.length, so reconciliation against the
            // provider invoice lines up (they differ on Azure).
            chars: billed,
        });

        c.header('content-type', 'audio/mpeg');
        c.header('X-Credits-Charged', String(charged.creditsCharged));
        c.header('X-Credits-Remaining', String(charged.creditsRemaining));
        const times = markTimesFor(resolved, audio, text, body.marks, raw.length - raw.trimStart().length);
        if (times) c.header(MARK_TIMES_HEADER, times.join(','));
        return c.body(audio.buffer as ArrayBuffer);
    });

    return app;
}
