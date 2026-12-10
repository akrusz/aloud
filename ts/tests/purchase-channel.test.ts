/**
 * purchaseChannel() / topUpHint() - whether this build may sell ☁ itself.
 *
 * The store builds must not: an in-app button or link to our own checkout
 * breaks both stores' payment rules, and so does the About box's donate block.
 * The native app is simulated the way
 * is-desktop-capacitor.test.ts does it, by planting `window.Capacitor`.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { purchaseChannel, topUpHint } from '../ui/src/purchase-channel.js';
import { showBuyCreditsModal } from '../ui/src/buy-credits-modal.js';
import { outOfCreditsNotice } from '../ui/src/billing-messages.js';
import { describeCloudError } from '../ui/src/stt-errors.js';
import { dropDonations, unlinkWordmark } from '../ui/src/about.js';
import { adoptStorePacks } from '../ui/src/store-billing.js';

function setNative(platform: 'ios' | 'android' | null): void {
    (globalThis as unknown as { window: unknown }).window = platform
        ? { Capacitor: { isNativePlatform: () => true, getPlatform: () => platform } }
        : {};
}

afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
    adoptStorePacks([]);
});

/** What GET /me/packs lists under `store.apple` once aloud cloud sells there. */
function serverSellsStorePacks(): void {
    adoptStorePacks([
        { productId: 'clouds_40', credits: 40 },
        { productId: 'clouds_88', credits: 88 },
    ]);
}

describe('purchaseChannel', () => {
    it('is our own checkout in a browser or the desktop app', () => {
        setNative(null);
        expect(purchaseChannel()).toBe('web');
        expect(topUpHint()).toBeNull();
    });

    it('is none in both store builds', () => {
        setNative('android');
        expect(purchaseChannel()).toBe('none');
        setNative('ios');
        expect(purchaseChannel()).toBe('none');
    });

    it('is the store in the iOS app once aloud cloud offers store packs, and nowhere else', () => {
        serverSellsStorePacks();
        setNative('ios');
        expect(purchaseChannel()).toBe('store');
        setNative('android');
        expect(purchaseChannel()).toBe('none');
        setNative(null);
        expect(purchaseChannel()).toBe('web');
    });

    it('stays none on iOS when the server lists no usable pack', () => {
        setNative('ios');
        adoptStorePacks(undefined);
        expect(purchaseChannel()).toBe('none');
        adoptStorePacks([{ productId: '', credits: 40 }, { productId: 'clouds_0', credits: 0 }]);
        expect(purchaseChannel()).toBe('none');
    });
});

describe('topUpHint', () => {
    it('names the website on Android as plain text, never a link', () => {
        setNative('android');
        const hint = topUpHint();
        expect(hint).toContain('aloud.rest/account');
        expect(hint).not.toMatch(/https?:|<a\b|href/);
    });

    it('says nothing on iOS, where any call to action is out', () => {
        setNative('ios');
        expect(topUpHint()).toBeNull();
    });
});

describe('showBuyCreditsModal in a store build', () => {
    it('resolves false before touching the page', async () => {
        // Node has no `document`: reaching the modal body would throw.
        setNative('android');
        await expect(showBuyCreditsModal()).resolves.toBe(false);
    });
});

describe('what a store build says when the credits run out', () => {
    const SELLING = /add more|buy|purchase|top up|local/i;

    it('speaks and shows the plain notice, from the matching server clip', () => {
        setNative('ios');
        const notice = outOfCreditsNotice();
        expect(notice.reason).toBe('insufficient_credits_plain');
        expect(notice.text).not.toMatch(SELLING);
    });

    it('keeps the full notice where our own checkout is a button away', () => {
        setNative(null);
        expect(outOfCreditsNotice().reason).toBe('insufficient_credits');
    });

    it('words the cloud error without a purchase', () => {
        setNative('android');
        expect(describeCloudError('endpoint 402')).not.toMatch(SELLING);
        setNative(null);
        expect(describeCloudError('endpoint 402')).toMatch(/Purchase more/);
    });
});

describe('the About box in a store build', () => {
    /** index.html split at its `<div id="aboutDonate">`, through the closing tag. */
    function split(): { inside: string; outside: string } {
        const here = dirname(fileURLToPath(import.meta.url));
        const html = readFileSync(join(here, '../ui/index.html'), 'utf8');
        const start = html.indexOf('<div id="aboutDonate">');
        expect(start).toBeGreaterThan(-1);
        const tags = /<div\b|<\/div>/g;
        tags.lastIndex = start;
        let depth = 0;
        let end = -1;
        for (let m = tags.exec(html); m; m = tags.exec(html)) {
            depth += m[0] === '</div>' ? -1 : 1;
            if (depth === 0) {
                end = tags.lastIndex;
                break;
            }
        }
        expect(end).toBeGreaterThan(start);
        return { inside: html.slice(start, end), outside: html.slice(0, start) + html.slice(end) };
    }

    it('keeps every way to donate in the block it removes', () => {
        const { inside, outside } = split();
        for (const way of ['ko-fi.com', 'venmo.com', 'krusz.eth', 'id="aboutCrypto"', '>Donate<']) {
            expect(inside).toContain(way);
        }
        expect(outside).not.toMatch(/ko-fi\.com|venmo\.com|krusz\.eth|aboutCrypto|>Donate</);
    });

    it('removes the block on both phones and nowhere else', () => {
        const block = { remove: vi.fn() };
        const root = { querySelector: (sel: string) => (sel === '#aboutDonate' ? block : null) };
        setNative(null);
        dropDonations(root as unknown as ParentNode);
        expect(block.remove).not.toHaveBeenCalled();
        setNative('android');
        dropDonations(root as unknown as ParentNode);
        setNative('ios');
        dropDonations(root as unknown as ParentNode);
        expect(block.remove).toHaveBeenCalledTimes(2);
    });

    // Selling through the App Store is not a way to pay outside it.
    it('still removes it on iOS when the App Store sells packs', () => {
        const block = { remove: vi.fn() };
        const root = { querySelector: (sel: string) => (sel === '#aboutDonate' ? block : null) };
        serverSellsStorePacks();
        setNative('ios');
        dropDonations(root as unknown as ParentNode);
        expect(block.remove).toHaveBeenCalledTimes(1);
    });

    // aloud.rest takes tips and sells ☁, and the in-app browser would open it.
    it('keeps the wordmark but drops its link to aloud.rest on both phones', () => {
        const here = dirname(fileURLToPath(import.meta.url));
        const html = readFileSync(join(here, '../ui/index.html'), 'utf8');
        expect(html).toMatch(/<div class="about-app-name"><a href="https:\/\/aloud\.rest"[^>]*>aloud\.<\/a><\/div>/);

        const link = { textContent: 'aloud.', replaceWith: vi.fn() };
        const root = { querySelector: (sel: string) => (sel === '.about-app-name a' ? link : null) };
        setNative(null);
        unlinkWordmark(root as unknown as ParentNode);
        expect(link.replaceWith).not.toHaveBeenCalled();
        for (const platform of ['android', 'ios'] as const) {
            setNative(platform);
            unlinkWordmark(root as unknown as ParentNode);
        }
        expect(link.replaceWith).toHaveBeenCalledTimes(2);
        expect(link.replaceWith).toHaveBeenCalledWith('aloud.');
    });
});
