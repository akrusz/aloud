/**
 * Low-balance warnings, measured against the session's estimated rate
 * (credit-rate.ts sessionCreditsPerHour), the same figure the setup pill shows.
 *
 * Setup: the footer pill's "?" becomes "!" while the balance covers less than
 * the session's timer, or NO_TIMER_LOW_MIN with none (lowBalanceMinutes).
 */

import { t } from './i18n.js';

/** With no timer set, the setup pill reads low below this many minutes. */
export const NO_TIMER_LOW_MIN = 15;

/** Minutes of session `balance` covers at `creditsPerHour` (above zero). */
export function minutesCovered(balance: number, creditsPerHour: number): number {
    return (Math.max(0, balance) / creditsPerHour) * 60;
}

/**
 * The setup pill's low test: the minutes the balance covers when that is less
 * than the session needs (its timer's length, a timer with no end on it
 * included, or NO_TIMER_LOW_MIN with none), else null. Never low with the
 * balance unknown, on a retreat pass, or for a session that spends nothing.
 */
export function lowBalanceMinutes(opts: {
    balance: number | null;
    retreatCovered: boolean;
    creditsPerHour: number;
    timerMin: number | null;
}): number | null {
    const { balance, creditsPerHour } = opts;
    if (balance === null || opts.retreatCovered || !(creditsPerHour > 0)) return null;
    const covers = minutesCovered(balance, creditsPerHour);
    return covers < (opts.timerMin ?? NO_TIMER_LOW_MIN) ? covers : null;
}

/** The low line for `minutes` covered, in whole minutes. */
export function lowBalanceLine(minutes: number): string {
    const n = Math.floor(minutes);
    return n < 1 ? t('Less than a minute of ☁ left') : t('About {n} min of ☁ left', { n });
}

/** The setup pill's glyph, the glyph's name and the pill's tooltip, for its
 *  low line (null: not low). Not low, the tooltip is the button's own; the
 *  rate inside keeps its rough-estimate one. */
export function cloudsPillFace(low: string | null): { glyph: string; glyphLabel: string; title: string } {
    return low === null
        ? { glyph: '?', glyphLabel: t('What are clouds?'), title: t('What are ☁?') }
        : { glyph: '!', glyphLabel: low, title: low };
}
