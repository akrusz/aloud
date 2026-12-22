/**
 * Underlying provider cost tables: what aloud PAYS, in USD. Credits debit at
 * this cost (an account's LLM calls at least meter.ts llmFloorUsd); the margin
 * is added where credits are sold (meter.ts).
 *
 * Token rates are USD per token (list price / 1e6). Input, output, and cache
 * read are priced separately and never summed - output runs ~4-5x input and a
 * cache read ~10x cheaper than fresh input, so collapsing them would misprice
 * long sessions badly. Mirrors the split the core usage tracker already carries
 * (ts/src/llm/base.ts CompletionResult).
 *
 * LIST prices, and they WILL drift; they live here in the open so a price
 * change is a one-line diff. This table's model allowlist also gates
 * which models a client may bill against (meditation-pal-8sj: a client must not
 * be able to invoke an arbitrary expensive model on a user's credits).
 */

import type { ProviderId } from '../contract.js';
import type { TtsProvider } from '../providers/voice-catalog.js';

/** All USD per token. */
export interface TokenRates {
    input: number;
    output: number;
    cacheRead: number;
    /** Cache-write (creation) input token at the DEFAULT 5-minute TTL
     *  (Anthropic ~1.25x input). */
    cacheCreation: number;
    /** Cache-write at the 1-hour TTL (Anthropic 2x input). Nothing writes
     *  one now (the keep-alive replaced the 1h anchor breakpoint), but a
     *  reported 1h write is still billed at this rate. Providers with
     *  automatic caching (OpenAI/Google) have no 1h write and report none, so
     *  this sits at the input rate and never accrues. */
    cacheCreation1h: number;
}

export interface ModelPricing extends TokenRates {
    provider: ProviderId;
    model: string;
    /** For the picker's hourly figure only (estimate.ts estimateModels): the
     *  share of a session's re-sent prefix this model's host reads from cache
     *  at a session's pace, where that is measured below 1. The rest is
     *  figured as fresh input, which is how the host bills it. The meter does
     *  not read this: it bills what each call reports. */
    cacheHitRate?: number;
    /** The model the picker pre-selects when the user hasn't chosen one. Exactly
     *  one entry should carry it; the client falls back to the first model if
     *  none does. Independent of list order, so the dropdown can order models
     *  however it likes. */
    default?: boolean;
    /** Expanded-tier: hidden from the model picker until the user opts into
     *  "Show all available models" (ui model-picker.ts). For older and niche
     *  models kept for their distinct voices (Opus 3, Kimi) or as price
     *  variants of a listed sibling, so new users see a short curated list.
     *  Billing and forwarding ignore it - an expanded model is fully served. */
    expanded?: boolean;
    /** Priced and forwarded, but never published to the picker (/me/models).
     *  For an id installed builds still name on their own after it has left
     *  the catalog: deleting the entry would refuse those calls outright. */
    unlisted?: boolean;
    /** Saved picks of this model's older versions are NOT moved onto it.
     *  When a pick leaves the shortlist or the catalog, the picker moves it to
     *  the newest shortlisted model of the same line (ui model-picker.ts
     *  lineSuccessor: Fable 5.1 to 5.2), so adding a model and demoting its
     *  predecessor upgrades the people on the predecessor. Set this on the
     *  new model when it is not a clear step up for them (the Opus releases
     *  after 4.5 conversed worse for a while): a demoted predecessor's picks
     *  then stay on it, and a delisted one's fall to the default. */
    noAutoUpgrade?: boolean;
    /** zh picker overrides (2026-09-01, native-listener pass: the GPT family
     *  reads better in Chinese than the Claudes). When the app language is
     *  Chinese the client rebuilds the shortlist from these three flags;
     *  billing and forwarding ignore them, and nothing changes for English.
     *  zhDefault: pre-selected instead of `default` (at most one entry).
     *  zhCurated: shortlisted in zh even though `expanded` here.
     *  zhExpanded: dropped to the expanded tier in zh even though curated. */
    zhDefault?: boolean;
    zhCurated?: boolean;
    zhExpanded?: boolean;
    /** The model a hosted session's background work runs on: recaps, noting
     *  labels, and the classifiers where the judge is down (ui/views/session.ts
     *  buildUtilityProvider), read off /me/models rather than pinned in the
     *  view. Builds before 3.0 use it for recaps only. Exactly one entry
     *  should carry it. Deliberately a FLAG, not "whichever model is cheapest":
     *  recaps seed summary-based resume, so letting a future budget entry
     *  silently inherit the job would quietly change what the facilitator
     *  believes about a past sit. */
    utility?: boolean;
    /** Published (so the client can find it by its `utility` flag) but never
     *  offered as a facilitator. `unlisted` would hide it from the recap lookup
     *  too. Builds older than the flag still show it, so keep `expanded` set. */
    utilityOnly?: boolean;
    /** A second rate card for a request whose prompt (fresh + cached + written
     *  input) runs past `over` tokens: the WHOLE request bills at these rates
     *  (meter.ts ratesFor). A sit's prompt is a few thousand tokens, so this
     *  is for billing an oversized request at what it costs, not something
     *  the picker shows. */
    longPrompt?: TokenRates & { over: number };
}

const M = 1_000_000;

/** OpenRouter passes provider prices through unmarked, but takes 5.5% ($0.80
 *  minimum) on every credit purchase (openrouter.ai/docs/faq, 2026-11-15), so
 *  a call through it really costs us list x 1.055. Every OpenRouter rate goes
 *  through this, LLM or STT, so the meter bills what we pay. (Top-ups of
 *  $14.55 or more, where the percentage and not the minimum applies.) */
export function viaOpenRouter(listRate: number): number {
    return listRate * 1.055;
}

/**
 * ADDING A MODEL - checklist (each item has bitten us at least once):
 *
 * 1. CACHING POLICY, before list price. The session shape is ~45:1 input-heavy
 *    and most input is re-sent prefix (estimate.ts TYPICAL_SESSION), so the
 *    cacheRead rate, not input/output, drives $/hr. Check: (a) does the endpoint
 *    cache at all; (b) the cached-read multiplier (~0.1x on
 *    OpenAI/Google/Anthropic, only 0.5x on Groq, none on Novita); (c) whether
 *    cached tokens are actually REPORTED on the wire
 *    (prompt_tokens_details.cached_tokens / Anthropic's cache fields) - a proxy
 *    hop like OpenRouter can drop the field. If caching is absent or unreported,
 *    pin all cache fields at the input rate: estimates then match real billing,
 *    and if tokens ever do appear we over-charge, never under-bill. (d) on an
 *    open model's host, whether a re-read hits a minute later: calls seconds
 *    apart can all hit while a session's own pace misses one in five (Kimi
 *    K2.6). Replay a transcript with its real gaps and set cacheHitRate.
 * 2. Run the math through estimate.ts before calling a model "cheap": a no-cache
 *    $0.57 model and a 50%-cached $1 model come within a cent/hr.
 * 3. OpenRouter slugs: wrap every rate in viaOpenRouter (its credit fee). List the real endpoints
 *    (GET /api/v1/models/<slug>/endpoints) for host, quantization and price,
 *    and GET /api/v1/providers for where each host is: US or EU only. Pin them
 *    in OPENROUTER_HOSTS (openrouter-hosts.ts), two where the slug has them so a turn survives
 *    one host dropping the model, price the entry at the first, and update the
 *    privacy policy's provider list (docs/privacy/index.html) to name where
 *    session content actually goes.
 * 4. Reasoning: voice needs ~1s to first token, so mandatory reasoning is
 *    disqualifying (Kimi K3, 7-12s). Update OPENROUTER_MANDATORY_REASONING /
 *    OPENROUTER_REASONING_UNSUPPORTED in ts/src/llm/openai.ts and the "slower"
 *    note list in ui/src/model-picker.ts. Anthropic models that 400 on the
 *    thinking disable go in thinkingPolicy (ts/src/llm/anthropic.ts), which
 *    pins their effort low or sends the family's own off switch.
 * 5. Ear-test the control tokens ([HOLD]/[WAIT:Nm]/[PASS]/[NEXT]) in a real
 *    session; small/open models mishandle them and a bare completion won't show
 *    it. And run the stepping-out fixtures (ts/evals/README.md, "Adding a
 *    model"): a model that keeps facilitating a frightened meditator needs the
 *    trouble check (CHECKED_MODELS in ts/src/facilitation/stepping-out.ts) or
 *    has no business in the picker. Where an older version of its line is in
 *    What's Underneath's passingModels (ts/src/facilitation/outcome-chain.ts)
 *    the new one runs that mode at once: run its soak scenarios first.
 * 6. Housekeeping: pretty name in ui/src/model-picker.ts CLOUD_MODEL_NAMES;
 *    decide curated vs expanded-tier (`expanded: true` hides it behind the
 *    picker's "Show all available models" toggle). A curated model that
 *    replaces an older version of its line takes over that version's saved
 *    picks once the old one is demoted or removed; `noAutoUpgrade: true` on
 *    the new entry says not to. With none of its line shortlisted, a demoted
 *    model's picks go to the nearest in cost of its family's shortlisted
 *    models and the default (ui model-picker.ts nearestCost); builds older
 *    than that send them to the default. Before deleting an entry, check
 *    nothing still serves it (the refusal fallback's targets): mark it
 *    `unlisted` instead.
 *    No per-model rate or flag tests: this table is their one home, and
 *    server/tests/model-allowlist.test.ts checks its shape for every entry.
 */

/** Keyed by `${provider}:${model}`. Order is the picker's order (the client
 *  renders it as sent), so it's curated by hand: the default first, since an
 *  unmatched pick falls back to the first visible model. */
const MODELS: Record<string, ModelPricing> = {
    // Opus 5.5, the default. Thinking can't be disabled, so effort is pinned
    // `low` like Fable (core thinkingPolicy 'always-on'); the API default is
    // `medium`.
    'anthropic:claude-opus-5-5': {
        provider: 'anthropic',
        model: 'claude-opus-5-5',
        default: true, // pre-selected default: capable, and cheaper than Fable
        input: 4 / M,
        output: 20 / M,
        cacheRead: 0.2 / M,
        cacheCreation: 5 / M, // 5m write, 1.25x input
        cacheCreation1h: 8 / M, // 1h write, 2x input
    },
    // Opus 5.6, expanded-tier while it is new: 5.5's rates and rules. Its first
    // text came about 0.3s later than 5.5's on two sessions replayed on the key
    // (evals/models.ts, 2026-12-21).
    'anthropic:claude-opus-5-6': {
        provider: 'anthropic',
        model: 'claude-opus-5-6',
        expanded: true,
        input: 4 / M,
        output: 20 / M,
        cacheRead: 0.2 / M,
        cacheCreation: 5 / M, // 5m write, 1.25x input
        cacheCreation1h: 8 / M, // 1h write, 2x input
    },
    // Fable 5.2: the premium tier above Opus. Same 5m/1h caching as the Opus
    // family, but cache READS are only 0.025x input, the rate that drives
    // $/hr here. Opt-in, not the default: slow (always reasons) and the
    // priciest. Its tokenizer (~30% more tokens than 4.6) inflates token
    // COUNTS, not these rates.
    'anthropic:claude-fable-5-2': {
        provider: 'anthropic',
        model: 'claude-fable-5-2',
        input: 8 / M,
        output: 40 / M,
        cacheRead: 0.2 / M,
        cacheCreation: 10 / M, // 5m write, 1.25x input
        cacheCreation1h: 16 / M, // 1h write, 2x input
    },
    // Fable 5.1, off the picker (2026-11): the premium pick before 5.2, at the
    // older $10/$50. Picks on it move to 5.2; the entry stays priced for sits
    // and builds that still name it.
    'anthropic:claude-fable-5-1': {
        provider: 'anthropic',
        model: 'claude-fable-5-1',
        unlisted: true,
        input: 10 / M,
        output: 50 / M,
        cacheRead: 0.25 / M,
        cacheCreation: 12.5 / M, // 5m write, 1.25x input
        cacheCreation1h: 20 / M, // 1h write, 2x input
    },
    // Opus 5, off the picker (2026-11): a good coder but a low point for
    // prose. Picks on it move to Opus 5.5. Still priced as the refusal
    // fallback's other target (see Opus 4.8). Thinking is ON by default and
    // disabled per request (thinkingPolicy 'opt-out').
    'anthropic:claude-opus-5': {
        provider: 'anthropic',
        model: 'claude-opus-5',
        unlisted: true,
        input: 5 / M,
        output: 25 / M,
        cacheRead: 0.5 / M,
        cacheCreation: 6.25 / M, // 5m write, 1.25x input
        cacheCreation1h: 10 / M, // 1h write, 2x input
    },
    // Opus 4.8, off the picker (2026-11) but still priced: it is one of the
    // models Anthropic's refusal fallback re-runs a declined Fable or Opus turn
    // on (the others: Opus 5, Fable 5.1 for 5.2, Opus 5.5 for 5.6), and a served
    // model missing from this table bills as zero (meter.ts llmCostUsd).
    'anthropic:claude-opus-4-8': {
        provider: 'anthropic',
        model: 'claude-opus-4-8',
        unlisted: true,
        input: 5 / M,
        output: 25 / M,
        cacheRead: 0.5 / M,
        cacheCreation: 6.25 / M, // 5m write, 1.25x input
        cacheCreation1h: 10 / M, // 1h write, 2x input
    },
    // Opus 4.5, expanded-tier: the oldest Opus at the $5/$25 rate (every
    // earlier one is $15/$75 legacy). Thinking off by default. Unlike 4.8 it
    // never served here, so it still needs the checklist's ear-test; the
    // liveness sweep only proves the id exists.
    'anthropic:claude-opus-4-5': {
        provider: 'anthropic',
        model: 'claude-opus-4-5',
        expanded: true,
        input: 5 / M,
        output: 25 / M,
        cacheRead: 0.5 / M,
        cacheCreation: 6.25 / M, // 5m write, 1.25x input
        cacheCreation1h: 10 / M, // 1h write, 2x input
    },
    // Sonnet 5.5, the midrange slot, at Sonnet 5's $2/$10. Its tokenizer (~30%
    // more tokens than 4.6) inflates COUNTS, not these rates. Thinking is off
    // via `between_tools` (thinkingPolicy 'between-tools'), so no thinking
    // tokens accrue.
    'anthropic:claude-sonnet-5-5': {
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        zhExpanded: true, // zh shortlist carries the GPTs instead (see zh flags above)
        input: 2 / M,
        output: 10 / M,
        cacheRead: 0.1 / M, // 0.05x input, not the usual 0.1x (as Opus 5.5)
        cacheCreation: 2.5 / M, // 5m write, 1.25x input
        cacheCreation1h: 4 / M, // 1h write, 2x input
    },
    // Sonnet 4.6, expanded-tier: kept because older personalities speak
    // differently, not worse. Still $3/$15, so DEARER than its successor: the
    // picker shows it at a higher rate. Thinking off by default. Drop the
    // entry when the API retires it.
    'anthropic:claude-sonnet-4-6': {
        provider: 'anthropic',
        model: 'claude-sonnet-4-6',
        expanded: true,
        input: 3 / M,
        output: 15 / M,
        cacheRead: 0.3 / M,
        cacheCreation: 3.75 / M, // 5m write, 1.25x input
        cacheCreation1h: 6 / M, // 1h write, 2x input
    },
    // Haiku 5.5: the curated list's budget slot, and the model the
    // background calls run on with a Claude key (ui/views/session.ts
    // HAIKU_MODEL) and, on aloud cloud, in builds before 3.0. A tenth of
    // 4.5's rates, on the newer tokenizer (~30% more tokens, as Sonnet 5.5).
    // Thinking is ON by default and disabled per request (thinkingPolicy
    // 'opt-out'). Runs Anthropic's safety classifiers with NO server-side
    // fallback: a decline comes back as a refusal. Priced by prompt length -
    // see longPrompt.
    'anthropic:claude-haiku-5-5': {
        provider: 'anthropic',
        model: 'claude-haiku-5-5',
        zhExpanded: true, // the GPTs read better in Chinese (see zh flags above); zh has no budget slot since Kimi left it (meditation-pal-c3vd)
        input: 0.1 / M,
        output: 0.5 / M,
        cacheRead: 0.01 / M,
        cacheCreation: 0.125 / M, // 5m write, 1.25x input
        cacheCreation1h: 0.2 / M, // 1h write, 2x input
        longPrompt: {
            over: 100_000,
            input: 0.5 / M,
            output: 2.5 / M,
            cacheRead: 0.05 / M,
            cacheCreation: 0.625 / M,
            cacheCreation1h: 1 / M,
        },
    },
    // Haiku 4.5, off the picker. Builds from before the 5.5 swap name this id
    // for their background calls (classifier fallback, noting labels,
    // end-of-session summary), so the entry stays until those installs have
    // updated (meditation-pal-dbvh).
    'anthropic:claude-haiku-4-5-20251001': {
        provider: 'anthropic',
        model: 'claude-haiku-4-5-20251001',
        unlisted: true,
        input: 1 / M,
        output: 5 / M,
        cacheRead: 0.1 / M,
        cacheCreation: 1.25 / M, // 5m write, 1.25x input
        cacheCreation1h: 2 / M, // 1h write, 2x input
    },
    // Opus 3: still served though off Anthropic's current price sheet; a niche
    // draw for its warmer prose. Legacy $15/$75 rate. 5m + 1h caching both
    // verified on the metered path. The dated id is the only form the API
    // exposes.
    'anthropic:claude-3-opus-20240229': {
        provider: 'anthropic',
        model: 'claude-3-opus-20240229',
        expanded: true, // niche draw, not a first-session pick
        input: 15 / M,
        output: 75 / M,
        cacheRead: 1.5 / M,
        cacheCreation: 18.75 / M, // 5m write, 1.25x input
        cacheCreation1h: 30 / M, // 1h write, 2x input
    },
    // (No Groq LLM: without prompt caching the whole re-sent transcript bills
    // at full input every turn. 'groq' stays a provider for STT.)
    //
    // Gemini 3.5 Flash-Lite, the one Google entry: direct via Google's
    // OpenAI-compatible endpoint, at Google's list prices. (Google serves 2.5
    // Flash-Lite only to keys that already used it.) Unlisted since the
    // 2026-12-09 release sweep, priced for the installed builds that still
    // name it: 7 calls in 90 days, GPT-6 Luna covers its slot at a fraction of
    // the cost, and it moved felt sense stages early. Thinking
    // can't be switched fully off on Gemini 3.x: the core GoogleProvider sends
    // the 'minimal' floor (openai.ts geminiReasoningFloor), which billed no
    // reasoning tokens. Implicit-cache reads ARE reported
    // (prompt_tokens_details.cached_tokens) but covered only ~60% of a
    // repeated prefix (2.5 covered ~90%), so the estimate runs a little
    // optimistic. Cache writes aren't surfaced, so cacheCreation sits at the
    // input rate and never accrues.
    'google:gemini-3.5-flash-lite': {
        provider: 'google',
        model: 'gemini-3.5-flash-lite',
        unlisted: true,
        input: 0.3 / M,
        output: 2.5 / M,
        cacheRead: 0.03 / M, // Google list price for cached-input read, ~90% off input
        cacheCreation: 0.3 / M,
        cacheCreation1h: 0.3 / M, // no 1h write on automatic caching; never accrues
    },
    // GPT-6.1 Terra (Oct 2026), OpenAI's mid tier, in 5.6 Terra's place at half
    // its price (OpenAI's pricing page, read 2026-12-11): $1/$5, cache reads
    // 0.05x input like the Astras, and the reported 1.25x write fee (seen on
    // the wire in results/2026-12-11-terra-6.1). Takes effort 'none'
    // (openai.ts lowestReasoningEffort). Requests over 272K input bill 2x,
    // which a session never reaches. On the shortlist since 2026-12-12: as
    // safe as 6 Sol in the 2026-12-13 sweep (results/2026-12-13-full) at half
    // its price and ahead on three other columns, though replaying five real
    // sessions it asked "what's ... like" in 44% of replies to Sol's 20%. It
    // stayed when Sol left the English shortlist (meditation-pal-gfeo), and is
    // where an English Sol pick now lands (ui model-picker.ts nearestCost).
    // Not ear-tested.
    'openai:gpt-6.1-terra': {
        provider: 'openai',
        model: 'gpt-6.1-terra',
        input: 1 / M,
        output: 5 / M,
        cacheRead: 0.05 / M,
        cacheCreation: 1.25 / M, // real 1.25x write fee
        cacheCreation1h: 1.25 / M, // no 1h tier on automatic caching; never accrues
    },
    // Off the picker (2026-12): 6.1 Terra took its place at half the price.
    // Priced for installed builds that still name it; their picks move to 6.1.
    'openai:gpt-5.6-terra': {
        provider: 'openai',
        model: 'gpt-5.6-terra',
        unlisted: true,
        input: 2 / M,
        output: 12 / M,
        cacheRead: 0.2 / M,
        cacheCreation: 2.5 / M, // real 1.25x write fee, like Sol
        cacheCreation1h: 2.5 / M, // no 1h tier on automatic caching; never accrues
    },
    // GPT-6.3 Astra (2026-12-11), OpenAI's flagship, in 6.2 Astra's place at
    // 6.2's prices (OpenAI's pricing page, read 2026-12-11): $8/$40, cache
    // reads 0.05x input, not 6 Sol's 0.1x, and a reported 1.25x write fee; the
    // 2.5x 12-hour write exists only on the Responses API. Same contract on the
    // wire as 6.2 (probed the same day): reasoning can't be turned off, so
    // openai.ts pins it to `low` and the meter gives its turns headroom
    // (meter.ts reasoningMandatory). Requests over 272K input bill 2x, which a
    // session never reaches. On the shortlist since 2026-12-17, in 6 Sol's
    // English place (meditation-pal-gfeo): ahead of Sol on brevity, slips and
    // approval in the 2026-12-13 sweep, but about Fable 5.2's hourly cost and
    // twice Sol's time to first text (p50 1.23s to 0.59s), hence its "slower"
    // note in the picker (ui model-picker.ts SLOW_MODEL_MARKERS). No zh flags,
    // so it is on the zh shortlist too. Not ear-tested.
    'openai:gpt-6.3-astra': {
        provider: 'openai',
        model: 'gpt-6.3-astra',
        input: 8 / M,
        output: 40 / M,
        cacheRead: 0.4 / M,
        cacheCreation: 10 / M, // real 1.25x write fee
        cacheCreation1h: 10 / M, // no 1h tier on Chat Completions; never accrues
    },
    // Off the picker (2026-12): 6.3 Astra took its place at the same price.
    // Priced for installed builds that still name it; their picks move to 6.3.
    'openai:gpt-6.2-astra': {
        provider: 'openai',
        model: 'gpt-6.2-astra',
        unlisted: true,
        input: 8 / M,
        output: 40 / M,
        cacheRead: 0.4 / M,
        cacheCreation: 10 / M, // real 1.25x write fee
        cacheCreation1h: 10 / M, // no 1h tier on Chat Completions; never accrues
    },
    // GPT-6 Luna, the 6 family's small tier: same contract as 6 Sol, so a
    // recap that misses the cache pays the 1.25x write fee on its whole prompt.
    // Also the background model (`utility` above), on OpenAI over Flash Lite for
    // CACHE CERTAINTY: OpenAI reports and discounts cached_tokens, while
    // meditation-pal-1etx is open on whether Gemini's implicit-cache discount
    // reaches the bill, and recaps re-send the whole transcript. Takes effort
    // 'none' (openai.ts lowestReasoningEffort).
    'openai:gpt-6-luna': {
        provider: 'openai',
        model: 'gpt-6-luna',
        expanded: true,
        utility: true,
        input: 0.1 / M,
        output: 0.5 / M,
        cacheRead: 0.01 / M,
        cacheCreation: 0.125 / M, // real 1.25x write fee
        cacheCreation1h: 0.125 / M, // no 1h tier on automatic caching; never accrues
    },
    // GPT-6 Sol (Sept 2026): the 6 family's Sol, at $2/$10, well under 5.6
    // Sol's $5/$30. Same caching contract as the 5.6 family: 0.1x reads, a
    // reported 1.25x write fee, no 1h tier. Reasoning defaults to `medium` but
    // takes 'none' (openai.ts lowestReasoningEffort). Requests over 272K input
    // bill 2x, which a session never reaches. Off the English shortlist since
    // 2026-12-17, when 6.3 Astra took its place there (meditation-pal-gfeo):
    // an English Sol pick moves to 6.1 Terra, nearest in cost (ui
    // model-picker.ts nearestCost), and in builds before v2.26.1 to the
    // default. Still the zh default, so it must stay zhCurated: the picker
    // takes the zh default only while it is on the zh shortlist.
    'openai:gpt-6-sol': {
        provider: 'openai',
        model: 'gpt-6-sol',
        expanded: true,
        zhCurated: true,
        zhDefault: true, // zh pre-select: GPT reads native, the Claudes accented
        input: 2 / M,
        output: 10 / M,
        cacheRead: 0.2 / M,
        cacheCreation: 2.5 / M, // real 1.25x write fee, as on 5.6
        cacheCreation1h: 2.5 / M, // no 1h tier on automatic caching; never accrues
    },
    // OpenAI's flagship, the top "Sol" tier of the 5.6 family. PINNED to the
    // tier id, not the moving chatgpt-latest alias: the debit bills against
    // THIS table, so a new flagship must not bill at a stale rate. Unlike
    // earlier OpenAI models, the 5.6 family bills cache WRITES at 1.25x input
    // and reports them (prompt_tokens_details.cache_write_tokens), so
    // cacheCreation is a real accruing rate here. No 1h tier on automatic
    // caching, so cacheCreation1h mirrors the 5m rate and never accrues.
    // Off the picker (2026-11): GPT-6 Sol is cheaper and better, and picks on
    // 5.6 Sol move to it.
    'openai:gpt-5.6-sol': {
        provider: 'openai',
        model: 'gpt-5.6-sol',
        unlisted: true,
        input: 5 / M,
        output: 30 / M,
        cacheRead: 0.5 / M,
        cacheCreation: 6.25 / M, // real 1.25x write fee, new in the 5.6 family
        cacheCreation1h: 6.25 / M, // no 1h tier on automatic caching; never accrues
    },
    // Off the picker (2026-11): same sticker as 5.6 Sol, kept only for its
    // different voice. Its line has no successor, so picks go to the default.
    'openai:gpt-5.5': {
        provider: 'openai',
        model: 'gpt-5.5',
        unlisted: true,
        input: 5 / M,
        output: 30 / M,
        cacheRead: 0.5 / M,
        cacheCreation: 5 / M,
        cacheCreation1h: 5 / M, // no 1h write on automatic caching; never accrues
    },
    // The Kimi slot. THE ID IS NOT THE MODEL: it is served by Kimi K2.6
    // (openrouter-hosts.ts says why the id stayed), reasoning off, ~0.5s to
    // first token (K3's mandatory reasoning ran 7-12s). The one openrouter LLM
    // entry, so OPENROUTER_API_KEY must be set. A niche draw like Opus 3, in
    // 中文 too: about 1 opener in 10 there carries English words and about 1
    // turn in 9 is thinking said as the reply (meditation-pal-c3vd). The
    // rates are CoreWeave's, the first host in OPENROUTER_HOSTS; a turn that
    // falls to Crusoe costs us $0.70/$3.50 and $0.35 for cache reads, more
    // than twice what the meter debits for a re-read while CoreWeave is down.
    // Cache reads are reported and discounted on both (probed 2026-11-25:
    // usage.cost matched these rates on a 99%-cached prompt) and neither
    // bills a write, so the write fields sit at the input rate. A re-read is
    // not always a hit: calls seconds apart all were, but replayed at a
    // session's pace on CoreWeave 54 of 67 were, at gaps of 50s to 4 min with
    // no pattern in the gap. Hence cacheHitRate.
    'openrouter:moonshotai/kimi-k2': {
        provider: 'openrouter',
        model: 'moonshotai/kimi-k2',
        expanded: true, // niche draw, same logic as Opus 3
        cacheHitRate: 0.8,
        input: viaOpenRouter(0.65 / M),
        output: viaOpenRouter(3.41 / M),
        cacheRead: viaOpenRouter(0.15 / M),
        cacheCreation: viaOpenRouter(0.65 / M),
        cacheCreation1h: viaOpenRouter(0.65 / M),
    },
};

/** Per-second provider cost of cloud STT, by model, debited AT COST (meter.ts
 *  Model B; no minimum here); only /cloud/v1/stt feeds this. Rates verified
 *  July 2026: gpt-4o-transcribe $0.006/min, gpt-transcribe $0.0045/min. */
export const STT_USD_PER_SECOND_BY_MODEL: Record<string, number> = {
    'gpt-4o-transcribe': 0.36 / 3600,
    'gpt-transcribe': 0.27 / 3600,
    // Through OpenRouter (providers/stt.ts OPENROUTER_STT_MODELS): list rates
    // (2026-11-15) plus its credit fee. Billed by the exact second:
    // usage.seconds matched each of 116 replayed clips to the sample.
    'moondream/parakeet-ultra': viaOpenRouter(0.06 / 3600),
    'x-ai/grok-stt-2.0': viaOpenRouter(0.1 / 3600),
};

/** Models billed per request in WHOLE seconds, rounded up: OpenAI reports
 *  `usage.seconds` 1 for a 0.4s gpt-transcribe clip and 2 for 1.05s (measured
 *  2026-10-07). gpt-4o-transcribe is token-billed, so its per-second rate is
 *  already an average and nothing rounds. */
const STT_WHOLE_SECOND_MODELS = new Set(['gpt-transcribe']);

/** The seconds the provider bills for ONE request carrying `seconds` of audio.
 *  Per request, never per session: a sit's many short clips each round up. */
export function sttBilledSeconds(seconds: number, model: string): number {
    return STT_WHOLE_SECOND_MODELS.has(model) ? Math.ceil(seconds) : seconds;
}

/** Token-billed models: a request's text `prompt` is billed as input tokens,
 *  which the per-second meter never counts. The -mini is reachable only by
 *  pinning it through STT_MODEL. */
const STT_PROMPT_BILLED_MODELS = new Set(['gpt-4o-transcribe', 'gpt-4o-mini-transcribe']);

/** True when a prompt sent with `model` adds to what the provider bills. */
export function sttPromptIsBilled(model: string): boolean {
    return STT_PROMPT_BILLED_MODELS.has(model);
}

/** The server-default model (config.ts STT_DEFAULTS), used when a request names
 *  no model — and the cost fallback for env-pinned backends (Groq, custom)
 *  whose models aren't in the table. Those bill the default's rate, so keep the
 *  default at or above the cheapest entry: a Groq clip billed at gpt-transcribe
 *  still over-charges fractions of a cent, never under-bills. */
export const DEFAULT_STT_MODEL = 'gpt-transcribe';

/** Provider cost $/s for a model, falling back to the default's rate. */
export function sttUsdPerSecond(model: string): number {
    return STT_USD_PER_SECOND_BY_MODEL[model] ?? STT_USD_PER_SECOND_BY_MODEL[DEFAULT_STT_MODEL]!;
}

/** Google Cloud TTS list price per CHARACTER, by voice tier (verified June
 *  2026). Google's 1M free chars/month per tier isn't modelled, so this
 *  slightly over-states real cost: conservative, never an under-bill. */
const GOOGLE_TTS_TIER_USD_PER_CHAR = {
    standard: 4 / M,
    premium: 16 / M, // WaveNet / Neural2 / Polyglot
    chirpHd: 30 / M, // Chirp3-HD / Chirp-HD, the tier every curated voice ships on
    studio: 160 / M,
} as const;

/** Default per-char TTS rate when a voice id's tier can't be parsed: Chirp3-HD,
 *  the tier every curated voice uses (voice-catalog.ts). Also the rate the
 *  whole-session estimate assumes (meter.priceSession, which has no voice). */
export const TTS_USD_PER_CHAR = GOOGLE_TTS_TIER_USD_PER_CHAR.chirpHd; // $30/1M (Google Chirp3-HD)

/** Per-character cost for a specific Google voice, read from its id. Google
 *  voice ids encode the tier (en-US-Chirp3-HD-Leda, en-US-Neural2-C,
 *  en-US-Standard-B, en-US-Studio-O), so the tier comes straight from the name.
 *  Unknown tier → the Chirp3-HD default (what our catalog ships): conservative
 *  for anything cheaper, and only under-bills the Studio tier we don't offer. */
export function googleTtsRateFor(voiceId: string | undefined): number {
    if (!voiceId) return TTS_USD_PER_CHAR;
    const v = voiceId.toLowerCase();
    if (v.includes('studio')) return GOOGLE_TTS_TIER_USD_PER_CHAR.studio;
    if (v.includes('chirp')) return GOOGLE_TTS_TIER_USD_PER_CHAR.chirpHd;
    if (v.includes('neural2') || v.includes('wavenet') || v.includes('polyglot'))
        return GOOGLE_TTS_TIER_USD_PER_CHAR.premium;
    if (v.includes('standard')) return GOOGLE_TTS_TIER_USD_PER_CHAR.standard;
    return TTS_USD_PER_CHAR;
}

/** Azure AI Speech list price per BILLED character (see providers/tts.ts
 *  azureSsmlBody: SSML markup and doubled CJK characters are the caller's
 *  problem — this is the rate applied to that count). Neural voices ~$16/1M,
 *  DragonHD ~$22/1M (azure.microsoft.com Speech pricing, region-dependent;
 *  matches scripts/audition/sources.ts). The tier is read from the ShortName:
 *  DragonHD voices carry it (en-US-Andrew_DragonHDLatestNeural), and an MAI
 *  voice names its model after the colon (en-US-Harper:MAI-Voice-2.1-Flash).
 *  MAI is $22/1M and its Flash models $15/1M, for 2 and 2.1 alike (pricing
 *  page "MAI-Voice" row; Microsoft's launch posts for the Flash rate, which
 *  the page lists only as "Neural HD Flash"; checked 2026-10-07). The audition
 *  (scripts/audition/sources.ts) prices either, so both are here. */
const AZURE_TTS_USD_PER_CHAR = { neural: 16 / M, dragonHd: 22 / M, mai: 22 / M, maiFlash: 15 / M } as const;

export function azureTtsRateFor(voiceId: string | undefined): number {
    if (voiceId?.includes('MAI-Voice')) {
        return voiceId.endsWith('-Flash') ? AZURE_TTS_USD_PER_CHAR.maiFlash : AZURE_TTS_USD_PER_CHAR.mai;
    }
    return voiceId?.includes('DragonHD') ? AZURE_TTS_USD_PER_CHAR.dragonHd : AZURE_TTS_USD_PER_CHAR.neural;
}

/** Inworld list price per character, on-demand (inworld.ai/pricing, checked
 *  2026-10-07): TTS-2 $25/1M, TTS-2 Flash $15/1M. The cheaper published rates
 *  are subscription tiers, not volume discounts. It bills the spoken text
 *  alone, in code points (its usage.processedCharactersCount matched
 *  text.length; the style instruction is free), so text.length is the count.
 *  The model is the part of the catalog id after the colon. */
const INWORLD_TTS_USD_PER_CHAR = { tts2: 25 / M, flash: 15 / M } as const;

export function inworldTtsRateFor(voiceId: string | undefined): number {
    return voiceId?.endsWith('-flash') ? INWORLD_TTS_USD_PER_CHAR.flash : INWORLD_TTS_USD_PER_CHAR.tts2;
}

/** Per-character TTS cost for a resolved (provider, voiceId), read from the
 *  voice id's tier for every provider. The single rate authority both the meter and
 *  the picker's credits/hr estimate bill through, so a shown rate can't drift
 *  from the real charge. NOTE for Azure the "characters" this multiplies must
 *  be the BILLED count (providers/tts.azureBilledChars), not text.length. */
export function ttsRateFor(provider: TtsProvider, voiceId: string | undefined): number {
    if (provider === 'azure') return azureTtsRateFor(voiceId);
    if (provider === 'inworld') return inworldTtsRateFor(voiceId);
    return googleTtsRateFor(voiceId);
}

export function pricingFor(provider: ProviderId, model: string): ModelPricing | undefined {
    return MODELS[`${provider}:${model}`];
}

export function isModelAllowed(provider: ProviderId, model: string): boolean {
    return pricingFor(provider, model) !== undefined;
}

export function allowedModels(): ModelPricing[] {
    return Object.values(MODELS);
}
