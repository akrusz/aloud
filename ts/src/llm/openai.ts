/**
 * OpenAI-compatible chat completions provider. Direct fetch, no SDK, so it runs
 * unchanged in Node, the browser, and Capacitor. One adapter covers OpenAI,
 * OpenRouter, Venice, and Groq, which share the wire format and differ only in
 * base URL and default model; the named exports at the bottom bake those in.
 */

import {
    withSystemMessage,
    type CompletionOptions,
    type CompletionResult,
    type LLMProvider,
    type Message,
    type StreamChunk,
} from './base.js';
import { fetchWithRetry, retryOptions, type RetryOptions, type SleepFn } from './retry.js';
import { iterateSseEvents, safeJson } from './sse.js';

const OPENAI_BASE_URL = 'https://api.openai.com/v1';
/** What a session on the user's own OpenAI key runs when no model is named,
 *  and what the picker pre-selects for that key when it cannot read the
 *  hosted catalog (ui model-picker.ts ownKeyDefault). OpenAI's mid tier:
 *  $1/$5, takes effort 'none'. */
export const OPENAI_DEFAULT_MODEL = 'gpt-6.1-terra';
const DEFAULT_MAX_TOKENS = 300;

/** OpenAI reasoning-model families (gpt-5 and later, o1/o3/o4-mini). They reject
 *  `max_tokens` (requiring `max_completion_tokens`) and accept
 *  `reasoning_effort`. Bare names only: vendor-prefixed IDs like "openai/gpt-5"
 *  on OpenRouter must not match, since OpenRouter has its own reasoning
 *  controls and still expects `max_tokens`. */
const REASONING_MODEL_RE = /^(gpt-([5-9]|\d{2,})|o\d)/;

/** OpenAI models that cannot stop reasoning: Astra at every version, and Sol
 *  from 6.1 on (6 Sol still takes 'none'). Each 400s on both 'none' and
 *  'minimal' (probed Nov 2026 on 6 Astra, 6.2 Astra, 6.1 Sol, 6.2 Sol; Dec 2026
 *  on 6.3 Astra). */
const ALWAYS_REASONING_RE = /^gpt-[\d.]+-astra|^gpt-(6\.[1-9]|[7-9]|\d{2,})[\d.]*-sol/;

/** Lowest `reasoning_effort` each OpenAI reasoning family accepts (probed July
 *  2026; each family 400s on the others' floor): gpt-5.x and gpt-6 take 'none'
 *  and reject 'minimal', the bare gpt-5 family is the reverse, and o-series and
 *  ALWAYS_REASONING_RE reject both, leaving 'low'. */
function lowestReasoningEffort(model: string): 'none' | 'minimal' | 'low' {
    if (/^o\d/.test(model) || ALWAYS_REASONING_RE.test(model)) return 'low';
    if (/^gpt-(5\.\d|[6-9]|\d{2,})/.test(model)) return 'none';
    return 'minimal';
}

/** An OpenAI model that reasons before every reply even at its lowest effort,
 *  and bills that reasoning as output: the hosted meter gives its turns
 *  max_tokens headroom, as for Anthropic's always-on thinkers (server
 *  pricing/meter.ts reasoningMandatory). */
export function openaiReasoningMandatory(model: string): boolean {
    return lowestReasoningEffort(model) === 'low';
}

export interface OpenAIProviderOptions {
    apiKey: string;
    model?: string;
    maxTokens?: number;
    /**
     * Base URL ending at `/v1`, no trailing slash. Default api.openai.com;
     * override for OpenRouter, Venice, Groq, or Google.
     */
    baseUrl?: string;
    /**
     * Extra body fields merged into the request, e.g. Venice's
     * `venice_parameters.include_venice_system_prompt: false`.
     */
    extraBody?: Record<string, unknown>;
    /**
     * Completion tokens added to max_tokens on top of the caller's content
     * budget, for models whose always-on reasoning bills against max_tokens
     * (OPENROUTER_MANDATORY_REASONING). Without headroom the thinking preamble
     * can eat the whole budget and the turn returns EMPTY with finish_reason
     * "length"; kimi-k3 spends ~100-300 reasoning tokens even at effort:'low'
     * and ignores reasoning.max_tokens caps.
     */
    reasoningHeadroom?: number;
    /** Override fetch for testing. */
    fetchImpl?: typeof fetch;
    /** Retries on transient upstream failures (429 / 5xx / network), default 3
     *  (retry.ts). */
    maxRetries?: number;
    /** Override the inter-retry sleep (tests inject a no-op to stay fast). */
    sleepImpl?: SleepFn;
}

interface OpenAIUsage {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    /** Cached-prompt breakdown, surfaced by OpenAI and OpenRouter for models
     *  with implicit prompt caching (Gemini, DeepSeek). `cached_tokens` is the
     *  portion of prompt_tokens served from cache, billed far cheaper, so it's
     *  split out for the cost model. `cache_write_tokens` (GPT-5.6+) is the
     *  portion written TO cache at 1.25x input; absent on older models, where
     *  writes are free. */
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
}

interface OpenAIChatResponse {
    choices?: Array<{
        /** `reasoning` is OpenRouter's normalized field for a provider's
         *  hidden thinking (a <think> block, or a native reasoning channel). */
        message?: { content?: string | null; reasoning?: string | null };
        finish_reason?: string | null;
    }>;
    usage?: OpenAIUsage;
    error?: OpenAIInlineError;
    /** OpenRouter: the upstream host that served the call, and the model it
     *  actually ran (a `models` fallback may differ from the request). */
    provider?: string;
    model?: string;
}

function servedByOf(r: { provider?: string; model?: string }): string | undefined {
    if (!r.provider && !r.model) return undefined;
    return [r.provider, r.model].filter(Boolean).join('/');
}

export class OpenAIProvider implements LLMProvider {
    readonly model: string;
    readonly maxTokens: number;
    private readonly apiKey: string;
    private readonly baseUrl: string;
    private readonly extraBody: Record<string, unknown> | undefined;
    private readonly reasoningHeadroom: number;
    private readonly fetchImpl: typeof fetch;
    private readonly retry: RetryOptions;

    constructor(options: OpenAIProviderOptions) {
        const baseUrl = (options.baseUrl ?? OPENAI_BASE_URL).replace(/\/+$/, '');
        if (!options.apiKey) throw new Error(`API key required for ${baseUrl}.`);
        this.apiKey = options.apiKey;
        this.model = options.model ?? OPENAI_DEFAULT_MODEL;
        this.maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS;
        this.baseUrl = baseUrl;
        this.extraBody = options.extraBody;
        this.reasoningHeadroom = options.reasoningHeadroom ?? 0;
        this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
        this.retry = retryOptions(options);
    }

    private buildRequest(
        messages: Message[],
        options: CompletionOptions,
        stream: boolean
    ): RequestInit {
        // OpenAI reasoning models reject legacy `max_tokens` and require
        // `max_completion_tokens`, which OpenAI accepts for all current chat
        // models, so use it for those models or any direct api.openai.com call.
        // Other compatible providers still expect `max_tokens`.
        const openaiDirect = this.baseUrl === OPENAI_BASE_URL;
        const reasoningModel = REASONING_MODEL_RE.test(this.model);
        const maxTokens = (options.maxTokens ?? this.maxTokens) + this.reasoningHeadroom;

        const body: Record<string, unknown> = {
            model: this.model,
            messages: withSystemMessage(messages, options.system),
            ...(openaiDirect || reasoningModel
                ? { max_completion_tokens: maxTokens }
                : { max_tokens: maxTokens }),
            // A spoken meditation turn gains nothing from reasoning tokens,
            // which only add latency and cost (as with OpenRouter's
            // `reasoning.enabled: false` and Gemini's `reasoning_effort:"none"`
            // below). Each family has its own floor (lowestReasoningEffort), and
            // non-reasoning models reject the param, hence the gate. extraBody
            // merges after, so callers can override.
            ...(reasoningModel && { reasoning_effort: lowestReasoningEffort(this.model) }),
            ...(stream && {
                stream: true,
                // Groq and Together need this to report usage on the final
                // chunk; OpenAI recognizes it, others ignore it.
                stream_options: { include_usage: true },
            }),
        };
        if (this.extraBody) Object.assign(body, this.extraBody);

        const headers: Record<string, string> = {
            'content-type': 'application/json',
            authorization: `Bearer ${this.apiKey}`,
        };
        if (stream) headers['accept'] = 'text/event-stream';

        return {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            ...(options.signal && { signal: options.signal }),
        };
    }

    /** POST /chat/completions; resolves to an ok response or throws. */
    private async post(messages: Message[], options: CompletionOptions, stream: boolean): Promise<Response> {
        const response = await fetchWithRetry(
            this.fetchImpl,
            `${this.baseUrl}/chat/completions`,
            this.buildRequest(messages, options, stream),
            this.retry
        );
        if (!response.ok) {
            const detail = await response.text().catch(() => '');
            throw new Error(`OpenAI-compatible API error ${response.status}: ${detail}`);
        }
        return response;
    }

    async complete(
        messages: Message[],
        options: CompletionOptions = {}
    ): Promise<CompletionResult> {
        const data = (await (await this.post(messages, options, false)).json()) as OpenAIChatResponse;
        if (data.error) throw new Error(inlineErrorMessage(data.error, 'in body'));
        const choice = data.choices?.[0];
        const text = choice?.message?.content ?? '';
        const servedBy = servedByOf(data);

        return {
            text,
            finishReason: choice?.finish_reason ?? null,
            ...usageToResult(data.usage),
            diagnostics: {
                reasoningChars: choice?.message?.reasoning?.length ?? 0,
                ...(servedBy ? { servedBy } : {}),
            },
        };
    }

    async *completeStream(
        messages: Message[],
        options: CompletionOptions = {}
    ): AsyncIterable<StreamChunk> {
        const response = await this.post(messages, options, true);

        let finishReason: string | null = null;
        let usage: OpenAIUsage | undefined;
        // Hidden reasoning is never spoken, but its size explains a blank turn
        // (see CompletionDiagnostics), so count it as it streams past.
        let reasoningChars = 0;
        let servedBy: string | undefined;

        for await (const evt of iterateSseEvents(response)) {
            const raw = evt.data.trim();
            if (raw === '[DONE]') break;
            const parsed = safeJson<OpenAIStreamChunk>(raw);
            if (!parsed) continue;
            if (parsed.error) throw new Error(inlineErrorMessage(parsed.error, 'mid-stream'));
            servedBy ??= servedByOf(parsed);
            const choice = parsed.choices?.[0];
            const text = choice?.delta?.content;
            if (typeof text === 'string' && text.length > 0) {
                yield { text, done: false };
            }
            if (typeof choice?.delta?.reasoning === 'string') reasoningChars += choice.delta.reasoning.length;
            if (choice?.finish_reason) finishReason = choice.finish_reason;
            if (parsed.usage) usage = parsed.usage;
        }

        yield {
            text: '',
            done: true,
            finishReason,
            ...usageToResult(usage),
            diagnostics: { reasoningChars, ...(servedBy ? { servedBy } : {}) },
        };
    }
}

/**
 * Map an OpenAI-compatible usage object to the CompletionResult split.
 * `tokensUsed` is the provider-reported total. Cached prompt tokens
 * (prompt_tokens_details.cached_tokens) are split out as cacheRead and
 * subtracted from inputTokens, leaving it the FRESH full-price portion: cache
 * reads are ~75-98% cheaper, so collapsing them would mis-bill cache-friendly
 * value models. Cache writes (cache_write_tokens, GPT-5.6+, 1.25x input) are
 * split out the same way; older models don't report it, so cacheCreation stays
 * null.
 */
function usageToResult(usage: OpenAIUsage | undefined): {
    tokensUsed: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    cacheReadTokens: number | null;
    cacheCreationTokens: number | null;
} {
    if (!usage) {
        return {
            tokensUsed: null,
            inputTokens: null,
            outputTokens: null,
            cacheReadTokens: null,
            cacheCreationTokens: null,
        };
    }
    const cached = usage.prompt_tokens_details?.cached_tokens ?? 0;
    const written = usage.prompt_tokens_details?.cache_write_tokens ?? 0;
    const prompt = usage.prompt_tokens ?? null;
    return {
        tokensUsed: usage.total_tokens ?? null,
        inputTokens: prompt === null ? null : prompt - cached - written,
        outputTokens: usage.completion_tokens ?? null,
        cacheReadTokens: cached > 0 ? cached : null,
        cacheCreationTokens: written > 0 ? written : null,
    };
}

interface OpenAIStreamChunk {
    choices?: Array<{
        delta?: { content?: string; reasoning?: string | null };
        finish_reason?: string | null;
    }>;
    usage?: OpenAIUsage;
    error?: OpenAIInlineError;
    provider?: string;
    model?: string;
}

/**
 * An upstream failure reported INSIDE a 200 response. OpenRouter does this once
 * the stream has started (a host dropping mid-generation arrives as a chunk with
 * `error` and finish_reason "error"), and for some routing failures on the
 * non-streaming path too. Ignoring the field turns the failure into a silent
 * empty completion - "The model returned an empty response" with nothing in
 * any log (meditation-pal-yi02) - so both paths throw on it instead.
 */
interface OpenAIInlineError {
    message?: string;
    code?: number | string;
}

function inlineErrorMessage(err: OpenAIInlineError, phase: string): string {
    const detail = err.message ?? JSON.stringify(err);
    return `OpenAI-compatible API error ${phase}${err.code !== undefined ? ` (${err.code})` : ''}: ${detail}`;
}

/**
 * Returns an OpenAIProvider subclass with a provider's default base URL and
 * model baked in; callers can still override either at construction.
 */
function preconfigured(defaults: {
    baseUrl: string;
    defaultModel: string;
    extraBody?: Record<string, unknown>;
}): new (options: OpenAIProviderOptions) => OpenAIProvider {
    return class extends OpenAIProvider {
        constructor(options: OpenAIProviderOptions) {
            super({
                ...options,
                baseUrl: options.baseUrl ?? defaults.baseUrl,
                model: options.model ?? defaults.defaultModel,
                ...(defaults.extraBody && {
                    extraBody: { ...defaults.extraBody, ...(options.extraBody ?? {}) },
                }),
            });
        }
    };
}

/** OpenRouter models with always-on reasoning: `reasoning: {enabled: false}`
 *  400s ("Reasoning is mandatory for this endpoint and cannot be disabled",
 *  kimi-k3). Pin the lowest effort instead (both list `reasoning`/
 *  `reasoning_effort` in supported_parameters), as anthropic.ts does with
 *  thinkingPolicy 'always-on': shortest think-before-speak, fewest billed tokens. */
const OPENROUTER_MANDATORY_REASONING = new Set(['moonshotai/kimi-k3']);

/** OpenRouter models whose only endpoints don't support the `reasoning`
 *  parameter at all: send nothing, not `{enabled: false}`. Kimi K2 0711
 *  (Novita, fp8) has no reasoning, but sending the param intermittently flipped
 *  the endpoint into a thinking-style template (~10% of measured openers): the
 *  model narrates its planning, which either blanks the turn (all tokens billed
 *  as reasoning_tokens, finish "length") or gets SPOKEN when a "[WAIT:Nm]"
 *  prefix comes before the think block. 0/40 anomalies omitted vs 4/42 with. */
const OPENROUTER_REASONING_UNSUPPORTED = new Set(['moonshotai/kimi-k2']);

/** OpenRouter models that reason UNINVITED some of the time: their only host
 *  offers no reasoning parameter, so it can't be turned down, and when the
 *  template flips into a think block the whole content budget goes to it -
 *  both blank Kimi K2 turns on 2026-09-05 billed exactly max_tokens with zero
 *  content (finish "length"). Headroom lets the answer arrive behind the
 *  preamble; a flipped turn then costs a few hundred extra output tokens on a
 *  cheap model instead of a retry. The incident log's reasoning_chars says
 *  how often it happens (meditation-pal-yi02).
 *
 *  Kimi K2.6 does it with reasoning turned off, about 1 turn in 20 on every
 *  host tried (14 of 336, 2026-11-25), and in the CONTENT: 140 to 850 tokens
 *  opening "The user ...", then the reply, behind a lone </think> on
 *  CoreWeave and behind nothing at all on Crusoe, DeepInfra and DigitalOcean.
 *  The same turns do it on each host (a wandering mind, a choice of what to
 *  follow), so no host avoids it. Without headroom the cap lands mid-thought
 *  and the turn is blank or a cut-off line. What keeps the thinking from the
 *  speaker is facilitation/reasoning.ts, and on aloud cloud, ahead of it,
 *  server providers/withheld-thinking.ts. */
const OPENROUTER_UNINVITED_REASONING = new Set(['moonshotai/kimi-k2', 'moonshotai/kimi-k2.6']);

const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_DEFAULT_MODEL = 'deepseek/deepseek-v3.2';

/** Completion-token headroom for mandatory-reasoning models. Observed kimi-k3
 *  preambles run 100-300 tokens at effort:'low', so 1024 leaves >3x margin
 *  against a blanked turn while bounding worst-case output spend. The headroom
 *  raises the ceiling only, not typical usage. */
const MANDATORY_REASONING_HEADROOM = 1024;

/** Headroom for OPENROUTER_UNINVITED_REASONING. Wider than the mandatory
 *  case because the preamble length is unmeasured: the flipped Kimi K2 turns
 *  spent a full 400-token budget without reaching content. ~$0.005 worst
 *  case per flipped turn at K2's output price; the incident log's
 *  reasoning_chars will say what it actually runs, then this can shrink. */
const UNINVITED_REASONING_HEADROOM = 2048;

/** OpenRouter: multi-vendor LLM proxy. */
export class OpenRouterProvider extends OpenAIProvider {
    constructor(options: OpenAIProviderOptions) {
        const model = options.model ?? OPENROUTER_DEFAULT_MODEL;
        const mandatoryReasoning = OPENROUTER_MANDATORY_REASONING.has(model);
        const headroom = mandatoryReasoning
            ? MANDATORY_REASONING_HEADROOM
            : OPENROUTER_UNINVITED_REASONING.has(model)
              ? UNINVITED_REASONING_HEADROOM
              : 0;
        super({
            ...options,
            baseUrl: options.baseUrl ?? OPENROUTER_BASE_URL,
            model,
            ...(headroom > 0 && {
                reasoningHeadroom: options.reasoningHeadroom ?? headroom,
            }),
            // aloud never wants chain-of-thought: it only adds latency and cost.
            // Several routable models (deepseek-v3.2) reason by default, and
            // OpenRouter normalizes `reasoning.enabled` across vendors. Models
            // that refuse to disable get effort:'low'
            // (OPENROUTER_MANDATORY_REASONING); models whose endpoints don't
            // take the param get nothing (OPENROUTER_REASONING_UNSUPPORTED).
            extraBody: {
                ...(OPENROUTER_REASONING_UNSUPPORTED.has(model)
                    ? {}
                    : { reasoning: mandatoryReasoning ? { effort: 'low' } : { enabled: false } }),
                ...(options.extraBody ?? {}),
            },
        });
    }
}

/** Venice: privacy-focused open-weights inference. */
export const VeniceProvider = preconfigured({
    baseUrl: 'https://api.venice.ai/api/v1',
    defaultModel: 'llama-3.3-70b',
    // Suppress Venice's stock system prompt so our facilitator prompt wins.
    extraBody: { venice_parameters: { include_venice_system_prompt: false } },
});

/** Groq: fast inference on open-weights models. */
export const GroqProvider = preconfigured({
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
});

const GOOGLE_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const GOOGLE_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

/** Lowest `reasoning_effort` each Gemini generation takes on the OpenAI-compat
 *  endpoint. 2.x maps 'none' to thinking off. 3.0-3.7 400 on 'none' ("Request
 *  contains an invalid argument") and bottom out at 'minimal', which billed no
 *  reasoning tokens on 3.5 Flash-Lite (probed Oct 2026). 3.8 and 4.x flip
 *  back: they 400 on 'minimal' and take 'none' (probed Nov 2026), which turns
 *  3.8 Flash's thinking off but still leaves 4 Hydrogen ~150 hidden thinking
 *  tokens a turn - counted in total_tokens, NOT in completion_tokens. */
function geminiReasoningFloor(model: string): 'none' | 'minimal' {
    const gen = /^gemini-(\d+)(?:\.(\d+))?/.exec(model);
    if (!gen) return 'none';
    const major = Number(gen[1]);
    const minor = Number(gen[2] ?? 0);
    return major === 3 && minor < 8 ? 'minimal' : 'none';
}

/** Google Gemini via its OpenAI-compatible endpoint, direct (no OpenRouter
 *  fee). Gemini caches prompts implicitly and reports it as
 *  prompt_tokens_details.cached_tokens, parsed by usageToResult. */
export class GoogleProvider extends OpenAIProvider {
    constructor(options: OpenAIProviderOptions) {
        const model = options.model ?? GOOGLE_DEFAULT_MODEL;
        super({
            ...options,
            baseUrl: options.baseUrl ?? GOOGLE_BASE_URL,
            model,
            // Gemini "thinking" off, or as near as the model allows: 2.5 Flash
            // reasons by default, and being explicit stops a model swap
            // silently turning it on.
            extraBody: { reasoning_effort: geminiReasoningFloor(model), ...(options.extraBody ?? {}) },
        });
    }
}
