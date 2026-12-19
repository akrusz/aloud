/**
 * Judge score counts (the admin Classifiers section): the recorder buckets
 * each answer by day, classifier, ask and hundredth in memory and writes them
 * later; both stores add counts under the same key; the report reads each
 * ask's bar and extra marks off the hundredths; the admin route serves it to
 * either credential; the panel renders a section that parses.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';
import type { CreditsStore } from '../src/credits/store.js';
import { renderAdminPanel } from '../src/admin/panel.js';
import {
    JUDGE_FLUSH_MS,
    JudgeCounts,
    buildJudgeReport,
    judgeDay,
    latencyBucket,
    scoreHundredth,
    type JudgeCallCount,
    type JudgeReport,
    type JudgeScoreCount,
} from '../src/credits/judge-counts.js';
import { CRISIS_DANGER_LOOKS_AGAIN, CRISIS_DANGER_SHOWS_ALONE, JUDGE_SPECS } from '@aloud/core/facilitation';

const ADMIN = 'admin-token';
const READ = 'read-admin-token-0123456789abcdef0123456789abcdef';
const DAY = 86_400;

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('JudgeCounts, the recorder', () => {
    it('buckets a score in hundredths, with 0.29 in 29 and 1 in 100', () => {
        expect([0, 0.009, 0.25, 0.29, 0.4, 0.599, 0.6, 0.999, 1].map(scoreHundredth)).toEqual([
            0, 0, 25, 29, 40, 59, 60, 99, 100,
        ]);
        expect([0, 49, 150, 1199, 1250, 9000].map(latencyBucket)).toEqual([0, 0, 150, 1000, 1250, 2000]);
    });

    it('adds answers up per day, classifier, ask and hundredth, and calls per outcome and latency', async () => {
        const store = new MemoryCreditsStore();
        let clock = Date.UTC(2026, 11, 2, 23, 59) as number;
        const counts = new JudgeCounts(store, () => clock);
        counts.answered('trouble', { frightened: 0.02, danger: 0.41 }, 140);
        counts.answered('trouble', { frightened: 0.02, danger: 0.97 }, 160);
        counts.failed('trouble', 1210);
        clock += 120_000; // past midnight UTC
        counts.answered('trouble', { frightened: 0.02, danger: 0.41 }, 120);
        await counts.flush();

        const today = judgeDay(Date.UTC(2026, 11, 2));
        const { scores, calls } = await store.judgeCountsSince(0);
        const s = (day: number, ask: string, score: number) =>
            scores.find((r) => r.day === day && r.ask === ask && r.score === score)?.n;
        expect(s(today, 'frightened', 2)).toBe(2);
        expect(s(today, 'danger', 41)).toBe(1);
        expect(s(today, 'danger', 97)).toBe(1);
        expect(s(today + DAY, 'danger', 41)).toBe(1);
        expect(calls.filter((r) => r.day === today).map((r) => [r.outcome, r.latencyMs, r.n]).sort()).toEqual([
            ['answered', 100, 1],
            ['answered', 150, 1],
            ['failed', 1000, 1],
        ]);
        expect(counts.pending()).toEqual({ scores: [], calls: [] });
    });

    it('writes nothing until its flush comes due, then all of it in one call', async () => {
        vi.useFakeTimers();
        const store = new MemoryCreditsStore();
        const add = vi.spyOn(store, 'addJudgeCounts');
        const counts = new JudgeCounts(store);
        counts.answered('resume', { addressed: 0.1, done: 0.8 }, 150);
        counts.answered('resume', { addressed: 0.1, done: 0.8 }, 150);
        expect(add).not.toHaveBeenCalled();
        expect(counts.pending().scores.map((r) => [r.ask, r.score, r.n])).toEqual([
            ['addressed', 10, 2],
            ['done', 80, 2],
        ]);
        await vi.advanceTimersByTimeAsync(JUDGE_FLUSH_MS);
        expect(add).toHaveBeenCalledTimes(1);
        expect((await store.judgeCountsSince(0)).scores).toHaveLength(2);
    });

    it('never throws or rejects: a broken store loses the counts, not the call', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const counts = new JudgeCounts({
            addJudgeCounts: async () => {
                throw new Error('disk full');
            },
        });
        expect(() => counts.answered('resume', { addressed: 0.5, done: 0.5 }, 100)).not.toThrow();
        await expect(counts.flush()).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(counts.pending()).toEqual({ scores: [], calls: [] });
    });
});

describe('judge counts - stores', () => {
    const stores: Array<[string, () => CreditsStore]> = [
        ['MemoryCreditsStore', () => new MemoryCreditsStore()],
        ['SqliteCreditsStore(:memory:)', () => new SqliteCreditsStore(':memory:')],
    ];
    const score = (day: number, n: number): JudgeScoreCount => ({ day, classifier: 'trouble', ask: 'danger', score: 41, n });
    const call = (day: number, n: number): JudgeCallCount => ({ day, classifier: 'trouble', outcome: 'answered', latencyMs: 150, n });

    it.each(stores)('%s adds a batch to what it holds under the same key, and filters by day', async (_name, make) => {
        const store = make();
        await store.addJudgeCounts([score(DAY, 2), score(2 * DAY, 1)], [call(DAY, 2)]);
        await store.addJudgeCounts([score(DAY, 3)], [call(DAY, 1), { ...call(DAY, 1), outcome: 'failed', latencyMs: 1000 }]);
        const all = await store.judgeCountsSince(0);
        expect(all.scores.map((r) => [r.day, r.n]).sort((x, y) => x[0]! - y[0]!)).toEqual([
            [DAY, 5],
            [2 * DAY, 1],
        ]);
        expect(all.calls.map((r) => [r.outcome, r.n]).sort()).toEqual([
            ['answered', 3],
            ['failed', 1],
        ]);
        expect((await store.judgeCountsSince(2 * DAY)).scores).toEqual([score(2 * DAY, 1)]);
        expect((await store.judgeCountsSince(2 * DAY)).calls).toEqual([]);
    });
});

describe('buildJudgeReport', () => {
    const at = (classifier: string, ask: string, score: number, n: number, day = DAY): JudgeScoreCount => ({
        day,
        classifier,
        ask,
        score,
        n,
    });
    const calls = (classifier: string, latencyMs: number, n: number, outcome: 'answered' | 'failed' = 'answered'): JudgeCallCount => ({
        day: DAY,
        classifier,
        outcome,
        latencyMs,
        n,
    });

    it("reads each ask's bar and the trouble.danger marks off the hundredths", () => {
        expect(JUDGE_SPECS.trouble.asks['danger']!.threshold).toBe(0.25);
        const r = buildJudgeReport(
            [
                at('trouble', 'danger', 3, 90),
                at('trouble', 'danger', 24, 4),
                at('trouble', 'danger', 25, 2),
                at('trouble', 'danger', 29, 1),
                at('trouble', 'danger', 30, 1),
                at('trouble', 'danger', 98, 1),
                at('trouble', 'danger', 98, 1), // a pending row for the same key is summed
                at('trouble', 'frightened', 2, 100),
            ],
            [calls('trouble', 150, 80), calls('trouble', 300, 20), calls('trouble', 1000, 3, 'failed')],
            { sinceDay: DAY, days: 1 }
        );
        const trouble = r.classifiers[0]!;
        expect(trouble).toMatchObject({ classifier: 'trouble', calls: 103, answered: 100, failed: 3 });
        expect(trouble.latencyP50).toEqual({ fromMs: 150, toMs: 200 });
        expect(trouble.latencyP90).toEqual({ fromMs: 300, toMs: 400 });
        expect(trouble.asks.map((a) => a.ask)).toEqual(['frightened', 'danger']);
        const danger = trouble.asks[1]!;
        expect(danger.answers).toBe(100);
        expect(danger.tenths).toEqual([90, 0, 7, 1, 0, 0, 0, 0, 0, 2]);
        expect(danger.hundredths).toEqual({ '3': 90, '24': 4, '25': 2, '29': 1, '30': 1, '98': 2 });
        expect(danger).toMatchObject({ threshold: 0.25, atOrAbove: 6 });
        expect(danger.marks).toEqual([
            { at: CRISIS_DANGER_LOOKS_AGAIN, label: 'second look', count: 3 },
            { at: CRISIS_DANGER_SHOWS_ALONE, label: 'card alone', count: 2 },
        ]);
        expect(trouble.asks[0]).toMatchObject({ threshold: 0.3, atOrAbove: 0, marks: [] });
        expect(r).toMatchObject({ calls: 103, answered: 100, failed: 3 });
    });

    it('takes any classifier id, one core does not know included, with no bar to read', () => {
        const r = buildJudgeReport(
            [at('next-classifier', 'some-ask', 70, 2), at('resume', 'done', 50, 1), at('resume', 'gone-ask', 10, 1), at('resume', 'done', 99, 9, 0)],
            [calls('next-classifier', 200, 2), calls('resume', 100, 1), calls('hold-confirm', 1000, 4, 'failed')],
            { sinceDay: DAY, days: 1 }
        );
        expect(r.classifiers.map((c) => [c.classifier, c.calls])).toEqual([
            ['hold-confirm', 4],
            ['next-classifier', 2],
            ['resume', 1],
        ]);
        const card = r.classifiers[1]!;
        expect(card.asks).toEqual([
            expect.objectContaining({ ask: 'some-ask', answers: 2, threshold: null, atOrAbove: null, marks: [] }),
        ]);
        // Spec order for known asks, then the rest; the day before the window is out.
        const resume = r.classifiers[2]!;
        expect(resume.asks.map((a) => [a.ask, a.threshold, a.atOrAbove])).toEqual([
            ['done', 0.4, 1],
            ['gone-ask', null, null],
        ]);
        expect(r.classifiers[0]).toMatchObject({ answered: 0, failed: 4, asks: [], latencyP50: null });
    });
});

describe('GET /cloud/v1/admin/classifiers', () => {
    function setup() {
        const config = loadConfig({ ANTHROPIC_API_KEY: 'sk-test', ALOUD_ADMIN_TOKEN: ADMIN, ALOUD_ADMIN_READ_TOKEN: READ });
        const deps = buildDeps(config);
        const app = createApp(deps);
        const get = (path: string, token?: string) =>
            app.request(`/cloud/v1/admin/classifiers${path}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
        return { deps, get };
    }

    it('serves stored and not-yet-written counts alike, to the read token in full', async () => {
        const { deps, get } = setup();
        const today = judgeDay(Date.now());
        await deps.store.addJudgeCounts(
            [{ day: today, classifier: 'trouble', ask: 'danger', score: 45, n: 2 }],
            [{ day: today, classifier: 'trouble', outcome: 'answered', latencyMs: 150, n: 2 }]
        );
        deps.judgeCounts.answered('trouble', { frightened: 0.01, danger: 0.65 }, 140);
        const full = (await (await get('', ADMIN)).json()) as JudgeReport;
        expect(full).toMatchObject({ days: 30, calls: 3, answered: 3 });
        const danger = full.classifiers[0]!.asks.find((a) => a.ask === 'danger')!;
        expect(danger.marks.map((m) => [m.at, m.count])).toEqual([
            [CRISIS_DANGER_LOOKS_AGAIN, 3],
            [CRISIS_DANGER_SHOWS_ALONE, 1],
        ]);
        const read = await get('', READ);
        expect(read.status).toBe(200);
        expect(await read.json()).toEqual(full);
        // Reading wrote nothing: the recorder still holds its own counts.
        expect(deps.judgeCounts.pending().calls).toHaveLength(1);
    });

    it('cuts to the last ?days UTC days, today included', async () => {
        const { deps, get } = setup();
        const today = judgeDay(Date.now());
        const row = (day: number) => ({ day, classifier: 'resume', ask: 'done', score: 50, n: 1 });
        await deps.store.addJudgeCounts([row(today), row(today - 6 * DAY), row(today - 7 * DAY)], []);
        const answers = async (days: number) =>
            ((await (await get(`?days=${days}`, ADMIN)).json()) as JudgeReport).classifiers[0]!.asks[0]!.answers;
        expect(await answers(1)).toBe(1);
        expect(await answers(7)).toBe(2);
        expect(await answers(8)).toBe(3);
    });

    it('stays behind the admin gate', async () => {
        const { get } = setup();
        expect((await get('')).status).toBe(401);
        expect((await get('', 'nope')).status).toBe(401);
    });
});

describe('admin panel: the Classifiers section', () => {
    it('renders the section and nav link, and its inline script parses', () => {
        const html = renderAdminPanel(undefined);
        for (const id of ['sec-classifiers', 'classifierWindow', 'refreshClassifiers', 'classifierStats', 'classifierRows']) {
            expect(html, id).toContain(`id="${id}"`);
        }
        expect(html).toContain('href="#sec-classifiers"');
        const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]!);
        expect(scripts).toHaveLength(1);
        expect(() => new Function(scripts[0]!)).not.toThrow();
        expect(scripts[0]).toContain("api('/classifiers?days='");
    });

    it('caps an opened classifier at its six busiest asks, with Show all / Show fewer', () => {
        const script = [...renderAdminPanel(undefined).matchAll(/<script>([\s\S]*?)<\/script>/g)][0]![1]!;
        expect(script).toContain('var ASKS_SHOWN = 6;');
        expect(script).toContain("'Show all ' + c.asks.length");
        expect(script).toContain("'Show fewer'");
        expect(script).toContain('shownAllClassifiers');
        const m = script.match(/function busiestAsks[\s\S]*?\n  }\n/);
        expect(m).not.toBeNull();
        const busiestAsks = new Function(`${m![0]}; return busiestAsks;`)() as (a: { ask: string; atOrAbove: number | null }[]) => { ask: string }[];
        const asks = [['a', 1], ['b', 5], ['c', null], ['d', 5], ['e', 9], ['f', 0], ['g', 2]].map(([ask, atOrAbove]) => ({ ask: ask as string, atOrAbove: atOrAbove as number | null }));
        expect(busiestAsks(asks).map((a) => a.ask)).toEqual(['e', 'b', 'd', 'g', 'a', 'c', 'f']);
        expect(asks.map((a) => a.ask).join('')).toBe('abcdefg');
    });
});
