/**
 * Hosted-server LLM provider - the web tier's LLM source unless BYOK is opted
 * into. POSTs to the aloud cloud's metered proxy (/cloud/v1/llm/complete) with
 * a bearer session token (cloud-auth.ts); the server holds the real provider
 * keys, forwards the turn, meters it, and returns text plus credits
 * charged/remaining, so the browser never sees a key. Contrast
 * claude-proxy-http.ts, which targets the desktop backend's `claude` CLI
 * subprocess.
 *
 * Implements complete() and completeStream() so it slots into the same
 * streaming-TTS pipeline as the BYOK providers. Tickets: meditation-pal-vd3
 * (server), -8sj (metering), -rfb (auth).
 */

import type {
    CompletionOptions,
    CompletionResult,
    LLMProvider,
    Message,
    StreamChunk,
} from '../../../src/llm/index.js';
import { clearCloudToken, getCloudToken } from '../cloud-auth.js';
import { cloudContentToken, requireCloudConsent } from '../cloud-consent.js';
import { cloudUrl } from '../cloud-base.js';
import { setKnownBalance } from '../cloud-balance.js';
import { getCloudSessionId } from '../cloud-session.js';
import { withTimeout } from '../net-timeout.js';
import { isNetworkFailure, sendWithNetworkRetry } from '../net-retry.js';

/** Providers the server is willing to forward to (mirrors contract.ts ProviderId). */
export type CloudProviderId = 'anthropic' | 'groq' | 'openrouter' | 'google';

const ENDPOINT = '/llm/complete';
const KEEPALIVE_ENDPOINT = '/llm/keepalive';
const DEFAULT_MAX_TOKENS = 512;

// Stall guard: the proxy going quiet this long (no response, or no further SSE
// bytes mid-stream) means the turn is dead - reject so the session recovers
// instead of hanging on "Thinking…". Generous; even Opus warming up its first
// token speaks far sooner.
const CLOUD_STALL_MS = 60_000;
/** stt-errors isConnectionFailure matches this wording. */
const NO_ANSWER = 'aloud cloud did not respond in time.';
// How long a dropped connection is re-sent before the turn fails (net-retry.ts).
// As long as speech gets (whisper-pcm-stt CLOUD_FINAL_RETRY_BUDGET_MS): 15s ran
// out on a phone taken off the network and put back by hand, where the web
// view never reads as offline, so attempts back off to one every 4s and a
// request only gets through about 2s after the network returns. The status
// line says it is trying again (onCloudLlmRetry).
const CLOUD_RETRY_BUDGET_MS = 30_000;

/** Called each time a request is re-sent through a dropped connection, so the
 *  session can say so: the dots alone read as nothing happening. */
const retryListeners = new Set<() => void>();
export function onCloudLlmRetry(listener: () => void): () => void {
    retryListeners.add(listener);
    return () => void retryListeners.delete(listener);
}
function noteRetry(): void {
    for (const listener of retryListeners) listener();
}

export interface CloudLlmProviderOptions {
    provider: CloudProviderId;
    model: string;
    maxTokens?: number;
    /** Tags the server's usage record, so the cost report can tell background
     *  calls from facilitator turns. Default 'facilitation'. */
    purpose?: 'facilitation' | 'utility';
    fetchImpl?: typeof fetch;
}

// ---- wire types (hand-mirrored from ts/server/src/contract.ts) -------------

interface CompleteResponseBody {
    text: string;
    finishReason: string | null;
    creditsCharged: number;
    creditsRemaining: number;
}

interface CompleteChunkBody {
    text: string;
    done: boolean;
    result?: CompleteResponseBody;
}

interface ApiErrorBody {
    error?: { code?: string; message?: string };
}

interface KeepAliveResponseBody {
    kept: boolean;
    creditsCharged: number;
    creditsRemaining?: number;
}

export class CloudLlmProvider implements LLMProvider {
    readonly model: string;
    private readonly provider: CloudProviderId;
    private readonly maxTokens: number;
    private readonly purpose: 'facilitation' | 'utility';
    private readonly fetchImpl: typeof fetch;
    /** Set only for an Anthropic model: no other hosted provider's cache is
     *  one a read keeps alive, so a session never arms the keep-alive for
     *  them (LLMProvider.keepAlive). */
    readonly keepAlive?: (messages: Message[], options?: CompletionOptions) => Promise<CompletionResult>;

    constructor(options: CloudLlmProviderOptions) {
        this.provider = options.provider;
        this.model = options.model;
        this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
        this.purpose = options.purpose ?? 'facilitation';
        this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
        if (options.provider === 'anthropic') {
            this.keepAlive = (messages, opts = {}) => this.ping(messages, opts);
        }
    }

    /**
     * POST /cloud/v1/llm/keepalive with the cached session token. Never signs
     * in, retries or re-sends: any failure, or the server answering that it
     * kept nothing, throws, and the session's keep-alive stops quietly. An
     * older server 404s here, which ends it the same way.
     */
    private async ping(messages: Message[], options: CompletionOptions): Promise<CompletionResult> {
        await requireCloudConsent();
        const token = await getCloudToken();
        if (!token) throw new Error('aloud cloud keep-alive: not signed in');
        const sessionId = getCloudSessionId();
        // The deadline covers the body too, and aborting lets the socket go.
        const ac = new AbortController();
        return withTimeout(
            (async (): Promise<CompletionResult> => {
                const res = await this.fetchImpl(cloudUrl(KEEPALIVE_ENDPOINT), {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
                    body: JSON.stringify({
                        provider: this.provider,
                        model: this.model,
                        messages: messages.map((m) => ({ role: m.role, content: m.content })),
                        ...(options.system ? { system: options.system } : {}),
                        ...(sessionId ? { sessionId } : {}),
                    }),
                    signal: ac.signal,
                });
                if (!res.ok) return this.throwFromError(res);
                const data = (await res.json()) as KeepAliveResponseBody;
                if (typeof data.creditsRemaining === 'number') setKnownBalance(data.creditsRemaining);
                if (!data.kept) throw new Error('aloud cloud keep-alive: nothing kept');
                return { text: '', finishReason: 'max_tokens', tokensUsed: null };
            })(),
            CLOUD_STALL_MS,
            NO_ANSWER,
            () => ac.abort()
        );
    }

    private body(messages: Message[], options: CompletionOptions, stream: boolean): string {
        const sessionId = getCloudSessionId();
        return JSON.stringify({
            provider: this.provider,
            model: this.model,
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
            maxTokens: options.maxTokens ?? this.maxTokens,
            ...(options.system ? { system: options.system } : {}),
            stream,
            purpose: this.purpose,
            // Group with the rest of the session for the cost report.
            ...(sessionId ? { sessionId } : {}),
        });
    }

    /** POST with bearer auth; on a 401 the cached token is stale - clear it,
     *  re-sign-in, and retry once before giving up. A dropped connection is
     *  re-sent for a while (net-retry.ts), until the response arrives; a
     *  stream that dies after that is completeStream's to ask again. */
    private async post(
        messages: Message[],
        options: CompletionOptions,
        stream: boolean,
        signal?: AbortSignal
    ): Promise<Response> {
        const send = async (token: string): Promise<Response> =>
            this.fetchImpl(cloudUrl(ENDPOINT), {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    authorization: `Bearer ${token}`,
                    ...(stream ? { accept: 'text/event-stream' } : {}),
                },
                body: this.body(messages, options, stream),
                signal: signal ?? null,
            });

        return sendWithNetworkRetry(
            async () => {
                let res = await send(await cloudContentToken());
                if (res.status === 401) {
                    await clearCloudToken();
                    res = await send(await cloudContentToken());
                }
                return res;
            },
            {
                budgetMs: CLOUD_RETRY_BUDGET_MS,
                ...(signal ? { signal } : {}),
                onRetry: (n, why) => {
                    console.warn(`[cloud-llm] retry ${n} after ${why}`);
                    noteRetry();
                },
            }
        );
    }

    private async throwFromError(res: Response): Promise<never> {
        let message = `aloud cloud returned ${res.status}`;
        try {
            const data = (await res.json()) as ApiErrorBody;
            if (data.error?.message) message = data.error.message;
        } catch {
            /* non-JSON body - keep the status message */
        }
        throw new Error(message);
    }

    async complete(messages: Message[], options: CompletionOptions = {}): Promise<CompletionResult> {
        // One deadline over the whole call: a reply's headers can arrive and
        // its body never. At the deadline the fetch is aborted, which lets the
        // stalled socket go; the caller's signal aborts it the same way.
        const ac = new AbortController();
        const callerSignal = options.signal;
        const onCallerAbort = (): void => ac.abort(callerSignal?.reason);
        if (callerSignal?.aborted) onCallerAbort();
        else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
        try {
            return await withTimeout(
                (async (): Promise<CompletionResult> => {
                    const res = await this.post(messages, options, false, ac.signal);
                    if (!res.ok) return this.throwFromError(res);
                    const data = (await res.json()) as CompleteResponseBody;
                    // The server returns the authoritative post-turn balance every call;
                    // publish it so balance surfaces stay live without a /me round-trip
                    // (meditation-pal-14s).
                    if (typeof data.creditsRemaining === 'number') setKnownBalance(data.creditsRemaining);
                    return {
                        text: data.text ?? '',
                        finishReason: data.finishReason ?? null,
                        // Token usage stays server-side (private); credits are the user-facing unit.
                        tokensUsed: null,
                    };
                })(),
                CLOUD_STALL_MS,
                NO_ANSWER,
                () => ac.abort()
            );
        } finally {
            callerSignal?.removeEventListener('abort', onCallerAbort);
        }
    }

    async *completeStream(
        messages: Message[],
        options: CompletionOptions = {}
    ): AsyncIterable<StreamChunk> {
        const ac = new AbortController();
        let stallTimer: ReturnType<typeof setTimeout> | undefined;
        // Re-armed before each await, so a turn that keeps streaming stays alive
        // indefinitely and only a gap longer than CLOUD_STALL_MS aborts.
        const armStall = (): void => {
            clearTimeout(stallTimer);
            stallTimer = setTimeout(
                () => ac.abort(new Error('aloud cloud stopped responding.')),
                CLOUD_STALL_MS
            );
        };

        // The caller's signal (a newer turn superseding this one) ends it too,
        // a network retry's wait included.
        const callerSignal = options.signal;
        const onCallerAbort = (): void => ac.abort(callerSignal?.reason);
        if (callerSignal?.aborted) onCallerAbort();
        else callerSignal?.addEventListener('abort', onCallerAbort, { once: true });

        try {
            // The server answers a stream at once and the model's first words
            // follow seconds later, so a connection that drops while the dots
            // show kills the stream after post() has stopped re-sending. With
            // nothing heard yet the turn is asked again, once; post() waits out
            // the dead patch. Past the first words it never is: that would say
            // the start of a reply twice.
            for (let replayed = false; ; replayed = true) {
                let arrived = false;
                let spoke = false;
                try {
                    armStall();
                    // withTimeout also covers the token step (not signal-wired); ac.signal
                    // lets a connect stall release the socket too.
                    const res = await withTimeout(
                        this.post(messages, options, true, ac.signal),
                        CLOUD_STALL_MS,
                        NO_ANSWER
                    );
                    arrived = true;
                    if (!res.ok) return void (await this.throwFromError(res));
                    if (!res.body) {
                        // No streaming body (some environments) - degrade to one chunk.
                        const data = (await res.json()) as CompleteResponseBody;
                        if (typeof data.creditsRemaining === 'number') setKnownBalance(data.creditsRemaining);
                        yield { text: data.text ?? '', done: false };
                        yield { text: '', done: true, finishReason: data.finishReason ?? null };
                        return;
                    }

                    const reader = res.body.getReader();
                    const decoder = new TextDecoder();
                    let buffer = '';
                    let finishReason: string | null = null;

                    while (true) {
                        armStall();
                        const { done, value } = await reader.read();
                        clearTimeout(stallTimer);
                        if (done) break;
                        buffer += decoder.decode(value, { stream: true });

                        // SSE frames are separated by a blank line.
                        let sep: number;
                        while ((sep = buffer.indexOf('\n\n')) !== -1) {
                            const frame = buffer.slice(0, sep);
                            buffer = buffer.slice(sep + 2);

                            let event = 'message';
                            let data = '';
                            for (const line of frame.split('\n')) {
                                if (line.startsWith('event:')) event = line.slice(6).trim();
                                else if (line.startsWith('data:')) data += line.slice(5).trim();
                            }
                            if (!data) continue;

                            if (event === 'error') {
                                const err = JSON.parse(data) as ApiErrorBody;
                                throw new Error(err.error?.message ?? 'upstream provider error');
                            }

                            const chunk = JSON.parse(data) as CompleteChunkBody;
                            if (chunk.done) {
                                finishReason = chunk.result?.finishReason ?? null;
                                if (typeof chunk.result?.creditsRemaining === 'number') {
                                    setKnownBalance(chunk.result.creditsRemaining);
                                }
                            } else if (chunk.text) {
                                spoke = true;
                                yield { text: chunk.text, done: false };
                            }
                        }
                    }

                    yield { text: '', done: true, finishReason };
                    return;
                } catch (err) {
                    if (replayed || !arrived || spoke || !isNetworkFailure(err) || ac.signal.aborted) throw err;
                    console.warn(`[cloud-llm] stream lost before any text (${(err as Error).message}), asking again`);
                    noteRetry();
                }
            }
        } finally {
            clearTimeout(stallTimer);
            callerSignal?.removeEventListener('abort', onCallerAbort);
            // Release the fetch on every exit: normal completion, a thrown
            // upstream/stall error, or the consumer breaking the for-await on
            // barge-in (generator return runs this finally). Without it a
            // barge-in leaves the socket streaming until GC.
            ac.abort();
        }
    }
}
