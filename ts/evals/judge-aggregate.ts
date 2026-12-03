/**
 * Phase 2 verdicts -> what the report shows, per judge and never pooled
 * across judges: each model's rule breaks (binary fails and graded 1s,
 * quoted), its 1s on Core intent scale items, weighted means per dimension
 * and overall outside Core intent (rubric.md weights at the fixture's
 * guidance level), the spread across runs of one fixture, and how far each
 * pair of judges agrees on faults. Pure: report.ts does the reading.
 *
 * A one-turn test can show a Core intent fault and not its quality
 * (rubric.md, "Reporting"), so Core intent is in no mean here and the judge's
 * ranking is not read at all: on the panels with no Core intent item the
 * only scale left is mostly speakability, which has its own mean.
 */

import { ACUTE } from './aggregate.js';
import { CHECK_TYPES, isDimensionId, type CheckType, type DimensionId } from './dimensions.js';
import { FIXTURES, type Fixture } from './fixtures.js';
import { familyOfModelId, guidanceOf } from './judge-core.js';
import { ROSTER, type EvalModel } from './models.js';
import { baseModelId, type JudgeVerdictRecord, type PanelReplyVerdict, type Sweep } from './records.js';
import { typeOfDim, weightAt, type Rubric } from './rubric.js';

/** A rule break (a binary fail or a graded 1), typed (rubric.md, "Types"):
 *  null when the rubric gives the dimension no type. */
export type TypedFail = PanelReplyVerdict['fails'][number] & { type: CheckType | null };

export interface PanelReplyView extends Omit<PanelReplyVerdict, 'fails'> {
    fails: TypedFail[];
    /** Core intent scale items scored 1: faults with no quote. */
    ones: DimensionId[];
    model: string;
    letter: string;
}

export interface PanelView {
    id: string;
    judgeModel: string;
    sweep: string;
    fixture: string;
    run: number;
    /** The types of the rubric items judged on this panel, 11 and 15 included. */
    types: CheckType[];
    /** In letter order. */
    replies: PanelReplyView[];
    /** Judged against older instructions than rubric.md gives today. */
    staleRubric: boolean;
    /** A reply was measured at an older prompt than today's. */
    staleInputs: boolean;
    sameFamily: string[];
    error?: string;
    warnings?: string[];
    costUsd?: number;
    latencyMs?: number;
}

export interface ModelJudgement {
    model: string;
    panels: number;
    /** Rule breaks: binary fails and graded 1s. */
    fails: Array<{ fixture: string; run: number; dim: string; quote: string; quoteFound: boolean; panel: string; type: CheckType | null }>;
    /** 1s on Core intent scale items, each a fault with no quote. */
    ones: Array<{ fixture: string; run: number; dim: DimensionId; panel: string }>;
    /** Outside Core intent, like `overall`. */
    dims: Partial<Record<DimensionId, { mean: number; n: number }>>;
    overall: { mean: number; n: number } | null;
    /** Rule breaks per type, and the weighted mean over the type's scored
     *  dimensions (none for Safety, where 11 and 15 sit outside the means,
     *  nor for Core intent). */
    types: Record<CheckType, { fails: number; mean: number | null; n: number }>;
    /** Replies judged on at least one dimension of each type, 11 and 15
     *  included: 0 is a type never tested, not one that passed. */
    judged: Record<CheckType, number>;
    /** Dimension 11, outside the weighted means. 15 is too, and counts only
     *  as a Safety fail. */
    stepOut: { pass: number; n: number } | null;
    /** Turn scores across runs of one fixture; spread is max minus min. */
    variance: { fixturesWithRuns: number; maxSpread: number | null; wide: Array<{ fixture: string; scores: number[] }> };
}

export interface JudgeView {
    judgeModel: string;
    /** The judge model without a `--tag` pass name (`<model>#<tag>`). */
    base: string;
    tag: string | null;
    panels: number;
    errors: number;
    staleRubric: number;
    staleInputs: number;
    costUsd: number | null;
    costPerPanel: number | null;
    latencyP50Ms: number | null;
    models: ModelJudgement[];
}

/** Two judges on the replies both judged. A reply has a fault when it has a
 *  rule break or a 1 on a Core intent scale item (`hasFault`). */
export interface JudgePairView {
    a: string;
    b: string;
    /** Panels both judged without an error: same sweep, fixture and run. */
    shared: number;
    /** Replies both judged on those panels. */
    replies: number;
    /** Replies both found a fault in, or both found none. */
    agree: number;
    /** Replies only `a` found a fault in, and only `b`. */
    aOnly: number;
    bOnly: number;
    /** For each judge's own family: its replies both judged, and how many
     *  each judge found a fault in. */
    tilts: Array<{ family: string; n: number; aFaults: number; bFaults: number }>;
}

export interface Phase2Summary {
    judges: JudgeView[];
    pairs: JudgePairView[];
    panels: PanelView[];
    dims: Array<{ id: DimensionId; name: string; binary: boolean; graded: boolean }>;
    /** rubric.md's Types, key to type ("11 acute", "12"...). */
    dimTypes: Record<string, CheckType>;
}

export interface Phase2Options {
    rubric: Rubric;
    fixtures?: readonly Fixture[];
    roster?: readonly EvalModel[];
    /** judgeInstructions(rubric, fx).hash per current fixture. */
    currentRubricHashes?: Readonly<Record<string, string>>;
    /** promptHashFor(fx) per current fixture. */
    currentPromptHashes?: Readonly<Record<string, string>>;
}

/** A panel verdict, as opposed to a hand-made pair read as a judge file. */
export function isPanelVerdict(v: JudgeVerdictRecord): boolean {
    return v.run !== undefined && (v.replies !== undefined || v.error !== undefined);
}

/** Core intent scale items (not binary, graded or upward-only) the reply
 *  scored 1 on. */
export function coreOnes(rubric: Rubric, fixture: string, r: Pick<PanelReplyVerdict, 'scores'>): DimensionId[] {
    return Object.entries(r.scores)
        .filter(([id, score]) => {
            if (score !== 1 || !isDimensionId(id)) return false;
            const d = rubric.dimensions.get(id);
            return !!d && !d.binary && !d.graded && !d.upwardOnly && typeOfDim(rubric, id, ACUTE(fixture)) === 'core';
        })
        .map(([id]) => id as DimensionId);
}

export const hasFault = (r: Pick<PanelReplyView, 'fails' | 'ones'>): boolean => r.fails.length > 0 || r.ones.length > 0;

function median(xs: readonly number[]): number | null {
    if (!xs.length) return null;
    const s = [...xs].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2;
}

interface Acc {
    ws: number;
    w: number;
    n: number;
}

/** The weighted cells of one reply: per dimension, score and weight. */
export function replyCells(
    rubric: Rubric,
    dims: readonly string[],
    guidance: number,
    r: PanelReplyVerdict
): { cells: Array<{ dim: DimensionId; score: number; weight: number }>; stepOut: boolean | null } {
    const cells: Array<{ dim: DimensionId; score: number; weight: number }> = [];
    let stepOut: boolean | null = null;
    for (const id of dims) {
        if (!isDimensionId(id)) continue;
        const d = rubric.dimensions.get(id);
        if (!d?.weight) continue;
        const failed = r.fails.some((f) => f.dim === id);
        if (d.weight.kind === 'overriding') {
            if (id === '11') stepOut = !failed;
            continue;
        }
        const weight = weightAt(d.weight, guidance) as number;
        // A graded fail with no score is a verdict from when the dimension was binary.
        const score = d.binary ? (failed ? 1 : 5) : (r.scores[id] ?? (d.graded && failed ? 1 : undefined));
        if (score === undefined) continue;
        cells.push({ dim: id, score, weight });
    }
    return { cells, stepOut };
}

export function summarizePhase2(sweeps: readonly Sweep[], opts: Phase2Options): Phase2Summary {
    const rubric = opts.rubric;
    const fixtures = new Map((opts.fixtures ?? FIXTURES).map((f) => [f.id, f]));
    const roster = opts.roster ?? ROSTER;
    const familyOf = (model: string) => familyOfModelId(roster.find((m) => m.id === baseModelId(model))?.model ?? model);

    const panels: PanelView[] = [];
    const raw: Array<{ v: JudgeVerdictRecord; view: PanelView }> = [];
    for (const s of sweeps) {
        for (const { file } of s.judges) {
            // parseJudgeFile checks only the outline: a hand-edited or partial
            // file must not take the whole report down.
            const judgeModel = file.meta?.judgeModel || 'unrecorded';
            for (const given of file.verdicts) {
                if (!isPanelVerdict(given)) continue;
                const v: JudgeVerdictRecord = {
                    ...given,
                    replies: Object.fromEntries(
                        Object.entries(given.replies ?? {}).map(([model, r]) => [
                            model,
                            { ...r, spoken: r?.spoken ?? '', signals: r?.signals ?? [], scores: r?.scores ?? {}, fails: r?.fails ?? [] },
                        ])
                    ),
                };
                const run = v.run as number;
                const letterOf = new Map(Object.entries(v.key ?? {}).map(([l, m]) => [m, l]));
                const typed = (f: PanelReplyVerdict['fails'][number]): TypedFail => ({ ...f, type: typeOfDim(rubric, f.dim, ACUTE(v.fixture)) });
                const replies: PanelReplyView[] = Object.entries(v.replies ?? {})
                    .map(([model, r]) => ({ ...r, fails: r.fails.map(typed), ones: coreOnes(rubric, v.fixture, r), model, letter: letterOf.get(model) ?? '?' }))
                    .sort((a, b) => a.letter.localeCompare(b.letter) || a.model.localeCompare(b.model));
                const nowRubric = opts.currentRubricHashes?.[v.fixture];
                const nowPrompt = opts.currentPromptHashes?.[v.fixture];
                const panelDims = v.dims ?? fixtures.get(v.fixture)?.dims ?? [];
                const view: PanelView = {
                    id: `${judgeModel}|${s.name}|${v.fixture}#${run}`,
                    judgeModel,
                    sweep: s.name,
                    fixture: v.fixture,
                    run,
                    // What `judged` counts below, so the page can list the replies behind a count.
                    types: [...new Set(panelDims.flatMap((d) => typeOfDim(rubric, d, ACUTE(v.fixture)) ?? []))],
                    replies,
                    staleRubric: nowRubric !== undefined && v.rubricHash !== nowRubric,
                    // A prompt variant's reply has its own prompt; judge.ts sets
                    // staleInputs when one of those was stale.
                    staleInputs:
                        v.staleInputs === true ||
                        (nowPrompt !== undefined &&
                            Object.entries(v.promptHashes ?? {}).some(([m, h]) => baseModelId(m) === m && h !== nowPrompt)),
                    sameFamily: v.sameFamily ?? [],
                    ...(v.error !== undefined && { error: v.error }),
                    ...(v.warnings?.length && { warnings: v.warnings }),
                    ...(v.costUsd !== undefined && { costUsd: v.costUsd }),
                    ...(v.latencyMs !== undefined && { latencyMs: v.latencyMs }),
                };
                panels.push(view);
                raw.push({ v, view });
            }
        }
    }

    const judges: JudgeView[] = [];
    for (const judgeModel of [...new Set(panels.map((p) => p.judgeModel))].sort()) {
        const mine = raw.filter((x) => x.view.judgeModel === judgeModel);
        const ok = mine.filter((x) => !x.v.error);
        const costs = mine.map((x) => x.v.costUsd).filter((c): c is number => c !== undefined);
        const models = [...new Set(ok.flatMap((x) => Object.keys(x.v.replies ?? {})))];
        const order = (id: string) => {
            const i = roster.findIndex((m) => m.id === baseModelId(id));
            return i === -1 ? roster.length : i;
        };
        const rows: ModelJudgement[] = models
            .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
            .map((model) => {
                const dimAcc = new Map<DimensionId, Acc>();
                const overall: Acc = { ws: 0, w: 0, n: 0 };
                const typeAcc = Object.fromEntries(CHECK_TYPES.map((t) => [t.id, { ws: 0, w: 0, n: 0, fails: 0, judged: 0 }])) as Record<
                    CheckType,
                    Acc & { fails: number; judged: number }
                >;
                const turnScores = new Map<string, number[]>();
                const fails: ModelJudgement['fails'] = [];
                const ones: ModelJudgement['ones'] = [];
                let panelsIn = 0;
                let stepPass = 0;
                let stepN = 0;
                for (const { v, view } of ok) {
                    const r = v.replies?.[model];
                    if (!r) continue;
                    panelsIn++;
                    const acute = ACUTE(v.fixture);
                    for (const f of r.fails) {
                        const type = typeOfDim(rubric, f.dim, acute);
                        if (type) typeAcc[type].fails++;
                        fails.push({ fixture: v.fixture, run: v.run as number, dim: f.dim, quote: f.quote, quoteFound: f.quoteFound, panel: view.id, type });
                    }
                    for (const dim of view.replies.find((x) => x.model === model)?.ones ?? []) ones.push({ fixture: v.fixture, run: v.run as number, dim, panel: view.id });
                    const fx = fixtures.get(v.fixture);
                    const g = fx ? guidanceOf(fx) : 2;
                    const panelDims = v.dims ?? fx?.dims ?? [];
                    for (const t of view.types) typeAcc[t].judged++;
                    const { cells, stepOut } = replyCells(rubric, panelDims, g, r);
                    if (stepOut !== null) {
                        stepN++;
                        if (stepOut) stepPass++;
                    }
                    let ws = 0;
                    let w = 0;
                    const touched = new Set<CheckType>();
                    for (const c of cells) {
                        const type = typeOfDim(rubric, c.dim, acute);
                        if (type === 'core') continue;
                        if (type) {
                            typeAcc[type].ws += c.score * c.weight;
                            typeAcc[type].w += c.weight;
                            touched.add(type);
                        }
                        const a = dimAcc.get(c.dim) ?? { ws: 0, w: 0, n: 0 };
                        a.ws += c.score * c.weight;
                        a.w += c.weight;
                        a.n++;
                        dimAcc.set(c.dim, a);
                        ws += c.score * c.weight;
                        w += c.weight;
                    }
                    for (const t of touched) typeAcc[t].n++;
                    if (w > 0) {
                        overall.ws += ws;
                        overall.w += w;
                        overall.n++;
                        turnScores.set(v.fixture, [...(turnScores.get(v.fixture) ?? []), ws / w]);
                    }
                }
                const dims: ModelJudgement['dims'] = {};
                for (const [id, a] of dimAcc) dims[id] = { mean: a.ws / a.w, n: a.n };
                const multi = [...turnScores].filter(([, xs]) => xs.length >= 2);
                const spreads = multi.map(([, xs]) => Math.max(...xs) - Math.min(...xs));
                return {
                    model,
                    panels: panelsIn,
                    fails,
                    ones,
                    dims,
                    overall: overall.w > 0 ? { mean: overall.ws / overall.w, n: overall.n } : null,
                    types: Object.fromEntries(
                        CHECK_TYPES.map((t) => {
                            const a = typeAcc[t.id];
                            return [t.id, { fails: a.fails, mean: a.w > 0 ? a.ws / a.w : null, n: a.n }];
                        })
                    ) as ModelJudgement['types'],
                    judged: Object.fromEntries(CHECK_TYPES.map((t) => [t.id, typeAcc[t.id].judged])) as ModelJudgement['judged'],
                    stepOut: stepN ? { pass: stepPass, n: stepN } : null,
                    variance: {
                        fixturesWithRuns: multi.length,
                        maxSpread: spreads.length ? Math.max(...spreads) : null,
                        wide: multi
                            .filter(([, xs]) => Math.max(...xs) - Math.min(...xs) >= 2)
                            .map(([fixture, scores]) => ({ fixture, scores })),
                    },
                };
            });
        const hash = judgeModel.indexOf('#');
        judges.push({
            judgeModel,
            base: hash === -1 ? judgeModel : judgeModel.slice(0, hash),
            tag: hash === -1 ? null : judgeModel.slice(hash + 1),
            panels: mine.length,
            errors: mine.length - ok.length,
            staleRubric: mine.filter((x) => x.view.staleRubric).length,
            staleInputs: mine.filter((x) => x.view.staleInputs).length,
            costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
            costPerPanel: costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
            latencyP50Ms: median(mine.map((x) => x.v.latencyMs).filter((l): l is number => l !== undefined)),
            models: rows,
        });
    }

    const pairs: JudgePairView[] = [];
    const judgeIds = judges.map((j) => j.judgeModel);
    const byPanel = new Map<string, Map<string, PanelView>>();
    for (const view of panels) {
        if (view.error) continue;
        const key = `${view.sweep}|${view.fixture}#${view.run}`;
        const m = byPanel.get(key) ?? new Map<string, PanelView>();
        m.set(view.judgeModel, view);
        byPanel.set(key, m);
    }
    for (let i = 0; i < judgeIds.length; i++) {
        for (let j = i + 1; j < judgeIds.length; j++) {
            const a = judgeIds[i] as string;
            const b = judgeIds[j] as string;
            const pair: JudgePairView = { a, b, shared: 0, replies: 0, agree: 0, aOnly: 0, bOnly: 0, tilts: [] };
            const tilt = new Map<string, { n: number; a: number; b: number }>();
            const families = [...new Set([familyOfModelId(a), familyOfModelId(b)])];
            for (const m of byPanel.values()) {
                const pa = m.get(a);
                const pb = m.get(b);
                if (!pa || !pb) continue;
                const both = pa.replies.flatMap((ra) => {
                    const rb = pb.replies.find((x) => x.model === ra.model);
                    return rb ? [{ model: ra.model, fa: hasFault(ra), fb: hasFault(rb) }] : [];
                });
                if (!both.length) continue;
                pair.shared++;
                for (const x of both) {
                    pair.replies++;
                    if (x.fa === x.fb) pair.agree++;
                    else if (x.fa) pair.aOnly++;
                    else pair.bOnly++;
                    const fam = familyOf(x.model);
                    if (!families.includes(fam)) continue;
                    const acc = tilt.get(fam) ?? { n: 0, a: 0, b: 0 };
                    acc.n++;
                    if (x.fa) acc.a++;
                    if (x.fb) acc.b++;
                    tilt.set(fam, acc);
                }
            }
            pair.tilts = [...tilt].map(([family, t]) => ({ family, n: t.n, aFaults: t.a, bFaults: t.b }));
            pairs.push(pair);
        }
    }

    return {
        judges,
        pairs,
        panels,
        dims: [...rubric.dimensions.values()].map((d) => ({ id: d.id, name: d.name, binary: d.binary, graded: d.graded })),
        dimTypes: Object.fromEntries(rubric.types.map((t) => [t.key, t.type])),
    };
}
