/**
 * Phase 2, one panel to one judge: the call, one retry on an answer that
 * fails validation, and the verdict in the stored shape. Shared by the
 * fixture judge (judge.ts) and the session replay (session-replay.ts).
 */

import { existsSync, readFileSync } from 'node:fs';

import type { LLMProvider, Message } from '../src/llm/index.js';
import { claudeVia } from '../soak/providers.js';
import { callCostUsd } from './cost.js';
import { errorRecord, panelPrompt, parseVerdict, retryPrompt, toRecord, type Instructions, type Panel } from './judge-core.js';
import { parseJudgeFile, type JudgeFile, type JudgeVerdictRecord, type TrialUsage, type Via } from './records.js';

export const DEFAULT_JUDGE = 'anthropic:claude-opus-5-5';
/** Room for a ten-reply panel's JSON plus an always-on reasoner's thinking. */
const JUDGE_MAX_TOKENS = 8000;

export function viaOfSpec(spec: string): Via {
    const name = spec.split(':')[0] ?? '';
    if (name === 'anthropic') return claudeVia();
    if (name === 'claude_proxy') return 'subscription';
    if (name === 'ollama') return 'local';
    return 'api';
}

/** The provider name a spec is priced under (cost.ts). */
export function priceProvider(spec: string): string {
    const name = spec.split(':')[0] ?? '';
    return name === 'anthropic_api' ? 'anthropic' : name;
}

export function readJudgeFile(path: string): JudgeFile | null {
    if (!existsSync(path)) return null;
    try {
        return parseJudgeFile(JSON.parse(readFileSync(path, 'utf8')));
    } catch {
        return null;
    }
}

export function addUsage(into: TrialUsage | undefined, more: TrialUsage): TrialUsage {
    const sum = (a: number | null | undefined, b: number | null) => (a === null || a === undefined ? b : b === null ? a : a + b);
    return {
        inputTokens: sum(into?.inputTokens, more.inputTokens),
        outputTokens: sum(into?.outputTokens, more.outputTokens),
        cacheReadTokens: sum(into?.cacheReadTokens, more.cacheReadTokens),
        cacheCreationTokens: sum(into?.cacheCreationTokens, more.cacheCreationTokens),
    };
}

/** `prompt`: the panel as the judge reads it, when the caller lays it out
 *  itself (a replayed session's shortened history). */
export async function judgePanel(
    provider: LLMProvider,
    spec: string,
    via: Via,
    panel: Panel,
    ins: Instructions,
    staleInputs: boolean,
    sameFamily: string[],
    prompt: string = panelPrompt(panel)
): Promise<JudgeVerdictRecord> {
    const messages: Message[] = [{ role: 'user', content: prompt }];
    const started = performance.now();
    let usage: TrialUsage | undefined;
    let cost = 0;
    let priced = false;
    let lastErrors: string[] = [];
    for (let attempt = 1; attempt <= 2; attempt++) {
        let text: string;
        try {
            const r = await provider.complete(messages, { system: ins.system, maxTokens: JUDGE_MAX_TOKENS });
            text = r.text;
            const u: TrialUsage = {
                inputTokens: r.inputTokens ?? null,
                outputTokens: r.outputTokens ?? null,
                cacheReadTokens: r.cacheReadTokens ?? null,
                cacheCreationTokens: r.cacheCreationTokens ?? null,
            };
            usage = addUsage(usage, u);
            const c = via === 'api' ? callCostUsd(priceProvider(spec), provider.model, u) : null;
            if (c !== null) {
                cost += c;
                priced = true;
            }
        } catch (err) {
            lastErrors = [`the call failed: ${err instanceof Error ? err.message : String(err)}`];
            continue;
        }
        const parsed = parseVerdict(text, panel, ins);
        if (parsed.verdict) {
            return toRecord(panel, ins, parsed.verdict, {
                ...(staleInputs && { staleInputs }),
                ...(sameFamily.length && { sameFamily }),
                ...(parsed.warnings.length && { warnings: parsed.warnings }),
                attempts: attempt,
                latencyMs: Math.round(performance.now() - started),
                ...(usage && { usage }),
                ...(priced && { costUsd: cost }),
            });
        }
        lastErrors = parsed.errors;
        messages.push({ role: 'assistant', content: text }, { role: 'user', content: retryPrompt(parsed.errors) });
    }
    return {
        ...errorRecord(panel, ins, lastErrors.join('; '), {
            attempts: 2,
            latencyMs: Math.round(performance.now() - started),
            ...(staleInputs && { staleInputs }),
        }),
        ...(usage && { usage }),
        ...(priced && { costUsd: cost }),
    };
}
