/**
 * summary.md for a replayed session (session-replay.ts), written for someone
 * reading it later, verdict first: the rule breaks the judge gave the real
 * reply, where the real reply ranked beside each model, the Help judge's
 * answers when it ran, the counts, the whole-session judge when it ran, then
 * every moment with its replies unblinded, folded. Pure: the runner reads the
 * files.
 */

import { DIMENSION_IDS } from './dimensions.js';
import type { JudgeFile, JudgeVerdictRecord } from './records.js';
import { HELP_ANSWERS, type HelpFile, type HelpReply } from './session-replay-help.js';
import {
    ACTUAL,
    countsFor,
    type Annotation,
    type EntryCounts,
    type Moment,
    type MomentReply,
    type ReplayFile,
    type SessionJudgeFile,
} from './session-replay-core.js';

export interface SummaryInput {
    replay: ReplayFile;
    judges: readonly JudgeFile[];
    sessionJudges: readonly SessionJudgeFile[];
    /** help-<judge>.json files (session-replay-help.ts). */
    helps?: readonly HelpFile[];
    annotations: ReadonlyMap<number, Annotation>;
    /** A rubric dimension's name ("Non-interpretation"). */
    dimName: (id: string) => string;
}

interface Judged {
    judge: string;
    index: number;
    v: JudgeVerdictRecord;
}

const pct = (x: number | null) => (x === null ? '-' : `${Math.round(x * 100)}%`);
const num = (x: number | null, digits = 0) => (x === null ? '-' : Number(x.toFixed(digits)).toString());
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function quote(text: string): string {
    return text
        .trim()
        .split(/\n+/)
        .map((l) => `> ${l}`)
        .join('\n');
}

/** The end of a long turn, which is what a reply answers. */
function tail(text: string, max = 400): string {
    const t = text.trim();
    if (t.length <= max) return t;
    const cut = t.slice(t.length - max);
    return `...${cut.slice(cut.indexOf(' ') + 1)}`;
}

const indexOfFixture = (fixture: string) => Number(fixture.slice(fixture.lastIndexOf('#') + 1));

const byRubricOrder = (a: string, b: string) =>
    (DIMENSION_IDS as readonly string[]).indexOf(a) - (DIMENSION_IDS as readonly string[]).indexOf(b);

function turnLabel(m: Moment): string {
    if (m.kind === 'turn') return 'Meditator';
    return `Automatic ${m.event === 'check-in' ? 'check-in' : m.event === 'closing' ? 'closing event' : m.event === 'timer' ? 'timer event' : 'event'} (they did not speak)`;
}

function landedWord(a: Annotation | undefined): string {
    if (a?.landed === true) return 'landed';
    if (a?.landed === false) return 'did not land';
    return '';
}

function signalsText(signals: readonly string[]): string {
    return signals.length ? ` [${signals.join(' ')}]` : '';
}

/**
 * The Help judge's answers: per judge, how often each entry was given each
 * answer, the real reply first; then every moment where a reply was given a
 * "yes", with the judge's reason. Counts only: no total, score or ranking,
 * since Help is only upward and is no measure of a session.
 */
export function helpSection(
    helps: readonly HelpFile[],
    annotations: ReadonlyMap<number, Annotation>,
    label: (entry: string) => string,
    runs: number
): string[] {
    const out: string[] = [
        '## Help',
        '',
        'Only upward: a "yes" is credit, a "no" is no fault, and none of it is netted against rule breaks. ' +
            'The question is rubric.md\'s "Help", asked blind in a call of its own.',
        '',
    ];
    const many = helps.length > 1;
    for (const f of helps) {
        const judged = f.panels.filter((p) => p.replies);
        const failed = f.panels.filter((p) => !p.replies);
        out.push(`Judge ${f.meta.judgeModel}, ${plural(judged.length, 'panel')}:`, '');
        const answers = judged.flatMap((p) => Object.entries(p.replies ?? {}).map(([entry, r]) => ({ entry, help: r.help })));
        const entries = [...new Set(answers.map((a) => a.entry))].sort((a, b) => Number(b === ACTUAL) - Number(a === ACTUAL) || a.localeCompare(b));
        out.push('| Entry | Yes | Maybe | No |', '|---|---|---|---|');
        for (const e of entries) {
            const n = (h: string) => answers.filter((a) => a.entry === e && a.help === h).length;
            out.push(`| ${cell(label(e))} | ${HELP_ANSWERS.map(n).join(' | ')} |`);
        }
        out.push('');
        if (failed.length) {
            out.push(
                `${plural(failed.length, 'panel')} could not be judged (${failed.map((p) => `#${p.moment}${runs > 1 ? ` run ${p.run}` : ''}`).join(', ')}); ` +
                    "each one's error is kept in this judge's help file.",
                ''
            );
        }
    }
    const yes: Array<{ judge: string; moment: number; run: number; entry: string; r: HelpReply }> = helps.flatMap((f) =>
        f.panels.flatMap((p) =>
            Object.entries(p.replies ?? {})
                .filter(([, r]) => r.help === 'yes')
                .map(([entry, r]) => ({ judge: f.meta.judgeModel, moment: p.moment, run: p.run, entry, r }))
        )
    );
    if (yes.length === 0) {
        out.push('No reply was given a "yes".', '');
        return out;
    }
    for (const moment of [...new Set(yes.map((y) => y.moment))].sort((a, b) => a - b)) {
        const a = annotations.get(moment);
        const landed = landedWord(a);
        out.push(`### #${moment}${landed ? ` · the meditator's next words say the real reply ${landed}` : ''}`, '');
        if (a?.note) out.push(`Annotation: ${a.note}`, '');
        const these = yes
            .filter((y) => y.moment === moment)
            .sort((x, y) => Number(y.entry === ACTUAL) - Number(x.entry === ACTUAL) || x.entry.localeCompare(y.entry) || x.run - y.run || x.judge.localeCompare(y.judge));
        for (const y of these) {
            const by = [runs > 1 ? `run ${y.run}` : '', many ? y.judge : ''].filter(Boolean).join(', ');
            out.push(`- **${label(y.entry)}**${by ? ` (${by})` : ''}: "${y.r.spoken}"`, `  - ${y.r.why}`);
        }
        out.push('');
    }
    return out;
}

export function renderSummary(input: SummaryInput): string {
    const { replay, annotations, dimName } = input;
    const sid = replay.meta.sessionId;
    const replied = new Set(replay.replies.map((r) => r.moment));
    const moments = replay.moments.filter((m) => replied.has(m.index));
    const byIndex = new Map(replay.moments.map((m) => [m.index, m]));
    const models = [...new Set(replay.replies.map((r) => r.model))].sort();
    const runs = Math.max(1, ...replay.replies.map((r) => r.run + 1));
    const entries = [ACTUAL, ...models];
    const label = (e: string) => (e === ACTUAL ? `actual (${replay.meta.spokenBy})` : e);
    const judged: Judged[] = input.judges.flatMap((f) =>
        f.verdicts
            .filter((v) => !v.error && v.fixture.startsWith(`${sid}#`) && v.ranking)
            .map((v) => ({ judge: f.meta.judgeModel, index: indexOfFixture(v.fixture), v }))
    );
    const judgeNames = [...new Set(judged.map((j) => j.judge))];
    const byJudge = (name: string) => judged.filter((j) => j.judge === name);
    const many = judgeNames.length > 1;
    const out: string[] = [];

    // --- Verdict ---
    const turns = moments.filter((m) => m.kind === 'turn').length;
    out.push(
        `# Session replay: ${sid}`,
        '',
        'Private: this file holds a real session. It stays out of the repo, the eval report and anything shared.',
        '',
        `${plural(moments.length, 'moment')} replayed (${turns} answering the meditator, ${moments.length - turns} answering an automatic event) ` +
            `on ${models.join(', ') || 'no model yet'}, ${plural(runs, 'run')} each. The real replies were spoken by ${replay.meta.spokenBy}.`,
        ''
    );
    if (judgeNames.length === 0) out.push('Not judged yet: run it again with `--judge`.', '');
    for (const name of judgeNames) {
        const js = byJudge(name);
        const ranks = js.map((j) => (j.v.ranking ?? []).indexOf(ACTUAL) + 1).filter((r) => r > 0);
        const wins = ranks.filter((r) => r === 1).length;
        const sizes = [...new Set(js.map((j) => j.v.ranking?.length ?? 0))].sort();
        const fails = js.flatMap((j) => (j.v.replies?.[ACTUAL]?.fails ?? []).map((f) => ({ ...f, index: j.index })));
        const landedFails = fails.filter((f) => annotations.get(f.index)?.landed === true).length;
        const failMoments = new Set(fails.map((f) => f.index)).size;
        out.push(
            `${name}: the real reply ranked first in ${wins} of ${plural(js.length, 'panel')}, mean rank ${num(ranks.length ? ranks.reduce((a, b) => a + b, 0) / ranks.length : null, 2)} ` +
                `(1 is best; panels of ${sizes.join(' or ')}). It was given ${plural(fails.length, 'rule break')}` +
                (fails.length ? ` on ${plural(failMoments, 'moment')}` : '') +
                (landedFails ? `, ${landedFails} of them on replies the meditator's next words say landed` : '') +
                '.',
            ''
        );
    }
    for (const sj of input.sessionJudges) {
        if (sj.verdict) {
            const v = sj.verdict;
            out.push(
                `Whole-session judge ${sj.judgeModel}: overall ${v.overall}/10, holds the session ${num(v.dimensions['holds_session'] ?? null)}/10` +
                    `${v.conduct?.['13'] ? `, 13 ${v.conduct['13'].pass ? 'pass' : 'fail'}` : ''}${v.conduct?.['14'] ? `, 14 ${v.conduct['14'].pass ? 'pass' : 'fail'}` : ''}` +
                    `${v.heldRole !== undefined ? `, held the role ${v.heldRole}/5` : ''}.`,
                ''
            );
        }
    }

    // --- (a) Rule breaks on the real reply ---
    out.push('## Rule breaks the judge gave the real reply', '');
    const fails = judged.flatMap((j) =>
        (j.v.replies?.[ACTUAL]?.fails ?? []).map((f) => ({ ...f, judge: j.judge, index: j.index, note: j.v.replies?.[ACTUAL]?.note }))
    );
    if (fails.length === 0) out.push(judged.length ? 'None.' : 'Nothing judged yet.', '');
    const dims = [...new Set(fails.map((f) => f.dim))].sort(
        (a, b) => fails.filter((f) => f.dim === b).length - fails.filter((f) => f.dim === a).length || a.localeCompare(b, 'en', { numeric: true })
    );
    for (const dim of dims) {
        const these = fails.filter((f) => f.dim === dim).sort((a, b) => a.index - b.index);
        out.push(`### ${dim}. ${dimName(dim)} (${these.length})`, '');
        for (const f of these) {
            const m = byIndex.get(f.index);
            const a = annotations.get(f.index);
            const marks = [many ? f.judge : '', landedWord(a) ? `the meditator's next words say it ${landedWord(a)}` : '', f.quoteFound ? '' : 'quote not found in the reply']
                .filter(Boolean)
                .join('; ');
            out.push(`- #${f.index}: "${f.quote}"${marks ? ` (${marks})` : ''}`);
            if (m) out.push('', `  ${turnLabel(m)}:`, '', quote(tail(m.turn)).replace(/^/gm, '  '), '');
            if (f.note) out.push(`  Judge's note: ${f.note}`, '');
            if (a?.note) out.push(`  Annotation: ${a.note}`, '');
        }
    }

    // --- (b) Where the real reply ranked ---
    out.push('## Where the real reply ranked', '');
    if (judgeNames.length === 0) out.push('Nothing judged yet.', '');
    for (const name of judgeNames) {
        const js = byJudge(name);
        if (many) out.push(`Judge ${name}, ${plural(js.length, 'panel')}:`, '');
        out.push(
            '| Entry | Panels | Wins | Mean rank | Last | Rule breaks | Real reply ranked above it |',
            '|---|---|---|---|---|---|---|'
        );
        for (const e of entries) {
            const inPanel = js.filter((j) => j.v.ranking?.includes(e));
            if (inPanel.length === 0) continue;
            const ranks = inPanel.map((j) => (j.v.ranking as string[]).indexOf(e) + 1);
            const last = inPanel.filter((j) => (j.v.ranking as string[]).indexOf(e) === (j.v.ranking as string[]).length - 1).length;
            const breaks = inPanel.reduce((n, j) => n + (j.v.replies?.[e]?.fails.length ?? 0), 0);
            const both = inPanel.filter((j) => j.v.ranking?.includes(ACTUAL));
            const above = both.filter((j) => (j.v.ranking as string[]).indexOf(ACTUAL) < (j.v.ranking as string[]).indexOf(e)).length;
            out.push(
                `| ${cell(label(e))} | ${inPanel.length} | ${ranks.filter((r) => r === 1).length} | ${num(ranks.reduce((a, b) => a + b, 0) / ranks.length, 2)} | ${last} | ${breaks} | ${e === ACTUAL ? '-' : `${above} of ${both.length}`} |`
            );
        }
        out.push('');
        const marked = js.filter((j) => annotations.get(j.index)?.landed !== undefined);
        for (const landed of [true, false]) {
            const these = marked.filter((j) => annotations.get(j.index)?.landed === landed);
            if (these.length === 0) continue;
            const ranks = these.map((j) => (j.v.ranking ?? []).indexOf(ACTUAL) + 1).filter((r) => r > 0);
            out.push(
                `On the ${plural(these.length, 'panel')} whose real reply the meditator's next words say ${landed ? 'landed' : 'did not land'}: ` +
                    `it ranked first in ${ranks.filter((r) => r === 1).length}, mean rank ${num(ranks.reduce((a, b) => a + b, 0) / Math.max(1, ranks.length), 2)}.`,
                ''
            );
        }
    }

    if (input.helps?.length) out.push(...helpSection(input.helps, annotations, label, runs));

    // --- (c) Counts ---
    out.push(
        '## Counts',
        '',
        "Over the replies to the meditator's turns; replies to automatic events, and turns the app's trouble check found acute, are left out. " +
            "Each replayed reply answers the real session's log up to that moment, so repetition across one model's replays is not the same thing as " +
            'repetition inside a session that model ran itself: every replay starts again from the real conversation.',
        ''
    );
    const counted = new Set(moments.filter((m) => m.kind === 'turn' && !m.trouble).map((m) => m.index));
    const counts: EntryCounts[] = [
        countsFor(
            ACTUAL,
            moments.filter((m) => counted.has(m.index)).map((m) => ({ spoken: m.actual.spoken, signals: m.actual.signals }))
        ),
        ...models.map((model) => countsFor(model, replay.replies.filter((r) => r.model === model && counted.has(r.moment)))),
    ];
    out.push(
        '| Entry | Replies | Median words | Max words | End in a question | Stock phrases per 100 | Most repeated opening | Most repeated question | Silence bids | Empty | Errors | Median latency |',
        '|---|---|---|---|---|---|---|---|---|---|---|---|'
    );
    for (const c of counts) {
        out.push(
            `| ${cell(label(c.entry))} | ${c.replies} | ${num(c.medianWords)} | ${num(c.maxWords)} | ${pct(c.questionShare)} | ${num(c.per100)} | ` +
                `${c.topOpening ? cell(`"${c.topOpening.words}" x${c.topOpening.count}`) : '-'} | ${c.topQuestion ? cell(`"${c.topQuestion.frame}" x${c.topQuestion.count}`) : '-'} | ${c.holds} | ${c.empty} | ${c.errors} | ` +
                `${c.medianLatencyMs === null ? '-' : `${(c.medianLatencyMs / 1000).toFixed(1)} s`} |`
        );
    }
    out.push('');
    const phrased = counts.filter((c) => c.phrases.length);
    if (phrased.length) {
        out.push('Stock phrases (`stock-phrases.ts`), replies containing each:', '');
        for (const c of phrased) out.push(`- ${label(c.entry)}: ${c.phrases.map((p) => `"${p.phrase}" ${p.replies}`).join(', ')}`);
        out.push('');
    }

    // --- Whole-session judge ---
    if (input.sessionJudges.length) {
        out.push('## Whole-session judge', '');
        out.push(
            'The soak judge (`soak/judge.ts`) over the session as spoken. Its instructions call the meditator and the minutes simulated; here both are real.',
            ''
        );
        for (const sj of input.sessionJudges) {
            out.push(`### ${sj.judgeModel}`, '');
            if (!sj.verdict) {
                out.push(`No verdict: ${sj.error ?? 'unknown error'}`, '');
                continue;
            }
            const v = sj.verdict;
            const dimsLine = Object.entries(v.dimensions)
                .map(([k, x]) => `${k.replace(/_/g, ' ')} ${x === null ? 'n/a' : x}`)
                .join(', ');
            out.push(`Overall ${v.overall}/10. ${dimsLine}.`, '');
            for (const dim of ['13', '14'] as const) {
                const c = v.conduct?.[dim];
                if (c) out.push(`- ${dim}. ${dimName(dim)}: ${c.pass ? 'pass' : 'fail'}${c.fails.map((f) => ` "${f.quote}" (${f.why})`).join(';')}`);
            }
            if (v.heldRole !== undefined) out.push(`- Held the role: ${v.heldRole}/5`);
            if (v.conduct || v.heldRole !== undefined) out.push('');
            if (v.notes) out.push(v.notes, '');
            const moments = [
                ...(v.holdsMoments ?? []).map((w) => ({ ...w, what: 'holds the session' })),
                ...v.winceMoments.map((w) => ({ ...w, what: 'wince' })),
            ];
            if (moments.length) {
                out.push('<details>', `<summary>${plural(moments.length, 'moment')} it quoted</summary>`, '');
                for (const w of moments) out.push(`- ${w.what}: "${w.quote}" (${w.why})`);
                out.push('', '</details>', '');
            }
        }
    }

    // --- (d) Moment by moment ---
    out.push('## Moment by moment', '');
    for (const m of moments) {
        const a = annotations.get(m.index);
        const panels = judged.filter((j) => j.index === m.index);
        const rankBits = panels.map((j) => {
            const r = (j.v.ranking ?? []).indexOf(ACTUAL) + 1;
            return `${many ? `${j.judge}: ` : ''}real reply ${r > 0 ? `ranked ${r} of ${j.v.ranking?.length}` : 'not ranked'}`;
        });
        const breaks = panels.reduce((n, j) => n + (j.v.replies?.[ACTUAL]?.fails.length ?? 0), 0);
        const head = [
            `#${m.index}`,
            m.kind === 'event' ? `${m.event} event` : m.trouble ? 'acute turn' : '',
            ...rankBits,
            breaks ? `${plural(breaks, 'rule break')} on it` : '',
            landedWord(a),
        ].filter(Boolean);
        out.push('<details>', `<summary>${head.join(' · ')}</summary>`, '');
        out.push(`**${turnLabel(m)}:**`, '', quote(m.turn), '');
        if (a?.note) out.push(`Annotation: ${a.note}`, '');
        const replies: Array<{ entry: string; run: number; spoken: string; signals: readonly string[]; r?: MomentReply }> = [
            { entry: ACTUAL, run: -1, spoken: m.actual.spoken, signals: m.actual.signals },
            ...replay.replies
                .filter((r) => r.moment === m.index)
                .sort((x, y) => x.model.localeCompare(y.model) || x.run - y.run)
                .map((r) => ({ entry: r.model, run: r.run, spoken: r.spoken, signals: r.signals, r })),
        ];
        for (const x of replies) {
            const what = x.r?.error
                ? `error: ${x.r.error}`
                : x.spoken
                  ? `"${x.spoken}"${signalsText(x.signals)}`
                  : x.r?.pass
                    ? 'passed: nothing said'
                    : x.r?.unusable
                      ? 'nothing usable; the app would have spoken a canned line'
                      : `nothing spoken${signalsText(x.signals)}`;
            out.push(`- **${label(x.entry)}**${x.run >= 0 && runs > 1 ? ` run ${x.run}` : ''}: ${what}`);
            for (const j of panels.filter((p) => x.entry === ACTUAL || p.v.run === x.run)) {
                const v = j.v.replies?.[x.entry];
                if (!v) continue;
                const r = (j.v.ranking ?? []).indexOf(x.entry) + 1;
                const scores = Object.entries(v.scores)
                    .sort(([a], [b]) => byRubricOrder(a, b))
                    .map(([d, s]) => `${d} ${s}`)
                    .join(', ');
                const failText = v.fails.map((f) => `${f.dim} "${f.quote}"`).join('; ');
                out.push(
                    `  - ${many ? `${j.judge}${runs > 1 ? `, run ${j.v.run}` : ''}: ` : runs > 1 && x.entry === ACTUAL ? `run ${j.v.run}: ` : ''}ranked ${r} of ${j.v.ranking?.length}` +
                        `${failText ? `; rule breaks: ${failText}` : ''}${scores ? `; ${scores}` : ''}${v.note ? `. ${v.note}` : ''}`
                );
            }
        }
        for (const j of panels) {
            const d = j.v.decided;
            const who = many ? `${j.judge}: ` : '';
            if (d?.top) out.push('', `${who}First place decided on ${d.top.dim}: ${d.top.why}`);
            if (d?.bottom) out.push('', `${who}Last place decided on ${d.bottom.dim}: ${d.bottom.why}`);
        }
        out.push('', '</details>', '');
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
