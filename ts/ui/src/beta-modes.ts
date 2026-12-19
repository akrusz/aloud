/**
 * Modes that only a dev build, or developer mode in any build, offers: a
 * release may be cut before they are ready. Everything that offers or
 * restores a mode asks here (the tab and the card, a stored setup, a resume,
 * History's Continue). Core still registers them, so a saved session is
 * labelled whatever this says.
 */

import { isDevMode } from './dev-mode.js';
import { escapeHtml } from './escape-html.js';
import { t, uiLang } from './i18n.js';
import type { MeditationType } from './settings.js';

export const BETA_MODES: readonly MeditationType[] = ['outcome_chain'];

export function betaModesEnabled(): boolean {
    return import.meta.env.DEV || isDevMode();
}

/** Whether the setup screen may offer, begin or continue `mode`. */
export function isOfferedMode(mode: string | undefined): boolean {
    return !(BETA_MODES as readonly string[]).includes(mode ?? '') || betaModesEnabled();
}

/** `mode`, or exploration where it is a beta mode this build does not offer. */
export function offeredMode(mode: MeditationType): MeditationType {
    return isOfferedMode(mode) ? mode : 'exploration';
}

/** "(beta)" after What's Underneath?'s name where it is offered: its tab, its
 *  card and its step's heading, never where the name is recorded or spoken.
 *  Its own span, so it can be restyled or dropped without touching the name,
 *  and apart from the gate above, which decides whether it is offered. */
export function betaTagHTML(): string {
    // Chinese brackets bring their own space.
    return `${uiLang() === 'zh' ? '' : ' '}<span class="beta-tag">${escapeHtml(t('(beta)'))}</span>`;
}
