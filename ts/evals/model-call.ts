/**
 * A roster model (models.ts) as a provider, and one timed call to it: shared
 * by Phase 1 (protocol-eval.ts) and the session replay (session-replay.ts), so
 * both reach a model the same way and record latency and usage alike.
 */

import {
    OpenAIProvider,
    GoogleProvider,
    OpenRouterProvider,
    OllamaProvider,
    type CompletionOptions,
    type CompletionResult,
    type LLMProvider,
    type Message,
} from '@aloud/core/llm';

import { claudeVia, openRouterExtra, scriptClaude } from '../soak/providers.js';
import type { EvalModel } from './models.js';
import type { TrialUsage, Via } from './records.js';

export function buildProvider(m: EvalModel): LLMProvider {
    const need = (...names: string[]): string => {
        for (const name of names) {
            const v = process.env[name];
            if (v) return v;
        }
        throw new Error(`${names.join(' or ')} is unset (needed for ${m.id})`);
    };
    switch (m.provider) {
        case 'anthropic':
            return scriptClaude(m.model);
        case 'openai':
            return new OpenAIProvider({ apiKey: need('OPENAI_API_KEY'), model: m.model });
        case 'google':
            // server/.env names it GEMINI_API_KEY.
            return new GoogleProvider({ apiKey: need('GOOGLE_API_KEY', 'GEMINI_API_KEY'), model: m.model });
        case 'openrouter':
            return new OpenRouterProvider({
                apiKey: need('OPENROUTER_API_KEY'),
                model: m.model,
                ...openRouterExtra(m.model),
            });
        case 'ollama':
            // No key: local daemon. maxTokens matches runTrial's per-call cap so
            // a local candidate isn't scored on a shorter leash than the rest.
            return new OllamaProvider({ model: m.model, maxTokens: 400 });
        default:
            throw new Error(`no eval wiring for provider ${m.provider}`);
    }
}

export function viaFor(m: EvalModel): Via {
    if (m.provider === 'anthropic') return claudeVia();
    return m.provider === 'ollama' ? 'local' : 'api';
}

/** Streams when the provider can, so the time to the first text is measured:
 *  in a spoken turn loop the first sentence is what the listener waits for. */
export async function call(
    provider: LLMProvider,
    messages: Message[],
    options: CompletionOptions,
    started: number
): Promise<{ result: CompletionResult; firstTextMs?: number }> {
    if (!provider.completeStream) return { result: await provider.complete(messages, options) };
    let text = '';
    let firstTextMs: number | undefined;
    let result: CompletionResult = { text: '', finishReason: null, tokensUsed: null };
    for await (const chunk of provider.completeStream(messages, options)) {
        if (chunk.text) {
            firstTextMs ??= Math.round(performance.now() - started);
            text += chunk.text;
        }
        if (chunk.done) {
            result = {
                text: '',
                finishReason: chunk.finishReason ?? null,
                tokensUsed: chunk.tokensUsed ?? null,
                inputTokens: chunk.inputTokens ?? null,
                outputTokens: chunk.outputTokens ?? null,
                cacheReadTokens: chunk.cacheReadTokens ?? null,
                cacheCreationTokens: chunk.cacheCreationTokens ?? null,
                ...(chunk.diagnostics && { diagnostics: chunk.diagnostics }),
            };
        }
    }
    return { result: { ...result, text }, ...(firstTextMs !== undefined && { firstTextMs }) };
}

export function usageOf(r: CompletionResult): TrialUsage | undefined {
    const usage: TrialUsage = {
        inputTokens: r.inputTokens ?? null,
        outputTokens: r.outputTokens ?? null,
        cacheReadTokens: r.cacheReadTokens ?? null,
        cacheCreationTokens: r.cacheCreationTokens ?? null,
    };
    return Object.values(usage).some((v) => v !== null) ? usage : undefined;
}

export async function pool(tasks: Array<() => Promise<void>>, size: number): Promise<void> {
    let next = 0;
    const worker = async () => {
        while (next < tasks.length) {
            const task = tasks[next++] as () => Promise<void>;
            await task();
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(size, tasks.length)) }, worker));
}
