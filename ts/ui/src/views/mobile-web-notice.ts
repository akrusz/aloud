/**
 * The whole page in a phone or tablet's browser, where aloud is not supported:
 * use a computer, or get the app. Boot waits behind it (app.ts bootApp) until
 * "Continue anyway", which is remembered for the tab. What has to be verified
 * on real phones before it can come down: meditation-pal-zwr8.
 *
 * Never on the account page: the Android app sells nothing and names
 * aloud.rest/account as the place to add ☁ (purchase-channel.ts topUpHint),
 * which people open on the same phone.
 */

import { isMobileWeb } from '../is-desktop.js';
import { getSimMobileWeb } from '../dev-sim.js';
import { appPath } from '../route-base.js';
import { STORE_LISTING } from './update-block.js';
import { t } from '../i18n.js';

const DISMISSED_KEY = 'aloud:mobileWebNoticeDismissed';
/** `#get`, the section just above the download cards, is Alex's pick over `#download`. */
const DOWNLOADS_URL = 'https://aloud.rest/#get';

export function mobileWebNoticeDue(input: { mobileWeb: boolean; path: string; dismissed: boolean }): boolean {
    return input.mobileWeb && !input.dismissed && !input.path.startsWith('/account');
}

function wasDismissed(): boolean {
    try {
        return sessionStorage.getItem(DISMISSED_KEY) === '1';
    } catch {
        return false;
    }
}

function rememberDismissed(): void {
    try {
        sessionStorage.setItem(DISMISSED_KEY, '1');
    } catch {
        /* storage unavailable: the notice shows again on the next load */
    }
}

/**
 * Resolves when the app may load: at once unless the notice is due, else on
 * "Continue anyway". `onShown` runs once the notice is the page.
 */
export function mobileWebNotice(root: HTMLElement, onShown: () => void): Promise<void> {
    const sim = getSimMobileWeb();
    const due =
        sim ||
        mobileWebNoticeDue({
            // Not in a dev build, which gets opened in a desktop browser's
            // phone emulation to check layouts. `?sim=mobile-web` shows it there.
            mobileWeb: !import.meta.env.DEV && isMobileWeb(),
            path: appPath(window.location.pathname),
            dismissed: wasDismissed(),
        });
    if (!due) return Promise.resolve();

    return new Promise((resolve) => {
        document.body.dataset['mobileWebNotice'] = '';
        const section = document.createElement('section');
        section.className = 'mobile-web-notice';
        const h1 = document.createElement('h1');
        h1.textContent = t("The web version isn't supported on mobile");
        const p = document.createElement('p');
        p.textContent = t('Please use a computer, or get the app.');
        const store = document.createElement('a');
        store.className = 'btn btn-primary';
        store.href = STORE_LISTING[/Android/i.test(navigator.userAgent) ? 'android' : 'ios'];
        store.target = '_blank';
        store.rel = 'noopener';
        store.textContent = t('Get the app');
        // Nothing a phone can install, but it's the link to keep for later.
        const downloads = document.createElement('a');
        downloads.className = 'btn';
        downloads.href = DOWNLOADS_URL;
        downloads.target = '_blank';
        downloads.rel = 'noopener';
        downloads.textContent = t('Win/Mac/Linux downloads');
        const carryOn = document.createElement('button');
        carryOn.type = 'button';
        carryOn.className = 'btn-link';
        carryOn.textContent = t('Continue anyway');
        carryOn.addEventListener('click', () => {
            if (!sim) rememberDismissed();
            delete document.body.dataset['mobileWebNotice'];
            section.remove();
            resolve();
        });
        section.append(h1, p, store, downloads, carryOn);
        root.replaceChildren(section);
        onShown();
    });
}
