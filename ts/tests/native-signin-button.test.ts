/**
 * The phone apps' Sign in with Apple button. App Review judges a custom one
 * against Apple's rules: Apple's logo, all white on black or all black on
 * white picked for contrast with the ground, one of three titles, at least
 * 140x30, the title 43% of the height, and no smaller than any other sign-in
 * button. Nobody here has an iPhone, so the markup and the CSS are pinned.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

vi.mock('../ui/src/is-desktop.js', () => ({
    isCapacitor: () => true,
    capacitorPlatform: () => 'ios',
    isDesktopSync: () => false,
}));

import { renderNativeAppleSignInButton } from '../ui/src/native-signin.js';
import { setUiLang } from '../ui/src/i18n.js';
import { ZH } from '../ui/src/i18n/zh.js';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '../ui/src/app-base.css'), 'utf8');

/** The declarations of the rule whose selector is exactly `selector`. */
function rule(selector: string): Record<string, string> {
    const start = css.indexOf(`\n${selector} {`);
    expect(start, selector).toBeGreaterThan(-1);
    const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
    const out: Record<string, string> = {};
    for (const line of body.replace(/\/\*[\s\S]*?\*\//g, '').split(';')) {
        const i = line.indexOf(':');
        if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    return out;
}

function rem(value: string | undefined): number {
    const m = /^([\d.]+)rem$/.exec(value ?? '');
    expect(m, value).not.toBeNull();
    return Number(m![1]);
}

interface FakeButton {
    type: string;
    className: string;
    textContent: string;
    addEventListener: () => void;
}

async function renderApple(): Promise<FakeButton> {
    const made: FakeButton[] = [];
    vi.stubGlobal('document', {
        documentElement: {},
        createElement: () => {
            const b: FakeButton = { type: '', className: '', textContent: '', addEventListener() {} };
            made.push(b);
            return b;
        },
    });
    const host = { appendChild: () => {} } as unknown as HTMLElement;
    expect(await renderNativeAppleSignInButton(host, { onSignedIn: () => {} })).toBe(true);
    expect(made).toHaveLength(1);
    return made[0]!;
}

afterEach(() => {
    vi.unstubAllGlobals();
    setUiLang('en');
});

describe('the Apple button in the phone apps', () => {
    it('wears the web button with its logo, not the muted outline', async () => {
        const btn = await renderApple();
        const classes = btn.className.split(' ');
        expect(classes).toContain('apple-signin-button');
        expect(classes).toContain('signin-apple-native-btn');
        expect(classes).not.toContain('btn-secondary');
        expect(rule('.apple-signin-button::before').content).toBe(`'\\f8ff'`);
    });

    it("carries one of Apple's titles, and Apple's own in 中文", async () => {
        expect((await renderApple()).textContent).toBe('Continue with Apple');
        setUiLang('zh');
        expect((await renderApple()).textContent).toBe(
            ZH['Continue with {provider}']!.replace('{provider}', 'Apple')
        );
    });

    it('is white on the dark card and black on the light one, logo and title alike', () => {
        const dark = rule('.apple-signin-button');
        expect([dark.background, dark.color]).toEqual(['#fff', '#000']);
        const light = rule('[data-theme="light"] .apple-signin-button');
        expect([light.background, light.color]).toEqual(['#000', '#fff']);
    });

    it("keeps Apple's proportion and size floor at every text size", () => {
        const native = rule('.signin-apple-native-btn');
        expect(native.width).toBe('100%');
        const font = rem(native['font-size']);
        expect(native.height).toBe('2.33em');
        const heightRem = font * 2.33;
        // Settings' text size runs 80% to 140% of an 18px root.
        expect(heightRem * 18 * 0.8).toBeGreaterThanOrEqual(30);
        expect(Math.round(heightRem * 18)).toBe(44);
    });

    it('is no smaller than the email submit or a native Google button', () => {
        // Both are .btn: their height is the line (normal, about 1.2 of the
        // font) plus padding and a 1px border top and bottom. The Apple
        // button spans the modal like the email submit and must not be the
        // shorter, at any text size.
        const btn = rule('.btn');
        const lineRem = rem(btn['font-size']) * 1.2 + 2 * rem(btn.padding!.split(' ')[0]);
        const appleRem = rem(rule('.signin-apple-native-btn')['font-size']) * 2.33;
        for (const scale of [0.8, 1, 1.4]) {
            const px = 18 * scale;
            expect(appleRem * px, `text size ${scale}`).toBeGreaterThan(lineRem * px + 2);
        }
        expect(rule('.signin-email-submit').width).toBe('100%');
        expect(rule('.signin-oauth-native > #signin-apple-button')['flex-basis']).toBe('100%');
    });
});
