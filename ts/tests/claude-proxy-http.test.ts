/**
 * ClaudeProxyHttpProvider — the browser-facing wrapper that POSTs to the Rust
 * shell's /app/v1/llm/claude_proxy/complete. Two behaviors matter here:
 *
 * - Abort propagation: a torn-down/superseded turn must cancel its request, so
 *   the Rust `claude` child is reaped (kill_on_drop) instead of running to its
 *   90s cap and voicing a stale answer into a later session (the ghost voice).
 * - Bounded retry: the local CLI cold-starts each turn and intermittently
 *   stalls, so each attempt has a deadline and we retry a couple of times before
 *   giving up with a marker the session view turns into a gentle apology.
 */

import { describe, it, expect, vi } from 'vitest';
import { ClaudeProxyHttpProvider, CLAUDE_PROXY_STALLED } from '../ui/src/adapters/claude-proxy-http.js';

function jsonResponse(status: number, body: unknown): Response {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
        text: async () => '',
    } as unknown as Response;
}

const HI = [{ role: 'user' as const, content: 'hi' }];

describe('ClaudeProxyHttpProvider', () => {
    it('returns the completion on a successful first attempt', async () => {
        let calls = 0;
        const fetchImpl = (async () => {
            calls++;
            return jsonResponse(200, { text: 'hello', finish_reason: 'end_turn', tokens_used: 5 });
        }) as unknown as typeof fetch;
        const provider = new ClaudeProxyHttpProvider({ fetchImpl, endpointUrl: 'http://x' });
        const out = await provider.complete(HI);
        expect(out.text).toBe('hello');
        expect(calls).toBe(1);
    });

    it('aborts the in-flight fetch when the caller aborts, and does not retry', async () => {
        const ac = new AbortController();
        let fetchSignal: AbortSignal | undefined;
        let calls = 0;
        const fetchImpl = (async (_url: string, init?: RequestInit) => {
            calls++;
            fetchSignal = init?.signal ?? undefined;
            ac.abort(); // caller cancels mid-flight
            throw new DOMException('Aborted', 'AbortError');
        }) as unknown as typeof fetch;
        const provider = new ClaudeProxyHttpProvider({ fetchImpl, endpointUrl: 'http://x' });
        await expect(provider.complete(HI, { signal: ac.signal })).rejects.toThrow();
        // The caller's abort chained into the per-attempt signal handed to fetch.
        expect(fetchSignal?.aborted).toBe(true);
        // A real cancel is not retried.
        expect(calls).toBe(1);
    });

    it('retries a failed attempt and succeeds on the next', async () => {
        let calls = 0;
        const fetchImpl = (async () => {
            calls++;
            return calls === 1
                ? jsonResponse(500, { error: 'boom' })
                : jsonResponse(200, { text: 'recovered' });
        }) as unknown as typeof fetch;
        const provider = new ClaudeProxyHttpProvider({ fetchImpl, endpointUrl: 'http://x' });
        const out = await provider.complete(HI);
        expect(out.text).toBe('recovered');
        expect(calls).toBe(2);
    });

    it('throws a stall-marked error once every attempt fails', async () => {
        let calls = 0;
        const fetchImpl = (async () => {
            calls++;
            return jsonResponse(500, { error: 'nope' });
        }) as unknown as typeof fetch;
        const provider = new ClaudeProxyHttpProvider({ fetchImpl, endpointUrl: 'http://x' });
        await expect(provider.complete(HI)).rejects.toThrow(new RegExp(CLAUDE_PROXY_STALLED));
        expect(calls).toBe(3); // MAX_ATTEMPTS
    });

    it('surfaces a 503 (CLI unavailable) immediately without retrying', async () => {
        let calls = 0;
        const fetchImpl = (async () => {
            calls++;
            return jsonResponse(503, { error: 'claude CLI not found' });
        }) as unknown as typeof fetch;
        const provider = new ClaudeProxyHttpProvider({ fetchImpl, endpointUrl: 'http://x' });
        await expect(provider.complete(HI)).rejects.toThrow(/claude CLI not found/);
        expect(calls).toBe(1);
    });
});

describe('ClaudeProxyHttpProvider.completeStream', () => {
    const DONE = { done: true, finish_reason: 'end_turn', tokens_used: 7 };

    /** A response whose body is these chunks; a null leaves it hanging there. */
    function streamed(chunks: Array<string | null>): Response {
        const body = new ReadableStream<Uint8Array>({
            async start(c) {
                for (const chunk of chunks) {
                    if (chunk === null) return;
                    c.enqueue(new TextEncoder().encode(chunk));
                    await Promise.resolve();
                }
                c.close();
            },
        });
        return new Response(body, { status: 200 });
    }
    const line = (o: unknown): string => `${JSON.stringify(o)}\n`;

    function provider(answers: Array<() => Response>, model?: string) {
        const seen: Array<{ url: string; body: Record<string, unknown>; signal: AbortSignal }> = [];
        const fetchImpl = (async (url: string, init: RequestInit) => {
            seen.push({ url, body: JSON.parse(init.body as string), signal: init.signal! });
            return answers[Math.min(seen.length, answers.length) - 1]!();
        }) as unknown as typeof fetch;
        return { seen, provider: new ClaudeProxyHttpProvider({ fetchImpl, streamUrl: 'http://x/stream', ...(model && { model }) }) };
    }
    async function read(p: ClaudeProxyHttpProvider, signal?: AbortSignal) {
        const words: string[] = [];
        let last: unknown;
        for await (const chunk of p.completeStream(HI, { system: 'be calm', ...(signal && { signal }) })) {
            if (chunk.done) last = chunk;
            else words.push(chunk.text);
        }
        return { words, last };
    }

    it('gives the words as they come, wherever the lines are cut', async () => {
        const all = line({ text: 'Hello. ' }) + line({ text: 'Et après ?' }) + line(DONE);
        const { provider: p, seen } = provider([() => streamed([all.slice(0, 9), all.slice(9, 31), all.slice(31)])]);
        expect(await read(p)).toEqual({
            words: ['Hello. ', 'Et après ?'],
            last: { text: '', done: true, finishReason: 'end_turn', tokensUsed: 7 },
        });
        expect(seen[0]).toMatchObject({ url: 'http://x/stream', body: { model: 'sonnet', system: 'be calm', messages: HI } });
    });

    it('tries again when nothing was said yet', async () => {
        const { provider: p, seen } = provider([
            () => streamed([line({ error: 'claude CLI failed: boom' })]),
            () => streamed([]),
            () => streamed([line({ text: 'Hello.' }), line(DONE)]),
        ]);
        expect((await read(p)).words).toEqual(['Hello.']);
        expect(seen).toHaveLength(3);
    });

    it('does not start over once words were given: they may have been heard', async () => {
        const { provider: p, seen } = provider([() => streamed([line({ text: 'Hello. ' }), line({ error: 'boom' })])]);
        await expect(read(p)).rejects.toThrow(new RegExp(`${CLAUDE_PROXY_STALLED}: boom`));
        expect(seen).toHaveLength(1);
    });

    it('says the CLI is missing at once', async () => {
        const { provider: p, seen } = provider([() => jsonResponse(503, { error: 'claude CLI not found' })]);
        await expect(read(p)).rejects.toThrow(/^claude CLI not found$/);
        expect(seen).toHaveLength(1);
    });

    it('drops a stream that goes quiet, and the connection with it', async () => {
        vi.useFakeTimers();
        try {
            const { provider: p, seen } = provider([() => streamed([null])]);
            const got = expect(read(p)).rejects.toThrow(CLAUDE_PROXY_STALLED);
            await vi.advanceTimersByTimeAsync(61_000);
            await got;
            expect(seen).toHaveLength(3);
            expect(seen.every((s) => s.signal.aborted)).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('hangs up when the reader stops reading, so the run ends', async () => {
        const { provider: p, seen } = provider([() => streamed([line({ text: 'Hello. ' }), null])]);
        for await (const chunk of p.completeStream(HI)) {
            expect(chunk.text).toBe('Hello. ');
            break;
        }
        expect(seen[0]!.signal.aborted).toBe(true);
    });

    it('a cancelled turn is not tried again', async () => {
        const ac = new AbortController();
        const { provider: p, seen } = provider([
            () => {
                ac.abort();
                throw new DOMException('Aborted', 'AbortError');
            },
        ]);
        await expect(read(p, ac.signal)).rejects.toThrow('Aborted');
        expect(seen).toHaveLength(1);
    });
});
