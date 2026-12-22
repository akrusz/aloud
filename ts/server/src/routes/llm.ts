/**
 * POST /cloud/v1/llm/complete, the metered proxy. Hot path; sees meditation
 * content (forwarded, never stored; logger.ts).
 *
 * Per turn:
 *   1. rate-guard the account (meditation-pal-2yb)
 *   2. validate provider+model against the allowlist (no billing arbitrary models)
 *   3. place a pre-auth hold (meditation-pal-8sj)
 *   4. forward to the provider, reusing core's usage parsing
 *   5. settle the hold to the ACTUAL metered cost, held to the account's
 *      running LLM minimum (FloorTally), releasing the remainder
 *
 * Streaming (SSE) and non-streaming both return creditsCharged +
 * creditsRemaining so the client's cost meter (meditation-pal-14s) updates
 * without a second round-trip.
 *
 * POST /cloud/v1/llm/keepalive, the prompt-cache keep-alive, is at the end.
 */

import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
    apiError,
    type CompleteChunk,
    type CompleteRequest,
    type CompleteResponse,
    type KeepAliveRequest,
    type KeepAliveResponse,
    type ProviderId,
} from '../contract.js';
import type { Deps } from '../deps.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import { isMeteredBlocked, FREE_LIMIT_MESSAGE, BILLING_PAUSED_FINISH } from '../admin/runtime-config.js';
import { isModelAllowed, allowedModels, pricingFor } from '../pricing/providers.js';
import {
    estimatePingCredits,
    estimateTurnCredits,
    holdAgainstBalance,
    holdTarget,
    llmFloorUsdFor,
    priceLlmTurn,
    turnMaxTokens,
    usdToCredits,
    MAX_UNCOVERED_CREDITS,
    USD_PER_CREDIT,
} from '../pricing/meter.js';
import { usageOf } from '../providers/forward.js';
import { chargeUpfront, gateUpfront } from './upfront-charge.js';
import { InsufficientCreditsError } from '../credits/ledger.js';
import { recordUsage } from '../credits/usage.js';
import { serverIncidents } from '../credits/incidents.js';
import { activeRetreatCoverage } from '../credits/retreat.js';
import type { LlmUsage } from '@aloud/core/facilitation';
import type { CompletionDiagnostics, CompletionResult, StreamChunk } from '@aloud/core/llm';
import { log } from '../logger.js';
import { errorJson, tooManyRequests, sessionIdOf } from '../http.js';

/** A turn's incident detail: the finish reason plus the output tokens billed
 *  for it. "length" with hundreds of output tokens and no text is the
 *  reasoning-ate-the-budget signature. */
function completionDetail(
    finishReason: string | null,
    usage: LlmUsage,
    diagnostics: CompletionDiagnostics | undefined,
    extra: string[] = []
): string {
    const parts = [
        `finish=${finishReason ?? 'null'}`,
        `tokens_out=${usage.tokensOut ?? 0}`,
        `tokens_in=${usage.tokensIn ?? 0}`,
        ...extra,
    ];
    if (diagnostics?.thinkingTokens !== undefined) parts.push(`thinking_tokens=${diagnostics.thinkingTokens}`);
    if (diagnostics?.refusalCategory !== undefined) parts.push(`refusal=${diagnostics.refusalCategory ?? 'null'}`);
    if (diagnostics?.reasoningChars !== undefined) parts.push(`reasoning_chars=${diagnostics.reasoningChars}`);
    if (diagnostics?.servedBy) parts.push(`served=${diagnostics.servedBy}`);
    return parts.join(' ');
}

/** Did the provider stop at max_tokens? Anthropic says "max_tokens", the
 *  OpenAI-compatible APIs "length", Gemini "MAX_TOKENS". */
function hitOutputLimit(finishReason: string | null): boolean {
    return finishReason !== null && /^(max_tokens|length)$/i.test(finishReason);
}

/** One model's share of a call: what it ran, and the usage to bill it at. */
interface BilledAttempt {
    model: string;
    usage: LlmUsage;
    /** This model declined (a safety-classifier refusal) and another took over. */
    declined: boolean;
}

/**
 * The models a call ran, each billed at its own rates. One entry unless an
 * Anthropic refusal fell back to another model (CompletionResult.attempts):
 * then the declined attempt and the fallback that answered are each priced
 * as the provider bills them. A model missing from the price table is priced
 * at the requested model's rates rather than billed as free.
 */
function billedAttempts(
    provider: ProviderId,
    model: string,
    source: CompletionResult | StreamChunk
): BilledAttempt[] {
    if (!source.attempts?.length) return [{ model, usage: usageOf(source), declined: false }];
    return source.attempts.map((a) => ({
        model: a.model && pricingFor(provider, a.model) ? a.model : model,
        usage: {
            tokensIn: a.inputTokens,
            tokensOut: a.outputTokens,
            cacheRead: a.cacheReadTokens,
            cacheCreation: a.cacheCreationTokens,
            cacheCreation1h: a.cacheCreation1hTokens,
        },
        declined: !a.fallback,
    }));
}

const ROLES = new Set(['user', 'assistant', 'system']);

/** Is this the message list the contract describes: role + STRING content?
 *  The hold is sized from the text, and the providers also accept content as
 *  an array of blocks, which would be forwarded (and billed to us) while
 *  estimating as nothing. */
function validMessages(messages: unknown): messages is CompleteRequest['messages'] {
    return (
        Array.isArray(messages) &&
        messages.every(
            (m) =>
                m !== null &&
                typeof m === 'object' &&
                ROLES.has((m as { role?: unknown }).role as string) &&
                typeof (m as { content?: unknown }).content === 'string'
        )
    );
}

// Derived from the pricing allowlist so it can't drift: a provider is billable
// exactly when some model of its is. (A hand-kept copy once silently dropped
// 'openai', bouncing every gpt-5.x turn as bad_request.)
const VALID_PROVIDERS = new Set<string>(allowedModels().map((m) => m.provider));

type CallCheck =
    | { ok: true; provider: ProviderId; model: string; messages: CompleteRequest['messages'] }
    | { ok: false; code: 'bad_request' | 'model_not_allowed'; message: string };

/** The checks /complete and /keepalive share: a provider, an allowlisted
 *  model, role + string messages, and a string system prompt if any. */
function checkCall(body: Partial<CompleteRequest>): CallCheck {
    const { provider, model, messages } = body;
    if (!provider || !VALID_PROVIDERS.has(provider) || typeof model !== 'string' || !model || !validMessages(messages)) {
        return { ok: false, code: 'bad_request', message: 'provider, model, messages required' };
    }
    // null is "none", as an absent field is; only a wrong type is refused.
    if (body.system != null && typeof body.system !== 'string') {
        return { ok: false, code: 'bad_request', message: 'system must be a string' };
    }
    if (!isModelAllowed(provider, model)) {
        return { ok: false, code: 'model_not_allowed', message: `model not available on aloud cloud: ${provider}/${model}` };
    }
    return { ok: true, provider, model, messages };
}

export function llmRoutes(deps: Deps): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();

    app.post('/complete', requireAuth(deps), async (c) => {
        const account = c.get('account');

        if (!deps.rateGuard.allow(account.id)) return tooManyRequests(c);

        const body = (await c.req.json().catch(() => ({}))) as Partial<CompleteRequest>;
        const checked = checkCall(body);
        if (!checked.ok) return errorJson(c, checked.code, checked.message);
        const { provider, model, messages } = checked;

        // Soft-launch pause: a non-tester account can't spend on conversation
        // yet. Erroring would break a session mid-flow, so return a graceful
        // canned turn instead: TTS speaks it, the transcript keeps it, the
        // session saves cleanly. No hold, no charge. (Testers bypass; see
        // isMeteredBlocked.) STT/TTS stay open so it can be heard.
        if (isMeteredBlocked(deps, account.email)) {
            const paused: CompleteResponse = {
                text: FREE_LIMIT_MESSAGE,
                // Sentinel (not 'stop') so the client keeps this turn out of the
                // saved transcript and resumes from the last real one.
                finishReason: BILLING_PAUSED_FINISH,
                creditsCharged: 0,
                creditsRemaining: await deps.ledger.balance(account.id),
            };
            if (body.stream) {
                return streamSSE(c, async (sse) => {
                    await sse.writeSSE({
                        data: JSON.stringify({ text: FREE_LIMIT_MESSAGE, done: false } satisfies CompleteChunk),
                    });
                    await sse.writeSSE({
                        data: JSON.stringify({ text: '', done: true, result: paused } satisfies CompleteChunk),
                    });
                });
            }
            return c.json(paused);
        }

        // Opaque per-session grouping id, when the client sends one (usage.ts).
        const sessionId = sessionIdOf(body.sessionId);
        // Reporting only: billing never reads the client's tag.
        const purpose = body.purpose === 'utility' || body.purpose === 'facilitation' ? body.purpose : null;
        const incident = serverIncidents(deps.store, { accountId: account.id, provider, model, sessionId });

        // A retreat pass (meditation-pal-414) covers this turn: forward with no
        // hold and no charge, but still record usage tagged with the pass.
        const pass = await activeRetreatCoverage(deps.store, account.id, Date.now() / 1000);

        // Clamp output length server-side so the client can't request a turn
        // pricier than the pre-auth hold is sized for (meditation-pal-aa8).
        // Anything but a positive number is "not specified": a string would
        // otherwise reach the hold arithmetic as NaN.
        const requestedMax =
            typeof body.maxTokens === 'number' && Number.isFinite(body.maxTokens) && body.maxTokens > 0
                ? body.maxTokens
                : undefined;
        const maxTokens = turnMaxTokens(provider, model, requestedMax);

        // Hold what THIS turn could cost, leaving a sliver of the balance
        // spendable. Sized from the request, not a flat cap: the TTS/STT legs
        // of the same turn gate on spendable balance while this hold is open,
        // so holding more than the turn can bill - or the whole of a small
        // balance - starves them mid-reply (meditation-pal-hd24).
        let holdId: string | null = null;
        // Takes this turn's uncovered part back off the account's in-flight
        // sum. Idempotent; called wherever the turn ends.
        let releaseOverdraft = (): void => undefined;
        if (!pass) {
            // Less the STT/TTS calls already admitted and not yet debited.
            const balance = (await deps.ledger.balance(account.id)) - deps.upfrontPending.openFor(account.id);
            if (balance <= 0) {
                incident('insufficient_credits', 'llm: balance 0');
                return errorJson(c, 'insufficient_credits', 'out of credits');
            }
            const promptTexts = [body.system ?? '', ...messages.map((m) => m.content)];
            const estimate = estimateTurnCredits(provider, model, promptTexts, maxTokens);
            const holdAmount = holdAgainstBalance(holdTarget(estimate), balance);
            // What the turn could cost past its hold is ours if the balance
            // runs out under it. A near-empty account's last turn is allowed
            // that; an oversized prompt, or a burst of turns each holding a
            // sliver of the same small balance, is not (MAX_UNCOVERED_CREDITS).
            const admitted = deps.overdraft.tryAdd(account.id, estimate - holdAmount, MAX_UNCOVERED_CREDITS);
            if (!admitted) {
                incident(
                    'insufficient_credits',
                    `llm: turn est ${estimate.toFixed(2)} vs hold ${holdAmount.toFixed(2)}, balance ${balance.toFixed(2)}`
                );
                return errorJson(c, 'insufficient_credits', 'out of credits');
            }
            releaseOverdraft = admitted;
            try {
                holdId = await deps.ledger.placeHold(account.id, holdAmount, `turn:${provider}:${model}`);
            } catch (err) {
                releaseOverdraft();
                if (!(err instanceof InsufficientCreditsError)) throw err;
                incident('insufficient_credits', `llm: hold ${holdAmount.toFixed(2)} > balance ${balance.toFixed(2)}`);
                return errorJson(c, 'insufficient_credits', 'out of credits');
            }
        }

        const fwd = { provider, model, maxTokens, ...(body.system ? { system: body.system } : {}) };

        /** Bill a finished turn: settle the hold to the ACTUAL metered cost
         *  against the account's LLM minimum (releasing the remainder), record
         *  usage, flag a blank reply, and build the result. Usage records the
         *  credits at cost even when a pass covers the turn, so per-retreat
         *  spend and the daily-cap sum stay honest; the response charges a
         *  covered turn nothing. */
        let settled = false;
        const settle = async (
            text: string,
            source: CompletionResult | StreamChunk,
            blank: boolean
        ): Promise<CompleteResponse> => {
            const finishReason = source.finishReason ?? null;
            const attempts = billedAttempts(provider, model, source);
            const costs = attempts.map((a) => priceLlmTurn(provider, a.model, a.usage));
            // Every attempt, a declined one too, bills against the account's
            // running minimum (FloorTally), a pass-covered turn excepted. Before
            // the first await: two turns settling at once must not both spend
            // one surplus.
            const attemptCredits = attempts.map((a, i) =>
                pass
                    ? costs[i]!.credits
                    : usdToCredits(
                          deps.floorTally.bill(
                              account.id,
                              costs[i]!.providerCostUsd,
                              llmFloorUsdFor(provider, a.model, a.usage)
                          )
                      )
            );
            const credits = attemptCredits.reduce((sum, c) => sum + c, 0);
            // Usage records what was debited (settle clamps at the balance), the
            // same as chargeUpfront; providerCostUsd keeps the full real cost,
            // under the minimum too.
            const debited = holdId
                ? await deps.ledger.settleHold(account.id, holdId, credits, `llm:${provider}:${model}`)
                : credits;
            settled = true;
            releaseOverdraft();
            // One row per model that ran, so per-model reports price its tokens
            // at its own rates. A declined attempt is tagged utility: it isn't a
            // facilitator turn (the fallback's row is), but its cost still counts.
            for (const [i, a] of attempts.entries()) {
                await recordUsage(deps.store, {
                    accountId: account.id,
                    kind: 'llm',
                    provider,
                    model: a.model,
                    sessionId,
                    purpose: a.declined ? 'utility' : purpose,
                    tokensIn: a.usage.tokensIn ?? 0,
                    tokensOut: a.usage.tokensOut ?? 0,
                    cacheRead: a.usage.cacheRead ?? 0,
                    cacheCreation: a.usage.cacheCreation ?? 0,
                    cacheCreation1h: a.usage.cacheCreation1h ?? 0,
                    providerCostUsd: costs[i]!.providerCostUsd,
                    credits: credits > 0 ? debited * (attemptCredits[i]! / credits) : debited,
                    passId: pass?.id ?? null,
                });
            }
            const usage = usageOf(source);
            // One row per turn: a blank one at the ceiling stays llm_empty
            // (finish=length says why), a reply cut off mid-sentence is its
            // own kind. Either way the row names the ceiling it hit.
            const atLimit = hitOutputLimit(finishReason);
            if (blank || atLimit) {
                const extra = atLimit ? [`max_tokens=${maxTokens}`, `purpose=${purpose ?? 'null'}`] : [];
                incident(blank ? 'llm_empty' : 'llm_max_tokens', completionDetail(finishReason, usage, source.diagnostics, extra));
            }
            // A refusal another model answered: the meditator heard a reply, so
            // it isn't an empty turn, but the switch is worth seeing.
            const declined = attempts.filter((a) => a.declined).map((a) => a.model);
            if (declined.length > 0 && !blank) {
                incident(
                    'llm_fallback',
                    completionDetail(finishReason, usage, source.diagnostics, [`declined=${declined.join(',')}`])
                );
            }
            return {
                text,
                finishReason,
                creditsCharged: pass ? 0 : credits,
                creditsRemaining: await deps.ledger.balance(account.id),
            };
        };

        if (body.stream) {
            return streamSSE(c, async (sse) => {
                try {
                    let final: CompleteResponse | undefined;
                    // The done chunk carries usage, not the reply: adapters
                    // emit it with empty text, so "blank turn" has to be
                    // judged from the deltas that streamed before it.
                    let sawText = false;
                    for await (const chunk of deps.forwarder.stream(messages, fwd)) {
                        if (!chunk.done) {
                            if (chunk.text.trim()) sawText = true;
                            await sse.writeSSE({ data: JSON.stringify({ text: chunk.text, done: false } satisfies CompleteChunk) });
                            continue;
                        }
                        const blank = !sawText && !chunk.text.trim();
                        final = await settle(chunk.text, chunk, blank);
                    }
                    const terminal: CompleteChunk = { text: '', done: true, ...(final ? { result: final } : {}) };
                    await sse.writeSSE({ data: JSON.stringify(terminal) });
                } catch (err) {
                    log.error('stream forward failed', { err: String(err), provider });
                    incident('llm_error', `stream: ${String(err)}`);
                    // Best-effort: the client may already be gone.
                    await sse
                        .writeSSE({ event: 'error', data: JSON.stringify(apiError('provider_error', 'upstream provider error')) })
                        .catch(() => {});
                } finally {
                    // A client that hangs up stops nothing: its writes fail silently,
                    // the provider is read to the end and the full cost settles. Kept
                    // on purpose: an abandoned turn still pays what the provider billed
                    // (meditation-pal-ph5v). Unsettled here means no usage arrived
                    // (upstream error, or no done chunk): return the hold. The
                    // placeHold-side stale-hold sweep backstops a process crash.
                    releaseOverdraft();
                    if (!settled && holdId) await deps.ledger.releaseHold(account.id, holdId);
                }
            });
        }

        try {
            const result = await deps.forwarder.complete(messages, fwd);
            const blank = !result.text.trim();
            return c.json(await settle(result.text, result, blank));
        } catch (err) {
            log.error('forward failed', { err: String(err), provider });
            incident('llm_error', String(err));
            releaseOverdraft();
            if (holdId) await deps.ledger.releaseHold(account.id, holdId);
            return errorJson(c, 'provider_error', 'upstream provider error');
        }
    });

    /**
     * POST /cloud/v1/llm/keepalive: a max_tokens 0 read that keeps a quiet
     * session's prompt-cache entry alive (core keep-alive.ts). Checked like a
     * turn; billed at the provider's cost like STT/TTS (upfront-charge.ts),
     * since a ping can cost at most its prompt as a cache write, and that is
     * what the balance gate is sized on. Outside the LLM minimum's tally
     * (FloorTally): a ping is silence, and silence is not charged one. The
     * client sends no max_tokens here; AnthropicProvider.keepAlive sends 0
     * and the reply's text is never returned. Usage rows carry purpose
     * 'keepalive', which the cost report counts as neither a turn nor a cold
     * call.
     */
    app.post('/keepalive', requireAuth(deps), async (c) => {
        const account = c.get('account');

        if (!deps.rateGuard.allow(account.id)) return tooManyRequests(c);

        const body = (await c.req.json().catch(() => ({}))) as Partial<KeepAliveRequest>;
        const checked = checkCall(body);
        if (!checked.ok) return errorJson(c, checked.code, checked.message);
        const { provider, model, messages } = checked;
        const notKept = (creditsRemaining?: number): KeepAliveResponse => ({
            kept: false,
            creditsCharged: 0,
            ...(creditsRemaining !== undefined && { creditsRemaining }),
        });

        // Only Anthropic's cache is one a read keeps alive.
        if (provider !== 'anthropic') return c.json(notKept());
        if (isMeteredBlocked(deps, account.email)) return c.json(notKept(await deps.ledger.balance(account.id)));

        const promptTexts = [body.system ?? '', ...messages.map((m) => m.content)];
        const worstCase = estimatePingCredits(provider, model, promptTexts);
        const gate = await gateUpfront(deps, account.id, {
            credits: worstCase,
            providerCostUsd: worstCase * USD_PER_CREDIT,
        });
        if (!gate.fits) {
            gate.release();
            return c.json(notKept(gate.balance));
        }

        const sessionId = sessionIdOf(body.sessionId);
        let result: CompletionResult;
        try {
            result = await deps.forwarder.keepAlive(messages, {
                provider,
                model,
                ...(body.system ? { system: body.system } : {}),
            });
        } catch (err) {
            gate.release();
            log.warn('keepalive forward failed', { err: String(err), provider });
            // At most one a session: the client stops pinging on any failure.
            serverIncidents(deps.store, { accountId: account.id, provider, model, sessionId })(
                'llm_error',
                `keepalive: ${String(err)}`
            );
            return errorJson(c, 'provider_error', 'upstream provider error');
        }
        // One model's usage: a ping generates nothing, so there is no refusal
        // for the fallback to answer (CompletionResult.attempts).
        const usage = usageOf(result);
        const charged = await chargeUpfront(deps, gate, priceLlmTurn(provider, model, usage), `keepalive:${provider}:${model}`, {
            accountId: account.id,
            kind: 'llm',
            provider,
            model,
            sessionId,
            purpose: 'keepalive',
            tokensIn: usage.tokensIn ?? 0,
            tokensOut: usage.tokensOut ?? 0,
            cacheRead: usage.cacheRead ?? 0,
            cacheCreation: usage.cacheCreation ?? 0,
            cacheCreation1h: usage.cacheCreation1h ?? 0,
        });
        return c.json({ kept: (usage.cacheRead ?? 0) > 0, ...charged } satisfies KeepAliveResponse);
    });

    return app;
}
