/**
 * The vibe cards as a vibraphone (ui/src/sweep-eggs.ts): every vibe ticked
 * sets it off, each tick and untick then sounds its card's bar, and left alone
 * it goes quiet. And the noting circle as a murder of crows.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudio, audiblePlays } from './fake-audio-element.js';
import type { NotingParticipantConfig } from '../ui/src/settings.js';

interface Card {
    input: { checked: boolean };
    hops: number;
    hopping: boolean;
}

let cards: Card[];
let struck: (i: number) => Promise<void>;
/** A participant given a sound, in a circle of these. */
let joined: (...circle: NotingParticipantConfig[]) => Promise<void>;

/** Tick or untick card `i` as a person would. */
async function tap(i: number): Promise<void> {
    cards[i]!.input.checked = !cards[i]!.input.checked;
    await struck(i);
}
const heard = (): string[] => audiblePlays().map((p) => p.src.replace('/audio/eggs/', ''));

beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeAudio.reset();
    vi.stubGlobal('Audio', FakeAudio);
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
    });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });

    cards = Array.from({ length: 6 }, () => ({ input: { checked: false }, hops: 0, hopping: false }));
    const els = cards.map(
        (card) =>
            ({
                querySelector: () => card.input,
                style: { setProperty: () => {} },
                offsetWidth: 0,
                classList: {
                    add: () => {
                        card.hops++;
                        card.hopping = true;
                    },
                    remove: () => {
                        card.hopping = false;
                    },
                },
            }) as unknown as HTMLElement
    );
    const { crowJoined, vibesEgg } = await import('../ui/src/sweep-eggs.js');
    joined = async (...circle) => {
        crowJoined(circle, els.slice(0, circle.length));
        await vi.advanceTimersByTimeAsync(0);
    };
    const egg = vibesEgg(els);
    struck = async (i) => {
        egg.struck(els[i]!);
        await vi.advanceTimersByTimeAsync(0);
    };
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe('the "All of the above" egg', () => {
    it('is silent until every vibe is ticked, then runs up all six and hatches over the ring', async () => {
        for (let i = 0; i < 5; i++) await tap(i);
        await tap(0);
        await tap(0);
        expect(heard()).toEqual([]);
        await tap(5);
        expect(heard()).toEqual(['vibes-run.mp3']);
        expect(cards.map((c) => c.hops)).toEqual([1, 1, 1, 1, 1, 1]);
        await vi.advanceTimersByTimeAsync(1000);
        expect(heard()).toEqual(['vibes-run.mp3', 'hatch.mp3']);
    });

    it('has every sound loaded before the last tick, and plays nothing beside the run', async () => {
        for (let i = 0; i < 5; i++) await tap(i);
        expect(FakeAudio.made.map((el) => el.src)).toContain('/audio/eggs/vibes-run.mp3');
        expect(FakeAudio.made.filter((el) => /vibes-\d/.test(el.src))).toHaveLength(12);
        expect(FakeAudio.log).toEqual([]);
        await tap(5);
        expect(FakeAudio.log.filter((p) => !p.src.startsWith('data:'))).toHaveLength(1);
    });

    it('fires at any pace', async () => {
        for (let i = 0; i < 6; i++) {
            await vi.advanceTimersByTimeAsync(20_000);
            await tap(i);
        }
        expect(heard()).toEqual(['vibes-run.mp3']);
    });

    it('fires with the vibes a fresh setup has ticked left as they are', async () => {
        cards[3]!.input.checked = true;
        cards[5]!.input.checked = true;
        for (const i of [0, 1, 2]) await tap(i);
        expect(heard()).toEqual([]);
        await tap(4);
        expect(heard()).toEqual(['vibes-run.mp3']);
    });

    it('goes quiet once left alone, and can be set off again', async () => {
        for (let i = 0; i < 6; i++) await tap(i);
        await vi.advanceTimersByTimeAsync(3000);
        await tap(0);
        await vi.advanceTimersByTimeAsync(3000);
        await tap(1);
        expect(heard()).toEqual(['vibes-run.mp3', 'hatch.mp3', 'vibes-1.mp3', 'vibes-2.mp3']);
        await vi.advanceTimersByTimeAsync(4100);
        for (let i = 2; i < 6; i++) await tap(i);
        expect(heard()).toHaveLength(4);
        for (let i = 0; i < 6; i++) await tap(i);
        expect(heard().slice(4)).toEqual(['vibes-run.mp3']);
    });

    it('then sounds the bar of each card ticked or unticked, with no second run', async () => {
        for (let i = 0; i < 6; i++) await tap(i);
        await vi.advanceTimersByTimeAsync(1000);
        for (const i of [2, 2, 0, 5]) await tap(i);
        expect(heard().slice(2)).toEqual(['vibes-3.mp3', 'vibes-3.mp3', 'vibes-1.mp3', 'vibes-6.mp3']);
    });

    it('lets the bars ring over one another, an element each', async () => {
        for (let i = 0; i < 6; i++) await tap(i);
        await vi.advanceTimersByTimeAsync(1000);
        await tap(1);
        await tap(4);
        const [second, fifth] = audiblePlays().slice(2);
        expect(second!.el).not.toBe(fifth!.el);
        expect(second!.el.paused).toBe(false);
    });

    it("stops a bar's old note once the new strike is heard, and not before", async () => {
        for (let i = 0; i < 6; i++) await tap(i);
        await vi.advanceTimersByTimeAsync(1000);
        await tap(2);
        await tap(2);
        const [first, second] = audiblePlays().slice(2);
        expect([first!.src, second!.src]).toEqual(['/audio/eggs/vibes-3.mp3', '/audio/eggs/vibes-3.mp3']);
        expect(second!.el).not.toBe(first!.el);
        await vi.advanceTimersByTimeAsync(80);
        expect(first!.el.paused).toBe(false);
        second!.el.currentTime = 0.01;
        await vi.advanceTimersByTimeAsync(100);
        expect(first!.el.paused).toBe(true);
        expect(second!.el.paused).toBe(false);
    });

    it("a card struck again mid-hop finishes the second hop, not the first's", async () => {
        for (let i = 0; i < 6; i++) await tap(i);
        await vi.advanceTimersByTimeAsync(1000);
        await tap(3);
        await vi.advanceTimersByTimeAsync(300);
        await tap(3);
        await vi.advanceTimersByTimeAsync(200);
        expect(cards[3]!.hopping).toBe(true);
        await vi.advanceTimersByTimeAsync(300);
        expect(cards[3]!.hopping).toBe(false);
    });
});

describe('the "A murder of crows" egg', () => {
    const timing = { timing: 'adaptive', fixedDelaySec: 4 } as const;
    const crow: NotingParticipantConfig = { type: 'sound', sound: 'crow', ...timing };
    const plop: NotingParticipantConfig = { type: 'sound', sound: 'plop', ...timing };
    const ai: NotingParticipantConfig = { type: 'llm', voice: null, reactive: 'low', ...timing };

    it('takes three crows and nobody else', async () => {
        await joined(crow);
        await joined(crow, crow);
        await joined(crow, crow, plop);
        await joined(crow, crow, crow, ai);
        expect(heard()).toEqual([]);
        expect(cards.every((c) => c.hops === 0)).toBe(true);
    });

    it('hops and caws as many as there are, and hatches once they are done', async () => {
        await joined(crow, crow, crow);
        expect(heard()).toEqual(['crows-3.mp3']);
        expect(cards.map((c) => c.hops)).toEqual([1, 1, 1, 0, 0, 0]);
        audiblePlays()[0]!.el.end();
        await vi.advanceTimersByTimeAsync(0);
        expect(heard()).toEqual(['crows-3.mp3', 'hatch.mp3']);
        await joined(crow, crow, crow, crow);
        expect(heard().at(-1)).toBe('crows-4.mp3');
    });
});
