/**
 * The crisis card on screen (core crisis-card.ts decides when;
 * dev-docs/stepping-out.md, "The crisis card"). Quiet, never spoken, and with
 * no timeout: the meditator's eyes are closed, so it stays until they close
 * it. In a session it sits in the view's slot above the input row; when the
 * session ends it moves to the top of whatever page comes next, and stays there
 * until it is closed or another session begins.
 *
 * Its links are plain anchors: the webview shells open them outside the app
 * (external-links.ts).
 */

import { t } from './i18n.js';
import { HARD_SESSIONS_URL } from './legal-links.js';

export const FIND_A_HELPLINE_URL = 'https://findahelpline.com/';

// English source strings, approved as written (meditation-pal-p6ml.10).
const HEADING = "You don't have to carry this alone.";
const REACH_OUT = 'If you can reach out to someone you trust, do it now.';
const LINES = 'In the US, call or text 988. Anywhere else: {link}';
const MORE = 'More at {link}';

/** The id of the page-level spot, a sibling just before #app-root. */
const PAGE_SPOT_ID = 'crisis-card-page';

function link(href: string, label: string): string {
    return `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
}

export function crisisCardHTML(): string {
    return (
        `<button type="button" class="continue-banner-close" data-crisis-close aria-label="${t('Close')}">&times;</button>` +
        `<h3 class="crisis-card-heading">${t(HEADING)}</h3>` +
        `<p>${t(REACH_OUT)}</p>` +
        `<p>${t(LINES, { link: link(FIND_A_HELPLINE_URL, 'findahelpline.com') })}</p>` +
        `<p>${t(MORE, { link: link(HARD_SESSIONS_URL, 'aloud.rest/hard-sessions') })}</p>`
    );
}

let card: HTMLElement | null = null;

function buildCard(): HTMLElement {
    const el = document.createElement('aside');
    el.className = 'crisis-card';
    // A landmark a screen reader can find, and no live region: the card is
    // never read out over a session.
    el.setAttribute('aria-label', t(HEADING));
    el.innerHTML = crisisCardHTML();
    el.querySelector('[data-crisis-close]')?.addEventListener('click', dismissCrisisCard);
    return el;
}

/** Above the routed view, so it outlives the session view that raised it. */
function pageSpot(): HTMLElement | null {
    const existing = document.getElementById(PAGE_SPOT_ID);
    if (existing) return existing;
    const appRoot = document.getElementById('app-root');
    if (!appRoot?.parentNode) return null;
    const spot = document.createElement('div');
    spot.id = PAGE_SPOT_ID;
    spot.className = 'crisis-card-page';
    appRoot.parentNode.insertBefore(spot, appRoot);
    return spot;
}

/** Show the card in `slot` (the session view's), or at the top of the page. */
export function raiseCrisisCard(slot: HTMLElement | null): void {
    card ??= buildCard();
    const home = slot?.isConnected ? slot : pageSpot();
    if (home && card.parentNode !== home) home.appendChild(card);
}

/** The session view is going: the card, if up, moves to the page spot. Call
 *  before the next view replaces the session's markup, which would take the
 *  card with it. */
export function parkCrisisCard(): void {
    if (!card) return;
    const spot = pageSpot();
    if (spot && card.parentNode !== spot) spot.appendChild(card);
}

/** Closed by the meditator, or cleared as another session begins. */
export function dismissCrisisCard(): void {
    card?.remove();
    card = null;
}

export function crisisCardUp(): boolean {
    return card !== null;
}
