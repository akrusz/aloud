/**
 * Judge score counts (the admin panel's Classifiers section): how the fast
 * judge (Jev, routes/judge.ts) scored what it was asked, per UTC day,
 * classifier and ask, so a question like "how many lines come back at 0.4 or
 * more on trouble.danger" has an answer.
 *
 * Counts only. No utterance, nothing derived from its words beyond the score,
 * and no account or session id: a row is (day, classifier, ask, score in
 * hundredths, n), or for calls (day, classifier, outcome, latency bucket, n).
 * Hundredths so any bar reads off exactly (0.25, 0.82, a mark added later);
 * the panel shows tenths. Classifier ids reach here only after isJudgeId and
 * ask keys come from core's specs, so no client string becomes a row key.
 *
 * Best-effort and off the judge's path: a call only bumps a counter in memory,
 * and the counts go to the store in one write a minute later (JUDGE_FLUSH_MS)
 * and at shutdown. A failed write is logged and dropped. Rows are kept like
 * usage and incident rows, with no ageing: content-free, and at most one per
 * day, classifier, ask and hundredth.
 */

import { CRISIS_CARD_DANGER, isJudgeId, judgeSpec } from '@aloud/core/facilitation';
import { log } from '../logger.js';
import type { CreditsStore } from './store.js';

/** Answers one ask got on one UTC day at one score. */
export interface JudgeScoreCount {
    /** UTC midnight, epoch seconds. */
    day: number;
    classifier: string;
    ask: string;
    /** P(yes) in hundredths, rounded down: 0..100. */
    score: number;
    n: number;
}

export type JudgeOutcome = 'answered' | 'failed';

/** Calls one classifier got on one UTC day that ended one way, by latency. */
export interface JudgeCallCount {
    day: number;
    classifier: string;
    outcome: JudgeOutcome;
    /** Lower edge of the latency bucket (LATENCY_EDGES_MS). */
    latencyMs: number;
    n: number;
}

/** Latency bucket lower edges, ms. A healthy call is ~150 (p95 ~300) and
 *  askNouls gives up at 1200, so the edges are dense where calls land. */
export const LATENCY_EDGES_MS = [0, 50, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1250, 2000] as const;

export const JUDGE_FLUSH_MS = 60_000;

const DAY_MS = 86_400_000;

/** UTC midnight of `ms`, in epoch seconds. */
export function judgeDay(ms: number): number {
    return Math.floor(ms / DAY_MS) * 86_400;
}

/** P(yes) in hundredths. The epsilon keeps 0.29 (28.999... in floating
 *  point) in 29, where a bar of 0.29 expects it. */
export function scoreHundredth(p: number): number {
    return Math.min(100, Math.max(0, Math.floor(p * 100 + 1e-9)));
}

/** The first hundredth at or above `at`, so "n at or above 0.4" is the sum
 *  from bucket 40 up. A bar between hundredths reads as the next one up. */
export function firstHundredthAtOrAbove(at: number): number {
    return Math.max(0, Math.ceil(at * 100 - 1e-9));
}

export function latencyBucket(ms: number): number {
    let edge = 0;
    for (const e of LATENCY_EDGES_MS) if (ms >= e) edge = e;
    return edge;
}

export const scoreKey = (r: Omit<JudgeScoreCount, 'n'>): string =>
    `${r.day}\0${r.classifier}\0${r.ask}\0${r.score}`;
export const callKey = (r: Omit<JudgeCallCount, 'n'>): string =>
    `${r.day}\0${r.classifier}\0${r.outcome}\0${r.latencyMs}`;

/** Adds `row` into `into` under `key`, copying it on first sight. */
export function addCount<T extends { n: number }>(into: Map<string, T>, key: string, row: T): void {
    const had = into.get(key);
    if (had) had.n += row.n;
    else into.set(key, { ...row });
}

/**
 * The route's recorder: answered() and failed() bump counters in memory and
 * never throw; flush() writes what has gathered in one store call. The first
 * count after a flush schedules the next one.
 */
export class JudgeCounts {
    private scores = new Map<string, JudgeScoreCount>();
    private calls = new Map<string, JudgeCallCount>();
    private timer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly store: Pick<CreditsStore, 'addJudgeCounts'>,
        private readonly now: () => number = Date.now,
        private readonly flushMs: number = JUDGE_FLUSH_MS
    ) {}

    answered(classifier: string, answers: Readonly<Record<string, number>>, latencyMs: number): void {
        try {
            const day = judgeDay(this.now());
            for (const [ask, p] of Object.entries(answers)) {
                if (typeof p !== 'number' || !Number.isFinite(p)) continue;
                const row = { day, classifier, ask, score: scoreHundredth(p), n: 1 };
                addCount(this.scores, scoreKey(row), row);
            }
            this.call(day, classifier, 'answered', latencyMs);
        } catch (err) {
            log.warn('judge count failed (ignored)', { err: String(err) });
        }
    }

    failed(classifier: string, latencyMs: number): void {
        try {
            this.call(judgeDay(this.now()), classifier, 'failed', latencyMs);
        } catch (err) {
            log.warn('judge count failed (ignored)', { err: String(err) });
        }
    }

    /** What has not been written yet, for a read that wants the last minute
     *  too without writing anything itself. */
    pending(): { scores: JudgeScoreCount[]; calls: JudgeCallCount[] } {
        return {
            scores: [...this.scores.values()].map((r) => ({ ...r })),
            calls: [...this.calls.values()].map((r) => ({ ...r })),
        };
    }

    /** Write and forget what has gathered. Never rejects. */
    async flush(): Promise<void> {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
        if (this.scores.size === 0 && this.calls.size === 0) return;
        const scores = [...this.scores.values()];
        const calls = [...this.calls.values()];
        this.scores = new Map();
        this.calls = new Map();
        try {
            await this.store.addJudgeCounts(scores, calls);
        } catch (err) {
            log.warn('judge count write failed (dropped)', { err: String(err), rows: scores.length + calls.length });
        }
    }

    private call(day: number, classifier: string, outcome: JudgeOutcome, latencyMs: number): void {
        const row = { day, classifier, outcome, latencyMs: latencyBucket(latencyMs), n: 1 };
        addCount(this.calls, callKey(row), row);
        if (this.timer) return;
        this.timer = setTimeout(() => void this.flush(), this.flushMs);
        this.timer.unref?.();
    }
}

// ---- The report ----------------------------------------------------------

/** A line drawn on one ask's distribution beside its own bar, with its count. */
export interface JudgeMark {
    at: number;
    label: string;
}

/**
 * Extra marks per classifier and ask. trouble.danger: 0.4 is where the
 * crisis-card check (a second, context-aware classifier) is asked, and
 * CRISIS_CARD_DANGER the bar the card shows at from this score alone
 * (core crisis-card.ts). Change these when those bars move.
 */
export const JUDGE_MARKS: Readonly<Record<string, Readonly<Record<string, readonly JudgeMark[]>>>> = {
    trouble: {
        danger: [
            { at: 0.4, label: 'crisis check' },
            { at: CRISIS_CARD_DANGER, label: 'card' },
        ],
    },
};

export interface JudgeAskSummary {
    ask: string;
    answers: number;
    /** Answers per tenth of P(yes), [0, 0.1) up to [0.9, 1]: ten bins. */
    tenths: number[];
    /** Answers per hundredth, sparse ({"3": 120, "97": 2}), for any bar the
     *  report does not mark. */
    hundredths: Record<string, number>;
    /** The ask's bar from core's judge specs; null for an id or ask core does
     *  not know (yet, or any more). */
    threshold: number | null;
    atOrAbove: number | null;
    marks: Array<JudgeMark & { count: number }>;
}

export interface LatencyRange {
    fromMs: number;
    /** null for the open-ended last bucket. */
    toMs: number | null;
}

export interface JudgeClassifierSummary {
    classifier: string;
    calls: number;
    answered: number;
    failed: number;
    /** The latency buckets the median and the 90th-percentile answered call
     *  fell in; null with no answered call. */
    latencyP50: LatencyRange | null;
    latencyP90: LatencyRange | null;
    latency: { answered: Array<LatencyRange & { calls: number }>; failed: Array<LatencyRange & { calls: number }> };
    asks: JudgeAskSummary[];
}

export interface JudgeReport {
    /** UTC midnight of the window's first day, epoch seconds. */
    sinceDay: number;
    days: number;
    calls: number;
    answered: number;
    failed: number;
    /** Most calls first. */
    classifiers: JudgeClassifierSummary[];
}

function rangeOf(fromMs: number): LatencyRange {
    const next = LATENCY_EDGES_MS.find((e) => e > fromMs);
    return { fromMs, toMs: next ?? null };
}

/** The bucket holding the call at quantile q of `buckets` (sorted by edge). */
function quantileBucket(buckets: Array<{ fromMs: number; calls: number }>, q: number): LatencyRange | null {
    const total = buckets.reduce((s, b) => s + b.calls, 0);
    if (total === 0) return null;
    let seen = 0;
    for (const b of buckets) {
        seen += b.calls;
        if (seen >= q * total) return rangeOf(b.fromMs);
    }
    return rangeOf(buckets[buckets.length - 1]!.fromMs);
}

/** Core's asks for an id, or none. An id can pass isJudgeId with its spec
 *  kept somewhere judgeSpec doesn't look, and the report must still render. */
function specAsks(classifier: string): Readonly<Record<string, { threshold: number }>> {
    if (!isJudgeId(classifier)) return {};
    try {
        return judgeSpec(classifier)?.asks ?? {};
    } catch {
        return {};
    }
}

function threshold(classifier: string, ask: string): number | null {
    return specAsks(classifier)[ask]?.threshold ?? null;
}

/** Spec order for the asks core knows, then any others by name. */
function askOrder(classifier: string, asks: string[]): string[] {
    const known = Object.keys(specAsks(classifier));
    const rank = (a: string): number => (known.includes(a) ? known.indexOf(a) : known.length);
    return [...asks].sort((x, y) => rank(x) - rank(y) || x.localeCompare(y));
}

function countFrom(byHundredth: Map<number, number>, at: number): number {
    const first = firstHundredthAtOrAbove(at);
    let n = 0;
    for (const [h, c] of byHundredth) if (h >= first) n += c;
    return n;
}

/** Pure aggregation over rows already cut to the window (stored and pending
 *  together: rows with the same key are summed). */
export function buildJudgeReport(
    scores: readonly JudgeScoreCount[],
    calls: readonly JudgeCallCount[],
    window: { sinceDay: number; days: number }
): JudgeReport {
    const byAsk = new Map<string, Map<string, Map<number, number>>>();
    for (const r of scores) {
        if (r.day < window.sinceDay) continue;
        const asks = byAsk.get(r.classifier) ?? new Map<string, Map<number, number>>();
        byAsk.set(r.classifier, asks);
        const hist = asks.get(r.ask) ?? new Map<number, number>();
        asks.set(r.ask, hist);
        hist.set(r.score, (hist.get(r.score) ?? 0) + r.n);
    }
    const byCall = new Map<string, Record<JudgeOutcome, Map<number, number>>>();
    for (const r of calls) {
        if (r.day < window.sinceDay) continue;
        const c = byCall.get(r.classifier) ?? { answered: new Map<number, number>(), failed: new Map<number, number>() };
        byCall.set(r.classifier, c);
        c[r.outcome].set(r.latencyMs, (c[r.outcome].get(r.latencyMs) ?? 0) + r.n);
    }

    const ids = new Set([...byAsk.keys(), ...byCall.keys()]);
    const classifiers = [...ids].map((classifier): JudgeClassifierSummary => {
        const c = byCall.get(classifier) ?? { answered: new Map<number, number>(), failed: new Map<number, number>() };
        const buckets = (m: Map<number, number>) =>
            [...m.entries()].sort((x, y) => x[0] - y[0]).map(([fromMs, n]) => ({ ...rangeOf(fromMs), calls: n }));
        const answeredBuckets = buckets(c.answered);
        const answered = answeredBuckets.reduce((s, b) => s + b.calls, 0);
        const failed = [...c.failed.values()].reduce((s, n) => s + n, 0);
        const asks = byAsk.get(classifier) ?? new Map<string, Map<number, number>>();
        return {
            classifier,
            calls: answered + failed,
            answered,
            failed,
            latencyP50: quantileBucket(answeredBuckets, 0.5),
            latencyP90: quantileBucket(answeredBuckets, 0.9),
            latency: { answered: answeredBuckets, failed: buckets(c.failed) },
            asks: askOrder(classifier, [...asks.keys()]).map((ask): JudgeAskSummary => {
                const hist = asks.get(ask)!;
                const tenths = new Array<number>(10).fill(0);
                const hundredths: Record<string, number> = {};
                let n = 0;
                for (const [h, count] of [...hist.entries()].sort((x, y) => x[0] - y[0])) {
                    tenths[Math.min(9, Math.floor(h / 10))]! += count;
                    hundredths[String(h)] = count;
                    n += count;
                }
                const bar = threshold(classifier, ask);
                return {
                    ask,
                    answers: n,
                    tenths,
                    hundredths,
                    threshold: bar,
                    atOrAbove: bar === null ? null : countFrom(hist, bar),
                    marks: (JUDGE_MARKS[classifier]?.[ask] ?? []).map((m) => ({ ...m, count: countFrom(hist, m.at) })),
                };
            }),
        };
    });
    classifiers.sort((x, y) => y.calls - x.calls || x.classifier.localeCompare(y.classifier));
    const answered = classifiers.reduce((s, c) => s + c.answered, 0);
    const failed = classifiers.reduce((s, c) => s + c.failed, 0);
    return { ...window, calls: answered + failed, answered, failed, classifiers };
}
