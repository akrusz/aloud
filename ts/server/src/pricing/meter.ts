/**
 * The metered-billing core (meditation-pal-8sj): price each unit of usage by
 * its ACTUAL underlying provider cost, debited from a credit balance. That is
 * the direct fix for the cost-math trap meditation-pal-a2j flags: a daily power
 * user can never run at a loss, because every token is debited at real cost
 * rather than amortized against a flat subscription.
 *
 * Money model (Model B: margin lives at PURCHASE, not in the debit):
 *   - 1 credit = USD_PER_CREDIT of PROVIDER COST (what we pay). Debit is at
 *     cost: credits_spent = providerCostUsd / USD_PER_CREDIT. No markup here,
 *     with one exception: an account's LLM calls bill at least the LLM
 *     minimum (llmFloorUsd), kept as a running total per account
 *     (floor-tally.ts FloorTally), so a session on a very cheap model still
 *     earns a little while one on a dearer model pays its cost. providerCostUsd
 *     stays what the provider billed; only the credits rise to the minimum.
 *   - Margin is applied when CREDITS ARE SOLD, on a VOLUME CURVE whose single
 *     source of truth is billing/stripe.ts (creditsForCents / centsForCredits):
 *     credits-per-dollar steps up with spend, so markup is highest at the entry
 *     tier and eases for larger buys - ~2.5x / 12.5¢ per credit at the $5 tier,
 *     ~2.1x / 10.5¢ at $20, ~1.9x / 9.5¢ at $40+. PACK_MARKUP below is only
 *     that ENTRY-tier rate (the curve's max, and the solvency reference), NOT a
 *     flat per-pack multiplier.
 *     Markup is visible at checkout; sales tax/VAT is added on top via Stripe Tax.
 *   - Margin out of the debit means the per-session credit counts a user watches
 *     tick down map 1:1 to real compute cost (above the LLM minimum): easy to
 *     verify, on-brand for the published-margin stance.
 *
 * Solvency (the addendum's "must clear positive margin at the 15% IAP floor"):
 * net pack revenue after commission must exceed the provider cost the sold
 * credits fund, i.e. effective pack markup >= 1 / (1 - commission). 15% IAP
 * needs >=1.176x; 18% EU >=1.22x; 30% >=1.43x. assertSolvent() enforces this at
 * boot against every pack and channel. A credit funds at most USD_PER_CREDIT of
 * cost (less where the minimum applied), so the check stays conservative.
 */

import type { LlmUsage, SessionUsage } from '@aloud/core/facilitation';
import { openaiReasoningMandatory, thinkingPolicy } from '@aloud/core/llm';
import { WORST_CASE_COMMISSION, commissionFor } from './commission.js';
import type { ProviderId, PurchaseChannel } from '../contract.js';
import {
    DEFAULT_STT_MODEL,
    sttUsdPerSecond,
    TTS_USD_PER_CHAR,
    ttsRateFor,
    pricingFor,
    type ModelPricing,
    type TokenRates,
} from './providers.js';
import type { TtsProvider } from '../providers/voice-catalog.js';

/** Provider COST one credit represents, in USD. Margin is NOT here; it's added
 *  at purchase via the sell curve (billing/stripe.ts). Tentative $0.05: at the
 *  entry rate the user pays ~$0.125/credit (less on larger buys), and a ~50-min
 *  Opus session comes to a single-digit credit count. Calibrate against real
 *  testing (meditation-pal-7xl). */
export const USD_PER_CREDIT = 0.05;

/** ENTRY-tier sell markup over the provider cost the credits fund: the steepest
 *  point of the volume curve (billing/stripe.ts), at the $5 tier. NOT a flat
 *  per-pack multiplier - larger buys sell below this (down to ~1.9x at $40+).
 *  Covers margin + payment commission; sales tax added on top by Stripe Tax.
 *  Comfortably above every channel's commission floor (see assertSolvent).
 *  Published: the one "sensitive" number, and trivially derivable anyway. */
export const PACK_MARKUP = 2.5;

// The LLM minimum's two rates, USD per token (llmFloorUsd): about 0.94 credits
// an hour on the typical session (estimate.ts TYPICAL_SESSION), and about 1.2
// all in on a cheap model, whose background calls bill their minimum too.
// The prompt rate is as high as leaves Sonnet 5.5 at cost. On replayed
// sessions with every reply a cache hit and the background calls counted, its
// cost only just clears its minimum at $0.18/M; at $0.20/M it billed 3% over.
export const FLOOR_USD_PER_PROMPT_TOKEN = 0.18 / 1_000_000;
export const FLOOR_USD_PER_OUTPUT_TOKEN = 6 / 1_000_000;

/** The LLM minimum for `usage`, in USD. Every prompt token counts at one rate
 *  whether the host cached it or not, so a session has the same minimum on
 *  any model. An account is billed against it as a running total
 *  (floor-tally.ts FloorTally), never call by call. */
export function llmFloorUsd(usage: LlmUsage): number {
    // cacheCreation1h is part of cacheCreation, not a fourth bucket.
    const prompt = (usage.tokensIn ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheCreation ?? 0);
    return prompt * FLOOR_USD_PER_PROMPT_TOKEN + (usage.tokensOut ?? 0) * FLOOR_USD_PER_OUTPUT_TOKEN;
}

/** The rate card a request with a `promptTokens` prompt bills on: the model's
 *  own, or its longPrompt card once the prompt runs past that card's size. */
function ratesFor(p: ModelPricing, promptTokens: number): TokenRates {
    return p.longPrompt && promptTokens > p.longPrompt.over ? p.longPrompt : p;
}

/**
 * USD provider cost of LLM usage from its split. `requests` is how many
 * requests the usage covers (one turn by default): a longPrompt rate card is
 * chosen per request, so usage summed over a session is judged by its mean
 * prompt, not the total.
 */
export function llmCostUsd(provider: ProviderId, model: string, usage: LlmUsage, requests = 1): number {
    const p = pricingFor(provider, model);
    if (!p) return 0;
    // Cache CREATION is billed and split by TTL: the 5m default costs ~1.25x
    // input, a 1h write ~2x. Bill the 1h portion (Anthropic's reported
    // ephemeral_1h_input_tokens) at the higher rate and the rest at the 5m
    // rate, or a 1h write is under-billed. Cache READ is the ~0.1x leg.
    const cacheCreation = usage.cacheCreation ?? 0;
    const cacheCreation1h = Math.min(cacheCreation, Math.max(0, usage.cacheCreation1h ?? 0));
    const cacheCreation5m = cacheCreation - cacheCreation1h;
    // The prompt is everything sent, cached or not (the three are disjoint).
    const promptTokens = (usage.tokensIn ?? 0) + (usage.cacheRead ?? 0) + cacheCreation;
    const r = ratesFor(p, promptTokens / Math.max(1, requests));
    return (
        (usage.tokensIn ?? 0) * r.input +
        (usage.tokensOut ?? 0) * r.output +
        (usage.cacheRead ?? 0) * r.cacheRead +
        cacheCreation5m * r.cacheCreation +
        cacheCreation1h * r.cacheCreation1h
    );
}

export interface CostBreakdown {
    /** What the provider bills us, always: the LLM minimum never shows here. */
    providerCostUsd: number;
    /** Credits at cost (no markup). An LLM call debits the account's
     *  FloorTally figure instead, and priceSession's credits include the
     *  minimum, so credits x USD_PER_CREDIT is not always provider cost.
     *  FRACTIONAL: the balance is a real number, so we debit the exact
     *  proportional cost and never round a turn up.
     *  Rounding each turn up to a whole credit massively over-charges cheap
     *  (e.g. cached) turns - a $0.0001 Gemini turn would bill a full $0.05
     *  credit. The UI rounds for display; the debit stays exact. */
    credits: number;
}

/** Credits for a raw provider-cost USD amount, at cost (no markup). Fractional,
 *  see CostBreakdown.credits. Display layers wanting a whole-number "credits/hr"
 *  headline ceil the aggregate themselves; this stays exact. */
export function usdToCredits(providerCostUsd: number): number {
    return providerCostUsd / USD_PER_CREDIT;
}

function toCredits(providerCostUsd: number): CostBreakdown {
    return { providerCostUsd, credits: usdToCredits(providerCostUsd) };
}

/** The LLM minimum for a call to `model`: zero for a model outside the price
 *  table, which bills nothing (llmCostUsd), minimum included. */
export function llmFloorUsdFor(provider: ProviderId, model: string, usage: LlmUsage): number {
    return pricingFor(provider, model) ? llmFloorUsd(usage) : 0;
}

/** Price a single LLM turn at cost (the proxy's hot path). The route then
 *  bills that cost against the account's minimum (FloorTally). */
export function priceLlmTurn(provider: ProviderId, model: string, usage: LlmUsage): CostBreakdown {
    return toCredits(llmCostUsd(provider, model, usage));
}

/** Price `seconds` of cloud STT for `model` (default: DEFAULT_STT_MODEL), at
 *  provider cost, fractional credits. A turn fires several short STT passes
 *  (speculative + final), so rounding each up would overcharge by orders of
 *  magnitude. */
export function priceSttSeconds(seconds: number, model: string = DEFAULT_STT_MODEL): CostBreakdown {
    return toCredits(Math.max(0, seconds) * sttUsdPerSecond(model));
}

/** Price `chars` of cloud TTS, fractional credits, same rationale as STT. The
 *  rate depends on the provider and (for Google) the voice tier synthesized:
 *  Chirp3-HD vs cheaper Neural2/Standard differ 2-8x and each other provider
 *  has its own tiers, so pass the resolved (provider, voiceId). Omitting the options falls
 *  back to Google Chirp3-HD (providers.ttsRateFor), our most conservative rate. */
export function priceTtsChars(
    chars: number,
    opts: { provider?: TtsProvider; voiceId?: string } = {}
): CostBreakdown {
    return toCredits(Math.max(0, chars) * ttsRateFor(opts.provider ?? 'google', opts.voiceId));
}

/** Price a whole session's usage (LLM + STT secs + TTS chars), e.g. for final
 *  reconciliation or the live cost meter (meditation-pal-14s). SessionUsage
 *  tallies tokens provider-agnostically, so pass the dominant model used.
 *  The LLM tokens bill at least llmFloorUsd of their sum, which is what the
 *  account's running total (FloorTally) comes to over a one-model session. */
export function priceSession(provider: ProviderId, model: string, usage: SessionUsage): CostBreakdown {
    // One pricing function for LLM tokens (llmCostUsd) so per-turn and
    // per-session paths can't drift. SessionUsage carries no 1h cache-creation
    // split, so the whole creation bucket prices at the 5m rate here, the same
    // treatment as a turn that reports no 1h portion.
    const llmUsage: LlmUsage = {
        tokensIn: usage.llmTokensIn,
        tokensOut: usage.llmTokensOut,
        cacheRead: usage.llmCacheRead,
        cacheCreation: usage.llmCacheCreation,
        cacheCreation1h: 0,
    };
    const llmUsd = llmCostUsd(provider, model, llmUsage, usage.llmCalls);
    const billedLlmUsd = Math.max(llmUsd, llmFloorUsdFor(provider, model, llmUsage));
    // SessionUsage doesn't carry the STT model, so the default's rate applies —
    // exact on the default hosted engine, slightly over-stating the cheaper one.
    const stt = usage.sttSeconds * sttUsdPerSecond(DEFAULT_STT_MODEL);
    const tts = usage.ttsChars * TTS_USD_PER_CHAR;
    return {
        providerCostUsd: llmUsd + stt + tts,
        credits: usdToCredits(billedLlmUsd + stt + tts),
    };
}

/** Ceiling on the per-turn pre-auth hold (meditation-pal-8sj). The hold itself
 *  is sized from the request by holdForTurn; this only caps a pathological one.
 *  Never use it as a flat hold: clamped to a small balance it parks all of it
 *  for the whole turn, and the TTS/STT legs that gate on spendable balance
 *  402 mid-reply (meditation-pal-hd24). */
export const SESSION_HOLD_CREDITS = 10;

/** Tokenizer-free upper bound on the tokens in `text`: ASCII at ~3 chars/token
 *  (English runs ~4), every other character at a token apiece (CJK is near
 *  1:1, and a prompt's non-ASCII share is small enough that over-counting it
 *  costs nothing). */
export function estimateTokens(text: string): number {
    let ascii = 0;
    let other = 0;
    for (let i = 0; i < text.length; i++) {
        if (text.charCodeAt(i) < 128) ascii++;
        else other++;
    }
    return Math.ceil(ascii / 3) + other;
}

/** Headroom over the estimate for tokenizer variance and the provider's own
 *  per-message overhead. */
const HOLD_CUSHION = 1.25;

/** Spendable credits an LLM hold leaves untouched for the turn's OTHER legs
 *  (the TTS of the reply, a speculative STT pass), which bill against balance
 *  while the hold is open. Below this the hold takes half the balance, so a
 *  near-empty account still finishes its last turns end to end. A clamped hold
 *  can settle above everything spendable; settleHold absorbs that overage (at
 *  most one turn's cost) instead of pushing the account negative. */
export const TURN_SIDECAR_RESERVE_CREDITS = 0.5;

/** What one turn could cost, in credits: the request's whole prompt (system +
 *  every message) at the model's fresh-input rate plus `maxTokens` of output,
 *  cushioned. Uncapped, because this is also what the overdraft ceiling is
 *  judged against (MAX_UNCOVERED_CREDITS): a caller chooses whether a prompt
 *  hits the cache, so the worst case is the one to bound. Real turns settle
 *  well below it - most input is a cache read at a fraction of the input rate.
 *  It is the larger of that and the LLM minimum on the same token counts,
 *  cushioned alike: with no surplus to draw on, a cheap model's call bills
 *  its minimum (FloorTally), and the bill never goes past the larger of the
 *  two. A model outside the price table (can't happen past the allowlist)
 *  reads as the hold cap. */
export function estimateTurnCredits(
    provider: ProviderId,
    model: string,
    promptTexts: readonly string[],
    maxTokens: number
): number {
    const est = estimateCallUsd(provider, model, promptTexts, maxTokens);
    if (!est) return SESSION_HOLD_CREDITS;
    return usdToCredits(Math.max(est.costUsd, est.floorUsd)) * HOLD_CUSHION;
}

/** The most a keep-alive ping could cost, in credits: its prompt at the
 *  fresh-input rate, cushioned, about a cache write of all of it. A ping
 *  bills at cost, never the LLM minimum. */
export function estimatePingCredits(provider: ProviderId, model: string, promptTexts: readonly string[]): number {
    const est = estimateCallUsd(provider, model, promptTexts, 0);
    if (!est) return SESSION_HOLD_CREDITS;
    return usdToCredits(est.costUsd) * HOLD_CUSHION;
}

function estimateCallUsd(
    provider: ProviderId,
    model: string,
    promptTexts: readonly string[],
    maxTokens: number
): { costUsd: number; floorUsd: number } | null {
    const p = pricingFor(provider, model);
    if (!p) return null;
    let promptTokens = 0;
    for (const text of promptTexts) promptTokens += estimateTokens(text);
    const outputTokens = Math.max(0, maxTokens);
    const r = ratesFor(p, promptTokens);
    return {
        costUsd: promptTokens * r.input + outputTokens * r.output,
        floorUsd: llmFloorUsd({ tokensIn: promptTokens, tokensOut: outputTokens }),
    };
}

/** Credits to pre-auth for one turn: its estimate, capped at
 *  SESSION_HOLD_CREDITS. The estimate already bounds a cold-cache turn; pricing
 *  it as a cache write on top would only starve the sidecar legs again. */
export function holdForTurn(
    provider: ProviderId,
    model: string,
    promptTexts: readonly string[],
    maxTokens: number
): number {
    return Math.min(SESSION_HOLD_CREDITS, estimateTurnCredits(provider, model, promptTexts, maxTokens));
}

/**
 * The most a turn's estimate may run past what is held for it, summed over
 * every turn an account has in flight (deps.overdraft, routes/llm.ts).
 *
 * A hold is deliberately smaller than the estimate at a small balance
 * (holdAgainstBalance), and settleHold absorbs whatever the turn then costs
 * past the balance, so a near-empty account still finishes its last turn. This
 * is the ceiling on that absorbed part. Without it the turn a 0.01-credit
 * balance buys could be a 200K-token prompt on the priciest model, sixty of
 * them at once (each new hold takes half of what the last one left), all
 * forwarded and none paid for.
 *
 * One hold's worth: every real turn fits under it (a sit's prompt estimates at
 * a credit or two), and it is what a free account can cost beyond its grant.
 */
export const MAX_UNCOVERED_CREDITS = SESSION_HOLD_CREDITS;

/** What to hold for a turn estimated at `estimate`: the estimate up to the
 *  cap, as before, and past cap + MAX_UNCOVERED_CREDITS enough more that an
 *  account which can afford an oversized turn is not refused it for being
 *  under-held. */
export function holdTarget(estimate: number): number {
    return Math.max(Math.min(estimate, SESSION_HOLD_CREDITS), estimate - MAX_UNCOVERED_CREDITS);
}

/** The hold to actually place for a turn against `balance`: the turn's
 *  estimate, but never so much that less than the sidecar reserve (or half the
 *  balance, whichever is smaller) stays spendable. */
export function holdAgainstBalance(estimate: number, balance: number): number {
    const reserve = Math.min(TURN_SIDECAR_RESERVE_CREDITS, balance / 2);
    return Math.max(0, Math.min(estimate, balance - reserve));
}

/** Hard ceiling on output tokens per turn, enforced server-side regardless of
 *  what the client asks for (meditation-pal-aa8). Bounds the priciest leg of a
 *  turn so one response can't blow past the pre-auth hold. 512 tokens is ~a
 *  minute of spoken guidance (also the cloud client's default) and at Opus
 *  output rates only ~0.15 credits, leaving nearly all of SESSION_HOLD_CREDITS
 *  for input/context. Only clips pathological requests. */
export const MAX_OUTPUT_TOKENS = 512;

/** The ceiling for models whose thinking can't be turned off (Fable, Opus
 *  5.5+, GPT Astra): thinking bills against max_tokens, so a reply that thinks
 *  hard could hit the text ceiling before saying anything - a blank turn the
 *  app then retries, billing it twice. Room for the thinking plus a full reply. */
export const THINKING_MAX_OUTPUT_TOKENS = 1024;

/** A hosted model whose thinking can't be turned off, so a reply may spend
 *  output tokens on it first: Anthropic's always-on family and OpenAI's
 *  always-reasoning models. */
export function reasoningMandatory(provider: ProviderId, model: string): boolean {
    if (provider === 'anthropic') return thinkingPolicy(model) === 'always-on';
    return provider === 'openai' && openaiReasoningMandatory(model);
}

/** max_tokens for a turn. The caller's request is a budget for SPOKEN text,
 *  so a thinking-mandatory model gets headroom on top of it (as openai.ts
 *  reasoningHeadroom does for OpenRouter's always-reasoning models), clamped
 *  to its ceiling. */
export function turnMaxTokens(provider: ProviderId, model: string, requested: number | undefined): number {
    const text = Math.min(requested ?? MAX_OUTPUT_TOKENS, MAX_OUTPUT_TOKENS);
    if (!reasoningMandatory(provider, model)) return text;
    return Math.min(text + (THINKING_MAX_OUTPUT_TOKENS - MAX_OUTPUT_TOKENS), THINKING_MAX_OUTPUT_TOKENS);
}

export interface PackLike {
    id: string;
    credits: number;
    priceUsdCents: number;
}

export interface SolvencyReport {
    packId: string;
    /** price / (credits * USD_PER_CREDIT): net revenue per cost-dollar funded. */
    effectiveMarkup: number;
    /** Worst commission across channels we sell through. */
    worstCommission: number;
    requiredMarkup: number;
    clears: boolean;
}

/** Does every pack clear positive net margin on the worst channel we sell
 *  through? Called at boot with the live packs; throws if any would run at a
 *  loss after commission. The addendum's hard requirement, made executable. */
export function assertSolvent(packs: readonly PackLike[]): SolvencyReport[] {
    // The worst commission we'd ever pay bounds the required markup.
    const channels: Array<[PurchaseChannel, string]> = [
        ['web_stripe', 'US'],
        ['web_stripe', 'EU'],
        ['iap_apple', 'US'],
        ['iap_google', 'US'],
        ['x402', 'US'],
    ];
    const worstCommission = Math.max(
        ...channels.map(([c, j]) => commissionFor(c, j).rate),
        WORST_CASE_COMMISSION
    );
    const requiredMarkup = 1 / (1 - worstCommission);

    const reports = packs.map((pack): SolvencyReport => {
        const costFunded = pack.credits * USD_PER_CREDIT;
        const effectiveMarkup = costFunded > 0 ? pack.priceUsdCents / 100 / costFunded : 0;
        return {
            packId: pack.id,
            effectiveMarkup,
            worstCommission,
            requiredMarkup,
            clears: effectiveMarkup >= requiredMarkup,
        };
    });

    const failing = reports.filter((r) => !r.clears);
    if (failing.length > 0) {
        const detail = failing
            .map((r) => `${r.packId} markup ${r.effectiveMarkup.toFixed(2)}x < required ${r.requiredMarkup.toFixed(3)}x`)
            .join('; ');
        throw new Error(
            `Pricing is insolvent on the worst channel (commission ${worstCommission}): ${detail}. ` +
                `Steepen the sell curve (fewer credits per dollar) in billing/stripe.ts.`
        );
    }
    return reports;
}
