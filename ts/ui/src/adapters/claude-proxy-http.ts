/**
 * Browser-facing claude_proxy provider. The real ClaudeProxyProvider
 * (ts/src/llm/claude-proxy.ts) shells out via node:child_process, which browsers
 * and Capacitor WebViews can't run, so this POSTs to the app backend's
 * /app/v1/llm/claude_proxy/complete (the desktop Rust shell), which makes the
 * subprocess call and returns a CompletionResult-shaped body. A reply to be
 * spoken comes from /stream instead: NDJSON, from a process the shell already
 * had waiting (src-tauri/src/claude_stream.rs).
 *
 * Desktop-only by nature - only the Rust shell serves that route. The
 * settings/setup dropdowns hide the option in web mode (isProviderAvailable).
 */

import type {
    CompletionOptions,
    CompletionResult,
    LLMProvider,
    Message,
    StreamChunk,
} from '../../../src/llm/index.js';
import { appUrl } from '../app-base.js';
import { withTimeout } from '../net-timeout.js';

const DEFAULT_MODEL = 'sonnet';
const DEFAULT_MAX_TOKENS = 400;
const ENDPOINT = appUrl('/llm/claude_proxy/complete');
const STREAM_ENDPOINT = appUrl('/llm/claude_proxy/stream');

/**
 * Per-attempt stall deadline, and a stream's between one piece and the next. The
 * smaller models finish well under 20s, cold start included, so exceeding it
 * means a hung attempt. Aborting drops the connection, which
 * lets the Rust handler's kill_on_drop reap the child, and we retry on a fresh
 * process rather than wait out the server's 90s cap with no feedback.
 *
 * The big models (opus, fable) legitimately run past 20s on a long prompt - a
 * flat deadline kills HEALTHY turns near the finish and restarts from zero
 * (3 kills = a minute of silence, then the canned fallback), so they get a
 * longer leash and one fewer retry to bound the worst case.
 */
const ATTEMPT_TIMEOUT_MS = 20_000;
const SLOW_MODEL_ATTEMPT_TIMEOUT_MS = 60_000;
const SLOW_MODEL_RE = /opus|fable/i;
/** Initial try + retries. A cold-start stall often clears on a fresh attempt. */
const MAX_ATTEMPTS = 3;
const SLOW_MODEL_MAX_ATTEMPTS = 2;
/** Embedded in the error thrown once every attempt fails; the session view
 *  matches it to show a gentle apology instead of a raw error. */
export const CLAUDE_PROXY_STALLED = 'claude_proxy_stalled';

export interface ClaudeProxyHttpProviderOptions {
    model?: string;
    maxTokens?: number;
    endpointUrl?: string;
    streamUrl?: string;
    fetchImpl?: typeof fetch;
}

interface ClaudeProxyResponse {
    text?: string;
    finish_reason?: string | null;
    tokens_used?: number | null;
    error?: string;
}

/** A line of the stream: words, then `done`, or an `error` in place of either. */
type ClaudeProxyLine = ClaudeProxyResponse & { done?: boolean };

export class ClaudeProxyHttpProvider implements LLMProvider {
    readonly model: string;
    readonly maxTokens: number;
    private readonly endpointUrl: string;
    private readonly streamUrl: string;
    private readonly fetchImpl: typeof fetch;

    constructor(options: ClaudeProxyHttpProviderOptions = {}) {
        this.model = options.model ?? DEFAULT_MODEL;
        this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
        this.endpointUrl = options.endpointUrl ?? ENDPOINT;
        this.streamUrl = options.streamUrl ?? STREAM_ENDPOINT;
        this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    }

    async complete(
        messages: Message[],
        options: CompletionOptions = {}
    ): Promise<CompletionResult> {
        const body = this.body(messages, options);
        const { attemptTimeoutMs, maxAttempts } = this.limits();
        let lastDetail = '';
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            // The caller already gave up (session ended / superseded): stop now,
            // don't burn a retry or apologize.
            if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');

            // Own controller per attempt: the deadline aborts it (killing the
            // fetch and, via kill_on_drop, the `claude` child), and the caller's
            // signal chains in so a real cancel propagates immediately.
            const attemptAbort = new AbortController();
            const onCallerAbort = (): void => attemptAbort.abort();
            options.signal?.addEventListener('abort', onCallerAbort, { once: true });
            try {
                const response = await withTimeout(
                    this.fetchImpl(this.endpointUrl, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(body),
                        signal: attemptAbort.signal,
                    }),
                    attemptTimeoutMs,
                    'Claude Subscription turn stalled.',
                    () => attemptAbort.abort()
                );

                if (response.ok) {
                    const data = (await response.json()) as ClaudeProxyResponse;
                    return {
                        text: data.text ?? '',
                        finishReason: data.finish_reason ?? null,
                        tokensUsed: data.tokens_used ?? null,
                    };
                }

                lastDetail = await refusal(response);
                // fall through to retry
            } catch (err) {
                // A real cancel (the caller aborted) - propagate, never retry.
                if (options.signal?.aborted) throw err;
                // A non-retryable failure (e.g. 503 CLI unavailable) - surface it.
                if (err instanceof Error && (err as { retryable?: boolean }).retryable === false) {
                    throw err;
                }
                lastDetail = err instanceof Error ? err.message : String(err);
                // a stall or transient network error - fall through to retry
            } finally {
                options.signal?.removeEventListener('abort', onCallerAbort);
            }
        }

        // Every attempt stalled or failed - tag it so the session view shows a
        // gentle apology and invites another try.
        throw new Error(`${CLAUDE_PROXY_STALLED}: ${lastDetail}`);
    }

    /**
     * The reply as the CLI writes it. Until its first words an attempt is
     * retried as `complete` retries one; after them, a stall or an error ends
     * the reply, since what was said may already have been heard.
     */
    async *completeStream(
        messages: Message[],
        options: CompletionOptions = {}
    ): AsyncIterable<StreamChunk> {
        const body = this.body(messages, options);
        const { attemptTimeoutMs, maxAttempts } = this.limits();
        let lastDetail = '';
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
            const attemptAbort = new AbortController();
            const onCallerAbort = (): void => attemptAbort.abort();
            options.signal?.addEventListener('abort', onCallerAbort, { once: true });
            const inTime = <T>(step: Promise<T>): Promise<T> =>
                withTimeout(step, attemptTimeoutMs, 'Claude Subscription turn stalled.', () => attemptAbort.abort());
            let said = false;
            try {
                const response = await inTime(
                    this.fetchImpl(this.streamUrl, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify(body),
                        signal: attemptAbort.signal,
                    })
                );
                if (!response.ok) throw new Error(await refusal(response));
                const lines = ndjson<ClaudeProxyLine>(response);
                for (;;) {
                    const { value: line, done } = await inTime(lines.next());
                    if (done) throw new Error('the reply broke off');
                    if (line.error) throw new Error(line.error);
                    if (line.text) {
                        said = true;
                        yield { text: line.text, done: false };
                    }
                    if (line.done) {
                        yield {
                            text: '',
                            done: true,
                            finishReason: line.finish_reason ?? null,
                            tokensUsed: line.tokens_used ?? null,
                        };
                        return;
                    }
                }
            } catch (err) {
                if (options.signal?.aborted) throw err;
                if (err instanceof Error && (err as { retryable?: boolean }).retryable === false) throw err;
                lastDetail = err instanceof Error ? err.message : String(err);
                if (said) break;
            } finally {
                options.signal?.removeEventListener('abort', onCallerAbort);
                // A reader that left early, or a stall: the shell ends the run
                // when its client is gone. After a whole reply, nothing.
                attemptAbort.abort();
            }
        }
        throw new Error(`${CLAUDE_PROXY_STALLED}: ${lastDetail}`);
    }

    private body(messages: Message[], options: CompletionOptions): Record<string, unknown> {
        return {
            messages: messages.map((m) => ({ role: m.role, content: m.content })),
            model: this.model,
            max_tokens: options.maxTokens ?? this.maxTokens,
            ...(options.system && { system: options.system }),
        };
    }

    private limits(): { attemptTimeoutMs: number; maxAttempts: number } {
        return SLOW_MODEL_RE.test(this.model)
            ? { attemptTimeoutMs: SLOW_MODEL_ATTEMPT_TIMEOUT_MS, maxAttempts: SLOW_MODEL_MAX_ATTEMPTS }
            : { attemptTimeoutMs: ATTEMPT_TIMEOUT_MS, maxAttempts: MAX_ATTEMPTS };
    }
}

/** What a failed response says. Throws for a 503, the `claude` CLI not being
 *  installed: retrying can't fix that, so it surfaces verbatim, tagged for the
 *  catch to let through instead of folding it into retries. */
async function refusal(response: Response): Promise<string> {
    let detail = '';
    try {
        detail = ((await response.json()) as ClaudeProxyResponse).error ?? '';
    } catch {
        detail = await response.text().catch(() => '');
    }
    if (response.status === 503) {
        const e = new Error(detail || 'Claude Subscription proxy returned 503');
        (e as { retryable?: boolean }).retryable = false;
        throw e;
    }
    return detail || `proxy returned ${response.status}`;
}

async function* ndjson<T>(response: Response): AsyncGenerator<T, void> {
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let rest = '';
    for (;;) {
        const { value, done } = await reader.read();
        rest += done ? decoder.decode() : decoder.decode(value, { stream: true });
        const lines = rest.split('\n');
        rest = done ? '' : lines.pop()!;
        for (const line of lines) if (line.trim()) yield JSON.parse(line) as T;
        if (done) return;
    }
}
