/**
 * The first screen a new install shows: the wordmark over the sunrise
 * (setup-sunrise.ts), one line on what aloud is, and a button to the setup
 * steps, which wait under it. Once per device, for someone who has never begun
 * a session; the tips reset brings it back.
 */

import type { KvStorage } from '../../src/platform/index.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { trackOverlay } from './overlay-stack.js';
import { sunriseHTML } from './setup-sunrise.js';

export const WELCOMED_KEY = 'aloud-welcomed';

/** As long as the CSS's welcomeOut. */
const LEAVE_MS = 450;

export async function welcomeDue(firstRun: boolean, kv: KvStorage): Promise<boolean> {
    return firstRun && !(await kv.get(WELCOMED_KEY));
}

/** Show it over the page. `left` runs as it starts to go, when the page under
 *  it comes into view. */
export function showWelcome(kv: KvStorage, left: () => void): void {
    if (document.querySelector('.welcome')) return;
    const el = document.createElement('div');
    el.className = 'welcome';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', t('Welcome to aloud'));
    el.innerHTML = `
        ${sunriseHTML()}
        <div class="welcome-body">
            <div class="welcome-mark" aria-hidden="true"></div>
            <p>${escapeHtml(t('Meditate by speaking, with a facilitator that listens and responds.'))}</p>
            <button type="button" class="btn btn-primary">${escapeHtml(t('Get started'))}</button>
        </div>`;
    const under = [...document.body.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !c.inert);
    document.body.append(el);
    for (const c of under) c.inert = true;

    let going = false;
    function leave(): void {
        if (going) return;
        going = true;
        untrack();
        for (const c of under) c.inert = false;
        void kv.set(WELCOMED_KEY, '1');
        el.classList.add('is-leaving');
        setTimeout(() => el.remove(), LEAVE_MS);
        left();
    }
    const untrack = trackOverlay(el, leave);
    const button = el.querySelector('button')!;
    button.addEventListener('click', leave);
    button.focus({ preventScroll: true });
}
