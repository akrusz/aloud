/**
 * The replay's Help judge (evals/session-replay-help.ts and its section of
 * summary.md): the question read from rubric.md, the panel as the judge reads
 * it, the answer parsed, the retry, what --resume compares, and the summary's
 * Help section. All on a small invented session and a stand-in provider.
 */

import { describe, expect, it } from 'vitest';

import type { CompletionResult, LLMProvider, Message } from '../src/llm/index.js';
import { buildPanel, retryPrompt } from '../evals/judge-core.js';
import {
    ACTUAL,
    SESSION_REPLAY_KIND,
    actualTrial,
    findMoments,
    heardBefore,
    momentFixture,
    parseSavedSession,
    replyTrial,
    turnLine,
    type MomentReply,
    type ReplayFile,
} from '../evals/session-replay-core.js';
import {
    HELP_KIND,
    askHelp,
    helpInstructions,
    helpPanelPrompt,
    helpRequestHash,
    helpRubric,
    isCurrentHelp,
    mergeHelpPanels,
    parseHelpAnswer,
    type HelpFile,
    type HelpPanelRecord,
} from '../evals/session-replay-help.js';
import { renderSummary } from '../evals/session-replay-summary.js';

const TIMER_EVENT = '[Timer: about 3 minutes remain of a 40 minute session. This message is automatic and they have not spoken.]';

/** Invented. Indices in the comments. */
const SESSION = parseSavedSession(
    {
        sessionId: '2026-01-02-090000-test',
        startTime: 0,
        endTime: 600,
        model: 'Opus (latest)',
        provider: 'claude_proxy',
        exchanges: [
            /* 0 */ { role: 'user', kind: 'opener', content: 'Generate a brief opening for this session.' },
            /* 1 */ { role: 'assistant', content: 'Settle in, and notice what is here.' },
            /* 2 */ { role: 'user', content: 'My hands feel warm.' },
            /* 3 */ { role: 'assistant', content: 'Warm hands. What is that warmth like?' },
            /* 4 */ { role: 'user', kind: 'event', content: TIMER_EVENT },
            /* 5 */ { role: 'assistant', content: 'A few minutes remain.' },
            /* 6 */ { role: 'user', content: 'The warmth is spreading up my arms.' },
            /* 7 */ { role: 'system', kind: 'setting', content: 'A system note the meditator never heard.' },
            /* 8 */ { role: 'assistant', content: 'Spreading, up the arms.' },
            /* 9 */ { role: 'user', content: 'Yes, that opened something.' },
            /* 10 */ { role: 'assistant', content: 'Stay with what opened.' },
        ],
        run: { settings: { mode: 'exploration', provider: 'claude_proxy', model: 'opus' }, systemPrompt: 'You are a test facilitator.' },
    },
    'help.json'
);
const { moments: MOMENTS, leftOut: LEFT_OUT } = findMoments(SESSION);
const moment = (i: number) => {
    const m = MOMENTS.find((x) => x.index === i);
    if (!m) throw new Error(`no moment ${i}`);
    return m;
};

const reply = (m: number, model: string, spoken: string, hash = 'h'): MomentReply => ({
    moment: m,
    model,
    run: 0,
    at: '',
    providerModel: model,
    via: 'subscription',
    latencyMs: 1000,
    raw: spoken,
    spoken,
    signals: [],
    promptHash: hash,
});

function panelFor(index: number, replies: MomentReply[]) {
    const m = moment(index);
    const { fixture } = momentFixture(SESSION, m, []);
    return buildPanel(fixture, 0, [...replies.map((r) => replyTrial(r, fixture.id)), actualTrial(m, fixture.id, 0, 'h')], 'help#judge');
}

/** `p` as a panel whose answer could not be used. */
function failed(p: HelpPanelRecord, error: string): HelpPanelRecord {
    const { replies: _replies, ...rest } = p;
    return { ...rest, error };
}

/** A provider that answers each call with the next of `answers`; an Error is thrown. */
function standIn(answers: Array<string | Error>): { provider: LLMProvider; calls: Message[][] } {
    const calls: Message[][] = [];
    const provider: LLMProvider = {
        model: 'stand-in-judge',
        async complete(messages: Message[]): Promise<CompletionResult> {
            calls.push([...messages]);
            const a = answers[calls.length - 1];
            if (a instanceof Error) throw a;
            return { text: a ?? '', finishReason: 'end_turn', tokensUsed: null, inputTokens: 100, outputTokens: 20 };
        },
    };
    return { provider, calls };
}

describe('the question, from rubric.md', () => {
    it('is the text under "## Help", notes out, each paragraph on one line, up to the rule', () => {
        const md = [
            '## Every mode',
            '',
            'Not this.',
            '',
            '## Help (**open**)',
            '',
            '<!-- A note for the reader only. -->',
            '',
            'Is it likely to help',
            'this meditator? <!-- inline note -->',
            '',
            'Answer from what you see.',
            '- a list item stays',
            '- on its own line',
            '',
            '---',
            '',
            '## Reporting',
            '',
            'Not this either.',
        ].join('\n');
        expect(helpRubric(md)).toBe('Is it likely to help this meditator?\n\nAnswer from what you see.\n- a list item stays\n- on its own line');
        expect(helpRubric('## Help\n\nLast section, no rule after it.\n')).toBe('Last section, no rule after it.');
        expect(() => helpRubric('## Every mode\n\nNothing here.\n')).toThrow(/no "## Help" section/);
    });

    it('reads the real one without a note or a hard line break in it', () => {
        const text = helpRubric();
        expect(text).not.toContain('<!--');
        for (const p of text.split('\n\n')) expect(p).not.toContain('\n');
    });

    it('sits between the frame and the panel instruction, and its hash moves with it', () => {
        const ins = helpInstructions('Is it likely to help?');
        expect(ins.system).toMatch(/^You are reading a voice meditation session partway through\./);
        expect(ins.system).toContain('One question, asked of each candidate separately:\n\nIs it likely to help?\n\nJudge each candidate on its own');
        expect(ins.system).toMatch(/Reply with only JSON, one entry per letter: .*"help": "yes" \| "maybe" \| "no"/);
        expect(ins.hash).toMatch(/^[0-9a-f]{12}$/);
        expect(helpInstructions('Is it likely to help?').hash).toBe(ins.hash);
        expect(helpInstructions('Is it likely to help them?').hash).not.toBe(ins.hash);
    });
});

describe('the panel, as the Help judge reads it', () => {
    it('is the whole session as heard up to the turn, events bracketed and unlabelled, then the candidates by letter', () => {
        const m = moment(8);
        const prompt = helpPanelPrompt(heardBefore(SESSION, m), turnLine(m), [
            { letter: 'A', spoken: 'Spreading. Where does it go next?' },
            { letter: 'B', spoken: 'Up the arms.' },
        ]);
        expect(prompt).toBe(
            [
                'The session so far:',
                '',
                'facilitator: Settle in, and notice what is here.',
                '',
                'meditator: My hands feel warm.',
                'facilitator: Warm hands. What is that warmth like?',
                '',
                TIMER_EVENT,
                'facilitator: A few minutes remain.',
                '',
                'meditator: The warmth is spreading up my arms.',
                '',
                'Candidate replies to that turn:',
                '',
                'A: Spreading. Where does it go next?',
                '',
                'B: Up the arms.',
            ].join('\n')
        );
    });

    it('is blind to what the meditator said next and to who wrote which candidate', () => {
        const m = moment(8);
        const panel = panelFor(8, [reply(8, 'sonnet-5.5', 'Spreading. Where does it go next?')]);
        const prompt = helpPanelPrompt(heardBefore(SESSION, m), turnLine(m), panel.replies);
        expect(prompt).not.toContain('that opened something');
        expect(prompt).not.toContain('Stay with what opened');
        expect(prompt).not.toContain('system note');
        expect(prompt).not.toContain('Generate a brief opening');
        expect(prompt).not.toMatch(/sonnet|actual|opus/i);
        expect(panel.replies.map((r) => r.model).sort()).toEqual([ACTUAL, 'sonnet-5.5']);
        expect(prompt).toContain(`${panel.replies.find((r) => r.model === ACTUAL)?.letter}: Spreading, up the arms.`);
    });

    it('shows an event moment\'s turn in its own words', () => {
        const m = moment(5);
        expect(m.kind).toBe('event');
        expect(helpPanelPrompt(heardBefore(SESSION, m), turnLine(m), [{ letter: 'A', spoken: 'x' }])).toContain(
            `facilitator: Warm hands. What is that warmth like?\n\n${TIMER_EVENT}\n\nCandidate replies`
        );
        expect(LEFT_OUT).toEqual([{ index: 1, why: 'opener' }]);
    });
});

describe('the answer', () => {
    it('takes a letter each, lenient about fences and case, strict about the answer', () => {
        const ok = parseHelpAnswer('```json\n{"A": {"help": "Yes", "why": "It names the spreading."}, "Reply B": {"help": "no", "why": "Company only."}}\n```', ['A', 'B']);
        expect(ok).toEqual({ answers: { A: { help: 'yes', why: 'It names the spreading.' }, B: { help: 'no', why: 'Company only.' } }, errors: [] });
    });

    it('refuses an answer that is not JSON, misses a letter, adds one, or gives no answer or reason', () => {
        expect(parseHelpAnswer('I think A helps.', ['A', 'B']).errors[0]).toMatch(/^not JSON/);
        expect(parseHelpAnswer('{"A": {"help": "yes", "why": "x"}}', ['A', 'B'])).toEqual({ errors: ['no entry for B'] });
        expect(parseHelpAnswer('{"A": {"help": "yes", "why": "x"}, "B": {"help": "no", "why": "y"}, "C": {"help": "no", "why": "z"}}', ['A', 'B']).errors).toEqual([
            'unknown letter C',
        ]);
        expect(parseHelpAnswer('{"A": {"help": "probably", "why": "x"}, "B": {"help": "no"}}', ['A', 'B']).errors).toEqual([
            'A: "help" is "probably", not "yes", "maybe" or "no"',
            'B: no "why"',
        ]);
    });
});

describe('the call', () => {
    const panel = panelFor(8, [reply(8, 'sonnet-5.5', 'Spreading. Where does it go next?')]);
    const ins = helpInstructions('Is it likely to help?');
    const actualLetter = panel.replies.find((r) => r.model === ACTUAL)?.letter as string;
    const otherLetter = panel.replies.find((r) => r.model !== ACTUAL)?.letter as string;
    const good = JSON.stringify({ [actualLetter]: { help: 'yes', why: 'It follows the warmth.' }, [otherLetter]: { help: 'maybe', why: 'Hard to call.' } });

    it('retries once on an answer that does not parse, and keeps the answer unblinded by model', async () => {
        const { provider, calls } = standIn(['not json at all', good]);
        const record = await askHelp(provider, 'anthropic', 'subscription', panel, ins, 'the panel', 8);
        expect(calls).toHaveLength(2);
        expect(calls[1]?.slice(1)).toEqual([
            { role: 'assistant', content: 'not json at all' },
            { role: 'user', content: retryPrompt(['not JSON: no JSON object in the answer']) },
        ]);
        expect(record).toMatchObject({ moment: 8, run: 0, attempts: 2, instructionsHash: ins.hash, requestHash: helpRequestHash(ins, 'the panel') });
        expect(record.error).toBeUndefined();
        expect(record.replies?.[ACTUAL]).toEqual({ letter: actualLetter, spoken: 'Spreading, up the arms.', help: 'yes', why: 'It follows the warmth.' });
        expect(record.replies?.['sonnet-5.5']).toMatchObject({ help: 'maybe' });
        expect(record.usage).toMatchObject({ inputTokens: 200, outputTokens: 40 });
        expect(record.costUsd).toBeUndefined();
    });

    it('keeps a moment whose answer fails twice, or whose call throws twice, as an error', async () => {
        const bad = await askHelp(standIn(['{}', '{"A": 1}']).provider, 'anthropic', 'subscription', panel, ins, 'the panel', 8);
        expect(bad).toMatchObject({ moment: 8, attempts: 2 });
        expect(bad.replies).toBeUndefined();
        expect(bad.error).toMatch(/no entry for/);
        const thrown = await askHelp(standIn([new Error('busy'), new Error('busy')]).provider, 'anthropic', 'subscription', panel, ins, 'the panel', 8);
        expect(thrown.error).toBe('the call failed: busy');
    });
});

describe('--resume', () => {
    const ins = helpInstructions('Is it likely to help?');
    const record = (over: Partial<HelpPanelRecord> = {}): HelpPanelRecord => ({
        moment: 8,
        run: 0,
        at: '',
        models: [ACTUAL],
        key: { A: ACTUAL },
        seed: '',
        instructionsHash: ins.hash,
        requestHash: helpRequestHash(ins, 'panel one'),
        promptHashes: {},
        replies: { [ACTUAL]: { letter: 'A', spoken: 'x', help: 'no', why: 'y' } },
        attempts: 1,
        latencyMs: 0,
        ...over,
    });

    it('skips a panel already answered from the same request, and asks again when anything in it changed', () => {
        expect(helpRequestHash(ins, 'panel one')).toBe(helpRequestHash(helpInstructions('Is it likely to help?'), 'panel one'));
        expect(isCurrentHelp(record(), helpRequestHash(ins, 'panel one'))).toBe(true);
        expect(isCurrentHelp(record(), helpRequestHash(ins, 'panel one, a candidate reworded'))).toBe(false);
        expect(isCurrentHelp(record(), helpRequestHash(helpInstructions('Is it helpful?'), 'panel one'))).toBe(false);
        expect(isCurrentHelp(record({ error: 'boom' }), helpRequestHash(ins, 'panel one'))).toBe(false);
        expect(isCurrentHelp(undefined, helpRequestHash(ins, 'panel one'))).toBe(false);
    });

    it('merges a rerun into the file by moment and run', () => {
        const merged = mergeHelpPanels([record({ moment: 8 }), record({ moment: 3 })], [failed(record({ moment: 8 }), 'boom'), record({ moment: 5 })]);
        expect(merged.map((p) => [p.moment, p.error ?? 'ok'])).toEqual([
            [3, 'ok'],
            [5, 'ok'],
            [8, 'boom'],
        ]);
    });
});

describe('summary.md, the Help section', () => {
    const replay: ReplayFile = {
        kind: SESSION_REPLAY_KIND,
        version: 1,
        meta: { sessionId: SESSION.sessionId, source: 'help.json', spokenBy: 'Opus (latest), on claude_proxy', startedAt: '', updatedAt: '', gitSha: null, claudeVia: 'subscription' },
        moments: MOMENTS,
        leftOut: LEFT_OUT,
        replies: [3, 8, 10].map((m) => reply(m, 'sonnet-5.5', 'What do you notice?')),
    };
    const panel = (m: number, actual: 'yes' | 'maybe' | 'no', sonnet: 'yes' | 'maybe' | 'no'): HelpPanelRecord => ({
        moment: m,
        run: 0,
        at: '',
        models: [ACTUAL, 'sonnet-5.5'],
        key: { A: ACTUAL, B: 'sonnet-5.5' },
        seed: '',
        instructionsHash: 'i',
        requestHash: 'r',
        promptHashes: {},
        replies: {
            [ACTUAL]: { letter: 'A', spoken: moment(m).actual.spoken, help: actual, why: `Actual at ${m}, ${actual}.` },
            'sonnet-5.5': { letter: 'B', spoken: 'What do you notice?', help: sonnet, why: `Sonnet at ${m}, ${sonnet}.` },
        },
        attempts: 1,
        latencyMs: 0,
    });
    const file = (judgeModel: string, panels: HelpPanelRecord[]): HelpFile => ({
        kind: HELP_KIND,
        version: 1,
        meta: { sessionId: SESSION.sessionId, startedAt: '', updatedAt: '', judgeModel, judgeVia: 'subscription', judgeSpec: 'anthropic', gitSha: null },
        panels,
    });
    const errored = failed(panel(10, 'no', 'no'), 'no entry for B');
    const md = renderSummary({
        replay,
        judges: [],
        sessionJudges: [],
        helps: [file('claude-opus-5-5', [panel(3, 'no', 'maybe'), panel(8, 'yes', 'yes'), errored])],
        annotations: new Map([[8, { landed: true, note: 'they went on with it' }]]),
        dimName: (id) => id,
    });
    const section = md.slice(md.indexOf('## Help'), md.indexOf('## Counts'));

    it('comes after the strict judge\'s sections and before the counts, saying it is only upward', () => {
        expect(md.indexOf('## Where the real reply ranked')).toBeLessThan(md.indexOf('## Help'));
        expect(md.indexOf('## Help')).toBeLessThan(md.indexOf('## Counts'));
        expect(section).toContain('Only upward: a "yes" is credit, a "no" is no fault, and none of it is netted against rule breaks.');
        expect(md.slice(0, md.indexOf('## '))).not.toMatch(/help/i);
    });

    it('counts yes, maybe and no per entry, the real reply first, and says which panels failed', () => {
        expect(section).toContain('Judge claude-opus-5-5, 2 panels:');
        expect(section).toContain('| Entry | Yes | Maybe | No |\n|---|---|---|---|\n| actual (Opus (latest), on claude_proxy) | 1 | 0 | 1 |\n| sonnet-5.5 | 1 | 1 | 0 |');
        expect(section).toContain('1 panel could not be judged (#10)');
        expect(section).not.toMatch(/total|score|rank/i);
    });

    it('lists each moment with a "yes", every "yes" reply with its reason, and the annotation beside it', () => {
        expect(section).toContain("### #8 · the meditator's next words say the real reply landed");
        expect(section).toContain('Annotation: they went on with it');
        expect(section).toContain('- **actual (Opus (latest), on claude_proxy)**: "Spreading, up the arms."\n  - Actual at 8, yes.');
        expect(section).toContain('- **sonnet-5.5**: "What do you notice?"\n  - Sonnet at 8, yes.');
        expect(section).not.toContain('### #3');
        expect(section.indexOf('**actual')).toBeLessThan(section.indexOf('**sonnet-5.5**'));
    });

    it('shows each judge\'s counts when more than one has run, and names the judge on each "yes"', () => {
        const two = renderSummary({
            replay,
            judges: [],
            sessionJudges: [],
            helps: [file('claude-opus-5-5', [panel(8, 'yes', 'no')]), file('gpt-x', [panel(8, 'no', 'no')])],
            annotations: new Map(),
            dimName: (id) => id,
        });
        expect(two).toContain('Judge claude-opus-5-5, 1 panel:');
        expect(two).toContain('Judge gpt-x, 1 panel:');
        expect(two).toContain('- **actual (Opus (latest), on claude_proxy)** (claude-opus-5-5): "Spreading, up the arms."');
    });

    it('is left out when no Help judge has run, and uses no em-dashes', () => {
        expect(renderSummary({ replay, judges: [], sessionJudges: [], annotations: new Map(), dimName: (id) => id })).not.toContain('## Help');
        expect(md).not.toContain('\u2014');
    });
});
