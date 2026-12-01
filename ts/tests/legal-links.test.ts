/**
 * The privacy policy and terms are reachable inside the app on every build:
 * Play's User Data policy wants the policy "within the app itself", and the
 * voice-commands consent line, until now its only link, is on paths a default
 * phone user never sees. Both live in the About box and the sign-in modal.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { HARD_SESSIONS_URL, PRIVACY_URL, TERMS_URL, privacyPolicyLink, termsLink } from '../ui/src/legal-links.js';
import { signInModalHtml } from '../ui/src/sign-in-modal.js';
import { setUiLang } from '../ui/src/i18n.js';
import { ZH } from '../ui/src/i18n/zh.js';

const here = dirname(fileURLToPath(import.meta.url));

/** The About box's markup, as index.html ships it. */
function aboutBox(): string {
    const html = readFileSync(join(here, '../ui/index.html'), 'utf8');
    const start = html.indexOf('id="aboutModal"');
    const end = html.indexOf('<script', start);
    expect(start).toBeGreaterThan(-1);
    return html.slice(start, end);
}

afterEach(() => setUiLang('en'));

describe('the legal links', () => {
    it('open the live pages on aloud.rest, as plain external anchors', () => {
        expect(privacyPolicyLink()).toBe(
            `<a href="https://aloud.rest/privacy/" target="_blank" rel="noopener">Privacy policy</a>`
        );
        expect(termsLink()).toBe(`<a href="https://aloud.rest/terms/" target="_blank" rel="noopener">Terms</a>`);
    });

    it('are labelled in 中文 too', () => {
        setUiLang('zh');
        expect(privacyPolicyLink()).toContain(`>${ZH['Privacy policy']}</a>`);
        expect(termsLink()).toContain(`>${ZH['Terms']}</a>`);
    });
});

describe('the About box', () => {
    it('links the pages, translated like the rest of the static chrome', () => {
        const about = aboutBox();
        for (const [url, label] of [
            [PRIVACY_URL, 'Privacy policy'],
            [TERMS_URL, 'Terms'],
            [HARD_SESSIONS_URL, 'If a session is hard'],
        ] as const) {
            expect(about).toMatch(new RegExp(`<a href="${url}"[^>]*\\bdata-i18n>${label}</a>`));
            expect(ZH[label]).toBeTruthy();
        }
    });
});

describe('the sign-in modal', () => {
    it('ends on both links', () => {
        const html = signInModalHtml({ subtitle: 'x' });
        const footer = html.indexOf('class="signin-legal"');
        expect(footer).toBeGreaterThan(html.indexOf('</form>'));
        expect(html.slice(footer)).toContain(privacyPolicyLink());
        expect(html.slice(footer)).toContain(termsLink());
    });

    it('keeps them last when it offers a way on without an account', () => {
        const html = signInModalHtml({ subtitle: 'x', alternative: { label: 'Use a free voice', onPick: () => {} } });
        expect(html.indexOf('class="signin-legal"')).toBeGreaterThan(html.indexOf('id="signin-alternative"'));
    });
});
