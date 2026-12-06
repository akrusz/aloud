/**
 * The orb shows when the app is speaking: a setup line, a voice's sample, the
 * facilitator. Whatever plays a voice opens one here as its audio starts and
 * closes it as it stops, ended or cut off. While any is open the page carries
 * html[data-app-speaking], and app-base.css lights whichever element is the
 * one orb at that moment (orb-flight.ts): the picked card's mark on the cards,
 * the top bar's orb otherwise, one still landing only once it has landed. So
 * nothing here follows the orb around.
 *
 * The other thing the orb does is orb-pulse.ts's three ripples, the hello that
 * goes with the signature sound.
 */

import type { TtsEngine, TtsOptions } from '../../src/platform/index.js';

/** A gap shorter than this, between two lines or a reply's sentences, keeps
 *  the look on, so it doesn't flicker at every join. */
export const SPEAKING_GAP_MS = 250;

export interface VoiceTracker {
    /** A voice is audible from now. Call what this returns when it stops;
     *  calling it again does nothing. */
    start(): () => void;
    /** Whether the look is on. */
    on(): boolean;
}

export function createVoiceTracker(show: (on: boolean) => void, gapMs = SPEAKING_GAP_MS): VoiceTracker {
    let open = 0;
    let shown = false;
    let offTimer: ReturnType<typeof setTimeout> | undefined;
    const set = (on: boolean): void => {
        if (shown === on) return;
        shown = on;
        show(on);
    };
    return {
        start() {
            open++;
            clearTimeout(offTimer);
            set(true);
            let ended = false;
            return () => {
                if (ended) return;
                ended = true;
                if (--open > 0) return;
                clearTimeout(offTimer);
                offTimer = setTimeout(() => set(false), gapMs);
            };
        },
        on: () => shown,
    };
}

const tracker = createVoiceTracker((on) => {
    if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-app-speaking', on);
});

/** The app's voice is audible from now until the returned function is called. */
export function orbSpeaks(): () => void {
    return tracker.start();
}

/** Whether the orb is showing the app speaking. */
export function appSpeaking(): boolean {
    return tracker.on();
}

/**
 * engine.speak(), with the orb showing it from when its audio starts (the
 * engine's onStart, or the call itself on an engine that reports no start)
 * until the speak() settles, played out, cancelled or failed.
 */
export async function speakShown(engine: TtsEngine, text: string, options: TtsOptions = {}): Promise<void> {
    let end = null as (() => void) | null;
    let live = true;
    const begin = (): void => {
        if (live && !end) end = orbSpeaks();
    };
    if (!engine.reportsStart) begin();
    try {
        await engine.speak(text, {
            ...options,
            onStart: () => {
                begin();
                options.onStart?.();
            },
        });
    } finally {
        live = false;
        end?.();
    }
}
