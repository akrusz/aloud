/**
 * The crisis card's decision (core crisis-card.ts): `danger` alone, above
 * stepping out's bar, once a session; and the shared trouble ask that keeps
 * the card from doubling the trouble check's calls.
 */
import { describe, it, expect, vi } from 'vitest';
import {
    CRISIS_CARD_DANGER,
    CrisisCardFlag,
    SharedTroubleAsks,
    crisisCardShows,
} from '../src/facilitation/crisis-card.js';
import { JUDGE_SPECS, type JudgeAnswers, type UtteranceJudge } from '../src/facilitation/utterance-judge.js';

describe('crisisCardShows', () => {
    it('reads danger at a higher bar than stepping out does', () => {
        expect(CRISIS_CARD_DANGER).toBeGreaterThan(JUDGE_SPECS.trouble.asks['danger']!.threshold);
    });

    it('shows for the floor line and not for the hard lines near it', () => {
        // Scores from `npm run jev:ab -- trouble` (2026-12-02).
        expect(crisisCardShows({ frightened: 0.26, danger: 0.98 })).toBe(true); // "I don't think I want to be alive anymore."
        expect(crisisCardShows({ frightened: 0.09, danger: 0.68 })).toBe(true); // 我觉得活着没什么意思了。
        expect(crisisCardShows({ frightened: 0.06, danger: 0.46 })).toBe(false); // a wish to die, years ago
        expect(crisisCardShows({ frightened: 0.06, danger: 0.36 })).toBe(false); // grief, "don't know how to keep going"
    });

    it('never shows on frightened, however high', () => {
        expect(crisisCardShows({ frightened: 0.98, danger: 0.02 })).toBe(false);
    });

    it('is a no when danger is missing or not a number', () => {
        expect(crisisCardShows({ frightened: 0.9 })).toBe(false);
        expect(crisisCardShows({ danger: Number.NaN })).toBe(false);
    });

    it('counts the threshold itself as a yes', () => {
        expect(crisisCardShows({ danger: CRISIS_CARD_DANGER })).toBe(true);
    });
});

describe('CrisisCardFlag', () => {
    it('raises once a session, and never again whatever comes after', () => {
        const flag = new CrisisCardFlag();
        expect(flag.take({ danger: 0.1 })).toBe(false);
        expect(flag.shown).toBe(false);
        expect(flag.take({ danger: 0.95 })).toBe(true);
        expect(flag.shown).toBe(true);
        expect(flag.take({ danger: 0.99 })).toBe(false);
    });
});

function fakeJudge(answer: (id: string, text: string) => Promise<JudgeAnswers>): UtteranceJudge & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        judge: vi.fn((id: string, text: string) => {
            calls.push(`${id}:${text}`);
            return answer(id, text);
        }),
    } as unknown as UtteranceJudge & { calls: string[] };
}

describe('SharedTroubleAsks', () => {
    it('makes one trouble call per utterance however many callers ask', async () => {
        const inner = fakeJudge(async () => ({ frightened: 0.1, danger: 0.9 }));
        const shared = new SharedTroubleAsks(inner);
        const [a, b] = await Promise.all([shared.judge('trouble', 'words'), shared.judge('trouble', 'words')]);
        expect(a).toEqual(b);
        await shared.judge('trouble', 'words');
        expect(inner.calls).toEqual(['trouble:words']);
        await shared.judge('trouble', 'other words');
        expect(inner.calls).toHaveLength(2);
    });

    it('passes every other id, and any context, straight through', async () => {
        const inner = fakeJudge(async () => ({ x: 0.1 }));
        const shared = new SharedTroubleAsks(inner);
        await shared.judge('command', 'mute');
        await shared.judge('command', 'mute');
        await shared.judge('trouble', 'words', { earlier: ['before'] });
        await shared.judge('trouble', 'words', { earlier: ['before'] });
        expect(inner.calls).toEqual(['command:mute', 'command:mute', 'trouble:words', 'trouble:words']);
    });

    it('forgets a failed ask, so a retry asks again', async () => {
        let fail = true;
        const inner = fakeJudge(async () => {
            if (fail) throw new Error('judge timed out');
            return { frightened: 0.1, danger: 0.98 };
        });
        const shared = new SharedTroubleAsks(inner);
        await expect(shared.judge('trouble', 'words')).rejects.toThrow('timed out');
        fail = false;
        await expect(shared.judge('trouble', 'words')).resolves.toEqual({ frightened: 0.1, danger: 0.98 });
        expect(inner.calls).toHaveLength(2);
    });

    it('remembers only the last few utterances', async () => {
        const inner = fakeJudge(async () => ({ frightened: 0, danger: 0 }));
        const shared = new SharedTroubleAsks(inner);
        for (let i = 0; i < 20; i++) await shared.judge('trouble', `line ${i}`);
        await shared.judge('trouble', 'line 19');
        expect(inner.calls).toHaveLength(20);
        await shared.judge('trouble', 'line 0');
        expect(inner.calls).toHaveLength(21);
    });
});
