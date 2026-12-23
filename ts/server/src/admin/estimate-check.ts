/**
 * Do the hourly rates the app shows hold up? Each model and voice people used,
 * measured credits an hour beside the picker's figure, and the assumptions
 * behind the figures beside their measured values. The shown side is computed
 * by the estimate code the picker uses (pricing/estimate.ts), never copied.
 */

import {
    TTS_CHAR_PROFILES,
    TYPICAL_SESSION,
    TYPICAL_SESSION_MINUTES,
    UTILITY_CREDITS_PER_HOUR,
    estimateModels,
    estimateStt,
    estimateVoices,
} from '../pricing/estimate.js';
import { CURATED_VOICES } from '../providers/voice-catalog.js';
import type { UsageKind, UsageReport } from '../credits/usage.js';

/** estimate.ts calls its own profile good to about this much either way. */
export const ESTIMATE_TOLERANCE = 0.35;
/** Below this many measured hours a rate is a few sittings scaled up to an
 *  hour, and says nothing about the estimate (meditation-pal-9c73). */
export const MIN_MEASURED_HOURS = 1;

/** holds / over / under: against the shown figure. thin: under
 *  MIN_MEASURED_HOURS. unlisted: the app shows no rate for it. */
export type EstimateVerdict = 'holds' | 'over' | 'under' | 'thin' | 'unlisted';

export interface EstimateLeg {
    kind: UsageKind | 'background';
    provider: string;
    model: string;
    /** The voice's name, or the model id. */
    name: string;
    hours: number;
    /** Credits an hour. */
    measured: number;
    /** What the app shows. A voice shows a range, everything else one figure
     *  (low === high). Null when unlisted. */
    shown: { low: number; high: number } | null;
    verdict: EstimateVerdict;
}

export interface EstimateInput {
    id: string;
    label: string;
    measured: number;
    assumed: { low: number; high: number };
    verdict: EstimateVerdict;
}

export interface EstimateCheck {
    legs: EstimateLeg[];
    inputs: EstimateInput[];
    /** Hours and people behind the inputs. */
    hours: number;
    people: number;
}

/** A range is already generous, so only a single figure gets the tolerance
 *  above it. */
export function estimateVerdict(
    measured: number,
    shown: { low: number; high: number } | null,
    hours: number
): EstimateVerdict {
    if (!shown || shown.low <= 0) return 'unlisted';
    if (hours < MIN_MEASURED_HOURS) return 'thin';
    const ceiling = shown.low === shown.high ? shown.high * (1 + ESTIMATE_TOLERANCE) : shown.high;
    if (measured > ceiling) return 'over';
    if (measured < shown.low / (1 + ESTIMATE_TOLERANCE)) return 'under';
    return 'holds';
}

export function voiceName(voiceId: string): string {
    return CURATED_VOICES.find((v) => v.providerVoiceId === voiceId)?.name ?? voiceId;
}

export function buildEstimateCheck(report: UsageReport): EstimateCheck {
    const ph = report.perHour;
    const one = (n: number): { low: number; high: number } => ({ low: n, high: n });
    const models = new Map(estimateModels().map((m) => [`${m.provider}:${m.model}`, m.creditsPerHour]));
    const voices = new Map(estimateVoices().map((v) => [v.voiceId, v.creditsPerHour]));

    const shownFor = (kind: UsageKind, provider: string, model: string): { low: number; high: number } | null => {
        if (kind === 'llm') {
            const rate = models.get(`${provider}:${model}`);
            return rate === undefined ? null : one(rate);
        }
        if (kind === 'stt') return one(estimateStt(model).creditsPerHour);
        const band = voices.get(model);
        return band ? { low: band.typical, high: band.talkative } : null;
    };

    const legs: EstimateLeg[] = ph.byModel
        .filter((m) => !m.utility)
        .map((m) => {
            const shown = shownFor(m.kind, m.provider, m.model);
            return {
                kind: m.kind,
                provider: m.provider,
                model: m.model,
                name: m.kind === 'tts' ? voiceName(m.model) : m.model,
                hours: m.hours,
                measured: m.creditsPerHour,
                shown,
                verdict: estimateVerdict(m.creditsPerHour, shown, m.hours),
            };
        });

    // The background calls are one flat figure in the app whichever models ran
    // them, so they are one row here, over every measured hour.
    const background = ph.byModel.filter((m) => m.utility);
    if (background.length && ph.hours > 0) {
        const measured = background.reduce((sum, m) => sum + m.creditsPerHour * m.hours, 0) / ph.hours;
        legs.push({
            kind: 'background',
            provider: '',
            model: '',
            name: 'background calls',
            hours: ph.hours,
            measured,
            shown: one(UTILITY_CREDITS_PER_HOUR),
            verdict: estimateVerdict(measured, one(UTILITY_CREDITS_PER_HOUR), ph.hours),
        });
    }
    // Most-used first: those estimates touch the most people.
    legs.sort((a, b) => b.hours * b.measured - a.hours * a.measured);

    const perHour = 60 / TYPICAL_SESSION_MINUTES;
    const calls = TYPICAL_SESSION.llmCalls;
    const input = (id: string, label: string, measured: number, assumed: { low: number; high: number }): EstimateInput => ({
        id,
        label,
        measured,
        assumed,
        verdict: estimateVerdict(measured, assumed, ph.hours),
    });
    const tok = ph.tokensPerTurn;
    const inputs = [
        input('turns', 'Turns an hour', ph.turnsPerHour, one(calls * perHour)),
        input('stt', 'Minutes of speech an hour', ph.attributed.sttSecondsPerHour / 60, one((TYPICAL_SESSION.sttSeconds * perHour) / 60)),
        // The voice figures price from TTS_CHAR_PROFILES, not
        // TYPICAL_SESSION.ttsChars, which is an old upper bound.
        input('tts', 'Spoken characters an hour', ph.attributed.ttsCharsPerHour, {
            low: TTS_CHAR_PROFILES.typical * perHour,
            high: TTS_CHAR_PROFILES.talkative * perHour,
        }),
        input('output', 'Tokens out a turn', tok.output, one(TYPICAL_SESSION.llmTokensOut / calls)),
        // Fresh and cache-written together: which of the two a new line lands
        // in depends on the provider, and they bill within 25% of each other.
        input('newInput', 'New tokens in a turn', tok.input + tok.cacheCreation, one((TYPICAL_SESSION.llmTokensIn + TYPICAL_SESSION.llmCacheCreation) / calls)),
        input('cacheRead', 'Tokens re-read from cache a turn', tok.cacheRead, one(TYPICAL_SESSION.llmCacheRead / calls)),
    ].filter((i) => i.measured > 0);

    return { legs, inputs, hours: ph.hours, people: ph.accounts };
}
