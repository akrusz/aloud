import { describe, it, expect, vi } from 'vitest';

import { advance, engineWithMic, heard, listen, rig, useWhisperHarness } from './whisper-pcm-harness.js';

/**
 * A faint sound that lifts Silero's flag for one frame, after the sound has
 * ended (EMPTY_TURN_PEAK, meditation-pal-gxk8). The turn's only speech frame
 * is empty, and a transcriber sent that near-silence may write a word for it.
 *
 * The harness tags each frame in its first sample, which by about the 60th
 * frame is itself over EMPTY_TURN_PEAK: each scene here is over before then.
 */

const silero = vi.hoisted(() => ({
    broken: false,
    speaking: false,
    lastProb: 0,
    droppedChunks: 0,
    feed(): void {},
    reset(): void {},
}));
vi.mock('../ui/src/adapters/silero-vad.js', () => ({ loadSileroVad: async () => silero }));

useWhisperHarness();

const sessionWindow = { silenceBaseMs: 3000, silenceMaxMs: 6000, silenceRampRate: 0.16 };

/** The frames still to come: the mic's level and Silero's verdict on each. */
let frames: Array<{ level: number; speaking: boolean }> = [];
const mic = (): number => {
    const next = frames.shift();
    silero.speaking = next?.speaking ?? false;
    return next?.level ?? 0;
};

/** A sound at `sound`, then the one frame Silero calls speech at `flagged`. */
async function oneFlaggedFrame(sound: number, flagged: number) {
    frames = [];
    silero.speaking = false;
    rig.amplitude = mic;
    rig.reply = () => heard('Okay.');
    const engine = await engineWithMic(sessionWindow);
    const turn = await listen(engine);
    await advance(300);
    frames = [
        { level: sound, speaking: false },
        { level: flagged, speaking: true },
    ];
    await advance(5000, turn.done);
    return turn;
}

describe('a turn whose one speech frame came after the sound', () => {
    it('is not sent when that frame is empty', async () => {
        const turn = await oneFlaggedFrame(0.008, 0);
        expect(rig.posts).toHaveLength(0);
        expect(turn.done()).toBe(true);
        expect(turn.events).toHaveLength(0);
    });

    it('is sent when the frame holds the tail of a quiet word', async () => {
        const turn = await oneFlaggedFrame(0.021, 0.014);
        expect(rig.posts).toHaveLength(1);
        expect(turn.events.at(-1)).toMatchObject({ type: 'final', text: 'Okay.' });
    });
});
