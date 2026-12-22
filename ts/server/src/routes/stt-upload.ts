/**
 * Reads an STT request's audio with the memory it can take bounded: per clip,
 * per account and across the server. app.ts's body limit skips this route,
 * because hono's bodyLimit buffers a body with no Content-Length before
 * sign-in; here nothing is read until requireAuth has passed.
 */

import type { Context, MiddlewareHandler } from 'hono';
import type { AuthVars } from '../auth/middleware.js';
import { apiError } from '../contract.js';
import { serverIncidents } from '../credits/incidents.js';
import { activeRetreatCoverage } from '../credits/retreat.js';
import type { Deps } from '../deps.js';
import { errorJson, sessionIdOf, tooManyRequests } from '../http.js';

/** Sample rates a client legitimately records at (mic captures + the common
 *  output rates). Billing divides by this value, so it's an allowlist, not a
 *  range check. */
const ALLOWED_SAMPLE_RATES = new Set([16_000, 24_000, 44_100, 48_000]);

/** What every client sends (whisper-pcm-stt.ts TARGET_SAMPLE_RATE). */
const CLIENT_SAMPLE_RATE = 16_000;

/** The longest clip taken: 180 s at the clients' rate. They cut an utterance at
 *  120 s (maxUtteranceMs), and one reopened near the cut re-sends the buffer
 *  with whatever was said meanwhile. Counted in samples, like the two below,
 *  because memory follows samples: about 20 bytes each at the peak, with the
 *  PCM, its Float32 copy, the WAV and the request body all alive at once. */
export const MAX_CLIP_SAMPLES = 180 * CLIENT_SAMPLE_RATE;

/** In flight at once for one account (a speculative pass and the final), and
 *  for all of them on the 512 MB machine. */
export const ACCOUNT_IN_FLIGHT_SAMPLES = 2 * MAX_CLIP_SAMPLES;
export const SERVER_IN_FLIGHT_SAMPLES = 4 * MAX_CLIP_SAMPLES;

/** deps.sttInFlight's key for every account together. */
export const ALL_ACCOUNTS = '*';

/** The longest an account with nothing to spend may send: a setup clip, the
 *  one kind it can have transcribed (routes/stt.ts SETUP_MAX_CLIP_SECONDS). */
export const UNFUNDED_MAX_SECONDS = 15;

export interface Clip {
    pcm: ArrayBuffer;
    /** Int16 from current clients, Float32 from old ones. */
    format: 'i16' | 'f32';
    sampleRate: number;
    seconds: number;
}

export type ClipVars = AuthVars & { clip: Clip };

/** Check, read and reserve the clip, and hold the reservation until the route
 *  has answered. Runs after requireAuth. */
export function receiveClip(deps: Deps): MiddlewareHandler<{ Variables: ClipVars }> {
    return async (c, next) => {
        const account = c.get('account');
        if (!deps.rateGuard.allow(account.id)) return tooManyRequests(c);

        // Billing divides by the sample rate, so it must be a real capture rate:
        // an attacker-supplied huge value would shrink the billed seconds of an
        // arbitrarily long clip toward zero.
        const sampleRate = Number(c.req.query('sample_rate') ?? CLIENT_SAMPLE_RATE);
        if (!ALLOWED_SAMPLE_RATES.has(sampleRate)) return errorJson(c, 'bad_request', 'invalid sample_rate');
        // Wire format: i16 (current clients), f32 default for old ones. It
        // keys the alignment check and billed duration, so unknown = 400.
        const format = c.req.query('format') ?? 'f32';
        if (format !== 'f32' && format !== 'i16') return errorJson(c, 'bad_request', 'unknown pcm format');
        const bytesPerSample = format === 'i16' ? 2 : 4;

        const funded =
            (await deps.ledger.balance(account.id)) > 0 ||
            (await activeRetreatCoverage(deps.store, account.id, Date.now() / 1000)) !== null;
        const maxSamples = funded ? MAX_CLIP_SAMPLES : UNFUNDED_MAX_SECONDS * sampleRate;

        const releases: Array<() => void> = [];
        const reserve = (samples: number): boolean => {
            for (const [key, ceiling] of [
                [account.id, ACCOUNT_IN_FLIGHT_SAMPLES],
                [ALL_ACCOUNTS, SERVER_IN_FLIGHT_SAMPLES],
            ] as const) {
                const release = deps.sttInFlight.tryAdd(key, samples, ceiling);
                if (!release) return false;
                releases.push(release);
            }
            return true;
        };
        try {
            const pcm = await readBody(c, maxSamples * bytesPerSample, (bytes) => reserve(bytes / bytesPerSample));
            if (pcm === 'too_large' && funded) return c.json(apiError('bad_request', 'request body too large'), 413);
            if (pcm === 'too_large') {
                const stt = deps.config.sttConfig;
                serverIncidents(deps.store, {
                    accountId: account.id,
                    provider: stt?.provider ?? 'none',
                    model: stt?.model ?? 'none',
                    sessionId: sessionIdOf(c.req.query('session_id')),
                })('insufficient_credits', `stt: over ${UNFUNDED_MAX_SECONDS}s, balance 0`);
                return errorJson(c, 'insufficient_credits', 'out of credits');
            }
            // 502, the one refusal a client's final pass is sent again on
            // (net-retry.ts NETWORK_RETRY_STATUS), so the words aren't lost.
            if (pcm === 'busy') return errorJson(c, 'provider_error', 'too much audio in flight');
            if (pcm.byteLength === 0 || pcm.byteLength % bytesPerSample !== 0) {
                return errorJson(c, 'bad_request', 'body must be non-empty PCM');
            }
            c.set('clip', { pcm, format, sampleRate, seconds: pcm.byteLength / bytesPerSample / sampleRate });
            await next();
        } finally {
            for (const release of releases) release();
        }
    };
}

/** The request body, or why it was given up on. Reserved as it arrives rather
 *  than by Content-Length, which a proxy may drop. */
async function readBody(
    c: Context<any>,
    maxBytes: number,
    reserve: (bytes: number) => boolean
): Promise<ArrayBuffer | 'too_large' | 'busy'> {
    if (Number(c.req.header('content-length')) > maxBytes) return 'too_large';
    const reader = c.req.raw.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (reader) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        // The rest is left unread for the server adapter to drain: cancelling
        // here resets the connection before the client has its answer.
        if (size > maxBytes) return 'too_large';
        if (!reserve(value.byteLength)) return 'busy';
        chunks.push(value);
    }
    const pcm = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        pcm.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return pcm.buffer;
}
