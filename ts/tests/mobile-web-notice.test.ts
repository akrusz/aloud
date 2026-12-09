import { describe, it, expect, vi, afterEach } from 'vitest';
import { isMobileWeb } from '../ui/src/is-desktop.js';
import { mobileWebNoticeDue } from '../ui/src/views/mobile-web-notice.js';

const PIXEL_CHROME =
    'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
const IPHONE_SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';
const MAC_SAFARI =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15';

function browser(userAgent: string, opts: { platform?: string; touchPoints?: number; native?: boolean } = {}): void {
    vi.stubGlobal('navigator', {
        userAgent,
        platform: opts.platform ?? '',
        maxTouchPoints: opts.touchPoints ?? 0,
    });
    vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => opts.native === true } });
}

afterEach(() => vi.unstubAllGlobals());

describe('isMobileWeb', () => {
    it('is a phone or tablet browser', () => {
        browser(PIXEL_CHROME);
        expect(isMobileWeb()).toBe(true);
        browser(IPHONE_SAFARI);
        expect(isMobileWeb()).toBe(true);
        // iPadOS Safari calls itself a Mac.
        browser(MAC_SAFARI, { platform: 'MacIntel', touchPoints: 5 });
        expect(isMobileWeb()).toBe(true);
    });

    it('is not a desktop browser', () => {
        browser(MAC_SAFARI, { platform: 'MacIntel' });
        expect(isMobileWeb()).toBe(false);
    });

    it('is not the phone app, whose webview has the same user agent', () => {
        browser(PIXEL_CHROME, { native: true });
        expect(isMobileWeb()).toBe(false);
        browser(IPHONE_SAFARI, { native: true });
        expect(isMobileWeb()).toBe(false);
    });
});

describe('mobileWebNoticeDue', () => {
    const phone = { mobileWeb: true, path: '/', dismissed: false };

    it('is due on a phone browser, on any page but the account', () => {
        expect(mobileWebNoticeDue(phone)).toBe(true);
        expect(mobileWebNoticeDue({ ...phone, path: '/settings' })).toBe(true);
    });

    it('leaves the account page alone: the Android app sends people there to add clouds', () => {
        expect(mobileWebNoticeDue({ ...phone, path: '/account' })).toBe(false);
    });

    it('stays away once dismissed, and off other platforms', () => {
        expect(mobileWebNoticeDue({ ...phone, dismissed: true })).toBe(false);
        expect(mobileWebNoticeDue({ ...phone, mobileWeb: false })).toBe(false);
    });
});
