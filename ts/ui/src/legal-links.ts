/**
 * The privacy policy and terms on aloud.rest. Play requires the policy to be
 * reachable inside the app, so both show in the About box (static, in
 * index.html, pinned to these addresses by tests/legal-links.test.ts) and at
 * the foot of the sign-in modal; the policy also trails the voice-commands
 * consent line. Plain anchors: the webview shells route them through
 * external-links.ts.
 */

import { t } from './i18n.js';

export const PRIVACY_URL = 'https://aloud.rest/privacy/';
export const TERMS_URL = 'https://aloud.rest/terms/';
/** Where to turn after a session that went badly; the About box links it
 *  beside the two above, and the list itself lives on the site so it can
 *  change without a build. */
export const HARD_SESSIONS_URL = 'https://aloud.rest/hard-sessions/';

function externalLink(href: string, label: string): string {
    return `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
}

export function privacyPolicyLink(label = t('Privacy policy')): string {
    return externalLink(PRIVACY_URL, label);
}

export function termsLink(): string {
    return externalLink(TERMS_URL, t('Terms'));
}
