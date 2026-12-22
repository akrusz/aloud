import { describe, it, expect, vi } from 'vitest';

import { AnthropicProvider, supportsMidConversationSystem } from '../src/llm/anthropic.js';
import { OllamaProvider, contextLengthForRam } from '../src/llm/ollama.js';
import {
    OpenAIProvider,
    OpenRouterProvider,
    VeniceProvider,
} from '../src/llm/openai.js';
import { withSystemMessage, type Message, type StreamChunk } from '../src/llm/base.js';

function mockSseResponse(events: string[]): Response {
    // Each SSE event is joined as one or more lines, separated by blank line.
    const body = events.map((e) => e.endsWith('\n\n') ? e : e + '\n\n').join('');
    return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
    });
}

function mockNdjsonResponse(lines: object[]): Response {
    const body = lines.map((l) => JSON.stringify(l)).join('\n') + '\n';
    return new Response(body, {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
    });
}

async function collectStream(iter: AsyncIterable<StreamChunk>): Promise<{
    text: string;
    finishReason: string | null;
    tokensUsed: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheCreationTokens: number | null;
}> {
    let text = '';
    let finishReason: string | null = null;
    let tokensUsed: number | null = null;
    let inputTokens: number | null = null;
    let outputTokens: number | null = null;
    let cacheReadTokens: number | null = null;
    let cacheCreationTokens: number | null = null;
    for await (const chunk of iter) {
        text += chunk.text;
        if (chunk.done) {
            finishReason = chunk.finishReason ?? null;
            tokensUsed = chunk.tokensUsed ?? null;
            inputTokens = chunk.inputTokens ?? null;
            outputTokens = chunk.outputTokens ?? null;
            cacheReadTokens = chunk.cacheReadTokens ?? null;
            cacheCreationTokens = chunk.cacheCreationTokens ?? null;
        }
    }
    return {
        text,
        finishReason,
        tokensUsed,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheCreationTokens,
    };
}

function mockJsonResponse(data: unknown, init: { ok?: boolean; status?: number } = {}): Response {
    const body = JSON.stringify(data);
    return new Response(body, {
        status: init.status ?? (init.ok === false ? 500 : 200),
        headers: { 'content-type': 'application/json' },
    });
}

describe('AnthropicProvider', () => {
    it('throws without an API key', () => {
        expect(() => new AnthropicProvider({ apiKey: '' })).toThrow(/API key/);
    });

    it('sends the direct-browser-access header only when asked, hitting the real API', async () => {
        const headersFor = async (directBrowserAccess: boolean) => {
            const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
                mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] })
            );
            const provider = new AnthropicProvider({
                apiKey: 'k',
                directBrowserAccess,
                fetchImpl: fetchImpl as unknown as typeof fetch,
            });
            await provider.complete([{ role: 'user', content: 'hi' }]);
            const [url, init] = fetchImpl.mock.calls[0]!;
            return { url, headers: (init as RequestInit).headers as Record<string, string> };
        };
        // Without it, a browser preflight fails and every turn dies on the
        // network - this header is the whole reason the webview can go direct.
        const on = await headersFor(true);
        expect(on.url).toBe('https://api.anthropic.com/v1/messages');
        expect(on.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
        expect(on.headers['x-api-key']).toBe('k');

        const off = await headersFor(false);
        expect(off.headers['anthropic-dangerous-direct-browser-access']).toBeUndefined();
    });

    it('tunes thinking by model family: effort low on always-on, disable on opt-out, nothing on opt-in', async () => {
        const bodyFor = async (model: string) => {
            const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
                mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] })
            );
            const provider = new AnthropicProvider({
                apiKey: 'k',
                model,
                fetchImpl: fetchImpl as unknown as typeof fetch,
            });
            await provider.complete([{ role: 'user', content: 'hi' }]);
            return JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        };

        // Sonnet 5 runs adaptive thinking when the param is omitted — the
        // voice loop needs the explicit disable to speak without a preamble.
        expect((await bodyFor('claude-sonnet-5'))['thinking']).toEqual({ type: 'disabled' });
        // Opus 5 is the same opt-out shape, and must NOT carry an effort
        // override: the disable 400s above effort `high`.
        const opus5 = await bodyFor('claude-opus-5');
        expect(opus5['thinking']).toEqual({ type: 'disabled' });
        expect(opus5['output_config']).toBeUndefined();
        // Opt-in models are already off without it; Fable would 400 on it.
        expect((await bodyFor('claude-opus-4-8'))['thinking']).toBeUndefined();
        expect((await bodyFor('claude-3-opus-20240229'))['output_config']).toBeUndefined();
        // Always-on models get the low-effort pin and no thinking param. The
        // BYOK list serves new ids straight off /v1/models, so the rule is by
        // family: a point release must work with no code edit.
        // Opus joins them at 5.5, where the disable 400s at every effort.
        for (const model of [
            'claude-fable-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-fable-6', 'claude-mythos-5-1',
            'claude-opus-5-5', 'claude-opus-6',
        ]) {
            const body = await bodyFor(model);
            expect(body['thinking']).toBeUndefined();
            expect(body['output_config']).toEqual({ effort: 'low' });
        }
        // Same for the opt-out family's point releases.
        expect((await bodyFor('claude-opus-5-1'))['thinking']).toEqual({ type: 'disabled' });
        expect((await bodyFor('claude-sonnet-5-1'))['thinking']).toEqual({ type: 'disabled' });
        // Sonnet 5.5 400s on the disable and takes between_tools instead, with
        // no effort override (it 400s above `high`).
        const sonnet55 = await bodyFor('claude-sonnet-5-5');
        expect(sonnet55['thinking']).toEqual({ type: 'between_tools' });
        expect(sonnet55['output_config']).toBeUndefined();
        // Sonnet 5.6 400s on that too.
        for (const model of ['claude-sonnet-5-6', 'claude-sonnet-6']) {
            const body = await bodyFor(model);
            expect(body['thinking']).toBeUndefined();
            expect(body['output_config']).toEqual({ effort: 'low' });
        }
        // A date stamp is not a point release.
        expect((await bodyFor('claude-opus-4-20250514'))['thinking']).toBeUndefined();
    });

    it('retries once without the tuning when a model 400s on it, then stays untuned', async () => {
        const rejection = () =>
            new Response(
                JSON.stringify({
                    type: 'error',
                    error: { type: 'invalid_request_error', message: 'thinking.type: disabled is not supported' },
                }),
                { status: 400, headers: { 'content-type': 'application/json' } }
            );
        const fetchImpl = vi
            .fn()
            .mockImplementationOnce(async () => rejection())
            .mockImplementation(async () => mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            model: 'claude-haiku-7', // a future opt-out guess that turns out wrong
            maxRetries: 0,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.text).toBe('ok');
        const bodies = fetchImpl.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));
        expect(bodies[0]['thinking']).toEqual({ type: 'disabled' });
        expect(bodies[1]['thinking']).toBeUndefined();
        // The next turn skips the tuning outright - no round trip wasted.
        await provider.complete([{ role: 'user', content: 'again' }]);
        expect(fetchImpl).toHaveBeenCalledTimes(3);
        expect(JSON.parse((fetchImpl.mock.calls[2]![1] as RequestInit).body as string)['thinking']).toBeUndefined();
    });

    it('does not retry a 400 that blames the prompt rather than the tuning', async () => {
        const fetchImpl = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({ type: 'error', error: { message: 'messages: first message must use the user role' } }),
                    { status: 400 }
                )
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            model: 'claude-opus-5',
            maxRetries: 0,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await expect(provider.complete([{ role: 'user', content: 'hi' }])).rejects.toThrow(/400/);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('sends the system prompt without its own cache_control and strips system from messages', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                content: [{ type: 'text', text: 'Welcome.' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 100, output_tokens: 5 },
            })
        );
        const provider = new AnthropicProvider({
            apiKey: 'test-key',
            model: 'claude-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        const result = await provider.complete(
            [
                { role: 'system', content: 'should be stripped' },
                { role: 'user', content: 'hi' },
            ],
            { system: 'be warm' }
        );

        expect(result.text).toBe('Welcome.');
        expect(result.finishReason).toBe('end_turn');
        expect(result.tokensUsed).toBe(105);

        expect(fetchImpl).toHaveBeenCalledTimes(1);
        const [url, init] = fetchImpl.mock.calls[0]!;
        expect(url).toContain('/v1/messages');
        const headers = (init as RequestInit).headers as Record<string, string>;
        expect(headers['x-api-key']).toBe('test-key');
        expect(headers['anthropic-version']).toBe('2023-06-01');

        const body = JSON.parse((init as RequestInit).body as string);
        expect(body.model).toBe('claude-test');
        // System carries NO cache_control of its own: the message breakpoint
        // below already caches it, as part of the whole prefix.
        expect(body.system).toEqual([{ type: 'text', text: 'be warm' }]);
        // System messages are filtered out; the last message carries the cache
        // breakpoint (its content becomes a block array) so the whole prefix
        // is cached for the next turn.
        expect(body.messages).toEqual([
            { role: 'user', content: [{ type: 'text', text: 'hi', cache_control: { type: 'ephemeral' } }] },
        ]);
    });

    it('puts the cache breakpoint on the last message only, leaving earlier turns plain', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                content: [{ type: 'text', text: 'ok' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 10, output_tokens: 2 },
            })
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        await provider.complete(
            [
                { role: 'user', content: 'first' },
                { role: 'assistant', content: 'reply' },
                { role: 'user', content: 'second' },
            ],
            { system: 'be warm' }
        );

        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        // Earlier turns stay plain strings — only the final message is a cached
        // block so the breakpoint sits at the end of the accumulated prefix.
        expect(body.messages).toEqual([
            { role: 'user', content: 'first' },
            { role: 'assistant', content: 'reply' },
            { role: 'user', content: [{ type: 'text', text: 'second', cache_control: { type: 'ephemeral' } }] },
        ]);
    });

    it('keeps one 5m breakpoint, on the tail, however long the conversation', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                content: [{ type: 'text', text: 'ok' }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 10, output_tokens: 2 },
            })
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        const convo = Array.from({ length: 41 }, (_v, i) => ({
            role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
            content: `m${i}`,
        }));
        await provider.complete(convo, { system: 'be warm' });

        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        // No 1h anchor: reading a 5m entry keeps it a 5m entry, so a 1h mark
        // behind the tail was never written while the cache was warm. A quiet
        // stretch is bridged by keepAlive instead.
        const cached = body.messages.filter((m: { content: unknown }) => Array.isArray(m.content));
        expect(cached).toEqual([
            { role: 'user', content: [{ type: 'text', text: 'm40', cache_control: { type: 'ephemeral' } }] },
        ]);
        expect(body.system).toEqual([{ type: 'text', text: 'be warm' }]);
    });

    it('parses the per-TTL cache_creation breakdown (ephemeral_1h_input_tokens)', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                content: [{ type: 'text', text: 'hi' }],
                stop_reason: 'end_turn',
                usage: {
                    input_tokens: 100,
                    output_tokens: 20,
                    cache_read_input_tokens: 80,
                    cache_creation_input_tokens: 12,
                    cache_creation: { ephemeral_5m_input_tokens: 8, ephemeral_1h_input_tokens: 4 },
                },
            })
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        // Flat total stays the sum; the 1h subset is broken out for billing.
        expect(result.cacheCreationTokens).toBe(12);
        expect(result.cacheCreation1hTokens).toBe(4);
    });

    it('surfaces the reported thinking tokens as a diagnostic', async () => {
        const reply = (usage: object) =>
            vi.fn(async (_url: string, _init?: RequestInit) => mockJsonResponse({ content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn', usage }));
        const thinking = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: reply({ input_tokens: 1, output_tokens: 40, output_tokens_details: { thinking_tokens: 30 } }) as unknown as typeof fetch,
        });
        expect((await thinking.complete([{ role: 'user', content: 'hi' }])).diagnostics).toEqual({ thinkingTokens: 30 });
        const plain = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: reply({ input_tokens: 1, output_tokens: 40 }) as unknown as typeof fetch,
        });
        expect((await plain.complete([{ role: 'user', content: 'hi' }])).diagnostics).toBeUndefined();
    });

    it('prepends a user stub when the conversation opens with an assistant message', async () => {
        // The summary-based resume flow leads with an assistant recap;
        // Anthropic requires the first message to be from the user.
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([
            { role: 'assistant', content: '[Continuing from a previous session. Recap: breath work.]' },
            { role: 'user', content: 'hi again' },
        ]);
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.messages).toHaveLength(3);
        expect(body.messages[0]).toEqual({ role: 'user', content: '[Resuming a previous session.]' });
        expect(body.messages[1]).toEqual({
            role: 'assistant',
            content: '[Continuing from a previous session. Recap: breath work.]',
        });
    });

    it('sends one message per entry, never merging (a merge rewrites a cached block)', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([
            { role: 'user', content: 'first thought' },
            { role: 'user', content: 'second thought' },
            { role: 'assistant', content: 'reply' },
            { role: 'user', content: 'third' },
        ]);
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.messages.map((m: { role: string }) => m.role)).toEqual([
            'user',
            'user',
            'assistant',
            'user',
        ]);
        expect(body.messages[0].content).toBe('first thought');
    });

    it('omits the system field when no system prompt provided', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockJsonResponse({ content: [{ type: 'text', text: '' }] }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.system).toBeUndefined();
    });

    it('surfaces API errors with the status code (after exhausting retries)', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response('rate limited', { status: 429 }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
            maxRetries: 0, // surface immediately for the test
        });
        await expect(provider.complete([{ role: 'user', content: 'hi' }])).rejects.toThrow(/429/);
    });

    it('retries a transient 529 (overloaded) and then succeeds', async () => {
        let calls = 0;
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
            calls++;
            if (calls === 1) return new Response('overloaded', { status: 529 });
            return mockJsonResponse({ content: [{ type: 'text', text: 'recovered' }] });
        });
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
            sleepImpl: async () => {}, // no real backoff in the test
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.text).toBe('recovered');
        expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('completeStream yields incremental text deltas + final usage', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'event: message_start\ndata: {"type":"message_start"}',
                'event: content_block_start\ndata: {"type":"content_block_start"}',
                'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello"}}',
                'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" there."}}',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"input_tokens":10,"output_tokens":3}}',
                'event: message_stop\ndata: {"type":"message_stop"}',
            ])
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }])
        );
        expect(result.text).toBe('Hello there.');
        expect(result.finishReason).toBe('end_turn');
        expect(result.tokensUsed).toBe(13);

        // Request body should have stream: true
        const body = JSON.parse(
            ((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string
        );
        expect(body.stream).toBe(true);
    });
});

describe('OllamaProvider', () => {
    it('sends system as a leading message and uses num_predict for max tokens', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                message: { content: 'What do you notice?' },
                done_reason: 'stop',
                prompt_eval_count: 20,
                eval_count: 8,
            })
        );
        const provider = new OllamaProvider({
            model: 'qwen3.5:4b',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        const result = await provider.complete(
            [{ role: 'user', content: "I'm here" }],
            { system: 'be a facilitator', maxTokens: 150 }
        );

        expect(result.text).toBe('What do you notice?');
        expect(result.finishReason).toBe('stop');
        expect(result.tokensUsed).toBe(28);

        const [url, init] = fetchImpl.mock.calls[0]!;
        expect(url).toBe('http://localhost:11434/api/chat');
        const body = JSON.parse((init as RequestInit).body as string);
        expect(body.model).toBe('qwen3.5:4b');
        expect(body.stream).toBe(false);
        expect(body.think).toBe(false);
        // num_ctx always rides along: Ollama's own default window is small
        // and overflows silently (meditation-pal-76qx).
        expect(body.options).toEqual({ num_predict: 150, num_ctx: 16384 });
        expect(body.messages).toEqual([
            { role: 'system', content: 'be a facilitator' },
            { role: 'user', content: "I'm here" },
        ]);
    });

    it('contextLengthForRam only steps down, and only on low RAM', () => {
        expect(contextLengthForRam(null)).toBe(16384);
        expect(contextLengthForRam(8)).toBe(8192);
        expect(contextLengthForRam(7)).toBe(8192);
        expect(contextLengthForRam(16)).toBe(16384);
        expect(contextLengthForRam(64)).toBe(16384);
    });

    it('strips trailing slashes from the base URL', () => {
        const provider = new OllamaProvider({ baseUrl: 'http://localhost:11434/' });
        // The trailing-slash strip is private — verify indirectly via a request.
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ message: { content: '' }, eval_count: 0, prompt_eval_count: 0 })
        );
        const p = new OllamaProvider({
            baseUrl: 'http://localhost:11434/',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        void provider;
        return p.complete([{ role: 'user', content: 'x' }]).then(() => {
            expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://localhost:11434/api/chat');
        });
    });

    it('checkModelAvailable matches exact and prefixed model names', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                models: [{ name: 'qwen3.5:4b' }, { name: 'gemma:2b' }],
            })
        );
        const provider = new OllamaProvider({
            model: 'qwen3.5',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(await provider.checkModelAvailable()).toBe(true);

        const notFound = new OllamaProvider({
            model: 'mistral',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(await notFound.checkModelAvailable()).toBe(false);
    });

    it('checkModelAvailable returns false on network error', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
            throw new Error('econnrefused');
        });
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(await provider.checkModelAvailable()).toBe(false);
    });

    it('coldLoadMessage returns null when the model is already loaded', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ models: [{ name: 'qwen3.5:4b' }] })
        );
        const provider = new OllamaProvider({
            model: 'qwen3.5',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(await provider.coldLoadMessage()).toBeNull();
        expect(fetchImpl.mock.calls[0]?.[0]).toBe('http://localhost:11434/api/ps');
    });

    it('coldLoadMessage returns a status string when the model is not loaded', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ models: [{ name: 'gemma:2b' }] })
        );
        const provider = new OllamaProvider({
            model: 'qwen3.5:4b',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const msg = await provider.coldLoadMessage();
        expect(msg).toContain('Loading qwen3.5:4b');
    });

    it('coldLoadMessage returns null when Ollama is unreachable', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => {
            throw new Error('econnrefused');
        });
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect(await provider.coldLoadMessage()).toBeNull();
    });

    it('completeStream yields NDJSON deltas with final usage', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockNdjsonResponse([
                { message: { content: 'Hi' }, done: false },
                { message: { content: ' there' }, done: false },
                {
                    message: { content: '' },
                    done: true,
                    done_reason: 'stop',
                    prompt_eval_count: 10,
                    eval_count: 4,
                },
            ])
        );
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }])
        );
        expect(result.text).toBe('Hi there');
        expect(result.finishReason).toBe('stop');
        expect(result.tokensUsed).toBe(14);

        const body = JSON.parse(
            ((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string
        );
        expect(body.stream).toBe(true);
    });

    describe('coldLoadMessage', () => {
        it('sends a timeout signal and yields null when the probe aborts', async () => {
            // A wedged daemon never answers on its own; the abort must end it.
            const fetchImpl = vi.fn(
                (_url: string, init?: RequestInit) =>
                    new Promise<Response>((_, reject) => {
                        init?.signal?.addEventListener('abort', () =>
                            reject(init.signal!.reason)
                        );
                    })
            );
            const provider = new OllamaProvider({
                fetchImpl: fetchImpl as unknown as typeof fetch,
            });
            const pending = provider.coldLoadMessage();
            const signal = (fetchImpl.mock.calls[0]![1] as RequestInit).signal!;
            expect(signal.aborted).toBe(false);
            // Fire the abort ourselves instead of waiting out the real 2s.
            signal.dispatchEvent(new Event('abort'));
            expect(await pending).toBeNull();
        });
    });
});

describe('OpenAIProvider', () => {
    function mockChatResponse(text: string, extras: Record<string, unknown> = {}): Response {
        return mockJsonResponse({
            choices: [{ message: { content: text }, finish_reason: 'stop' }],
            usage: { total_tokens: 42 },
            ...extras,
        });
    }

    it('throws without an API key, whatever the base URL', () => {
        expect(() => new OpenAIProvider({ apiKey: '' })).toThrow(/API key/);
        expect(() => new OpenAIProvider({ apiKey: '', baseUrl: 'https://compat.example/v1' })).toThrow(/API key/);
    });

    it('sends system as a leading message, bearer auth, and max_completion_tokens for OpenAI direct', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse('Welcome.'));
        const provider = new OpenAIProvider({
            apiKey: 'sk-test',
            model: 'gpt-5.4-mini',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });

        const result = await provider.complete(
            [{ role: 'user', content: 'hi' }],
            { system: 'be warm', maxTokens: 150 }
        );

        expect(result.text).toBe('Welcome.');
        expect(result.finishReason).toBe('stop');
        expect(result.tokensUsed).toBe(42);

        const [url, init] = fetchImpl.mock.calls[0]!;
        expect(url).toBe('https://api.openai.com/v1/chat/completions');
        const headers = (init as RequestInit).headers as Record<string, string>;
        expect(headers['authorization']).toBe('Bearer sk-test');
        const body = JSON.parse((init as RequestInit).body as string);
        expect(body.model).toBe('gpt-5.4-mini');
        // gpt-5 family rejects max_tokens — the new name is required.
        expect(body.max_completion_tokens).toBe(150);
        expect(body.max_tokens).toBeUndefined();
        // Reasoning models default to their family's lowest effort (no
        // thinking budget) — 'none' for versioned gpt-5.x.
        expect(body.reasoning_effort).toBe('none');
        expect(body.messages).toEqual([
            { role: 'system', content: 'be warm' },
            { role: 'user', content: 'hi' },
        ]);
    });

    it('omits reasoning_effort for non-reasoning models on OpenAI direct, but still uses max_completion_tokens', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse('ok'));
        const provider = new OpenAIProvider({
            apiKey: 'sk-test',
            model: 'gpt-4o-mini',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }], { maxTokens: 100 });
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.max_completion_tokens).toBe(100);
        expect(body.max_tokens).toBeUndefined();
        // gpt-4o rejects reasoning_effort — only reasoning models get it.
        expect(body.reasoning_effort).toBeUndefined();
    });

    it('keeps max_tokens for OpenAI-compatible providers with non-reasoning models', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse('ok'));
        const provider = new OpenAIProvider({
            apiKey: 'k',
            baseUrl: 'https://api.groq.com/openai/v1',
            model: 'llama-3.3-70b-versatile',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }], { maxTokens: 120 });
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.max_tokens).toBe(120);
        expect(body.max_completion_tokens).toBeUndefined();
        expect(body.reasoning_effort).toBeUndefined();
    });

    it('uses max_completion_tokens for gpt-5/o-series models even off api.openai.com', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse('ok'));
        const provider = new OpenAIProvider({
            apiKey: 'sk-test',
            baseUrl: 'https://compat.example/v1',
            model: 'gpt-5.4-mini',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }], { maxTokens: 80 });
        const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
        expect(body.max_completion_tokens).toBe(80);
        expect(body.max_tokens).toBeUndefined();
        expect(body.reasoning_effort).toBe('none');
    });

    it('picks each OpenAI reasoning family\'s lowest accepted reasoning_effort', async () => {
        // Probed July 2026: each family 400s on the other families' floor
        // values, so getting these wrong breaks the model outright (the
        // gpt-5.6-sol "Unsupported value: 'minimal'" stream-forward failure).
        const cases: Array<[string, string]> = [
            ['gpt-5.6-sol', 'none'],
            ['gpt-6-sol', 'none'],
            ['gpt-6-luna', 'none'],
            ['gpt-6.1-terra', 'none'],
            ['gpt-5.5', 'none'],
            ['gpt-5', 'minimal'],
            ['gpt-5-mini', 'minimal'],
            ['o3', 'low'],
            ['o4-mini', 'low'],
            // Always reasoning: 'none' and 'minimal' both 400 (probed Nov 2026).
            ['gpt-6-astra', 'low'],
            ['gpt-6.2-astra', 'low'],
            ['gpt-6.3-astra', 'low'],
            ['gpt-6.1-sol', 'low'],
            ['gpt-6.2-sol', 'low'],
        ];
        for (const [model, effort] of cases) {
            const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse('ok'));
            const provider = new OpenAIProvider({
                apiKey: 'sk-test',
                model,
                fetchImpl: fetchImpl as unknown as typeof fetch,
            });
            await provider.complete([{ role: 'user', content: 'hi' }]);
            const body = JSON.parse(((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string);
            expect(body.reasoning_effort, model).toBe(effort);
        }
    });

    it('strips trailing slashes from baseUrl', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse(''));
        const provider = new OpenAIProvider({
            apiKey: 'k',
            baseUrl: 'https://api.openai.com/v1////',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(fetchImpl.mock.calls[0]?.[0]).toBe(
            'https://api.openai.com/v1/chat/completions'
        );
    });

    it('merges extraBody into the request body', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse(''));
        const provider = new OpenAIProvider({
            apiKey: 'k',
            extraBody: { reasoning_effort: 'low' },
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse(
            ((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string
        );
        expect(body.reasoning_effort).toBe('low');
    });

    it('surfaces API errors with the status code', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response('rate limited', { status: 429 }));
        const provider = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await expect(
            provider.complete([{ role: 'user', content: 'hi' }])
        ).rejects.toThrow(/429/);
    });

    it('completeStream yields SSE deltas + [DONE] terminator', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}',
                'data: {"choices":[{"delta":{"content":" there."},"finish_reason":null}]}',
                'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"total_tokens":7}}',
                'data: [DONE]',
            ])
        );
        const provider = new OpenAIProvider({
            apiKey: 'sk-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }])
        );
        expect(result.text).toBe('Hi there.');
        expect(result.finishReason).toBe('stop');
        expect(result.tokensUsed).toBe(7);

        const body = JSON.parse(
            ((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string
        );
        expect(body.stream).toBe(true);
        expect(body.stream_options).toEqual({ include_usage: true });
    });
});

describe('Preconfigured OpenAI-compatible providers', () => {
    function mockChatResponse(): Response {
        return new Response(
            JSON.stringify({
                choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
                usage: { total_tokens: 1 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
        );
    }

    // OpenRouter reports an upstream host failing after the stream opened as a
    // 200 chunk carrying `error` (finish_reason "error"). Left unread, that is a
    // silent empty completion with nothing in any log (meditation-pal-yi02).
    it('completeStream throws on an inline error chunk instead of ending empty', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'data: {"choices":[{"delta":{"content":""},"finish_reason":null}]}',
                'data: {"error":{"message":"Provider returned error","code":502},"choices":[{"delta":{},"finish_reason":"error"}]}',
                'data: [DONE]',
            ])
        );
        const provider = new OpenRouterProvider({
            apiKey: 'sk-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await expect(
            collectStream(provider.completeStream([{ role: 'user', content: 'hi' }]))
        ).rejects.toThrow(/mid-stream \(502\): Provider returned error/);
    });

    it('complete throws on a 200 body carrying an error instead of returning empty text', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ error: { message: 'No endpoints found', code: 404 } })
        );
        const provider = new OpenRouterProvider({
            apiKey: 'sk-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await expect(provider.complete([{ role: 'user', content: 'hi' }])).rejects.toThrow(
            /in body \(404\): No endpoints found/
        );
    });

    it('OpenRouter disables reasoning by default', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new OpenRouterProvider({
            apiKey: 'sk-or-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        expect(body.reasoning).toEqual({ enabled: false });
    });

    it('OpenRouter pins effort low for mandatory-reasoning models (kimi-k3) instead of disabling', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new OpenRouterProvider({
            apiKey: 'sk-or-test',
            model: 'moonshotai/kimi-k3',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        expect(body.reasoning).toEqual({ effort: 'low' });
    });

    it('OpenRouter omits the reasoning param entirely for models that do not support it (kimi-k2)', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new OpenRouterProvider({
            apiKey: 'sk-or-test',
            model: 'moonshotai/kimi-k2',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        // Sending `reasoning` to the kimi-k2 endpoint intermittently flipped it
        // into a thinking template whose planning got spoken or blanked the turn.
        expect(body.reasoning).toBeUndefined();
        // ...and it still flips on its own sometimes, so the content budget
        // gets headroom for the uninvited preamble (OPENROUTER_UNINVITED_REASONING).
        expect(body.max_tokens).toBe(300 + 2048);
    });

    it('OpenRouter adds reasoning headroom to max_tokens for mandatory-reasoning models', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new OpenRouterProvider({
            apiKey: 'sk-or-test',
            model: 'moonshotai/kimi-k3',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        // Default 300 content budget + 1024 headroom; the thinking preamble
        // bills against max_tokens, so without headroom a long think returns
        // an empty turn (finish_reason "length").
        await provider.complete([{ role: 'user', content: 'hi' }]);
        let body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        expect(body.max_tokens).toBe(300 + 1024);
        // Per-request budgets (resume-intent's 10, noting's 20) get it too.
        await provider.complete([{ role: 'user', content: 'hi' }], { maxTokens: 10 });
        body = JSON.parse((fetchImpl.mock.calls[1]![1] as RequestInit).body as string);
        expect(body.max_tokens).toBe(10 + 1024);
    });

    it('OpenRouter adds no headroom for models that run without reasoning', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new OpenRouterProvider({
            apiKey: 'sk-or-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse((fetchImpl.mock.calls[0]![1] as RequestInit).body as string);
        expect(body.max_tokens).toBe(300);
    });

    it('Venice uses api.venice.ai and injects extraBody for system prompt suppression', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new VeniceProvider({
            apiKey: 'sk-venice-test',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const [url, init] = fetchImpl.mock.calls[0]!;
        expect(url).toBe('https://api.venice.ai/api/v1/chat/completions');
        const body = JSON.parse((init as RequestInit).body as string);
        expect(body.venice_parameters).toEqual({
            include_venice_system_prompt: false,
        });
    });

    it('caller-provided extraBody merges over the default extraBody', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => mockChatResponse());
        const provider = new VeniceProvider({
            apiKey: 'k',
            extraBody: { foo: 'bar' },
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await provider.complete([{ role: 'user', content: 'hi' }]);
        const body = JSON.parse(
            ((fetchImpl.mock.calls[0]?.[1] as RequestInit).body) as string
        );
        // Both venice defaults and caller-added fields appear
        expect(body.venice_parameters).toEqual({
            include_venice_system_prompt: false,
        });
        expect(body.foo).toBe('bar');
    });
});

describe('usage split — input/output/cache kept separate', () => {
    it('Anthropic complete() parses input/output + cache fields', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                content: [{ type: 'text', text: 'hi' }],
                stop_reason: 'end_turn',
                usage: {
                    input_tokens: 100,
                    output_tokens: 20,
                    cache_read_input_tokens: 80,
                    cache_creation_input_tokens: 12,
                },
            })
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.inputTokens).toBe(100);
        expect(result.outputTokens).toBe(20);
        expect(result.cacheReadTokens).toBe(80);
        expect(result.cacheCreationTokens).toBe(12);
        // tokensUsed stays the input+output sum (cache excluded)
        expect(result.tokensUsed).toBe(120);
    });

    it('Anthropic completeStream merges message_start + message_delta usage', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":40}}}',
                'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"hi"}}',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":7}}',
                'event: message_stop\ndata: {"type":"message_stop"}',
            ])
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }])
        );
        expect(result.text).toBe('hi');
        expect(result.inputTokens).toBe(50);
        expect(result.outputTokens).toBe(7);
        expect(result.cacheReadTokens).toBe(40);
        expect(result.tokensUsed).toBe(57);
    });

    it('OpenAI complete() maps prompt/completion tokens to input/output', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
                usage: { prompt_tokens: 30, completion_tokens: 9, total_tokens: 39 },
            })
        );
        const provider = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.inputTokens).toBe(30);
        expect(result.outputTokens).toBe(9);
        expect(result.tokensUsed).toBe(39);
        // no prompt_tokens_details reported -> no cache breakdown
        expect(result.cacheReadTokens ?? null).toBeNull();
        expect(result.cacheCreationTokens ?? null).toBeNull();
    });

    it('OpenAI complete() splits cached + written prompt tokens out of fresh input', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
                usage: {
                    prompt_tokens: 100,
                    completion_tokens: 10,
                    total_tokens: 110,
                    // GPT-5.6+ shape: reads (cached_tokens) and 1.25x-billed
                    // writes (cache_write_tokens) are both prompt subsets.
                    prompt_tokens_details: { cached_tokens: 60, cache_write_tokens: 25 },
                },
            })
        );
        const provider = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        // fresh = 100 - 60 cached - 25 written
        expect(result.inputTokens).toBe(15);
        expect(result.cacheReadTokens).toBe(60);
        expect(result.cacheCreationTokens).toBe(25);
        expect(result.outputTokens).toBe(10);
    });

    it('Ollama maps prompt_eval_count/eval_count to input/output (no cache)', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                message: { content: 'ok' },
                done_reason: 'stop',
                prompt_eval_count: 25,
                eval_count: 6,
            })
        );
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.inputTokens).toBe(25);
        expect(result.outputTokens).toBe(6);
        expect(result.tokensUsed).toBe(31);
        expect(result.cacheReadTokens ?? null).toBeNull();
    });

    it('null usage yields null splits, not zeros', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ content: [{ type: 'text', text: 'hi' }], stop_reason: 'end_turn' })
        );
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(result.tokensUsed).toBeNull();
        expect(result.inputTokens).toBeNull();
        expect(result.outputTokens).toBeNull();
    });
});

describe('streaming cancellation', () => {
    /** A Response whose body stays open (generation "in flight") and whose
     *  cancel we can observe — abandoning the stream should cancel it so the
     *  HTTP connection (and billable generation) is actually torn down. */
    function observableBody(chunks: string[], contentType: string): {
        response: Response;
        wasCancelled: () => boolean;
    } {
        let cancelled = false;
        const enc = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                for (const c of chunks) controller.enqueue(enc.encode(c));
                // Intentionally never closed — the stream is still "live".
            },
            cancel() {
                cancelled = true;
            },
        });
        return {
            response: new Response(stream, {
                status: 200,
                headers: { 'content-type': contentType },
            }),
            wasCancelled: () => cancelled,
        };
    }

    it('abandoning OpenAI completeStream mid-iteration cancels the response body', async () => {
        const { response, wasCancelled } = observableBody(
            ['data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}\n\n'],
            'text/event-stream'
        );
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => response);
        const provider = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        for await (const chunk of provider.completeStream([{ role: 'user', content: 'hi' }])) {
            expect(chunk.text).toBe('Hi');
            break; // barge-in: stop consuming mid-stream
        }
        expect(wasCancelled()).toBe(true);
    });

    it('abandoning Ollama completeStream mid-iteration cancels the response body', async () => {
        const { response, wasCancelled } = observableBody(
            ['{"message":{"content":"Hi"},"done":false}\n'],
            'application/x-ndjson'
        );
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => response);
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        for await (const chunk of provider.completeStream([{ role: 'user', content: 'hi' }])) {
            expect(chunk.text).toBe('Hi');
            break;
        }
        expect(wasCancelled()).toBe(true);
    });

    it('Ollama completeStream throws an inline mid-stream error instead of ending empty', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            new Response('{"error":"llama runner process has terminated: exit status 2"}\n', {
                headers: { 'content-type': 'application/x-ndjson' },
            })
        );
        const provider = new OllamaProvider({
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const drain = async () => {
            for await (const _ of provider.completeStream([{ role: 'user', content: 'hi' }])) {
                /* drain */
            }
        };
        await expect(drain()).rejects.toThrow(/Ollama error mid-stream: llama runner process has terminated/);
    });

    it('Anthropic completeStream cancels the body after message_stop ends the stream', async () => {
        const { response, wasCancelled } = observableBody(
            [
                'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}\n\n',
                'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ],
            'text/event-stream'
        );
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => response);
        const provider = new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const result = await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }])
        );
        expect(result.text).toBe('Hi');
        expect(wasCancelled()).toBe(true);
    });

    it('passes CompletionOptions.signal through to fetch on every provider', async () => {
        const controller = new AbortController();
        const { signal } = controller;

        const anthropicFetch = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] })
        );
        await new AnthropicProvider({
            apiKey: 'k',
            fetchImpl: anthropicFetch as unknown as typeof fetch,
        }).complete([{ role: 'user', content: 'hi' }], { signal });
        expect((anthropicFetch.mock.calls[0]?.[1] as RequestInit).signal).toBe(signal);

        const openaiFetch = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] })
        );
        await new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: openaiFetch as unknown as typeof fetch,
        }).complete([{ role: 'user', content: 'hi' }], { signal });
        expect((openaiFetch.mock.calls[0]?.[1] as RequestInit).signal).toBe(signal);

        const ollamaFetch = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({ message: { content: 'ok' }, done_reason: 'stop' })
        );
        await new OllamaProvider({
            fetchImpl: ollamaFetch as unknown as typeof fetch,
        }).complete([{ role: 'user', content: 'hi' }], { signal });
        expect((ollamaFetch.mock.calls[0]?.[1] as RequestInit).signal).toBe(signal);
    });

    it('passes the signal on streaming requests too', async () => {
        const controller = new AbortController();
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse(['data: [DONE]'])
        );
        const provider = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        await collectStream(
            provider.completeStream([{ role: 'user', content: 'hi' }], {
                signal: controller.signal,
            })
        );
        expect((fetchImpl.mock.calls[0]?.[1] as RequestInit).signal).toBe(controller.signal);
    });
});

/**
 * Completion diagnostics (CompletionDiagnostics): a blank turn from an
 * OpenRouter-routed model is explained by how much hidden reasoning streamed
 * past and which upstream host served it. Both blank Kimi K2 turns on
 * 2026-09-05 billed exactly max_tokens with no content; the incident log
 * needs these two numbers to say why (meditation-pal-yi02 / xtgh).
 */
describe('completion diagnostics - hidden reasoning + serving host', () => {
    it('counts streamed delta.reasoning and reports the OpenRouter provider/model', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'data: {"provider":"Novita","model":"moonshotai/kimi-k2","choices":[{"delta":{"reasoning":"Let me think about"}}]}',
                'data: {"provider":"Novita","model":"moonshotai/kimi-k2","choices":[{"delta":{"reasoning":" this carefully"}}]}',
                'data: {"choices":[{"delta":{},"finish_reason":"length"}],"usage":{"prompt_tokens":100,"completion_tokens":400}}',
                'data: [DONE]',
            ])
        );
        const provider = new OpenRouterProvider({
            apiKey: 'k',
            model: 'moonshotai/kimi-k2',
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        const chunks = [];
        for await (const c of provider.completeStream([{ role: 'user', content: 'hi' }])) chunks.push(c);
        expect(chunks.map((c) => c.text).join('')).toBe('');
        const last = chunks[chunks.length - 1]!;
        expect(last.finishReason).toBe('length');
        expect(last.outputTokens).toBe(400);
        expect(last.diagnostics).toEqual({
            reasoningChars: 'Let me think about this carefully'.length,
            servedBy: 'Novita/moonshotai/kimi-k2',
        });
    });

    it('reports message.reasoning and provider on the non-streaming path, zero when absent', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockJsonResponse({
                provider: 'Novita',
                model: 'moonshotai/kimi-k2-0905',
                choices: [{ message: { content: '', reasoning: 'hmm' }, finish_reason: 'length' }],
            })
        );
        const provider = new OpenRouterProvider({ apiKey: 'k', fetchImpl: fetchImpl as unknown as typeof fetch });
        const r = await provider.complete([{ role: 'user', content: 'hi' }]);
        expect(r.diagnostics).toEqual({ reasoningChars: 3, servedBy: 'Novita/moonshotai/kimi-k2-0905' });

        const plain = new OpenAIProvider({
            apiKey: 'k',
            fetchImpl: vi.fn(async (_url: string, _init?: RequestInit) =>
                mockJsonResponse({ choices: [{ message: { content: 'hi' }, finish_reason: 'stop' }] })
            ) as unknown as typeof fetch,
        });
        expect((await plain.complete([{ role: 'user', content: 'hi' }])).diagnostics).toEqual({ reasoningChars: 0 });
    });
});

describe('mid-conversation system entries (phase notes)', () => {
    const OK = { content: [{ type: 'text', text: 'ok' }] };
    const log: Message[] = [
        { role: 'user', content: 'opener instruction' },
        { role: 'system', content: 'Stage note: one' },
        { role: 'assistant', content: 'welcome' },
        { role: 'user', content: 'hello' },
        { role: 'system', content: 'Stage note: two' },
    ];

    function capture(model: string, responses?: Response[]) {
        const bodies: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
        const queue = [...(responses ?? [])];
        const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
            bodies.push(JSON.parse(init!.body as string));
            return queue.shift() ?? mockJsonResponse(OK);
        });
        const provider = new AnthropicProvider({
            apiKey: 'k',
            model,
            fetchImpl: fetchImpl as unknown as typeof fetch,
            maxRetries: 0,
        });
        return { provider, bodies };
    }

    it('knows which models take them', () => {
        expect(supportsMidConversationSystem('claude-fable-5-1')).toBe(true);
        expect(supportsMidConversationSystem('claude-mythos-5')).toBe(true);
        expect(supportsMidConversationSystem('claude-opus-5-5')).toBe(true);
        expect(supportsMidConversationSystem('claude-opus-5')).toBe(true);
        expect(supportsMidConversationSystem('claude-opus-4-8')).toBe(true);
        expect(supportsMidConversationSystem('claude-opus-4-7')).toBe(false);
        expect(supportsMidConversationSystem('claude-sonnet-5-5')).toBe(true);
        expect(supportsMidConversationSystem('claude-sonnet-5')).toBe(false);
        expect(supportsMidConversationSystem('claude-haiku-4-5')).toBe(false);
        expect(supportsMidConversationSystem('claude-haiku-5-5')).toBe(true);
    });

    it('sends them as system messages where the model takes them', async () => {
        const { provider, bodies } = capture('claude-fable-5-1');
        await provider.complete(log, { system: 'S' });
        expect(bodies[0]!.messages.map((m) => m.role)).toEqual(['user', 'system', 'assistant', 'user', 'system']);
        // A system message carries no breakpoint: the tail's lands on the user
        // turn it follows.
        expect(bodies[0]!.messages[4]!.content).toBe('Stage note: two');
        expect(JSON.stringify(bodies[0]!.messages[3]!.content)).toContain('cache_control');
    });

    it('renders them as user text on models without the feature', async () => {
        const { provider, bodies } = capture('claude-sonnet-5');
        await provider.complete(log, { system: 'S' });
        const msgs = bodies[0]!.messages;
        expect(msgs.map((m) => m.role)).toEqual(['user', 'user', 'assistant', 'user', 'user']);
        expect(msgs[1]!.content).toBe('<system-reminder>\nStage note: one\n</system-reminder>');
    });

    it('renders one as user text where its placement is invalid', async () => {
        // The reply to the second note was discarded (a superseded turn), so a
        // user turn follows it directly.
        const { provider, bodies } = capture('claude-fable-5-1');
        await provider.complete([...log, { role: 'user', content: 'again' }], { system: 'S' });
        const roles = bodies[0]!.messages.map((m) => m.role);
        expect(roles).toEqual(['user', 'system', 'assistant', 'user', 'user', 'user']);
    });

    it('falls back to user text for the session when the model rejects them', async () => {
        const rejection = mockJsonResponse(
            { type: 'error', error: { type: 'invalid_request_error', message: "role 'system' is not supported on this model" } },
            { status: 400 }
        );
        const { provider, bodies } = capture('claude-opus-5', [rejection]);
        await provider.complete(log, { system: 'S' });
        await provider.complete(log, { system: 'S' });
        expect(bodies).toHaveLength(3);
        expect(bodies[0]!.messages[1]!.role).toBe('system');
        expect(bodies[1]!.messages[1]!.role).toBe('user');
        expect(bodies[2]!.messages[1]!.role).toBe('user');
    });

    it('rides as user text on OpenAI-compatible and Ollama chats', () => {
        const out = withSystemMessage(log, 'S');
        expect(out.map((m) => m.role)).toEqual(['system', 'user', 'user', 'assistant', 'user', 'user']);
        expect(out[2]!.content).toContain('<system-reminder>');
    });
});

describe('AnthropicProvider - safety-classifier refusals', () => {
    const request = async (model: string, response: Response = mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] })) => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => response);
        const provider = new AnthropicProvider({ apiKey: 'k', model, fetchImpl: fetchImpl as unknown as typeof fetch });
        const result = await provider.complete([{ role: 'user', content: 'hi' }]);
        const init = fetchImpl.mock.calls[0]![1] as RequestInit;
        return {
            result,
            body: JSON.parse(init.body as string),
            headers: init.headers as Record<string, string>,
        };
    };

    it('opts the classifier-running families into the default server-side fallback', async () => {
        for (const model of ['claude-opus-5-5', 'claude-opus-5', 'claude-fable-5-1', 'claude-sonnet-5-5', 'claude-opus-6']) {
            const { body, headers } = await request(model);
            expect(body['fallbacks']).toBe('default');
            expect(headers['anthropic-beta']).toBe('server-side-fallback-2026-07-01');
        }
        for (const model of ['claude-opus-4-8', 'claude-sonnet-5', 'claude-haiku-4-5-20251001', 'claude-3-opus-20240229']) {
            const { body, headers } = await request(model);
            expect(body['fallbacks']).toBeUndefined();
            expect(headers['anthropic-beta']).toBeUndefined();
        }
    });

    it('retries once without the fallback when a model 400s on it, then stays without', async () => {
        const rejection = new Response(
            JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fallbacks: not supported for this model' } }),
            { status: 400, headers: { 'content-type': 'application/json' } }
        );
        const fetchImpl = vi
            .fn()
            .mockImplementationOnce(async () => rejection)
            .mockImplementation(async () => mockJsonResponse({ content: [{ type: 'text', text: 'ok' }] }));
        const provider = new AnthropicProvider({
            apiKey: 'k',
            model: 'claude-opus-7',
            maxRetries: 0,
            fetchImpl: fetchImpl as unknown as typeof fetch,
        });
        expect((await provider.complete([{ role: 'user', content: 'hi' }])).text).toBe('ok');
        await provider.complete([{ role: 'user', content: 'again' }]);
        const bodies = fetchImpl.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));
        expect(bodies.map((b) => b['fallbacks'])).toEqual(['default', undefined, undefined]);
        // The thinking tuning survived: only the fallback was dropped.
        expect(bodies[1]['output_config']).toEqual({ effort: 'low' });
    });

    it('surfaces the refusal category of an unanswered refusal, with no attempts', async () => {
        const { result } = await request(
            'claude-opus-5-5',
            mockJsonResponse({
                model: 'claude-opus-5-5',
                content: [],
                stop_reason: 'refusal',
                stop_details: { type: 'refusal', category: 'reasoning_extraction', explanation: 'x' },
                usage: { input_tokens: 4, output_tokens: 46, output_tokens_details: { thinking_tokens: 46 } },
            })
        );
        expect(result.text).toBe('');
        expect(result.finishReason).toBe('refusal');
        expect(result.diagnostics).toEqual({ refusalCategory: 'reasoning_extraction', thinkingTokens: 46 });
        expect(result.attempts).toBeUndefined();
    });

    it('lists each model that ran when a fallback answered, the answering one at the top-level usage', async () => {
        const { result } = await request(
            'claude-opus-5-5',
            mockJsonResponse({
                model: 'claude-opus-4-8',
                content: [
                    { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } },
                    { type: 'text', text: 'Stay with that.' },
                ],
                stop_reason: 'end_turn',
                stop_details: null,
                usage: {
                    input_tokens: 12,
                    output_tokens: 30,
                    cache_read_input_tokens: 0,
                    cache_creation_input_tokens: 9000,
                    cache_creation: { ephemeral_5m_input_tokens: 9000, ephemeral_1h_input_tokens: 0 },
                    iterations: [
                        { type: 'message', model: 'claude-opus-5-5', input_tokens: 4, output_tokens: 50, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 },
                        { type: 'fallback_message', model: 'claude-opus-4-8', input_tokens: 12, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 9000 },
                    ],
                },
            })
        );
        expect(result.text).toBe('Stay with that.');
        expect(result.diagnostics?.servedBy).toBe('claude-opus-4-8');
        expect(result.attempts).toEqual([
            { model: 'claude-opus-5-5', fallback: false, inputTokens: 4, outputTokens: 50, cacheReadTokens: 9000, cacheCreationTokens: 0, cacheCreation1hTokens: 0 },
            { model: 'claude-opus-4-8', fallback: true, inputTokens: 12, outputTokens: 30, cacheReadTokens: 0, cacheCreationTokens: 9000, cacheCreation1hTokens: 0 },
        ]);
        // Top-level usage stays the answering attempt's alone.
        expect(result.outputTokens).toBe(30);
    });

    it('reads the refusal category and fallback iterations off the stream', async () => {
        const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-opus-5-5","usage":{"input_tokens":4}}}',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"refusal","stop_details":{"type":"refusal","category":"bio","explanation":"x"}},"usage":{"output_tokens":42}}',
                'event: message_stop\ndata: {"type":"message_stop"}',
            ])
        );
        const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5-5', fetchImpl: fetchImpl as unknown as typeof fetch });
        let last: StreamChunk | undefined;
        for await (const chunk of provider.completeStream([{ role: 'user', content: 'hi' }])) last = chunk;
        expect(last?.finishReason).toBe('refusal');
        expect(last?.diagnostics?.refusalCategory).toBe('bio');
        expect(last?.attempts).toBeUndefined();

        const fellBack = vi.fn(async (_url: string, _init?: RequestInit) =>
            mockSseResponse([
                'event: message_start\ndata: {"type":"message_start","message":{"model":"claude-opus-4-8","usage":{"input_tokens":12}}}',
                'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"fallback","from":{"model":"claude-opus-5-5"},"to":{"model":"claude-opus-4-8"}}}',
                'event: content_block_delta\ndata: {"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Breathe."}}',
                'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_details":null},"usage":{"output_tokens":3,"iterations":[{"type":"message","model":"claude-opus-5-5","input_tokens":4,"output_tokens":40},{"type":"fallback_message","model":"claude-opus-4-8","input_tokens":12,"output_tokens":3}]}}',
                'event: message_stop\ndata: {"type":"message_stop"}',
            ])
        );
        const again = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5-5', fetchImpl: fellBack as unknown as typeof fetch });
        let text = '';
        for await (const chunk of again.completeStream([{ role: 'user', content: 'hi' }])) {
            text += chunk.text;
            last = chunk;
        }
        expect(text).toBe('Breathe.');
        expect(last?.diagnostics?.servedBy).toBe('claude-opus-4-8');
        expect(last?.diagnostics?.refusalCategory).toBeUndefined();
        expect(last?.attempts?.map((a) => [a.model, a.fallback, a.outputTokens])).toEqual([
            ['claude-opus-5-5', false, 40],
            ['claude-opus-4-8', true, 3],
        ]);
    });
});

describe('AnthropicProvider.keepAlive', () => {
    const streamed = (): Response =>
        mockSseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":4,"cache_creation_input_tokens":3000}}}',
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Mm."}}',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}',
            'event: message_stop\ndata: {"type":"message_stop"}',
        ]);
    const pinged = (): Response =>
        mockJsonResponse({
            content: [],
            stop_reason: 'max_tokens',
            usage: { input_tokens: 4, output_tokens: 0, cache_read_input_tokens: 3000, cache_creation_input_tokens: 0 },
        });

    // A sit as the log holds it: the opener, a phase note behind it, a turn
    // each way, and the meditator's latest words with a note still trailing.
    const sit: Message[] = [
        { role: 'user', content: 'Open the session warmly.' },
        { role: 'system', content: 'Stage note: stage 1 of 4.' },
        { role: 'assistant', content: 'Welcome.' },
        { role: 'user', content: 'I feel scattered.' },
        { role: 'assistant', content: 'Let that be as it is.' },
        { role: 'user', content: 'There is something heavy in my chest.' },
        { role: 'system', content: 'Stage note: stage 2 of 4.' },
    ];

    function recording(responses: Array<() => Response>) {
        const bodies: Array<Record<string, unknown>> = [];
        const headers: Array<Record<string, string>> = [];
        const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
            bodies.push(JSON.parse(init!.body as string));
            headers.push({ ...(init!.headers as Record<string, string>) });
            return (responses.shift() ?? pinged)();
        });
        return { fetchImpl: fetchImpl as unknown as typeof fetch, bodies, headers, calls: fetchImpl };
    }

    const without = (body: Record<string, unknown>, ...keys: string[]): Record<string, unknown> =>
        Object.fromEntries(Object.entries(body).filter(([k]) => !keys.includes(k)));

    it.each([
        ['claude-opus-5-5', 'always-on'],
        ['claude-fable-5-2', 'always-on'],
        ['claude-sonnet-5-5', 'between-tools'],
        ['claude-sonnet-5-6', 'always-on'],
        ['claude-haiku-5-5', 'opt-out'],
        ['claude-opus-5', 'opt-out'],
        ['claude-haiku-4-5', 'none'],
    ])('sends the real request for the same messages, but max_tokens 0 and not streamed (%s, %s)', async (model) => {
        const rec = recording([streamed, pinged]);
        const provider = new AnthropicProvider({ apiKey: 'k', model, directBrowserAccess: true, fetchImpl: rec.fetchImpl });
        const options = { system: 'You are a meditation facilitator.' };
        for await (const _chunk of provider.completeStream(sit, options)) {
            /* drain */
        }
        const ping = await provider.keepAlive(sit, options);

        const [real, keep] = rec.bodies as [Record<string, unknown>, Record<string, unknown>];
        expect(real['stream']).toBe(true);
        expect(keep['max_tokens']).toBe(0);
        expect(keep['stream']).toBeUndefined();
        expect(without(keep, 'max_tokens', 'stream')).toEqual(without(real, 'max_tokens', 'stream'));
        // Same headers, the betas included; only the stream's accept differs.
        expect(without(rec.headers[1]!, 'accept')).toEqual(without(rec.headers[0]!, 'accept'));
        expect(ping).toMatchObject({ text: '', finishReason: 'max_tokens', outputTokens: 0, cacheReadTokens: 3000 });
    });

    it('ignores the max_tokens the real call asked for', async () => {
        const rec = recording([pinged]);
        const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-opus-5-5', fetchImpl: rec.fetchImpl });
        await provider.keepAlive(sit, { system: 's', maxTokens: 80 });
        expect(rec.bodies[0]!['max_tokens']).toBe(0);
    });

    it('follows a fallback the real calls already took (system notes as user text)', async () => {
        const rejection = () =>
            new Response(JSON.stringify({ error: { message: "role 'system' is not supported on this model" } }), { status: 400 });
        const rec = recording([rejection, streamed, pinged]);
        const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-sonnet-5-5', maxRetries: 0, fetchImpl: rec.fetchImpl });
        for await (const _chunk of provider.completeStream(sit, { system: 's' })) {
            /* drain */
        }
        await provider.keepAlive(sit, { system: 's' });
        const [, real, keep] = rec.bodies as Array<Record<string, unknown>>;
        expect(without(keep!, 'max_tokens', 'stream')).toEqual(without(real!, 'max_tokens', 'stream'));
        expect(JSON.stringify(keep!['messages'])).not.toContain('"role":"system"');
    });

    it('one try, and a refusal changes nothing the real turns send', async () => {
        const blamesThinking = () =>
            new Response(JSON.stringify({ error: { message: 'thinking: not supported with max_tokens 0' } }), { status: 400 });
        const overloaded = () => new Response('{"error":{"type":"overloaded_error"}}', { status: 529 });
        const rec = recording([blamesThinking, overloaded, streamed]);
        const provider = new AnthropicProvider({ apiKey: 'k', model: 'claude-sonnet-5-5', fetchImpl: rec.fetchImpl, sleepImpl: async () => {} });
        await expect(provider.keepAlive(sit, { system: 's' })).rejects.toThrow(/400/);
        await expect(provider.keepAlive(sit, { system: 's' })).rejects.toThrow(/529/);
        expect(rec.calls).toHaveBeenCalledTimes(2);
        for await (const _chunk of provider.completeStream(sit, { system: 's' })) {
            /* drain */
        }
        // The turn still carries its tuning and its fallback.
        expect(rec.bodies[2]!['thinking']).toEqual({ type: 'between_tools' });
        expect(rec.bodies[2]!['fallbacks']).toBe('default');
    });
});
