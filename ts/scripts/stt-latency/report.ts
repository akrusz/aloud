/**
 * How long speech recognition takes in real sessions, GPT against Hybrid,
 * from the timing each saved session keeps (SessionState.sttTiming, recorded
 * by ui/src/adapters/whisper-pcm-stt.ts). Pure: session files' text in,
 * report text out; cli.ts finds the files.
 *
 * What a meditator waits for is a turn's `wait`: from the moment the pause
 * would have ended the turn to the transcript in hand (holdMs + waitMs). The
 * pause itself is a setting, the same whichever model listens, so it is left
 * out. Turns are compared within the same platform and a similar length of
 * speech, since Hybrid sends a whole turn each pass and GPT only the piece
 * since the last, and a dev build reaches a different aloud cloud.
 *
 * A last table goes on to the reply (SessionState.replyTiming), with Quicker
 * responses on and off.
 */

import type { ReplyTurnTiming } from '../../src/facilitation/session.js';
import type { SttPassTiming, SttTurnTiming } from '../../src/platform/stt.js';

export interface TimedSession {
    id: string;
    /** The speech recognition choice at the start (run.settings.sttEngine). */
    engine: string;
    /** run.build.platform, marked when a dev server built it. */
    platform: string;
    turns: SttTurnTiming[];
    /** Absent on sessions from before replies were timed. */
    replies?: { provider: string; model: string; quick: boolean; turns: ReplyTurnTiming[] };
}

export const GPT = 'aloud-gpt-transcribe';
export const HYBRID = 'aloud-hybrid';
const ENGINE_LABEL: Record<string, string> = { [GPT]: 'GPT', [HYBRID]: 'Hybrid' };
const engineLabel = (engine: string): string => ENGINE_LABEL[engine] ?? engine;

/**
 * Every session object a file holds: one session (a desktop session file), a
 * list (History > Export sessions), or the Android app's storage
 * (CapacitorStorage.xml, which keeps each session as escaped JSON). Text that
 * is none of these holds none.
 */
export function sessionsInText(text: string): unknown[] {
    const trimmed = text.trimStart();
    if (trimmed.startsWith('<')) {
        const out: unknown[] = [];
        for (const m of trimmed.matchAll(/<string name="aloud:session:(?!index")[^"]*">([^<]*)<\/string>/g)) {
            try {
                out.push(JSON.parse(unescapeXml(m[1]!)));
            } catch {
                /* not a session after all */
            }
        }
        return out;
    }
    try {
        const parsed: unknown = JSON.parse(trimmed);
        return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
        return [];
    }
}

function unescapeXml(s: string): string {
    return s.replace(/&(#x[0-9a-f]+|#\d+|quot|apos|lt|gt|amp);/gi, (_, e: string) => {
        const named: Record<string, string> = { quot: '"', apos: "'", lt: '<', gt: '>', amp: '&' };
        if (e[0] !== '#') return named[e.toLowerCase()]!;
        return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    });
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function isTurn(t: unknown): t is SttTurnTiming {
    const o = t as Partial<SttTurnTiming> | null;
    return !!o && isNum(o.speechMs) && isNum(o.holdMs) && isNum(o.waitMs) && Array.isArray(o.passes);
}

function isReply(t: unknown): t is ReplyTurnTiming {
    const o = t as Partial<ReplyTurnTiming> | null;
    return !!o && (o.waitMs === null || isNum(o.waitMs));
}

/** A saved session's timing, or null for one with none (older, or on a
 *  recognizer that times nothing). */
export function timedSession(raw: unknown): TimedSession | null {
    const s = raw as {
        sessionId?: unknown;
        sttTiming?: unknown;
        replyTiming?: unknown;
        run?: {
            build?: { platform?: unknown; dev?: unknown };
            settings?: { sttEngine?: unknown; provider?: unknown; model?: unknown; quickReplies?: unknown };
        };
    } | null;
    if (!s || typeof s.sessionId !== 'string' || !Array.isArray(s.sttTiming)) return null;
    const turns = s.sttTiming.filter(isTurn);
    if (turns.length === 0) return null;
    const engine = typeof s.run?.settings?.sttEngine === 'string' ? s.run.settings.sttEngine : 'unknown';
    const base = typeof s.run?.build?.platform === 'string' && s.run.build.platform ? s.run.build.platform : 'unknown';
    const set = s.run?.settings;
    const replies = Array.isArray(s.replyTiming) ? s.replyTiming.filter(isReply) : [];
    return {
        id: s.sessionId,
        engine,
        platform: s.run?.build?.dev === true ? `${base} (dev build)` : base,
        turns,
        ...(replies.length > 0 && {
            replies: {
                provider: typeof set?.provider === 'string' ? set.provider : 'unknown',
                model: typeof set?.model === 'string' ? set.model : 'unknown',
                quick: set?.quickReplies === true,
                turns: replies,
            },
        }),
    };
}

/** One copy of each session, the one with the most timed turns (an export
 *  and the live store can both hold it, one further along). */
export function dedupe(sessions: readonly TimedSession[]): TimedSession[] {
    const best = new Map<string, TimedSession>();
    for (const s of sessions) {
        const had = best.get(s.id);
        if (!had || s.turns.length > had.turns.length) best.set(s.id, s);
    }
    return [...best.values()];
}

/** The q-quantile, interpolated between the two nearest values; NaN for none. */
export function quantile(values: readonly number[], q: number): number {
    if (values.length === 0) return NaN;
    const sorted = [...values].sort((a, b) => a - b);
    const at = (sorted.length - 1) * q;
    const lo = Math.floor(at);
    const hi = Math.ceil(at);
    return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (at - lo);
}

const median = (v: readonly number[]): number => quantile(v, 0.5);

/** What a meditator waits once the pause would have ended the turn. */
export const turnWait = (t: SttTurnTiming): number => t.holdMs + t.waitMs;

const SPEECH_BANDS: ReadonlyArray<[label: string, maxMs: number]> = [
    ['under 3 s', 3_000],
    ['3-10 s', 10_000],
    ['10-30 s', 30_000],
    ['30 s or more', Infinity],
];
const speechBand = (ms: number): string => SPEECH_BANDS.find(([, max]) => ms < max)![0];

const AUDIO_BANDS: ReadonlyArray<[label: string, maxSec: number]> = [
    ['3 s or less', 3],
    ['3-6 s', 6],
    ['6-12 s', 12],
    ['12-24 s', 24],
    ['over 24 s', Infinity],
];
const audioBand = (sec: number): string => AUDIO_BANDS.find(([, max]) => sec <= max)![0];

/** A stratum needs this many turns of each engine to count in the verdict. */
const MIN_PER_STRATUM = 3;

/** Hybrid's median wait less GPT's, within each platform and speech length
 *  both have turns in, weighted by the smaller count there. Null with no
 *  stratum in common. */
export function matchedDifference(
    a: readonly TimedSession[],
    b: readonly TimedSession[]
): { ms: number; turnsA: number; turnsB: number } | null {
    const strata = (sessions: readonly TimedSession[]) => {
        const by = new Map<string, number[]>();
        for (const s of sessions) {
            for (const t of s.turns) {
                const key = `${s.platform}|${speechBand(t.speechMs)}`;
                (by.get(key) ?? by.set(key, []).get(key)!).push(turnWait(t));
            }
        }
        return by;
    };
    const sa = strata(a);
    const sb = strata(b);
    let sum = 0;
    let weight = 0;
    let turnsA = 0;
    let turnsB = 0;
    for (const [key, wa] of sa) {
        const wb = sb.get(key);
        if (!wb || wa.length < MIN_PER_STRATUM || wb.length < MIN_PER_STRATUM) continue;
        const w = Math.min(wa.length, wb.length);
        sum += w * (median(wb) - median(wa));
        weight += w;
        turnsA += wa.length;
        turnsB += wb.length;
    }
    return weight === 0 ? null : { ms: sum / weight, turnsA, turnsB };
}

/** A small seeded generator, so the same sessions always print the same range. */
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** The 90% range of matchedDifference with whole sessions resampled: a
 *  session's turns share its network and its day, so they are not
 *  independent. Null when too few sessions to resample. */
export function differenceRange(
    a: readonly TimedSession[],
    b: readonly TimedSession[],
    rounds = 400,
    seed = 1
): [number, number] | null {
    if (a.length < 2 || b.length < 2) return null;
    const rand = mulberry32(seed);
    const pick = (from: readonly TimedSession[]) => from.map(() => from[Math.floor(rand() * from.length)]!);
    const diffs: number[] = [];
    for (let i = 0; i < rounds; i++) {
        const d = matchedDifference(pick(a), pick(b));
        if (d) diffs.push(d.ms);
    }
    return diffs.length < rounds / 2 ? null : [quantile(diffs, 0.05), quantile(diffs, 0.95)];
}

/** Below these, the verdict says it is too early to call. */
const ENOUGH_TURNS = 20;
const ENOUGH_SESSIONS = 2;
/** A difference this small reads as none. */
const SAME_MS = 30;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const ms = (v: number): string => (Number.isNaN(v) ? '-' : `${Math.round(v)}`);
const signed = (v: number): string => `${v >= 0 ? '+' : ''}${Math.round(v)}`;
const medP90 = (v: readonly number[], f: (n: number) => string = ms): string =>
    v.length ? `${f(median(v))} / ${f(quantile(v, 0.9))}` : '-';

/** The first line: which engine is faster per turn, by how much, on what. */
export function verdictLine(sessions: readonly TimedSession[]): string {
    const gpt = sessions.filter((s) => s.engine === GPT);
    const hybrid = sessions.filter((s) => s.engine === HYBRID);
    const count = (ss: readonly TimedSession[]) =>
        `${plural(ss.reduce((n, s) => n + s.turns.length, 0), 'turn')} in ${plural(ss.length, 'session')}`;
    if (sessions.length === 0) {
        return 'Nothing to compare yet: no session has timing. Sessions on aloud cloud speech recognition (or local Whisper) record it from this build on.';
    }
    if (gpt.length === 0 || hybrid.length === 0) {
        const missing = gpt.length === 0 ? 'GPT' : 'Hybrid';
        return `Nothing to compare yet: no timed ${missing} sessions (GPT ${count(gpt)}, Hybrid ${count(hybrid)}).`;
    }
    const d = matchedDifference(gpt, hybrid);
    if (!d) {
        return `Nothing to compare yet: no platform and turn length has ${MIN_PER_STRATUM} turns of each (GPT ${count(gpt)}, Hybrid ${count(hybrid)}).`;
    }
    const range = differenceRange(gpt, hybrid);
    const size = Math.abs(d.ms);
    const head =
        size < SAME_MS
            ? `Hybrid and GPT wait about the same per turn (Hybrid ${signed(d.ms)} ms)`
            : `Hybrid is ${Math.round(size)} ms ${d.ms > 0 ? 'slower' : 'faster'} than GPT per turn`;
    const spread = range ? `, 90% range ${signed(range[0])} to ${signed(range[1])} ms` : '';
    const early =
        d.turnsA < ENOUGH_TURNS || d.turnsB < ENOUGH_TURNS || gpt.length < ENOUGH_SESSIONS || hybrid.length < ENOUGH_SESSIONS
            ? 'Too early to call: '
            : '';
    return (
        `${early}${head} (median wait after the pause${spread}), over turns of similar length on the same platform: ` +
        `Hybrid ${count(hybrid)}, GPT ${count(gpt)}.`
    );
}

/** Columns padded to their widest cell: the first `names` to the left, the
 *  figures after them to the right. */
function table(head: readonly string[], rows: ReadonlyArray<readonly string[]>, names: number): string {
    const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
    const line = (cells: readonly string[]) =>
        cells.map((c, i) => (i < names ? c.padEnd(width[i]!) : c.padStart(width[i]!))).join('  ').trimEnd();
    return [line(head), ...rows.map(line)].map((l) => `  ${l}`).join('\n');
}

const shortModel = (model: string): string => model.replace(/^moondream\//, '');

/** The final request of a turn that sent one (SttTurnTiming.passes). */
const finalPass = (t: SttTurnTiming): SttPassTiming | null =>
    t.prepMs !== undefined ? (t.passes.at(-1) ?? null) : null;

/** A request's upload and the service's answer, where the platform told us. */
const split = (p: SttPassTiming): { up: number; service: number } | null =>
    p.upMs === undefined ? null : { up: p.upMs, service: p.ms - p.upMs };

/** The turn's end to the reply's first words, by model and Quicker responses. */
function replyTable(sessions: readonly TimedSession[]): string[] {
    const groups = new Map<string, { sessions: number; turns: ReplyTurnTiming[] }>();
    for (const { replies: r } of sessions) {
        if (!r) continue;
        const key = `${r.provider}|${r.model}|${r.quick ? 'on' : 'off'}`;
        const g = groups.get(key) ?? groups.set(key, { sessions: 0, turns: [] }).get(key)!;
        g.sessions++;
        g.turns.push(...r.turns);
    }
    if (groups.size === 0) return [];
    const rows = [...groups].sort(([x], [y]) => x.localeCompare(y)).map(([key, { sessions: n, turns }]) => {
        const waits = turns.map((t) => t.waitMs).filter((w) => w !== null);
        const quick = key.endsWith('|on');
        const share = (count: number): string => (quick ? `${Math.round((100 * count) / turns.length)}%` : '-');
        return [
            ...key.split('|'),
            `${n}`,
            `${turns.length}`,
            medP90(waits),
            share(turns.filter((t) => t.aheadMs !== undefined).length),
            quick ? (turns.reduce((sum, t) => sum + (t.dropped ?? 0), 0) / turns.length).toFixed(2) : '-',
        ];
    });
    return [
        '',
        'Replies: from the transcript in hand to the first words heard, with Quicker responses on and off',
        table(['source', 'model', 'quicker', 'sessions', 'replies', 'wait', 'asked early', 'dropped per reply'], rows, 3),
        '',
    ];
}

export function formatReport(
    sessions: readonly TimedSession[],
    read: { sources: readonly string[]; sessionsSeen: number }
): string {
    const out: string[] = [verdictLine(sessions), ''];
    const readLine = `Read ${plural(read.sessionsSeen, 'session')}, ${sessions.length} with timing, from: ${read.sources.join(', ') || 'nothing'}.`;
    if (sessions.length === 0) return [...out, readLine].join('\n');
    out.push(
        'Wait: from the moment the pause would have ended the turn to the transcript in hand,',
        'including any time the turn was held for a speculative pass. Medians / p90, in ms.',
        ''
    );

    const groups = new Map<string, TimedSession[]>();
    for (const s of [...sessions].sort((x, y) => x.engine.localeCompare(y.engine) || x.platform.localeCompare(y.platform))) {
        const key = `${engineLabel(s.engine)}|${s.platform}`;
        (groups.get(key) ?? groups.set(key, []).get(key)!).push(s);
    }
    const turnsOf = (ss: readonly TimedSession[]) => ss.flatMap((s) => s.turns);

    out.push('Turns');
    out.push(
        table(
            ['engine', 'platform', 'sessions', 'turns', 'wait', 'final sent', 'held', 'hold', 'pause (setting)'],
            [...groups].map(([key, ss]) => {
                const [engine, platform] = key.split('|') as [string, string];
                const turns = turnsOf(ss);
                const held = turns.filter((t) => t.holdMs > 0);
                const sent = turns.filter((t) => t.prepMs !== undefined).length;
                return [
                    engine,
                    platform,
                    `${ss.length}`,
                    `${turns.length}`,
                    medP90(turns.map(turnWait)),
                    `${Math.round((100 * sent) / turns.length)}%`,
                    `${held.length}`,
                    medP90(held.map((t) => t.holdMs)),
                    medP90(turns.map((t) => t.pauseMs - t.holdMs)),
                ];
            }),
            2
        ),
        ''
    );

    out.push('The final request, stage by stage (turns that sent one)');
    out.push(
        table(
            ['engine', 'platform', 'turns', 'to send', 'upload', 'service', 'handoff', 'wait'],
            [...groups].map(([key, ss]) => {
                const [engine, platform] = key.split('|') as [string, string];
                const sent = turnsOf(ss).filter((t) => finalPass(t));
                const splits = sent.map((t) => split(finalPass(t)!)).filter((x) => x !== null);
                const upload = medP90(splits.map((x) => x.up));
                return [
                    engine,
                    platform,
                    `${sent.length}`,
                    medP90(sent.map((t) => t.prepMs!)),
                    splits.length < sent.length && splits.length > 0 ? `${upload} (${splits.length})` : upload,
                    medP90(splits.map((x) => x.service)),
                    medP90(sent.map((t) => t.handoffMs ?? 0)),
                    medP90(sent.map(turnWait)),
                ];
            }),
            2
        ),
        '  to send: the turn judged over to the request leaving (encoding, the sign-in token; before 2027, up to 200 ms of polling too).',
        '  upload: the request leaving to its last byte handed to the network; service: from there to the',
        '  reply read, the transcription model included. No split where the platform reports no upload end,',
        '  or the request went more than once.',
        ''
    );

    out.push('Wait by turn length (speech), per platform');
    const byPlatform = new Map<string, TimedSession[]>();
    for (const s of sessions) (byPlatform.get(s.platform) ?? byPlatform.set(s.platform, []).get(s.platform)!).push(s);
    const lengthRows: string[][] = [];
    for (const [platform, ss] of [...byPlatform].sort(([x], [y]) => x.localeCompare(y))) {
        for (const [band] of SPEECH_BANDS) {
            const waits = (engine: string) =>
                turnsOf(ss.filter((s) => s.engine === engine))
                    .filter((t) => speechBand(t.speechMs) === band)
                    .map(turnWait);
            const g = waits(GPT);
            const h = waits(HYBRID);
            if (g.length === 0 && h.length === 0) continue;
            lengthRows.push([
                platform,
                band,
                `${g.length}`,
                medP90(g),
                `${h.length}`,
                medP90(h),
                g.length && h.length ? signed(median(h) - median(g)) : '-',
            ]);
        }
    }
    out.push(
        table(['platform', 'speech', 'GPT turns', 'GPT wait', 'Hybrid turns', 'Hybrid wait', 'Hybrid - GPT'], lengthRows, 2),
        ''
    );

    out.push('Requests by audio sent and the model that answered (speculative and final; all platforms)');
    const passes = sessions.flatMap((s) => s.turns.flatMap((t) => t.passes.map((p) => ({ engine: s.engine, p }))));
    const reqRows: string[][] = [];
    for (const [band] of AUDIO_BANDS) {
        const inBand = passes.filter(({ p }) => audioBand(p.sec) === band);
        const keys = [...new Set(inBand.map(({ engine, p }) => `${engineLabel(engine)}|${p.model}`))].sort();
        for (const key of keys) {
            const [engine, model] = key.split('|') as [string, string];
            const ps = inBand.filter(({ engine: e, p }) => engineLabel(e) === engine && p.model === model).map(({ p }) => p);
            const splits = ps.map(split).filter((x) => x !== null);
            reqRows.push([
                band,
                engine,
                shortModel(model),
                `${ps.length}`,
                medP90(
                    ps.map((p) => p.sec),
                    (v) => v.toFixed(1)
                ),
                medP90(ps.map((p) => p.ms)),
                medP90(splits.map((x) => x.up)),
                medP90(splits.map((x) => x.service)),
            ]);
        }
    }
    out.push(table(['audio', 'engine', 'model', 'requests', 'audio s', 'total', 'upload', 'service'], reqRows, 3), '');

    const routed = new Map<string, number>();
    for (const { engine, p } of passes) {
        if (!p.route) continue;
        const key = `${engineLabel(engine)} ${shortModel(p.model)} ${p.route}`;
        routed.set(key, (routed.get(key) ?? 0) + 1);
    }
    out.push(
        routed.size === 0
            ? 'Routed or resent requests: none.'
            : `Routed or resent requests (in the figures above): ${[...routed].map(([k, n]) => `${k} ${n}`).join(', ')}.`
    );
    out.push(...replyTable(sessions));
    if (sessions.some((s) => s.platform.endsWith('(dev build)'))) {
        out.push('A dev build reaches whichever aloud cloud Vite proxies to (local Hono unless ALOUD_CLOUD_URL says otherwise).');
    }
    out.push('', readLine);
    return out.join('\n');
}
