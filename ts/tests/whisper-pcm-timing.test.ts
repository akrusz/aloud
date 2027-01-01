import { describe, it, expect, vi } from 'vitest';

import { advance, engineWithMic, FRAME_MS, heard, listen, rig, useWhisperHarness } from './whisper-pcm-harness.js';
import { SessionManager } from '../src/facilitation/session.js';
import type { SttTurnTiming } from '../src/platform/stt.js';

/**
 * A turn's timing (SttTurnTiming), as the saved session keeps it for
 * scripts/evals/compare-stt-latency.sh: the pause, any hold for a speculative
 * pass, then the final request leaving, its upload, the reply, and the handoff.
 */

vi.mock('../ui/src/adapters/silero-vad.js', () => ({
    loadSileroVad: async () => ({ broken: true }),
}));

useWhisperHarness();

const window1s = { silenceBaseMs: 1000, silenceMaxMs: 1000, silenceRampRate: 0 };

/** One phrase of `talkMs`, then quiet until the turn is handed on. */
async function oneTurn(opts: Record<string, unknown>, talkMs = 1500) {
    const engine = await engineWithMic(opts);
    const turn = await listen(engine);
    rig.talking = true;
    await advance(talkMs);
    rig.talking = false;
    await advance(10_000, turn.done);
    expect(turn.done()).toBe(true);
    expect(turn.timings).toHaveLength(1);
    return turn.timings[0]!;
}

describe('a turn sent once, after its pause', () => {
    it('splits the wait into the request leaving, its upload, the answer and the handoff', async () => {
        rig.uploadMs = 300;
        const t = await oneTurn({ ...window1s, speculation: false });
        expect(t.speechMs).toBeGreaterThan(1500 - 2 * FRAME_MS);
        expect(t.speechMs).toBeLessThanOrEqual(1500);
        expect(t.pauseMs).toBeGreaterThanOrEqual(1000);
        expect(t.pauseMs).toBeLessThan(1000 + FRAME_MS + 1);
        expect(t.holdMs).toBe(0);
        // The listen loop wakes on the decision, not on its next poll.
        expect(t.prepMs).toBeLessThan(5);
        expect(t.passes).toEqual([{ kind: 'final', model: 'local', sec: expect.any(Number), ms: 1000, upMs: 300 }]);
        expect(t.handoffMs).toBeLessThan(5);
        expect(Math.abs(t.waitMs - (t.prepMs! + t.passes[0]!.ms + t.handoffMs!))).toBeLessThanOrEqual(2);
    });

    it('records no upload where the platform reports none', async () => {
        const t = await oneTurn({ ...window1s, speculation: false });
        expect(t.passes[0]).not.toHaveProperty('upMs');
        expect(t.passes[0]!.ms).toBe(1000);
    });

    it('names the model and route the reply gives', async () => {
        rig.reply = () =>
            new Response(JSON.stringify({ text: 'Hi.', model: 'gpt-transcribe', route: 'hedge' }), { status: 200 });
        const t = await oneTurn({ ...window1s, speculation: false, cloudModel: 'moondream/parakeet-ultra' });
        expect(t.passes[0]).toMatchObject({ model: 'gpt-transcribe', route: 'hedge' });
    });

    it('marks a request sent twice, and gives it no upload figure', async () => {
        rig.uploadMs = 300;
        rig.reply = (n) => (n === 1 ? new Response('stale', { status: 401 }) : heard('Hi.'));
        const t = await oneTurn({
            ...window1s,
            speculation: false,
            authProvider: async () => 'token',
            onAuthError: async () => {},
        });
        expect(rig.posts).toHaveLength(2);
        expect(t.passes).toHaveLength(1);
        expect(t.passes[0]).toMatchObject({ route: 'resent', ms: 2000 });
        expect(t.passes[0]).not.toHaveProperty('upMs');
    });
});

describe('a turn a speculative pass already transcribed', () => {
    it('sends no final request: no prep or handoff, and no wait', async () => {
        const t = await oneTurn({ silenceBaseMs: 2500, silenceMaxMs: 2500, silenceRampRate: 0 });
        expect(t.passes.map((p) => p.kind)).toEqual(['spec']);
        expect(t).not.toHaveProperty('prepMs');
        expect(t).not.toHaveProperty('handoffMs');
        expect(t.holdMs).toBe(0);
        expect(t.waitMs).toBeLessThan(5);
    });

    it("counts the time the turn was held past its pause for that pass as the hold, not the pause's", async () => {
        // The pass goes out 750 ms into the pause and takes 2.5 s: the 1 s
        // window closes while it is in flight. A whole sentence, so the
        // window stays 1 s when it comes back.
        rig.fetchMs = 2500;
        rig.reply = () => heard('I feel calm.');
        const t = await oneTurn(window1s);
        expect(t.passes.map((p) => p.kind)).toEqual(['spec']);
        expect(t.holdMs).toBeGreaterThan(2250 - 2 * FRAME_MS);
        expect(t.holdMs).toBeLessThan(2250 + 2 * FRAME_MS);
        expect(t.pauseMs - t.holdMs).toBeGreaterThanOrEqual(1000);
        expect(t.pauseMs - t.holdMs).toBeLessThan(1000 + FRAME_MS + 1);
    });
});

describe("a long turn's last pass", () => {
    it('goes out earlier the more audio it sends, so a slower answer still beats the pause', async () => {
        // 25 s of speech: the pass takes 2.5 s, past the flat 1.5 s lead.
        rig.fetchMs = 2500;
        rig.reply = () => heard('I feel calm.');
        const t = await oneTurn({ silenceBaseMs: 5000, silenceMaxMs: 5000, silenceRampRate: 0 }, 25_000);
        expect(t.passes.map((p) => p.kind)).toEqual(['spec']);
        expect(t.holdMs).toBe(0);
        expect(t.pauseMs).toBeLessThan(5000 + FRAME_MS + 1);
    });
});

describe('a speculative pass whose text lengthens the pause', () => {
    it('counts the longer window as pause, not hold', async () => {
        // "pass 1" reads as a dangling clause (INCOMPLETE_CLAUSE_EXTRA_MS), so
        // the window grows past the moment the pass came back.
        rig.fetchMs = 2500;
        const t = await oneTurn(window1s);
        expect(t.holdMs).toBe(0);
        expect(t.pauseMs).toBeGreaterThan(1000 + 2500);
    });
});

describe('the saved session', () => {
    it("keeps each turn's timing beside the log, which the model's context never sees", () => {
        const session = new SessionManager();
        session.startSession();
        session.addUserMessage('Hello.');
        const before = session.getContextMessages();
        const timing: SttTurnTiming = {
            speechMs: 1200,
            pauseMs: 1000,
            holdMs: 0,
            waitMs: 900,
            prepMs: 150,
            handoffMs: 1,
            passes: [{ kind: 'final', model: 'gpt-transcribe', sec: 3.2, ms: 749, upMs: 120 }],
        };
        session.recordSttTiming(timing);
        session.recordSttTiming({ ...timing, passes: [] });
        expect(session.state!.sttTiming).toHaveLength(2);
        expect(session.state!.sttTiming![0]).toEqual(timing);
        expect(session.getContextMessages()).toEqual(before);
    });
});
