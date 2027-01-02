/**
 * The Easter egg list behind the About box's egg (ui/src/eggs.ts): what has
 * been found survives in localStorage whatever state that is in, and the list
 * and its count hold only the eggs this device can fire.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { allEggsFound, eggStatus, markEggFound } from '../ui/src/eggs.js';
import { FakeAudio, audiblePlays } from './fake-audio-element.js';

const KEY = 'aloud:eggsFound';
let store: Map<string, string>;

function stubStorage(): void {
    store = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: vi.fn((k: string, v: string) => void store.set(k, v)),
        removeItem: (k: string) => void store.delete(k),
    });
}

/** A browser with speech synthesis and these voices. */
function speechVoices(...names: string[]): void {
    vi.stubGlobal('speechSynthesis', { getVoices: () => names.map((name) => ({ name })) });
    vi.stubGlobal('SpeechSynthesisUtterance', class {});
}

const ids = (): string[] => eggStatus().map((e) => e.id);
const foundIds = (): string[] => eggStatus().filter((e) => e.found).map((e) => e.id);

beforeEach(stubStorage);
afterEach(() => vi.unstubAllGlobals());

describe('markEggFound', () => {
    it('remembers an egg, once', () => {
        markEggFound('fire');
        markEggFound('fire');
        expect(foundIds()).toEqual(['fire']);
        expect(JSON.parse(store.get(KEY) ?? '')).toEqual(['fire']);
        expect(localStorage.setItem).toHaveBeenCalledTimes(1);
    });

    it('reads junk in storage as nothing found, keeping any ids it knows', () => {
        for (const junk of ['not json', '{"fire":true}', '"fire"', 'null']) {
            store.set(KEY, junk);
            expect(foundIds(), junk).toEqual([]);
        }
        store.set(KEY, '[1, "orb", "gone-egg", null]');
        expect(foundIds()).toEqual(['orb']);
        markEggFound('fire');
        expect(JSON.parse(store.get(KEY) ?? '')).toEqual(['orb', 'fire']);
    });

    it('carries on without storage', () => {
        vi.stubGlobal('localStorage', {
            getItem: () => {
                throw new Error('denied');
            },
            setItem: () => {
                throw new Error('denied');
            },
        });
        expect(() => markEggFound('orb')).not.toThrow();
        expect(foundIds()).toEqual([]);
    });
});

describe('eggStatus', () => {
    it('lists fire, the rave, the orb, the alien and the two setup form eggs with no speech synthesis', () => {
        // The alien is aloud cloud's XR-7 where there is no Zarvox.
        expect(ids()).toEqual(['fire', 'rave', 'orb', 'alien', 'circle', 'vibes']);
    });

    it('adds Zarvox when a voice by that name is there', () => {
        speechVoices('Samantha');
        expect(ids()).toEqual(['fire', 'rave', 'orb', 'alien', 'circle', 'vibes']);
        speechVoices('Samantha', 'Zarvox');
        expect(ids()).toEqual(['fire', 'rave', 'orb', 'zarvox', 'alien', 'circle', 'vibes']);
    });

    it('leaves the rave out of the phone app, whose layout hides the theme toggle', () => {
        speechVoices('Zarvox');
        vi.stubGlobal('window', { Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' } });
        expect(ids()).toEqual(['fire', 'orb', 'zarvox', 'alien', 'circle', 'vibes']);
    });

    it('counts Zarvox in the Mac desktop app, which lists the system voices itself', () => {
        speechVoices();
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        vi.stubGlobal('navigator', { platform: 'MacIntel' });
        expect(ids()).toContain('zarvox');
        vi.stubGlobal('navigator', { platform: 'Win32' });
        expect(ids()).not.toContain('zarvox');
    });

    it('leaves out Zarvox in Firefox on a Mac, whose system voices are off', () => {
        speechVoices('Samantha', 'Zarvox');
        vi.stubGlobal('navigator', {
            platform: 'MacIntel',
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:143.0) Gecko/20100101 Firefox/143.0',
        });
        expect(ids()).toEqual(['fire', 'rave', 'orb', 'alien', 'circle', 'vibes']);
    });

    it('keeps an egg found here on the list whatever its check says now', () => {
        markEggFound('zarvox');
        expect(ids()).toEqual(['fire', 'rave', 'orb', 'zarvox', 'alien', 'circle', 'vibes']);
    });
});

describe('allEggsFound', () => {
    it('is true once every egg this device can fire is found', () => {
        markEggFound('fire');
        expect(allEggsFound()).toBe(false);
        markEggFound('orb');
        expect(allEggsFound()).toBe(false);
        markEggFound('alien');
        expect(allEggsFound()).toBe(false);
        markEggFound('rave');
        markEggFound('circle');
        expect(allEggsFound()).toBe(false);
        markEggFound('vibes');
        expect(allEggsFound()).toBe(true);
        speechVoices('Zarvox');
        expect(allEggsFound()).toBe(false);
    });
});

describe('the hatching sound', () => {
    type Eggs = typeof import('../ui/src/eggs.js');
    let eggs: Eggs;
    const heard = (): string[] => audiblePlays().map((p) => p.src);
    const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.resetModules();
        FakeAudio.reset();
        vi.stubGlobal('Audio', FakeAudio);
        eggs = await import('../ui/src/eggs.js');
    });
    afterEach(() => vi.useRealTimers());

    it('plays the first time an egg is found, and never for that egg again', async () => {
        void eggs.markEggFound('fire');
        await settle();
        expect(heard()).toEqual(['/audio/eggs/hatch.mp3']);
        void eggs.markEggFound('fire');
        await settle();
        expect(heard()).toHaveLength(1);
        void eggs.markEggFound('orb');
        await settle();
        expect(heard()).toHaveLength(2);
    });

    it('has the chick in it for the last one this device can fire', async () => {
        store.set(KEY, '["fire", "rave", "orb", "alien", "circle"]');
        void eggs.markEggFound('vibes');
        await settle();
        expect(heard()).toEqual(['/audio/eggs/hatch-last.mp3']);
    });

    it("waits for the egg's own piece, its element unlocked while the click is still on", async () => {
        let said!: () => void;
        const over = vi.fn();
        void eggs.markEggFound('rave', new Promise<void>((resolve) => (said = resolve))).then(over);
        expect(FakeAudio.log).toHaveLength(1);
        await settle();
        expect(heard()).toEqual([]);
        said();
        await settle();
        expect(heard()).toEqual(['/audio/eggs/hatch.mp3']);
        expect(over).not.toHaveBeenCalled();
        audiblePlays()[0]!.el.end();
        await settle();
        expect(over).toHaveBeenCalled();
    });

    it('settles at once for an egg found before', async () => {
        store.set(KEY, '["alien"]');
        await eggs.markEggFound('alien', new Promise(() => {}));
        expect(heard()).toEqual([]);
    });

    it('plays once a page where nothing can be stored', async () => {
        vi.stubGlobal('localStorage', {
            getItem: () => null,
            setItem: () => {
                throw new Error('denied');
            },
        });
        void eggs.markEggFound('orb');
        void eggs.markEggFound('orb');
        await settle();
        expect(heard()).toHaveLength(1);
    });
});
