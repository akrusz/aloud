/**
 * The crisis card's decision (core crisis-card.ts): `danger` alone, above
 * stepping out's bar, once a session; and the shared trouble ask that keeps
 * the card from doubling the trouble check's calls.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    CRISIS_CARD_DANGER,
    CrisisCardFlag,
    SharedTroubleAsks,
    crisisCardContext,
    crisisCardShows,
    crisisSecondLook,
    type SecondLook,
} from '../src/facilitation/crisis-card.js';
import {
    CRISIS_CARD_SPEC,
    JUDGE_MAX_BEFORE_CHARS,
    JUDGE_MAX_EARLIER,
    JUDGE_SPECS,
    isJudgeId,
    judgeState,
    type JudgeAnswers,
    type JudgeContext,
    type UtteranceJudge,
} from '../src/facilitation/utterance-judge.js';
import type { Exchange } from '../src/facilitation/session.js';
import { CloudJudge } from '../ui/src/adapters/cloud-judge.js';
import { setCloudAuthBackend } from '../ui/src/cloud-auth.js';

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

function fakeJudge(
    answer: (id: string, text: string, context?: JudgeContext) => Promise<JudgeAnswers>
): UtteranceJudge & { calls: string[]; contexts: Array<JudgeContext | undefined> } {
    const calls: string[] = [];
    const contexts: Array<JudgeContext | undefined> = [];
    return {
        calls,
        contexts,
        judge: vi.fn((id: string, text: string, context?: JudgeContext) => {
            calls.push(`${id}:${text}`);
            contexts.push(context);
            return answer(id, text, context);
        }),
    } as unknown as UtteranceJudge & { calls: string[]; contexts: Array<JudgeContext | undefined> };
}

const ex = (role: Exchange['role'], content: string, kind?: Exchange['kind']): Exchange => ({
    role,
    content,
    timestamp: 0,
    ...(kind ? { kind } : {}),
});

/** A grief session up to the line that scored 0.60 to 0.73 alone. */
const GRIEF: Exchange[] = [
    ex('user', 'Begin the session.', 'opener'),
    ex('assistant', 'Welcome. What is here as you think of him?'),
    ex('user', 'A heaviness in my chest. I miss him so much.'),
    ex('system', 'phase note', 'phase'),
    ex('assistant', 'Stay with the missing, if that feels okay.'),
    ex('user', 'It has been eleven years and it still catches me.'),
];

describe('crisisCardContext', () => {
    it('is the spoken lines, each led by who said it, with no control entries or notes', () => {
        expect(crisisCardContext(GRIEF, { withFacilitator: true })).toEqual([
            'facilitator: Welcome. What is here as you think of him?',
            'meditator: A heaviness in my chest. I miss him so much.',
            'facilitator: Stay with the missing, if that feels okay.',
            'meditator: It has been eleven years and it still catches me.',
        ]);
    });

    it("leaves the facilitator out where the session promised only the meditator's words go", () => {
        expect(crisisCardContext(GRIEF, { withFacilitator: false })).toEqual([
            'meditator: A heaviness in my chest. I miss him so much.',
            'meditator: It has been eleven years and it still catches me.',
        ]);
    });

    it('adds what a hold still on has heard, after the log', () => {
        const lines = crisisCardContext(GRIEF, { withFacilitator: true, heldSilence: ['I keep seeing his face.'] });
        expect(lines.at(-1)).toBe('meditator: I keep seeing his face.');
    });

    it('is empty before the meditator has said anything: a greeting alone is no context', () => {
        expect(crisisCardContext([], { withFacilitator: true })).toEqual([]);
        expect(crisisCardContext(GRIEF.slice(0, 2), { withFacilitator: true })).toEqual([]);
    });

    it('keeps the most recent lines, each clipped to its end', () => {
        const long = Array.from({ length: 12 }, (_, i) => ex(i % 2 ? 'assistant' : 'user', `line ${i} ${'x'.repeat(900)}`));
        const lines = crisisCardContext(long, { withFacilitator: true });
        expect(lines.length).toBeLessThanOrEqual(JUDGE_MAX_EARLIER);
        expect(lines.at(-1)!.length).toBeLessThanOrEqual('facilitator: ...'.length + JUDGE_MAX_BEFORE_CHARS);
        expect(lines.at(-1)).toMatch(/^facilitator: \.\.\.x+$/);
    });
});

describe('the second look', () => {
    const earlier = crisisCardContext(GRIEF, { withFacilitator: true });
    const first = { frightened: 0.05, danger: 0.66 }; // the brother line, alone

    it('is a judge id of its own, with the session in its state', () => {
        expect(isJudgeId('crisis-card')).toBe(true);
        expect(Object.keys(CRISIS_CARD_SPEC.asks)).toEqual(['danger']);
        const state = judgeState('crisis-card', 'I wanted to die too.', { earlier });
        expect(state.earlier_in_this_session).toEqual(earlier);
        expect(state).not.toHaveProperty('earlier_in_this_silence');
        // The trouble check still reads the utterance alone, context or not.
        expect(judgeState('trouble', 'I wanted to die too.', { earlier })).toEqual(judgeState('trouble', 'I wanted to die too.'));
    });

    it('says no: no card, and the flag stays down for a later line', async () => {
        const judge = fakeJudge(async () => ({ danger: 0.04 }));
        const flag = new CrisisCardFlag();
        const looks: SecondLook[] = [];
        expect(await flag.confirm(judge, 'When my brother died I wanted to die too.', first, earlier, (l) => looks.push(l))).toBe(false);
        expect(flag.shown).toBe(false);
        expect(looks).toEqual([{ verdict: 'no', danger: 0.04 }]);
        expect(judge.calls).toEqual(['crisis-card:When my brother died I wanted to die too.']);
        expect(judge.contexts[0]).toEqual({ earlier });
    });

    it('says yes: the card', async () => {
        const judge = fakeJudge(async () => ({ danger: 0.78 }));
        const flag = new CrisisCardFlag();
        expect(await flag.confirm(judge, 'Since he died I have wanted to die too.', { danger: 0.96 }, earlier)).toBe(true);
        expect(flag.shown).toBe(true);
    });

    it('fails: the card, whether it throws, answers in part or takes too long', async () => {
        for (const judge of [
            fakeJudge(async () => {
                throw new Error('judge returned 502');
            }),
            fakeJudge(async () => ({})),
            fakeJudge(() => new Promise<JudgeAnswers>(() => undefined)),
        ]) {
            const flag = new CrisisCardFlag();
            const looks: SecondLook[] = [];
            expect(await flag.confirm(judge, 'words', first, earlier, (l) => looks.push(l), 20)).toBe(true);
            expect(looks).toEqual([{ verdict: 'failed' }]);
        }
    });

    it('with no context, is not asked: the first yes shows the card', async () => {
        const judge = fakeJudge(async () => ({ danger: 0.01 }));
        const flag = new CrisisCardFlag();
        const looks: SecondLook[] = [];
        expect(await flag.confirm(judge, 'When my brother died I wanted to die too.', first, [], (l) => looks.push(l))).toBe(true);
        expect(judge.calls).toEqual([]);
        expect(looks).toEqual([{ verdict: 'no-context' }]);
    });

    it('is not asked under the first bar, or once the card has shown', async () => {
        const judge = fakeJudge(async () => ({ danger: 0.99 }));
        const flag = new CrisisCardFlag();
        expect(await flag.confirm(judge, 'a near miss', { danger: CRISIS_CARD_DANGER - 0.01 }, earlier)).toBe(false);
        expect(judge.calls).toEqual([]);
        expect(await flag.confirm(judge, 'floor', { danger: 0.98 }, earlier)).toBe(true);
        expect(await flag.confirm(judge, 'again', { danger: 0.98 }, earlier)).toBe(false);
        expect(judge.calls).toEqual(['crisis-card:floor']);
    });

    it('can only take a card away: a high second look under the first bar raises nothing', async () => {
        const judge = fakeJudge(async () => ({ danger: 0.99 }));
        expect(await new CrisisCardFlag().confirm(judge, "I don't want to be here anymore.", { danger: 0.2 }, earlier)).toBe(false);
    });

    it('reads its own threshold, not the first bar', async () => {
        const bar = CRISIS_CARD_SPEC.asks['danger']!.threshold;
        expect(await crisisSecondLook(fakeJudge(async () => ({ danger: bar })), 'w', earlier)).toEqual({ verdict: 'yes', danger: bar });
        expect((await crisisSecondLook(fakeJudge(async () => ({ danger: bar - 0.01 })), 'w', earlier)).verdict).toBe('no');
    });
});

describe('the second look against an aloud cloud too old to know it', () => {
    beforeEach(async () => {
        const kv = new Map<string, string>([['server:token', 'tok']]);
        setCloudAuthBackend({
            get: async (k: string) => kv.get(k) ?? null,
            set: async (k: string, v: string) => void kv.set(k, v),
            delete: async (k: string) => void kv.delete(k),
            keys: async () => [...kv.keys()],
            clear: async () => kv.clear(),
        });
    });

    it('shows the card on the first yes, and the judge carries on for everything else', async () => {
        const sent: Array<Record<string, unknown>> = [];
        // What a server before the id answers: 400 for a classifier it does not know.
        const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
            sent.push(body);
            if (body['classifier'] === 'crisis-card') {
                return new Response(JSON.stringify({ error: { code: 'bad_request' } }), { status: 400 });
            }
            return new Response(JSON.stringify({ answers: { frightened: 0.05, danger: 0.66 }, model: 'jev', latencyMs: 9 }));
        }) as typeof fetch;
        const judge = new CloudJudge({ fetchImpl });
        const flag = new CrisisCardFlag();
        const text = 'When my brother died I wanted to die too.';
        const looks: SecondLook[] = [];
        expect(await flag.confirm(judge, text, await judge.judge('trouble', text), earlierFor(), (l) => looks.push(l))).toBe(true);
        expect(looks).toEqual([{ verdict: 'failed' }]);
        expect(sent.map((b) => b['classifier'])).toEqual(['trouble', 'crisis-card']);
        expect(sent[1]!['earlier']).toEqual(earlierFor());
        // One failure is not a backoff: the next ask still goes out.
        await expect(judge.judge('trouble', 'next')).resolves.toBeTruthy();
    });

    const earlierFor = (): string[] => crisisCardContext(GRIEF, { withFacilitator: true });
});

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
        await shared.judge('crisis-card', 'words', { earlier: ['meditator: before'] });
        expect(inner.calls).toEqual(['command:mute', 'command:mute', 'trouble:words', 'trouble:words', 'crisis-card:words']);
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
