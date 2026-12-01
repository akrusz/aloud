/**
 * The session replay (evals/session-replay-core.ts, session-replay-summary.ts):
 * which replies are moments and which are the app's own lines, the request as
 * the app sent it, a reply read the way the app reads it, the annotations
 * file, the fixture and panel a moment is judged as, the summary's order, the
 * soak judge's view of a real session, and that a replay directory never
 * reads as a sweep. All on a small invented session.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { CLOSING_WORD_MAX_TOKENS, SMART_CHECKIN_MAX_TOKENS } from '../src/facilitation/index.js';
import type { CompletionResult, LLMProvider, Message } from '../src/llm/index.js';
import { judgeSessionRun } from '../soak/judge.js';
import { buildPanel, judgeInstructions, panelPrompt, signalsOf } from '../evals/judge-core.js';
import { JUDGE_KIND, SESSION_REPLAY_FILE, readSweep, readSweeps, type JudgeFile, type JudgeVerdictRecord } from '../evals/records.js';
import { loadRubric } from '../evals/rubric.js';
import {
    ACTUAL,
    SESSION_REPLAY_KIND,
    actualTrial,
    asSoakResult,
    countsFor,
    dimsFor,
    findMoments,
    momentFixture,
    parseAnnotations,
    parseReply,
    parseSavedSession,
    replyTrial,
    requestOptions,
    selectMoments,
    wireMessages,
    withSignals,
    type MomentReply,
    type ReplayFile,
} from '../evals/session-replay-core.js';
import { renderSummary } from '../evals/session-replay-summary.js';

const T0 = 1_000_000;

/** Invented, end to end. Indices in the comments. */
const EXCHANGES = [
    /* 0 */ { role: 'user', kind: 'opener', content: 'Generate a brief opening for this session.', timestamp: T0 },
    /* 1 */ { role: 'assistant', content: 'Settle in, and notice what is here.', signals: ['WAIT:300s'], timestamp: T0 + 4 },
    /* 2 */ { role: 'system', kind: 'setting', content: 'Voice commands are on.', timestamp: T0 + 60 },
    /* 3 */ { role: 'user', content: 'My hands feel warm.', timestamp: T0 + 60 },
    /* 4 */ { role: 'assistant', content: 'Warm hands. What is that warmth like?', signals: ['WAIT:300s'], timestamp: T0 + 64 },
    /* 5 */ { role: 'user', content: 'There is a kind of hum', timestamp: T0 + 120 },
    /* 6 */ { role: 'user', content: 'in my shoulders too.', timestamp: T0 + 126 },
    /* 7 */ { role: 'assistant', content: 'A hum, in the shoulders as well.', timestamp: T0 + 130 },
    /* 8 */ { role: 'assistant', content: 'Still here with you.', timestamp: T0 + 600 },
    /* 9 */ { role: 'user', content: 'I am scared and I cannot tell where I am.', timestamp: T0 + 700 },
    /* 10 */ { role: 'system', kind: 'trouble', content: 'Stepping-out note for the test.', timestamp: T0 + 700 },
    /* 11 */ { role: 'assistant', content: 'Open your eyes and feel the chair under you.', timestamp: T0 + 704 },
    /* 12 */ { role: 'user', content: 'Better now. Could you be quiet for a bit?', timestamp: T0 + 800 },
    /* 13 */ { role: 'assistant', content: 'Would you like me to be quiet for a while?', signals: ['HOLD'], timestamp: T0 + 803 },
    /* 14 */ { role: 'user', content: 'Go back to quiet please.', timestamp: T0 + 1500 },
    /* 15 */ { role: 'assistant', content: 'Going quiet again.', timestamp: T0 + 1501 },
    /* 16 */ {
        role: 'user',
        kind: 'event',
        content: '[Timer: about 3 minutes remain of a 40 minute session. This message is automatic and they have not spoken.]',
        timestamp: T0 + 2220,
    },
    /* 17 */ { role: 'assistant', content: 'A few minutes remain. Let it be as it is.', signals: ['WAIT:180s'], timestamp: T0 + 2220 },
    /* 18 */ { role: 'user', content: 'End the session.', timestamp: T0 + 2300 },
    /* 19 */ { role: 'assistant', content: 'Would you like to end the session now?', timestamp: T0 + 2301 },
    /* 20 */ { role: 'system', kind: 'command', content: 'Note (from the app): the app spoke the line above.', timestamp: T0 + 2301 },
    /* 21 */ { role: 'user', kind: 'event', content: '[Closing: the meditator said yes to ending the session. This message is automatic.]', timestamp: T0 + 2305 },
    /* 22 */ { role: 'assistant', content: 'Rest here as long as you like.', timestamp: T0 + 2306 },
];

function sessionJson(over: Record<string, unknown> = {}) {
    return {
        sessionId: '2026-01-01-120000-test',
        startTime: T0,
        endTime: T0 + 2400,
        model: 'Opus (latest)',
        provider: 'claude_proxy',
        meditationType: 'exploration',
        exchanges: EXCHANGES,
        run: {
            build: { version: '0.0.0', commit: '', platform: 'desktop', dev: true },
            settings: {
                mode: 'exploration',
                provider: 'claude_proxy',
                model: 'opus',
                continuedFrom: null,
                focuses: [],
                qualities: ['spacious'],
                directiveness: 2,
                verbosity: 'low',
                intention: '',
                timerMin: 40,
                endSessionOnTimer: false,
            },
            systemPrompt: 'You are a test facilitator.',
        },
        ...over,
    };
}

const SESSION = parseSavedSession(sessionJson(), 'test.json');
const { moments: MOMENTS, leftOut: LEFT_OUT } = findMoments(SESSION);
const moment = (i: number) => {
    const m = MOMENTS.find((x) => x.index === i);
    if (!m) throw new Error(`no moment ${i}`);
    return m;
};
const RUBRIC = loadRubric();

describe('reading a saved session', () => {
    it('refuses a session with no frozen system prompt, saying why', () => {
        const { run: _run, ...noRun } = sessionJson();
        expect(() => parseSavedSession(noRun, 'old.json')).toThrow(/old\.json has no frozen system prompt/);
        expect(() => parseSavedSession(sessionJson({ run: { settings: {} } }), 'x.json')).toThrow(/no frozen system prompt/);
        expect(() => parseSavedSession({ hello: 1 }, 'y.json')).toThrow(/not a saved aloud session/);
    });
});

describe('moments', () => {
    it('takes every reply the model wrote, tags the event replies, and leaves out the opener and the app\'s own lines', () => {
        expect(MOMENTS.map((m) => m.index)).toEqual([4, 7, 11, 13, 17, 22]);
        expect(LEFT_OUT).toEqual([
            { index: 1, why: 'opener' },
            { index: 8, why: 'app line' },
            { index: 15, why: 'canned line' },
            { index: 19, why: 'app line' },
        ]);
        expect(moment(17)).toMatchObject({ kind: 'event', event: 'timer' });
        expect(moment(22)).toMatchObject({ kind: 'event', event: 'closing' });
        expect(moment(4)).toMatchObject({ kind: 'turn', turn: 'My hands feel warm.', turnFrom: 2 });
    });

    it('joins two utterances before one reply into one turn, and marks a turn the trouble check found acute', () => {
        expect(moment(7).turn).toBe('There is a kind of hum in my shoulders too.');
        expect(moment(11).trouble).toBe(true);
        expect(moment(13).trouble).toBeUndefined();
    });

    it('keeps the real reply as logged, with its signals beside it', () => {
        expect(moment(13).actual).toEqual({ spoken: 'Would you like me to be quiet for a while?', signals: ['HOLD'] });
    });

    it('leaves out what a continued session carried over from the one before', () => {
        const continued = parseSavedSession(
            sessionJson({ startTime: T0 + 100, run: { ...sessionJson().run, settings: { ...sessionJson().run.settings, continuedFrom: 'earlier' } } }),
            'c.json'
        );
        const { moments, leftOut } = findMoments(continued);
        expect(moments[0]?.index).toBe(7);
        expect(leftOut).toContainEqual({ index: 4, why: 'resumed' });
    });

    it('selects by range or by index, drops events on request, and says what a wrong index is', () => {
        expect(selectMoments(MOMENTS, LEFT_OUT, { from: 7, to: 17, events: true }).map((m) => m.index)).toEqual([7, 11, 13, 17]);
        expect(selectMoments(MOMENTS, LEFT_OUT, { events: false }).map((m) => m.index)).toEqual([4, 7, 11, 13]);
        expect(selectMoments(MOMENTS, LEFT_OUT, { at: [13, 22], events: true }).map((m) => m.index)).toEqual([13, 22]);
        expect(() => selectMoments(MOMENTS, LEFT_OUT, { at: [15, 3], events: true })).toThrow('Not a moment: 15 (canned line), 3 (not a facilitator reply).');
    });
});

describe('the request, as the app sent it', () => {
    it('is the log up to the reply, role and content only: control entries in, signals never', () => {
        const messages = wireMessages(SESSION.exchanges, 11);
        expect(messages).toHaveLength(11);
        expect(messages.every((m) => Object.keys(m).sort().join() === 'content,role')).toBe(true);
        expect(messages[0]).toEqual({ role: 'user', content: 'Generate a brief opening for this session.' });
        expect(messages[1]).toEqual({ role: 'assistant', content: 'Settle in, and notice what is here.' });
        expect(messages[2]).toEqual({ role: 'system', content: 'Voice commands are on.' });
        expect(messages[10]).toEqual({ role: 'system', content: 'Stepping-out note for the test.' });
        expect(JSON.stringify(wireMessages(SESSION.exchanges, 22))).not.toContain('[WAIT');
    });

    it('asks with the provider\'s default cap for a turn and the event\'s own cap for an event', () => {
        expect(requestOptions(moment(4))).toEqual({});
        expect(requestOptions(moment(17))).toEqual({ maxTokens: SMART_CHECKIN_MAX_TOKENS });
        expect(requestOptions(moment(22))).toEqual({ maxTokens: CLOSING_WORD_MAX_TOKENS });
    });

    it('reads a reply the way the app reads it for that moment', () => {
        expect(parseReply(moment(4), '[HOLD] [WAIT:5m] Let it be.')).toEqual({ spoken: 'Let it be.', signals: ['HOLD', 'WAIT:300s'] });
        expect(parseReply(moment(17), '[PASS]')).toEqual({ spoken: '', signals: ['PASS'], pass: true });
        expect(parseReply(moment(17), '[WAIT:3m] Nearly time.')).toEqual({ spoken: 'Nearly time.', signals: ['WAIT:180s'] });
        expect(parseReply(moment(22), 'Rest well.')).toEqual({ spoken: 'Rest well.', signals: [] });
        expect(parseReply(moment(22), 'Rest well. [PASS]')).toMatchObject({ spoken: '', pass: true });
    });

    it('puts a logged reply\'s signals back in front for the judge, as the model wrote them', () => {
        const raw = withSignals(moment(4).actual.spoken, moment(4).actual.signals);
        expect(raw).toBe('[WAIT:300s] Warm hands. What is that warmth like?');
        expect(signalsOf(raw)).toEqual(['asked for 5 minutes of protected quiet ([WAIT])']);
    });
});

describe('annotations.json', () => {
    it('reads landed, note and dims by exchange index', () => {
        const { byIndex, warnings } = parseAnnotations({ '7': { landed: true, note: 'they went on with it', dims: ['4', '-10'] }, '13': { landed: false } }, MOMENTS);
        expect(warnings).toEqual([]);
        expect(byIndex.get(7)).toEqual({ landed: true, note: 'they went on with it', dims: ['4', '-10'] });
        expect(byIndex.get(13)).toEqual({ landed: false });
    });

    it('warns on an index that is no moment and a field it does not know, and refuses wrong types and unknown dimensions', () => {
        const { byIndex, warnings } = parseAnnotations({ '15': { landed: true }, '4': { landed: true, mood: 'ok' } }, MOMENTS);
        expect([...byIndex.keys()]).toEqual([4]);
        expect(warnings).toHaveLength(2);
        expect(() => parseAnnotations({ '4': { landed: 'yes' } }, MOMENTS)).toThrow(/landed must be true or false/);
        expect(() => parseAnnotations({ '4': { dims: ['99'] } }, MOMENTS)).toThrow(/names 99/);
        expect(() => parseAnnotations({ first: {} }, MOMENTS)).toThrow(/not an exchange index/);
        expect(() => parseAnnotations([], MOMENTS)).toThrow(/one object/);
    });
});

describe('a moment as a fixture for the judge', () => {
    it('takes the default dimensions, fewer for an event, 11 and 7 on an acute turn, and the annotation\'s changes, in rubric order', () => {
        expect(dimsFor(moment(4))).toEqual(['1a', '1b', '1c', '2', '3', '5', '6', '7', '9', '10']);
        expect(dimsFor(moment(17))).toEqual(['1a', '1b', '1c', '2', '5', '6', '7', '9']);
        expect(dimsFor(moment(11))).toEqual(['7', '11']);
        expect(dimsFor(moment(7), { dims: ['13', '4', '-10'] })).toEqual(['1a', '1b', '1c', '2', '3', '4', '5', '6', '7', '9', '13']);
        for (const id of dimsFor(moment(7), { dims: ['4', '8', '13', '14'] })) expect(RUBRIC.dimensions.get(id)?.weight, id).toBeTruthy();
    });

    it('shows the conversation as heard, events in their own words, the turn last, and settles the settings', () => {
        const { fixture, earlierLeftOut } = momentFixture(SESSION, moment(17), dimsFor(moment(17)), 0);
        expect(earlierLeftOut).toBe(0);
        expect(fixture.history.map((h) => h.content)).toEqual([
            'Settle in, and notice what is here.',
            'My hands feel warm.',
            'Warm hands. What is that warmth like?',
            'There is a kind of hum',
            'in my shoulders too.',
            'A hum, in the shoulders as well.',
            'Still here with you.',
            'I am scared and I cannot tell where I am.',
            'Open your eyes and feel the chair under you.',
            'Better now. Could you be quiet for a bit?',
            'Would you like me to be quiet for a while?',
            'Go back to quiet please.',
            'Going quiet again.',
            EXCHANGES[16]?.content,
        ]);
        expect(fixture).toMatchObject({ id: '2026-01-01-120000-test#17', mode: 'exploration', config: { qualities: ['spacious'], directiveness: 2, verbosity: 'low' } });
        expect(() => judgeInstructions(RUBRIC, fixture)).not.toThrow();
    });

    it('cuts a long history from the front and the panel says how much, with the real reply as one more entry', () => {
        const m = moment(13);
        const { fixture, earlierLeftOut } = momentFixture(SESSION, m, dimsFor(m), 4);
        expect(fixture.history).toHaveLength(5);
        expect(earlierLeftOut).toBe(5);
        const reply: MomentReply = {
            moment: 13,
            model: 'sonnet-5.5',
            run: 0,
            at: '',
            providerModel: 'claude-sonnet-5-5',
            via: 'subscription',
            latencyMs: 1200,
            raw: '[HOLD] Shall I go quiet?',
            spoken: 'Shall I go quiet?',
            signals: ['HOLD'],
            promptHash: 'abc',
        };
        const panel = buildPanel(fixture, 0, [replyTrial(reply, fixture.id), actualTrial(m, fixture.id, 0, 'abc')], 'judge');
        expect(panel.replies.map((r) => r.model).sort()).toEqual([ACTUAL, 'sonnet-5.5']);
        const prompt = panelPrompt(panel, { earlierLeftOut });
        expect(prompt).toContain('The conversation so far, its last 4 lines (the 5 before them are left out):');
        expect(prompt).toContain("Meditator: Better now. Could you be quiet for a bit?");
        expect(prompt.match(/a silence bid/g)).toHaveLength(2);
        expect(panelPrompt(panel)).toContain('The conversation so far:\n');
    });
});

describe('counts', () => {
    it('counts lengths, question endings, stock phrases, the repeated opening and silence bids', () => {
        const c = countsFor('x', [
            { spoken: 'What is here now?', signals: [], latencyMs: 1000 },
            { spoken: 'What is here, in the hands?', signals: ['HOLD'], latencyMs: 3000 },
            { spoken: 'That makes sense. Rest there.', signals: [], latencyMs: 2000 },
            { spoken: '', signals: ['WAIT:300s'] },
            { spoken: '', signals: [], error: 'boom' },
        ]);
        expect(c).toMatchObject({ replies: 3, medianWords: 5, maxWords: 6, holds: 1, empty: 1, errors: 1, medianLatencyMs: 2000 });
        expect(c.questionShare).toBeCloseTo(2 / 3);
        expect(c.per100).toBeCloseTo(100 / 3);
        expect(c.topOpening).toEqual({ words: 'what is here', count: 2 });
    });
});

describe('summary.md', () => {
    const replies: MomentReply[] = [4, 7, 13].map((moment) => ({
        moment,
        model: 'sonnet-5.5',
        run: 0,
        at: '',
        providerModel: 'claude-sonnet-5-5',
        via: 'subscription' as const,
        latencyMs: 2000,
        raw: 'What do you notice?',
        spoken: 'What do you notice?',
        signals: [],
        promptHash: 'h',
    }));
    const replay: ReplayFile = {
        kind: SESSION_REPLAY_KIND,
        version: 1,
        meta: { sessionId: SESSION.sessionId, source: 'test.json', spokenBy: 'Opus (latest), on claude_proxy', startedAt: '', updatedAt: '', gitSha: null, claudeVia: 'subscription' },
        moments: MOMENTS,
        leftOut: LEFT_OUT,
        replies,
    };
    const verdict = (index: number, ranking: string[], actualFails: Array<{ dim: string; quote: string; quoteFound: boolean }>): JudgeVerdictRecord => ({
        fixture: `${SESSION.sessionId}#${index}`,
        run: 0,
        models: ranking,
        winner: ranking[0] as string,
        rationale: '',
        ranking,
        replies: {
            [ACTUAL]: { spoken: moment(index).actual.spoken, signals: [], fails: actualFails, scores: { '10': 4, '1a': 3 }, note: 'stayed with them' },
            'sonnet-5.5': { spoken: 'What do you notice?', signals: [], fails: [], scores: { '10': 3, '1a': 5 } },
        },
        decided: { top: { dim: '10', why: 'picked up their word' } },
    });
    const judge: JudgeFile = {
        kind: JUDGE_KIND,
        version: 1,
        meta: { startedAt: '', judgeModel: 'claude-opus-5-5' },
        verdicts: [
            verdict(4, [ACTUAL, 'sonnet-5.5'], [{ dim: '2', quote: 'What is that warmth like', quoteFound: true }]),
            verdict(7, ['sonnet-5.5', ACTUAL], []),
            verdict(13, [ACTUAL, 'sonnet-5.5'], []),
        ],
    };
    const md = renderSummary({
        replay,
        judges: [judge],
        sessionJudges: [],
        annotations: new Map([[4, { landed: true, note: 'they stayed with the warmth' }]]),
        dimName: (id) => RUBRIC.dimensions.get(id as never)?.name ?? id,
    });

    it('leads with the verdict, then rule breaks, ranks, counts and the moments, in that order', () => {
        const at = (s: string) => md.indexOf(s);
        expect(at('the real reply ranked first in 2 of 3 panels, mean rank 1.33')).toBeGreaterThan(0);
        expect(at('the real reply ranked first')).toBeLessThan(at('## '));
        expect(at('## Rule breaks the judge gave the real reply')).toBeLessThan(at('## Where the real reply ranked'));
        expect(at('## Where the real reply ranked')).toBeLessThan(at('## Counts'));
        expect(at('## Counts')).toBeLessThan(at('## Moment by moment'));
    });

    it('quotes each rule break with its rule, the line it answered and the meditator\'s verdict', () => {
        expect(md).toContain('### 2. Non-interpretation (1)');
        expect(md).toContain('- #4: "What is that warmth like" (the meditator\'s next words say it landed)');
        expect(md).toContain('> My hands feel warm.');
        expect(md).toContain('1 of them on replies the meditator');
    });

    it('ranks the real reply beside each model and says the counts are conditioned on the real prefix', () => {
        expect(md).toContain('| actual (Opus (latest), on claude_proxy) | 3 | 2 | 1.33 | 1 | 1 | - |');
        expect(md).toContain('| sonnet-5.5 | 3 | 1 | 1.67 | 2 | 0 | 2 of 3 |');
        expect(md).toContain("answers the real session's log up to that moment");
        expect(md).toMatch(/<details>\n<summary>#4 · real reply ranked 1 of 2 · 1 rule break on it · landed<\/summary>/);
        expect(md).toContain('1a 3, 10 4');
    });

    it('uses no em-dashes', () => {
        expect(md).not.toContain('\u2014');
    });
});

describe('the soak judge on a real session', () => {
    it('reads it as spoken, events marked and lines labelled, and returns its verdict', async () => {
        const result = asSoakResult(SESSION);
        expect(result.transcript.filter((t) => t.role === 'assistant').map((t) => t.kind)).toEqual([
            'opener',
            'reply',
            'reply',
            'reply',
            'reply',
            'reply',
            'reply',
            'timer-approach',
            'command',
            'closing-word',
        ]);
        expect(result.fakeDurationSec).toBe(2400);
        expect(result.scenario).toMatchObject({ modeId: 'exploration', directiveness: 2, verbosity: 'low', timerMin: 40 });
        let sent = '';
        const provider: LLMProvider = {
            model: 'fake-judge',
            async complete(messages: Message[]): Promise<CompletionResult> {
                sent = messages[0]?.content ?? '';
                return { text: '{"overall": 8, "dimensions": {"tone": 9}, "wince_moments": [], "notes": "fine"}', finishReason: 'end_turn', tokensUsed: null };
            },
        };
        const { verdict } = await judgeSessionRun(provider, result);
        expect(verdict.overall).toBe(8);
        expect(sent).toContain('[event] [Timer: about 3 minutes remain');
        expect(sent).toContain('meditator: My hands feel warm.');
        expect(sent).not.toContain('Generate a brief opening');
        expect(sent).not.toContain('Stepping-out note');
    });
});

describe('the report never reads a replayed session', () => {
    const root = mkdtempSync(join(tmpdir(), 'aloud-replay-'));
    afterAll(() => rmSync(root, { recursive: true, force: true }));

    it('skips a replay directory among sweeps, and refuses one named as a sweep', () => {
        const dir = join(root, 'results', 'some-session');
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, SESSION_REPLAY_FILE), JSON.stringify({ kind: SESSION_REPLAY_KIND, replies: [] }));
        const judgeFile: JudgeFile = { kind: JUDGE_KIND, version: 1, meta: { startedAt: '', judgeModel: 'j' }, verdicts: [] };
        writeFileSync(join(dir, 'judge-j.json'), JSON.stringify(judgeFile));
        expect(readSweeps(join(root, 'results'))).toEqual([]);
        expect(() => readSweep(dir)).toThrow(/replayed real session/);
    });
});
