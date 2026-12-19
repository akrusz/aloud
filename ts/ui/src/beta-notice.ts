/**
 * Once per device, the first time a mode in beta is shown on the setup
 * screen: its tab picked, its step entered, or the setup opening on it
 * (views/setup.ts offerBetaNotice). Never over another dialog, and never for
 * a mode this build does not offer (beta-modes.ts). The tips reset brings it
 * back (settings-reset.ts resetTourAndTips).
 */

import { isOfferedMode } from './beta-modes.js';
import { alertDialog } from './dialog.js';
import { escapeHtml } from './escape-html.js';
import { t, uiLang } from './i18n.js';

interface Store {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
}

// Draft by Claude from Alex's words 2026-12-18, not read by Alex. "Parts &
// inner world" is Exploration's focus card as named (settings.ts
// FOCUS_LABELS).
const NOTICES: Readonly<Record<string, { title: string; lines: readonly string[]; page: string }>> = {
    outcome_chain: {
        title: "What's Underneath? is in beta",
        lines: [
            'We have run some evaluations on it, but please proceed with care.',
        ],
        // On the mode's page every time, not in the pop-up (Alex, 2026-12-18).
        page: 'This mode benefits from experience with other practices like Exploration (especially with Parts & inner world) and Felt Sense, so we recommend trying those first.',
    },
};

export const betaNoticeKey = (mode: string): string => `aloud-beta-notice-${mode}`;

/** Every key a notice is remembered under, for the reset. */
export const BETA_NOTICE_KEYS: readonly string[] = Object.keys(NOTICES).map(betaNoticeKey);

export async function betaNoticeDue(mode: string, kv: Store): Promise<boolean> {
    return mode in NOTICES && isOfferedMode(mode) && !(await kv.get(betaNoticeKey(mode)));
}

/** The dialog's copy, as markup: the title, then a paragraph a sentence
 *  (`.app-dialog-message` keeps the line breaks). */
export function betaNoticeHTML(mode: string): string {
    const notice = NOTICES[mode];
    if (!notice) return '';
    return [`<strong>${escapeHtml(t(notice.title))}</strong>`, ...notice.lines.map((line) => escapeHtml(t(line)))].join('\n\n');
}

/** The note that stays on the mode's page. */
export function betaPageNoteHTML(mode: string): string {
    const notice = NOTICES[mode];
    return notice ? escapeHtml(t(notice.page)) : '';
}

/** The pop-up's sentences and the page's note as one paragraph, for the
 *  mode's info text. */
export function betaInfoHTML(mode: string): string {
    const notice = NOTICES[mode];
    if (!notice) return '';
    // Chinese sentences run on with no space.
    return [...notice.lines, notice.page].map((line) => escapeHtml(t(line))).join(uiLang() === 'zh' ? '' : ' ');
}

/** Whether a dialog is up already: a resume offer, a notice, the welcome,
 *  a picker, or the tour, whose cards over a section are not modal. */
function dialogOpen(): boolean {
    return [...document.querySelectorAll('[aria-modal="true"], .tour-overlay')].some((el) => el.getClientRects().length > 0);
}

let showing = false;

/** Show `mode`'s notice if it is due and nothing else is up. Marked shown as
 *  it opens, as the steps notice is (setup-steps-notice.ts). */
export async function showBetaNotice(mode: string, kv: Store): Promise<void> {
    if (showing || dialogOpen()) return;
    showing = true;
    try {
        if (!(await betaNoticeDue(mode, kv)) || dialogOpen()) return;
        await kv.set(betaNoticeKey(mode), '1').catch(() => {});
        await alertDialog(betaNoticeHTML(mode), undefined, { html: true });
    } finally {
        showing = false;
    }
}
