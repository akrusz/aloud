/** The "(beta)" label on modes that are offered but still new. */

import { escapeHtml } from './escape-html.js';
import { t, uiLang } from './i18n.js';

/** "(beta)" after What's Underneath's name where it is offered: its tab, its
 *  card and its step's heading, never where the name is recorded or spoken.
 *  Its own span, so it can be restyled or dropped without touching the name. */
export function betaTagHTML(): string {
    // Chinese brackets bring their own space.
    return `${uiLang() === 'zh' ? '' : ' '}<span class="beta-tag">${escapeHtml(t('(beta)'))}</span>`;
}
