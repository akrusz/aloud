/**
 * The PCM engine with Quicker responses on (quickPassLeadMs): it says when a turn
 * will end, takes it back when they go on, and sends a long turn's last pass
 * sooner. Without it, none of that changes.
 */
import { describe, expect, it, vi } from 'vitest';

import { advance, engineWithMic, heard, listen, rig, useWhisperHarness } from './whisper-pcm-harness.js';

vi.mock('../ui/src/adapters/silero-vad.js', () => ({
    loadSileroVad: async () => ({ broken: true }),
}));

useWhisperHarness();

const window4s = { silenceBaseMs: 4000, silenceMaxMs: 4000, silenceRampRate: 0 };

async function talk(ms: number): Promise<void> {
    rig.talking = true;
    await advance(ms);
    rig.talking = false;
}

describe('a pause the turn may end in', () => {
    it('comes with how long is left of it', async () => {
        rig.reply = () => heard('I feel tired.');
        const turn = await listen(await engineWithMic({ ...window4s, quickPassLeadMs: 0 }));
        await talk(1500);
        await advance(8000, () => turn.events.length > 0);
        const partial = turn.events[0]!;
        const left = partial.type === 'partial' ? partial.endsInMs! : 0;
        // The pass goes out 750 ms into the pause and takes 1 s.
        expect(left).toBeGreaterThan(1900);
        expect(left).toBeLessThan(2300);
        const from = performance.now();
        await advance(8000, turn.done);
        expect(Math.abs(performance.now() - from - left)).toBeLessThan(300);
        expect(turn.events.map((e) => e.type)).toEqual(['partial', 'final']);
    });

    it('is taken back when they go on', async () => {
        rig.reply = (n) => heard(n === 1 ? 'I feel tired.' : 'I feel tired. And sad.');
        const turn = await listen(await engineWithMic({ ...window4s, quickPassLeadMs: 0 }));
        await talk(1500);
        await advance(2500);
        await talk(1000);
        await advance(8000, turn.done);
        expect(turn.events.map((e) => e.type)).toEqual(['partial', 'resumed', 'partial', 'final']);
    });

    it('gives no ending when they went on before the words were back', async () => {
        const turn = await listen(await engineWithMic({ ...window4s, quickPassLeadMs: 0 }));
        await talk(1500);
        await advance(1000);
        rig.talking = true;
        await advance(1500);
        expect(turn.events).toHaveLength(1);
        expect(turn.events[0]).not.toHaveProperty('endsInMs');
        rig.talking = false;
    });

    it('is not taken back for a caller that prepares nothing', async () => {
        const turn = await listen(await engineWithMic(window4s));
        await talk(1500);
        await advance(2500);
        await talk(1000);
        await advance(8000, turn.done);
        expect(turn.events.map((e) => e.type)).not.toContain('resumed');
    });
});

describe("a long turn's last pass", () => {
    /** How far into the pause the pass goes out. */
    async function sentAt(quickPassLeadMs: number | null): Promise<number> {
        const engine = await engineWithMic({ silenceBaseMs: 7000, silenceMaxMs: 7000, silenceRampRate: 0, specEarlyMaxBufferMs: 3000, quickPassLeadMs });
        await listen(engine);
        await talk(6000);
        const from = performance.now();
        const before = rig.posts.length;
        await advance(9000, () => rig.posts.length > before);
        return performance.now() - from;
    }

    it('goes out the lead sooner', async () => {
        const plain = await sentAt(null);
        rig.posts = [];
        const quick = await sentAt(2000);
        expect(plain - quick).toBeGreaterThan(1700);
        expect(plain - quick).toBeLessThan(2500);
    });

    it('goes out when it did before with no lead', async () => {
        const plain = await sentAt(null);
        rig.posts = [];
        expect(Math.abs(plain - (await sentAt(0)))).toBeLessThan(300);
    });
});
