/**
 * The orb's speaking look (ui/src/orb-voice.ts): on while any of the app's
 * voices is audible, off a short gap after the last stops, and through
 * speakShown from when an engine's audio starts to when its speak() settles.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TtsEngine, TtsOptions } from '../src/platform/index.js';
import { appSpeaking, createVoiceTracker, speakShown, SPEAKING_GAP_MS } from '../ui/src/orb-voice.js';

afterEach(() => {
    vi.useRealTimers();
});

describe('createVoiceTracker', () => {
    it('is on from the first voice until a gap after the last', () => {
        vi.useFakeTimers();
        const shown: boolean[] = [];
        const tracker = createVoiceTracker((on) => shown.push(on), 250);
        const a = tracker.start();
        const b = tracker.start();
        a();
        vi.advanceTimersByTime(1000);
        expect(tracker.on()).toBe(true);
        b();
        vi.advanceTimersByTime(249);
        expect(tracker.on()).toBe(true);
        vi.advanceTimersByTime(1);
        expect(tracker.on()).toBe(false);
        expect(shown).toEqual([true, false]);
    });

    it('stays on through a join shorter than the gap', () => {
        vi.useFakeTimers();
        const shown: boolean[] = [];
        const tracker = createVoiceTracker((on) => shown.push(on), 250);
        tracker.start()();
        vi.advanceTimersByTime(100);
        const next = tracker.start();
        vi.advanceTimersByTime(500);
        expect(shown).toEqual([true]);
        next();
        vi.advanceTimersByTime(250);
        expect(shown).toEqual([true, false]);
    });

    it('counts a voice ended twice once', () => {
        vi.useFakeTimers();
        const tracker = createVoiceTracker(() => undefined, 250);
        const a = tracker.start();
        tracker.start();
        a();
        a();
        vi.advanceTimersByTime(1000);
        expect(tracker.on()).toBe(true);
    });
});

/** An engine whose utterance starts when told and ends when told. */
function engine(reportsStart: boolean) {
    let onStart: (() => void) | undefined;
    let finish: (() => void) | null = null;
    let fail: ((err: Error) => void) | null = null;
    const e: TtsEngine & { start(): void; end(): void; fail(): void } = {
        reportsStart,
        speak: (_text: string, options?: TtsOptions) =>
            new Promise<void>((resolve, reject) => {
                onStart = options?.onStart;
                finish = resolve;
                fail = reject;
            }),
        cancel: async () => finish?.(),
        listVoices: async () => [],
        start: () => onStart?.(),
        end: () => finish?.(),
        fail: () => fail?.(new Error('synthesis failed')),
    };
    return e;
}

describe('speakShown', () => {
    it('shows from when the audio starts, not from the call, and passes the start on', async () => {
        vi.useFakeTimers();
        const e = engine(true);
        const started = vi.fn();
        const said = speakShown(e, 'Hello.', { onStart: started });
        expect(appSpeaking()).toBe(false);
        e.start();
        expect(appSpeaking()).toBe(true);
        expect(started).toHaveBeenCalledOnce();
        e.end();
        await said;
        vi.advanceTimersByTime(SPEAKING_GAP_MS);
        expect(appSpeaking()).toBe(false);
    });

    it('shows from the call on an engine that reports no start', async () => {
        vi.useFakeTimers();
        const e = engine(false);
        const said = speakShown(e, 'Hello.');
        expect(appSpeaking()).toBe(true);
        void e.cancel();
        await said;
        vi.advanceTimersByTime(SPEAKING_GAP_MS);
        expect(appSpeaking()).toBe(false);
    });

    it('lets go when the speak() fails, and never shows a line that did not start', async () => {
        vi.useFakeTimers();
        const failing = engine(true);
        const said = speakShown(failing, 'Hello.');
        failing.start();
        failing.fail();
        await expect(said).rejects.toThrow('synthesis failed');
        vi.advanceTimersByTime(SPEAKING_GAP_MS);
        expect(appSpeaking()).toBe(false);

        const silent = engine(true);
        const cut = speakShown(silent, 'Hello.');
        void silent.cancel();
        await cut;
        expect(appSpeaking()).toBe(false);
        // A start reported after the speak() has settled is too late.
        silent.start();
        expect(appSpeaking()).toBe(false);
    });
});
