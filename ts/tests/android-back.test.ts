/**
 * Android's back button closes the overlay on top before it does anything
 * else (overlay-stack.ts, android-back.ts). It used to walk history or
 * background the app whatever was open, so with the About box, the sign-in
 * modal or a choice dialog up, the view changed behind it or the app left
 * with it still showing. With nothing open, back is what it was: history,
 * which mid-session opens the end-session confirm, or the app backgrounds.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const H = vi.hoisted(() => ({
    listener: null as ((e: { canGoBack: boolean }) => void) | null,
    minimizeApp: vi.fn(async () => {}),
}));
vi.mock('@capacitor/app', () => ({
    App: {
        addListener: async (_event: string, cb: (e: { canGoBack: boolean }) => void) => {
            H.listener = cb;
        },
        minimizeApp: H.minimizeApp,
    },
}));

import { initAndroidBack, onBackPress } from '../ui/src/android-back.js';
import { trackOverlay } from '../ui/src/overlay-stack.js';
import { onBackdropClick } from '../ui/src/modal-backdrop.js';
import { closeParticlePicker, toggleParticlePicker } from '../ui/src/particle-picker.js';
import { particleKind } from '../ui/src/particle-kinds.js';
import { showEndConfirm } from '../ui/src/views/end-confirm.js';

interface FakeOverlay extends EventTarget {
    isConnected: boolean;
    shown: boolean;
    getClientRects(): object[];
}

const made: FakeOverlay[] = [];

/** An overlay element: in the page, and laid out unless `shown` is false
 *  (`display: none`, as `.hidden` does). */
function overlay(shown = true): FakeOverlay {
    const el = Object.assign(new EventTarget(), {
        isConnected: true,
        shown,
        getClientRects(): object[] {
            return el.shown ? [{}] : [];
        },
    });
    made.push(el);
    return el;
}

function press(canGoBack = true): { back: ReturnType<typeof vi.fn>; minimize: ReturnType<typeof vi.fn> } {
    const actions = { back: vi.fn(), minimize: vi.fn() };
    onBackPress(canGoBack, actions);
    return actions;
}

afterEach(() => {
    // Out of the page, so the stack forgets them before the next test.
    for (const el of made.splice(0)) el.isConnected = false;
    delete (globalThis as { window?: unknown }).window;
    H.listener = null;
    H.minimizeApp.mockClear();
});

describe('back with nothing open', () => {
    it('walks history, or backgrounds the app from the root', () => {
        const inApp = press(true);
        expect(inApp.back).toHaveBeenCalledTimes(1);
        expect(inApp.minimize).not.toHaveBeenCalled();
        const atRoot = press(false);
        expect(atRoot.minimize).toHaveBeenCalledTimes(1);
        expect(atRoot.back).not.toHaveBeenCalled();
    });
});

describe('back with an overlay open', () => {
    it('closes a modal the way a tap on its backdrop does, and nothing else', () => {
        const modal = overlay();
        const dismiss = vi.fn(() => (modal.shown = false));
        onBackdropClick(modal, dismiss);
        const nav = press(true);
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(nav.back).not.toHaveBeenCalled();
        expect(nav.minimize).not.toHaveBeenCalled();
        // Closed: the next press is the page's again.
        expect(press(true).back).toHaveBeenCalledTimes(1);
    });

    it('closes from the top: a dialog over a picker, then the picker', () => {
        const picker = overlay();
        const closePicker = vi.fn(() => (picker.shown = false));
        const offPicker = onBackdropClick(picker, closePicker);
        const dialog = overlay();
        const closeDialog = vi.fn(() => (dialog.isConnected = false));
        onBackdropClick(dialog, closeDialog);

        press();
        expect(closeDialog).toHaveBeenCalledTimes(1);
        expect(closePicker).not.toHaveBeenCalled();
        press();
        expect(closePicker).toHaveBeenCalledTimes(1);
        offPicker();
        expect(press().back).toHaveBeenCalledTimes(1);
    });

    it('also at the root, where back would otherwise leave the app', () => {
        const modal = overlay();
        onBackdropClick(modal, () => (modal.shown = false));
        expect(press(false).minimize).not.toHaveBeenCalled();
        expect(press(false).minimize).toHaveBeenCalledTimes(1);
    });

    it('passes over one hidden in place, and forgets one taken out of the page', () => {
        const below = overlay();
        const closeBelow = vi.fn();
        trackOverlay(below, closeBelow);
        const hidden = overlay(false);
        const closeHidden = vi.fn();
        trackOverlay(hidden, closeHidden);
        const removed = overlay();
        const closeRemoved = vi.fn();
        trackOverlay(removed, closeRemoved);
        removed.isConnected = false;

        press();
        expect(closeHidden).not.toHaveBeenCalled();
        expect(closeRemoved).not.toHaveBeenCalled();
        expect(closeBelow).toHaveBeenCalledTimes(1);
    });

    it('puts an overlay registered again on top, as the About box is on each opening', () => {
        const about = overlay();
        const closeAbout = vi.fn();
        const offFirst = trackOverlay(about, closeAbout);
        const picker = overlay();
        const closePicker = vi.fn();
        trackOverlay(picker, closePicker);
        trackOverlay(about, closeAbout);
        // A stale remover takes only its own registration with it.
        offFirst();

        press();
        expect(closeAbout).toHaveBeenCalledTimes(1);
        expect(closePicker).not.toHaveBeenCalled();
    });

    it('lets an overlay that stepped aside by leaving the page come back', () => {
        // As one might while a picker it opened is up.
        const tour = overlay();
        const closeTour = vi.fn();
        trackOverlay(tour, closeTour);
        tour.isConnected = false;
        const picker = overlay();
        const closePicker = vi.fn(() => (picker.shown = false));
        onBackdropClick(picker, closePicker);
        press();
        expect(closePicker).toHaveBeenCalledTimes(1);
        tour.isConnected = true;
        trackOverlay(tour, closeTour);
        press();
        expect(closeTour).toHaveBeenCalledTimes(1);
    });
});

describe('the end-session confirm', () => {
    function plantConfirm() {
        const confirm = overlay(false);
        const classList = {
            add: (c: string) => c === 'hidden' && (confirm.shown = false),
            remove: (c: string) => c === 'hidden' && (confirm.shown = true),
        };
        const button = () => Object.assign(new EventTarget(), { textContent: '', classList: { add() {}, remove() {} } });
        const els: Record<string, unknown> = {
            '#session-confirm': Object.assign(confirm, { classList }),
            '#confirm-text': { textContent: '' },
            '#confirm-yes': button(),
            '#confirm-no': button(),
            '#confirm-skip-save': button(),
        };
        const root = { querySelector: (sel: string) => els[sel] ?? null } as unknown as ParentNode;
        return { root, overlay: confirm, end: vi.fn((_skipSave: boolean) => {}) };
    }

    it('back opens it mid-session (history), and the next back cancels it', () => {
        const { root, overlay: confirm, end } = plantConfirm();
        // The popstate handler's requestLeave, after the first press's history.back().
        expect(press(true).back).toHaveBeenCalledTimes(1);
        showEndConfirm(root, 'End this session?', { saveByDefault: true, end });
        expect(confirm.shown).toBe(true);

        const nav = press(true);
        expect(confirm.shown).toBe(false);
        expect(end).not.toHaveBeenCalled();
        expect(nav.back).not.toHaveBeenCalled();
    });
});

describe('the effects picker', () => {
    function openPicker() {
        const pop = Object.assign(overlay(), {
            style: {},
            offsetWidth: 200,
            setAttribute() {},
            querySelector: () => null,
            remove: () => (pop.isConnected = false),
        });
        const g = globalThis as { window?: unknown; document?: unknown };
        g.document = Object.assign(new EventTarget(), {
            createElement: (tag: string) => (tag === 'canvas' ? { getContext: () => null } : pop),
            body: { appendChild() {} },
        });
        g.window = Object.assign(new EventTarget(), { innerWidth: 400, innerHeight: 800 });
        const anchor = {
            closest: () => null,
            getBoundingClientRect: () => ({ left: 100, top: 700, width: 40 }),
            setAttribute: vi.fn(),
        };
        toggleParticlePicker(anchor as unknown as HTMLElement, {
            family: 'night',
            choice: 'season',
            seasonal: particleKind('embers'),
            gaze: null,
            pick() {},
            pickGaze() {},
        });
        return { pop, anchor };
    }

    afterEach(() => {
        closeParticlePicker();
        delete (globalThis as { document?: unknown }).document;
    });

    it('closes on back, and the page beneath it stays', () => {
        const { pop, anchor } = openPicker();
        const nav = press(true);
        expect(pop.isConnected).toBe(false);
        expect(anchor.setAttribute).toHaveBeenLastCalledWith('aria-expanded', 'false');
        expect(nav.back).not.toHaveBeenCalled();
        expect(press(true).back).toHaveBeenCalledTimes(1);
    });
});

describe('initAndroidBack', () => {
    function plantAndroid(): { historyBack: ReturnType<typeof vi.fn> } {
        const historyBack = vi.fn();
        (globalThis as { window?: unknown }).window = {
            Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
            history: { back: historyBack },
        };
        return { historyBack };
    }

    it('routes the button through the overlay stack, then history, then the launcher', async () => {
        const { historyBack } = plantAndroid();
        initAndroidBack();
        await vi.waitFor(() => expect(H.listener).not.toBeNull());

        const modal = overlay();
        const close = vi.fn(() => (modal.shown = false));
        onBackdropClick(modal, close);
        H.listener!({ canGoBack: true });
        expect(close).toHaveBeenCalledTimes(1);
        expect(historyBack).not.toHaveBeenCalled();

        H.listener!({ canGoBack: true });
        expect(historyBack).toHaveBeenCalledTimes(1);
        H.listener!({ canGoBack: false });
        expect(H.minimizeApp).toHaveBeenCalledTimes(1);
    });

    it('listens only in the native app', async () => {
        initAndroidBack();
        await Promise.resolve();
        expect(H.listener).toBeNull();
    });
});

describe('screens that must stay up', () => {
    it('never register: the age and update screens have no way to be dismissed', () => {
        const here = dirname(fileURLToPath(import.meta.url));
        for (const file of ['views/age-block.ts', 'views/update-block.ts']) {
            const source = readFileSync(join(here, '../ui/src', file), 'utf8');
            expect(source, file).not.toMatch(/trackOverlay|onBackdropClick/);
        }
    });
});
