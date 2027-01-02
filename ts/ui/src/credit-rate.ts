/**
 * The cloud credit unit, shown site-wide. ☁ IS the credit: a 13.7-credit
 * balance renders "13☁", a 50-credit pack "50☁". In the credit-spending
 * pickers (LLM model, hosted voice, cloud STT) the number is a per-HOUR rate,
 * so a user can eyeball burn rate and add model + voice in their head. The
 * voice list carries the "≈ ☁ per hour" legend; on the setup page the badges
 * are explained by the footer's "what are ☁?" help button (#clouds-help).
 *
 * Rates are ESTIMATES seeded from real hosted-session telemetry (Aug 2026,
 * pricing/estimate.ts) at a mid-band talk profile: real use swings both ways
 * with how much gets said, and noting mode uses fewer ☁ for voices. The "≈"
 * and RATE_LEGEND_TITLE carry that caveat.
 *
 * Badges appear ONLY on hosted options; BYOK / local / Ollama are free.
 *
 * Everything funnels through here so the symbol and scale are one-line changes:
 * bump CREDITS_PER_EMOJI and every rate label rescales together.
 *
 * The glyph is a bare U+2601, never the emoji form U+2601 U+FE0F: the UI draws
 * it from its own font (assets/aloud-cloud.woff2, loaded for U+2601 only, see
 * @font-face in app-base.css) so it's the same filled cloud on every platform,
 * in its own colors. The emoji selector would let a browser hand it to the
 * system color-emoji font instead. Hand-written copy with a ☁ must follow the
 * same rule.
 */

export const RATE_EMOJI = '\u2601';

/** Credits per emoji in a RATE context. The renormalization knob: at 1, an
 *  ~8-credit/hr option shows "8☁"; 0.5 doubles the resolution, 5 compresses it.
 *  Currency amounts are shown 1:1, untouched. */
export const CREDITS_PER_EMOJI = 1;

/** Legend for a picker whose badges are per-hour rates. Terse so it fits the
 *  header row; the leading "≈" flags estimates, not exact charges. */
export const RATE_LEGEND = `≈ ${RATE_EMOJI} per hour`;

/** Fuller caveat for the legend's title/tooltip. */
export const RATE_LEGEND_TITLE =
    'Rough estimate from typical measured use. Actual ☁ varies with how much is said; noting mode uses fewer for voices.';

/** An amount bought, granted or gifted, e.g. "50☁". A balance is balanceAmount. */
export function creditAmount(credits: number): string {
    return `${credits.toFixed(0)}${RATE_EMOJI}`;
}

/** A balance's figure: whole ☁, with a decimal below 10, where one matters.
 *  Rounded toward zero: never more than there is. */
export function balanceFigure(balance: number): string {
    return String(Math.abs(balance) >= 10 ? Math.trunc(balance) : Math.trunc(balance * 10) / 10);
}

/** A balance as currency, e.g. "13☁" or "7.4☁". */
export function balanceAmount(balance: number): string {
    return `${balanceFigure(balance)}${RATE_EMOJI}`;
}

/** Whole emoji-units for a credits/hr rate, rounded to NEAREST. This is the only
 *  place a rate rounds: the server sends unrounded per-hour figures precisely so
 *  a model + voice + STT sum can be composed first and rounded once, and the
 *  badges add up to the session pill. A positive rate under 0.5 returns 0 here -
 *  callers must not read that as free; rateBadge renders it "<1☁". Zero or
 *  negative (local/BYOK) also returns 0, which IS free. */
export function rateUnits(creditsPerHour: number | null | undefined): number {
    if (!creditsPerHour || creditsPerHour <= 0) return 0;
    return Math.round(creditsPerHour / CREDITS_PER_EMOJI);
}

/** Per-mode estimate multiplier. Noting mode speaks short labels, not full
 *  sentences, so it burns far fewer ☁ than the exploration-calibrated base
 *  rates suggest; scale a session estimate by the active mode before rounding.
 *  Applied to the composed session total, not the per-component picker badges,
 *  which stay exploration-calibrated with their own caveat. */
export const MODE_RATE_MULTIPLIER: Record<'exploration' | 'noting' | 'felt_sense' | 'outcome_chain', number> = {
    exploration: 1,
    noting: 0.4,
    // Full conversational turns like exploration; the staged modes' extra
    // silence only makes the exploration-calibrated estimate conservative.
    felt_sense: 1,
    outcome_chain: 1,
};

/** Share of a cloud voice's per-hour rate that an AI-free noting circle
 *  actually spends on it: the narrator reads only the static opener plus at
 *  most two timer notices, ~300 characters per sit, against the ~4,500
 *  chars/session the voice badges are calibrated on (server
 *  pricing/estimate.ts TTS_CHAR_PROFILES.typical). The participants' own voices
 *  are separate legs. */
export const NOTING_NARRATOR_TTS_FRACTION = 300 / 4_500;

/** What a session's all-in estimate is made of: each leg's ☁/hr as its picker
 *  shows it, 0 when local/BYOK. */
export interface SessionRateLegs {
    mode: keyof typeof MODE_RATE_MULTIPLIER;
    /** A facilitator model runs: false only for an AI-free noting circle. */
    ai: boolean;
    /** The model is aloud cloud's (provider 'aloud'). */
    hostedModel: boolean;
    modelRate: number;
    sttRate: number;
    voiceRate: number;
    /** AI-free circles only: whether the cloud narrator is billed at all
     *  (signed in with credits; the session view skips it otherwise). */
    narratorBillable: boolean;
    /** cloudUtilityCreditsPerHour. */
    utilityRate: number;
    /** Given when Quicker responses are on (quick-replies.ts; noting has
     *  none): wholePassCreditsPerHour, what its sooner passes cost. */
    quickSttRate?: number;
}

/**
 * What Quicker responses add, as shares of each hosted leg's own rate: replies
 * dropped to someone who went on, the few of those already voiced, and the
 * sooner transcription passes. Measured on the dev's own pauses at the leads
 * in reply-preparer.ts (dev-docs/quicker-responses.md).
 */
const DROPPED_REPLIES = 0.17;
const DROPPED_VOICE = 0.03;
const SOONER_PASSES = 1;

export function quickRepliesCreditsPerHour(legs: {
    modelRate: number;
    voiceRate: number;
    /** wholePassCreditsPerHour (stt-picker.ts). */
    quickSttRate: number;
}): number {
    return legs.modelRate * DROPPED_REPLIES + legs.voiceRate * DROPPED_VOICE + legs.quickSttRate * SOONER_PASSES;
}

/**
 * The session's estimated ☁/hr, the one sum the setup pill shows and both
 * low-balance warnings measure against (low-balance.ts). `utility` is the
 * background leg on its own, for the pill's title.
 */
export function sessionCreditsPerHour(legs: SessionRateLegs): { total: number; utility: number } {
    const llm = legs.ai && legs.hostedModel ? legs.modelRate : 0;
    // In an AI-free noting circle the narrator reads a few hundred
    // characters per sit, not a conversation's worth - and nothing at all
    // when there is no account to bill.
    const tts = legs.ai
        ? legs.voiceRate
        : legs.narratorBillable
          ? legs.voiceRate * NOTING_NARRATOR_TTS_FRACTION
          : 0;
    // The background-assistant leg (classifiers, summaries, recap) rides
    // every aloud-cloud session on top of the picked model's badge - so the
    // pill runs a touch above the badges' sum, which its title explains.
    // Outside the mode multiplier: noting leans on it MORE, not less. An
    // AI-free circle never calls it (no labels, no recap).
    const utility = legs.ai && legs.hostedModel ? legs.utilityRate : 0;
    const quick =
        legs.quickSttRate !== undefined && legs.mode !== 'noting'
            ? quickRepliesCreditsPerHour({ modelRate: llm, voiceRate: tts, quickSttRate: legs.quickSttRate })
            : 0;
    // Noting mode burns far less than the exploration-calibrated legs imply.
    const total = (llm + legs.sttRate + tts) * (MODE_RATE_MULTIPLIER[legs.mode] ?? 1) + quick + utility;
    return { total, utility };
}

/** The setup pill's latest estimate, so a view away from the setup screen
 *  (the buy modal's hours) reads the same number. Null until a setup screen
 *  has worked one out in this app load. */
let lastSessionRate: number | null = null;

/** Record the setup pill's estimate (sessionCreditsPerHour's total, 0 when
 *  the setup spends no ☁). */
export function setSessionRateEstimate(creditsPerHour: number): void {
    lastSessionRate = creditsPerHour;
}

/** The setup pill's latest estimate, or null when none has been made. */
export function sessionRateEstimate(): number | null {
    return lastSessionRate;
}

/** How many hours `credits` last at `creditsPerHour`: whole hours to nearest,
 *  at least 1. Null when the rate is not positive (local or own-key settings,
 *  or no estimate), which shows no hours at all rather than a made-up rate. */
export function packHours(credits: number, creditsPerHour: number | null | undefined): number | null {
    if (!creditsPerHour || creditsPerHour <= 0) return null;
    return Math.max(1, Math.round(credits / creditsPerHour));
}

/** Badge text for a rate, e.g. "3☁". A paid option too cheap to round to a
 *  whole credit reads "<1☁" rather than "1☁" (overstating by up to 12x at the
 *  Flash Lite end) or "" (which means free). Empty string only when free. */
export function rateBadge(creditsPerHour: number | null | undefined): string {
    if (!creditsPerHour || creditsPerHour <= 0) return '';
    const n = rateUnits(creditsPerHour);
    return n > 0 ? `${n}${RATE_EMOJI}` : `<1${RATE_EMOJI}`;
}

/** Suffix for a dropdown <option> label, e.g. " (3☁)". Empty when free. */
export function rateSuffix(creditsPerHour: number | null | undefined): string {
    const badge = rateBadge(creditsPerHour);
    return badge ? ` (${badge})` : '';
}
