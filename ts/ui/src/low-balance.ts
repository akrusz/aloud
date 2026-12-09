/**
 * The two low-balance warnings, both measured against the session's estimated
 * rate (credit-rate.ts sessionCreditsPerHour), so the setup screen and the
 * session can never disagree about it:
 *
 *  - Setup: the footer pill's "?" becomes "!" while the balance covers less
 *    than the session's timer, or NO_TIMER_LOW_MIN with none (lowBalanceMinutes).
 *  - In a session: once the balance reaches the threshold fixed when it began
 *    (sessionWarnCredits), the facilitator says CREDITS_LOW_LINES once, right
 *    after its next line (CreditsLowWarning; views/session.ts sayCreditsLowAfter).
 */

import { registerZhPool, ZH_CREDITS_LOW_LINES } from '../../src/facilitation/language.js';
import { t } from './i18n.js';

/** With no timer set, the setup pill reads low below this many minutes. */
export const NO_TIMER_LOW_MIN = 15;

/** The in-session heads-up comes at most this many minutes before the
 *  balance would run out. */
export const SESSION_WARN_MAX_MIN = 10;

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

/** The same, as the aside under the balance in the "What are ☁?" explainer,
 *  where "You have 0.4 ☁" already says what is being counted. */
export function lowBalanceAside(minutes: number): string {
    const n = Math.floor(minutes);
    if (n < 1) return t('(less than a minute at current settings)');
    return n === 1 ? t('(~1 minute at current settings)') : t('(~{n} minutes at current settings)', { n });
}

/** The setup pill's glyph, the glyph's name and the pill's tooltip, for its
 *  low line (null: not low). Not low, the tooltip is the button's own; the
 *  rate inside keeps its rough-estimate one. */
export function cloudsPillFace(low: string | null): { glyph: string; glyphLabel: string; title: string } {
    return low === null
        ? { glyph: '?', glyphLabel: t('What are clouds?'), title: t('What are ☁?') }
        : { glyph: '!', glyphLabel: low, title: low };
}

/** The balance at or below which a session hears the heads-up: what covers
 *  the lesser of SESSION_WARN_MAX_MIN or a third of the timer the session
 *  began with (SESSION_WARN_MAX_MIN with none). */
export function sessionWarnCredits(creditsPerHour: number, timerMin: number | null): number {
    const minutes = timerMin === null ? SESSION_WARN_MAX_MIN : Math.min(SESSION_WARN_MAX_MIN, timerMin / 3);
    return (creditsPerHour * minutes) / 60;
}

/** The heads-up, spoken in the session's voice as the app's own line. */
export const CREDITS_LOW_LINES: readonly string[] = ["A heads up: you're running low on cloud credits."];

/** One session's heads-up: pending from the first balance at or below the
 *  threshold, and said once. */
export class CreditsLowWarning {
    private reached = false;
    private said = false;

    constructor(readonly thresholdCredits: number) {}

    /** True the first time `balance` is at or below the threshold. */
    observe(balance: number | null): boolean {
        if (this.reached || balance === null || balance > this.thresholdCredits) return false;
        this.reached = true;
        return true;
    }

    /** The threshold has been reached, whether or not the line is said yet. */
    get isReached(): boolean {
        return this.reached;
    }

    /** True once, while pending: the caller says the line now. */
    claim(): boolean {
        if (!this.reached || this.said) return false;
        this.said = true;
        return true;
    }
}

// zh twin (language.ts registry; owner-registered).
registerZhPool(CREDITS_LOW_LINES, ZH_CREDITS_LOW_LINES);
