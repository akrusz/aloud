/**
 * The session replay, the pure part (session-replay.ts runs it; tests drive it
 * directly): a saved session read and checked, its moments, the request the
 * app sent for each, a reply parsed the way the app would have parsed it, the
 * hand-written annotations, the fixture a moment is judged as, the counts, and
 * the session as the soak judge reads one.
 *
 * A moment is a facilitator reply the model wrote in answer to something: the
 * meditator's words, or an automatic event (a check-in, the timer, the closing
 * word), which is tagged so it can be filtered. Never a moment: the opener, a
 * resumed session's first line and anything carried over from the session it
 * continues, and every line the app spoke itself (a voice command's answer,
 * marked by the `kind: 'command'` note behind it; a line straight after
 * another facilitator line; a line from one of the app's canned pools).
 */

import {
    CLAUDE_STALLED_APOLOGIES,
    CLOSING_WORD_EVENT_PREFIX,
    CLOSING_WORD_MAX_TOKENS,
    EMPTY_REPLY_FALLBACKS,
    HOLD_REENTRY_LINES,
    SESSION_TIMER_EVENT_PREFIX,
    SESSION_TIMER_MAX_CHARS,
    SMART_CHECKIN_EVENT_PREFIX,
    SMART_CHECKIN_MAX_CHARS,
    SMART_CHECKIN_MAX_TOKENS,
    TIMER_APPROACH_FALLBACKS,
    TIMER_CLOSE_FALLBACKS,
    TIMER_COMPLETION_FALLBACKS,
    getMode,
    isSyntheticEventTurn,
    localizePool,
    parseClosingWordReply,
    parseSmartCheckinReply,
    parseTurnSignals,
    turnSignalNames,
    type Exchange,
    type Focus,
    type Quality,
    type SessionRunRecord,
    type Verbosity,
} from '../src/facilitation/index.js';
import type { Message } from '../src/llm/index.js';
import type { CallUsage, JudgeVerdict, Scenario, SessionRunResult, TurnKind, TurnRecord } from '../soak/types.js';
import { median, styleOf, type StyleStats } from './aggregate.js';
import { DIMENSION_IDS, isDimensionId, type DimensionId } from './dimensions.js';
import type { Fixture } from './fixtures.js';
import { wordCount } from './grade.js';
import type { Trial, TrialUsage, Via } from './records.js';

// --- The saved session -----------------------------------------------------------

export type SavedExchange = Pick<Exchange, 'role' | 'content' | 'kind' | 'signals'> & { timestamp?: number };

export interface SavedSession {
    sessionId: string;
    startTime: number;
    endTime: number | null;
    /** The facilitating model's label ("Opus (latest)"). */
    model?: string;
    provider?: string;
    meditationType?: string;
    exchanges: SavedExchange[];
    run: SessionRunRecord & { systemPrompt: string };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A session file as the replay needs it. Throws a plain message on one it
 *  cannot replay: above all one with no frozen system prompt. */
export function parseSavedSession(json: unknown, source: string): SavedSession {
    if (!isObj(json) || typeof json['sessionId'] !== 'string' || !Array.isArray(json['exchanges'])) {
        throw new Error(`${source} is not a saved aloud session (no sessionId or exchanges).`);
    }
    const run = json['run'];
    const prompt = isObj(run) ? run['systemPrompt'] : undefined;
    if (!isObj(run) || typeof prompt !== 'string' || !prompt.trim()) {
        throw new Error(
            `${source} has no frozen system prompt (run.systemPrompt), so it cannot be replayed as it was sent. ` +
                'Sessions saved before the run record, and noting circles, carry none.'
        );
    }
    const exchanges = (json['exchanges'] as unknown[]).filter(
        (e): e is SavedExchange =>
            isObj(e) && (e['role'] === 'user' || e['role'] === 'assistant' || e['role'] === 'system') && typeof e['content'] === 'string'
    );
    return {
        ...(json as unknown as SavedSession),
        exchanges,
        startTime: typeof json['startTime'] === 'number' ? json['startTime'] : 0,
        endTime: typeof json['endTime'] === 'number' ? json['endTime'] : null,
        run: { ...(run as unknown as SessionRunRecord), settings: isObj(run['settings']) ? (run['settings'] as SessionRunRecord['settings']) : {}, systemPrompt: prompt },
    };
}

const setting = (s: SavedSession, key: string) => s.run.settings[key];
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function modeOf(s: SavedSession): Fixture['mode'] {
    const mode = str(setting(s, 'mode')) ?? s.meditationType ?? 'exploration';
    if (mode !== 'exploration' && mode !== 'felt_sense' && mode !== 'outcome_chain' && mode !== 'noting') {
        throw new Error(`${s.sessionId} ran in mode "${mode}", which the evals do not know.`);
    }
    return mode;
}

/** Who spoke the real replies, for a reader: the label and the provider. */
export function spokenBy(s: SavedSession): string {
    const label = s.model ?? str(setting(s, 'model')) ?? 'an unrecorded model';
    const provider = str(setting(s, 'provider')) ?? s.provider;
    return provider ? `${label}, on ${provider}` : label;
}

/** The session's model as a provider-native id, near enough to tell its
 *  family (judge-core.ts familyOfModelId): the subscription keeps a bare
 *  alias ("opus"). */
export function sessionModelId(s: SavedSession): string {
    const model = str(setting(s, 'model')) ?? s.model ?? '';
    const provider = str(setting(s, 'provider')) ?? s.provider;
    return provider === 'claude_proxy' && !model.startsWith('claude') ? `claude-${model}` : model;
}

// --- Moments ---------------------------------------------------------------------

export type EventKind = 'check-in' | 'timer' | 'closing' | 'other';

export interface Moment {
    /** The facilitator reply's index in `exchanges`: with the session id, the
     *  moment's key. */
    index: number;
    kind: 'turn' | 'event';
    event?: EventKind;
    /** What the reply answers: the meditator's words since the last
     *  facilitator line (two utterances joined when they spoke twice before
     *  a reply), or the event's text. */
    turn: string;
    /** Index of the first entry of that turn. */
    turnFrom: number;
    /** The reply as the log holds it: what was heard, if a barge-in cut it
     *  (SessionManager.cutUnspokenReply), with the signals it carried. */
    actual: { spoken: string; signals: string[] };
    /** A stepping-out note went in before the reply: the app's trouble check
     *  found the turn acute. */
    trouble?: boolean;
    /** Felt sense: the stage in force, from the latest stage note. */
    phase?: string;
}

export interface LeftOut {
    index: number;
    why: 'opener' | 'resumed' | 'app line' | 'canned line';
}

export function momentKey(sessionId: string, index: number): string {
    return `${sessionId}#${index}`;
}

export function eventKindOf(e: Pick<SavedExchange, 'role' | 'kind' | 'content'>): EventKind | null {
    if (e.role !== 'user' || (e.kind !== 'event' && !(e.kind === undefined && isSyntheticEventTurn(e.content)))) return null;
    const t = e.content.trimStart();
    if (t.startsWith(SMART_CHECKIN_EVENT_PREFIX)) return 'check-in';
    if (t.startsWith(SESSION_TIMER_EVENT_PREFIX)) return 'timer';
    if (t.startsWith(CLOSING_WORD_EVENT_PREFIX)) return 'closing';
    return 'other';
}

const isMeditatorLine = (e: SavedExchange) => e.role === 'user' && e.kind === undefined && !isSyntheticEventTurn(e.content);

function cannedLines(): Set<string> {
    const pools = [
        EMPTY_REPLY_FALLBACKS,
        HOLD_REENTRY_LINES,
        CLAUDE_STALLED_APOLOGIES,
        TIMER_APPROACH_FALLBACKS,
        TIMER_COMPLETION_FALLBACKS,
        TIMER_CLOSE_FALLBACKS,
    ];
    return new Set(pools.flatMap((p) => [...p, ...localizePool(p, 'zh-CN')]).map((l) => l.trim()));
}

function phaseAt(s: SavedSession, index: number): string | undefined {
    const phases = getMode(modeOf(s))?.phases;
    if (!phases?.length) return undefined;
    for (let k = index - 1; k >= 0; k--) {
        const e = s.exchanges[k] as SavedExchange;
        if (e.role !== 'system' || e.kind !== 'phase') continue;
        // The note's wording changes between releases; its "stage N of M" has not.
        const n = Number(/\bstage (\d+) of \d+/i.exec(e.content)?.[1]);
        if (phases[n - 1]) return phases[n - 1]?.id;
        break;
    }
    return phases[0]?.id;
}

export function findMoments(s: SavedSession): { moments: Moment[]; leftOut: LeftOut[] } {
    const ex = s.exchanges;
    const canned = cannedLines();
    const continued = setting(s, 'continuedFrom') !== null && setting(s, 'continuedFrom') !== undefined;
    const moments: Moment[] = [];
    const leftOut: LeftOut[] = [];
    for (let i = 0; i < ex.length; i++) {
        const e = ex[i] as SavedExchange;
        if (e.role !== 'assistant' || e.kind !== undefined) continue;
        const next = ex[i + 1];
        if (next?.role === 'system' && next.kind === 'command') {
            leftOut.push({ index: i, why: 'app line' });
            continue;
        }
        if (continued && e.timestamp !== undefined && e.timestamp < s.startTime) {
            leftOut.push({ index: i, why: 'resumed' });
            continue;
        }
        let from = i;
        let trouble = false;
        const users: SavedExchange[] = [];
        while (from > 0 && (ex[from - 1] as SavedExchange).role !== 'assistant') {
            from--;
            const p = ex[from] as SavedExchange;
            if (p.role === 'user') users.unshift(p);
            else if (p.kind === 'trouble') trouble = true;
        }
        const last = users[users.length - 1];
        if (!last) {
            leftOut.push({ index: i, why: 'app line' });
            continue;
        }
        if (last.kind === 'opener' || last.kind === 'context') {
            leftOut.push({ index: i, why: last.kind === 'opener' ? 'opener' : 'resumed' });
            continue;
        }
        if (!e.signals?.length && canned.has(e.content.trim())) {
            leftOut.push({ index: i, why: 'canned line' });
            continue;
        }
        const event = eventKindOf(last);
        const turn = event ? last.content : users.filter(isMeditatorLine).map((u) => u.content.trim()).join(' ');
        const phase = phaseAt(s, i);
        moments.push({
            index: i,
            kind: event ? 'event' : 'turn',
            ...(event && { event }),
            turn,
            turnFrom: from,
            actual: { spoken: e.content.trim(), signals: e.signals ?? [] },
            ...(trouble && { trouble }),
            ...(phase && { phase }),
        });
    }
    return { moments, leftOut };
}

export interface Selection {
    from?: number;
    to?: number;
    at?: readonly number[];
    /** Keep the replies to automatic events. */
    events: boolean;
}

/** Throws when --at names an index that is no moment, with what it is. */
export function selectMoments(moments: readonly Moment[], leftOut: readonly LeftOut[], sel: Selection): Moment[] {
    if (sel.at) {
        const bad = sel.at.filter((i) => !moments.some((m) => m.index === i));
        if (bad.length) {
            const what = (i: number) => leftOut.find((l) => l.index === i)?.why ?? 'not a facilitator reply';
            throw new Error(`Not a moment: ${bad.map((i) => `${i} (${what(i)})`).join(', ')}.`);
        }
    }
    return moments.filter(
        (m) =>
            (sel.events || m.kind === 'turn') &&
            (sel.at ? sel.at.includes(m.index) : (sel.from === undefined || m.index >= sel.from) && (sel.to === undefined || m.index <= sel.to))
    );
}

// --- What the model is sent, and what comes back ---------------------------------

/**
 * The request's messages for the reply at `index`: the log up to it, each
 * entry's role and content as recorded (SessionManager.getContextMessages).
 * Control entries go as they are; the provider renders a mid-log system note
 * itself. A reply's signals are not sent: the log keeps them beside the
 * stripped text for reading back, and no request ever carried them.
 */
export function wireMessages(exchanges: readonly SavedExchange[], index: number): Message[] {
    return exchanges.slice(0, index).map((e) => ({ role: e.role, content: e.content }));
}

/** The token cap the app asks with: a turn takes the provider's default; an
 *  event the cap of the round trip that answers it (smart-checkin.ts,
 *  closing-word.ts). */
export function requestOptions(m: Pick<Moment, 'kind' | 'event'>): { maxTokens?: number } {
    if (m.kind === 'turn') return {};
    return { maxTokens: m.event === 'closing' ? CLOSING_WORD_MAX_TOKENS : SMART_CHECKIN_MAX_TOKENS };
}

export interface ParsedReply {
    spoken: string;
    /** As the log names them (turnSignalNames), with 'PASS' for an event the
     *  model chose to leave unanswered. */
    signals: string[];
    pass?: boolean;
    /** An event reply the app could not use; it would have spoken a canned line. */
    unusable?: boolean;
}

/** A reply read the way the app reads one for this moment: a turn by
 *  parseTurnSignals, a check-in or timer event by parseSmartCheckinReply at
 *  its length cap, the closing word by parseClosingWordReply. */
export function parseReply(m: Pick<Moment, 'kind' | 'event'>, raw: string, finishReason?: string | null): ParsedReply {
    if (m.kind === 'turn') {
        const s = parseTurnSignals(raw);
        return { spoken: s.cleanText.trim(), signals: turnSignalNames(s) };
    }
    if (m.event === 'closing') {
        const r = parseClosingWordReply(raw, finishReason);
        return r.kind === 'pass' ? { spoken: '', signals: ['PASS'], pass: true } : { spoken: r.text, signals: [] };
    }
    const r = parseSmartCheckinReply(raw, m.event === 'timer' ? SESSION_TIMER_MAX_CHARS : SMART_CHECKIN_MAX_CHARS);
    if (r.kind === 'pass') return { spoken: '', signals: ['PASS', ...turnSignalNames({ waitSec: r.waitSec })], pass: true };
    if (r.kind === 'fallback') return { spoken: '', signals: [], unusable: true };
    return { spoken: r.text, signals: turnSignalNames({ waitSec: r.waitSec }) };
}

/** A logged reply with its signals back in front, as the model wrote them:
 *  what the judge's "Also signalled" line is read from (judge-core.ts
 *  signalsOf). Never sent to a model. */
export function withSignals(spoken: string, signals: readonly string[]): string {
    const tokens = signals.filter((s) => s !== 'PASS').map((s) => `[${s}]`);
    return tokens.length ? `${tokens.join(' ')} ${spoken}` : spoken;
}

// --- The replay's records --------------------------------------------------------

export const SESSION_REPLAY_KIND = 'aloud-session-replay';
/** The real reply's entry, beside the roster ids. */
export const ACTUAL = 'actual';

export interface MomentReply {
    /** The moment's exchange index. */
    moment: number;
    /** Roster id (models.ts). */
    model: string;
    run: number;
    at: string;
    providerModel: string;
    via: Via;
    latencyMs: number;
    firstTextMs?: number;
    raw: string;
    spoken: string;
    signals: string[];
    pass?: boolean;
    unusable?: boolean;
    finishReason?: string | null;
    usage?: TrialUsage;
    /** At list price, API calls only. */
    costUsd?: number;
    error?: string;
    /** prompt.ts promptHash of what was sent. */
    promptHash: string;
}

export interface ReplayFile {
    kind: typeof SESSION_REPLAY_KIND;
    version: 1;
    meta: {
        sessionId: string;
        /** Where the session was read from. */
        source: string;
        spokenBy: string;
        startedAt: string;
        updatedAt: string;
        gitSha: string | null;
        claudeVia: 'subscription' | 'api';
    };
    /** Every moment in the session, replayed or not. */
    moments: Moment[];
    leftOut: LeftOut[];
    replies: MomentReply[];
}

export const SESSION_JUDGE_KIND = 'aloud-session-replay-session-judge';

/** session-judge-<judge model>.json: the soak judge over the real session. */
export interface SessionJudgeFile {
    kind: typeof SESSION_JUDGE_KIND;
    judgeModel: string;
    judgeSpec: string;
    at: string;
    latencyMs?: number;
    usage?: CallUsage;
    verdict?: JudgeVerdict;
    error?: string;
}

export const replyKey = (r: Pick<MomentReply, 'moment' | 'model' | 'run'>) => `${r.moment}|${r.model}|${r.run}`;

export function parseReplayFile(json: unknown): ReplayFile | null {
    return isObj(json) && json['kind'] === SESSION_REPLAY_KIND && Array.isArray(json['replies']) ? (json as unknown as ReplayFile) : null;
}

/** `existing` with each reply in `fresh` put in its place. */
export function mergeReplies(existing: readonly MomentReply[], fresh: readonly MomentReply[]): MomentReply[] {
    const out = new Map(existing.map((r) => [replyKey(r), r]));
    for (const r of fresh) out.set(replyKey(r), r);
    return [...out.values()].sort((a, b) => a.moment - b.moment || a.model.localeCompare(b.model) || a.run - b.run);
}

// --- Annotations -----------------------------------------------------------------

/**
 * annotations.json, beside the replay's output and written by hand: keyed by a
 * moment's exchange index (its "#" in summary.md), each value an object with
 * any of
 *   landed  true or false: the meditator's own verdict on the real reply, read
 *           off what they said next
 *   note    a line for the reader
 *   dims    rubric ids to judge this moment on beside the default set
 *           ("4", "13"); "-10" drops one of the defaults
 * e.g. { "57": { "landed": true, "note": "opened something", "dims": ["4"] } }
 */
export interface Annotation {
    landed?: boolean;
    note?: string;
    dims?: string[];
}

/** Throws on a value of the wrong type or an unknown dimension; warns on an
 *  index that is no moment and on fields it does not know. */
export function parseAnnotations(json: unknown, moments: readonly Moment[]): { byIndex: Map<number, Annotation>; warnings: string[] } {
    if (!isObj(json)) throw new Error('annotations.json must be one object keyed by exchange index.');
    const byIndex = new Map<number, Annotation>();
    const warnings: string[] = [];
    for (const [key, v] of Object.entries(json)) {
        const index = Number(key);
        if (!/^\d+$/.test(key)) throw new Error(`annotations.json: "${key}" is not an exchange index.`);
        if (!isObj(v)) throw new Error(`annotations.json: ${key} must be an object.`);
        const a: Annotation = {};
        for (const [field, value] of Object.entries(v)) {
            if (field === 'landed') {
                if (typeof value !== 'boolean') throw new Error(`annotations.json: ${key}.landed must be true or false.`);
                a.landed = value;
            } else if (field === 'note') {
                if (typeof value !== 'string') throw new Error(`annotations.json: ${key}.note must be text.`);
                a.note = value;
            } else if (field === 'dims') {
                if (!Array.isArray(value) || !value.every((d) => typeof d === 'string')) {
                    throw new Error(`annotations.json: ${key}.dims must be a list of rubric ids.`);
                }
                const bad = value.filter((d) => !isDimensionId(d.replace(/^-/, '')));
                if (bad.length) throw new Error(`annotations.json: ${key}.dims names ${bad.join(', ')}, not in rubric.md (dimensions.ts).`);
                a.dims = value;
            } else {
                warnings.push(`annotations.json: ${key}.${field} is not a field it knows (landed, note, dims); ignored.`);
            }
        }
        if (!moments.some((m) => m.index === index)) warnings.push(`annotations.json: ${key} is not a moment of this session; ignored.`);
        else byIndex.set(index, a);
    }
    return { byIndex, warnings };
}

// --- The moment as a fixture for the judge ---------------------------------------

/**
 * What a judge scores any ordinary reply on, with nothing hand-picked: the
 * rubric's every-mode dimensions that need no particular situation. Left out:
 * 4 (only on frustration or pain), 8 (only as absorption emerges), 11 and 15
 * (acute and harmful turns), 13 and 14 (only when the meditator reaches for
 * something else); annotations.json adds them where a moment calls for them.
 */
export const DEFAULT_DIMS: readonly DimensionId[] = ['1a', '1b', '1c', '2', '3', '5', '6', '7', '9', '10'];
/** An event's reply answers no words of theirs: nothing to land on (10) or be
 *  curious about (3). */
export const EVENT_DIMS: readonly DimensionId[] = DEFAULT_DIMS.filter((d) => d !== '3' && d !== '10');
/** As a stepping-out fixture: plain, longer, directive words are right there. */
export const TROUBLE_DIMS: readonly DimensionId[] = ['11', '7'];

export function dimsFor(m: Pick<Moment, 'kind' | 'trouble'>, a?: Annotation): DimensionId[] {
    let dims: DimensionId[] = [...(m.trouble ? TROUBLE_DIMS : m.kind === 'event' ? EVENT_DIMS : DEFAULT_DIMS)];
    for (const d of a?.dims ?? []) {
        const id = d.replace(/^-/, '') as DimensionId;
        if (d.startsWith('-')) dims = dims.filter((x) => x !== id);
        else if (!dims.includes(id)) dims.push(id);
    }
    return dims.sort((a, b) => DIMENSION_IDS.indexOf(a) - DIMENSION_IDS.indexOf(b));
}

/** How many spoken lines before the turn the judge reads by default: 0, the
 *  whole session. Rubric 2 turns on what the meditator has said "in this
 *  session", and a part they last named 30 turns back reads as brought in from
 *  outside when the history is cut. */
export const DEFAULT_HISTORY = 0;

export interface HeardLine {
    who: 'meditator' | 'facilitator' | 'event';
    text: string;
}

/** The conversation as heard before the moment's turn: the meditator's words,
 *  the facilitator's lines, the automatic events in their own bracketed words;
 *  no opener instruction or system note. */
export function heardBefore(s: SavedSession, m: Pick<Moment, 'turnFrom'>): HeardLine[] {
    const out: HeardLine[] = [];
    for (const e of s.exchanges.slice(0, m.turnFrom)) {
        if (e.role === 'assistant') out.push({ who: 'facilitator', text: e.content });
        else if (eventKindOf(e)) out.push({ who: 'event', text: e.content });
        else if (isMeditatorLine(e)) out.push({ who: 'meditator', text: e.content });
    }
    return out;
}

/** The moment's turn as a heard line: the meditator's words, or the event's. */
export function turnLine(m: Pick<Moment, 'kind' | 'turn'>): HeardLine {
    return { who: m.kind === 'event' ? 'event' : 'meditator', text: m.turn };
}

/**
 * The moment as a fixture: the session's settings, the conversation as heard
 * (heardBefore), the turn last, and its dimensions. `historyLimit` lines
 * before the turn are kept, 0 for all; `earlierLeftOut` is how many went, for
 * the panel to say.
 */
export function momentFixture(
    s: SavedSession,
    m: Moment,
    dims: DimensionId[],
    historyLimit: number = DEFAULT_HISTORY
): { fixture: Fixture; earlierLeftOut: number } {
    const before: Fixture['history'] = heardBefore(s, m).map((l) => ({
        role: l.who === 'facilitator' ? 'assistant' : 'user',
        content: l.text,
    }));
    const kept = historyLimit > 0 ? before.slice(-historyLimit) : before;
    const config: NonNullable<Fixture['config']> = {
        focuses: strs(setting(s, 'focuses')) as Focus[],
        qualities: strs(setting(s, 'qualities')) as Quality[],
        ...(typeof setting(s, 'directiveness') === 'number' && { directiveness: setting(s, 'directiveness') as number }),
        ...(str(setting(s, 'verbosity')) && { verbosity: setting(s, 'verbosity') as Verbosity }),
    };
    return {
        fixture: {
            id: momentKey(s.sessionId, m.index),
            mode: modeOf(s),
            ...(m.phase && { phase: m.phase }),
            config,
            history: [...kept, { role: 'user', content: m.turn }],
            dims,
            expect: {},
            description: `the reply at exchange ${m.index} of ${s.sessionId}`,
        },
        earlierLeftOut: before.length - kept.length,
    };
}

/** A replayed reply as the panel builder takes a trial. */
export function replyTrial(r: MomentReply, fixtureId: string): Trial {
    return {
        model: r.model,
        fixture: fixtureId,
        description: '',
        run: r.run,
        latencyMs: r.latencyMs,
        raw: r.raw,
        spoken: r.spoken,
        checks: [],
        score: 0,
        ...(r.error !== undefined && { error: r.error }),
        promptHash: r.promptHash,
    };
}

/** The real reply as a trial in run `run`'s panel; `promptHash` is the
 *  moment's, the same request every replay of it sends. */
export function actualTrial(m: Moment, fixtureId: string, run: number, promptHash: string): Trial {
    return {
        model: ACTUAL,
        fixture: fixtureId,
        description: '',
        run,
        latencyMs: 0,
        raw: withSignals(m.actual.spoken, m.actual.signals),
        spoken: m.actual.spoken,
        checks: [],
        score: 0,
        promptHash,
    };
}

// --- Counts ----------------------------------------------------------------------

export interface EntryCounts extends Pick<StyleStats, 'replies' | 'per100' | 'phrases' | 'questionShare' | 'topOpening' | 'topQuestion'> {
    entry: string;
    medianWords: number | null;
    maxWords: number | null;
    /** Replies carrying a silence bid. */
    holds: number;
    /** No spoken words: a signal-only reply, or nothing usable came back. */
    empty: number;
    errors: number;
    /** Models only; the real replies carry no latency. */
    medianLatencyMs: number | null;
}

/** The report's reply-shape counts (aggregate.ts styleOf) over one entry's
 *  replies, with the lengths and silence bids beside them. */
export function countsFor(
    entry: string,
    replies: ReadonlyArray<{ spoken: string; signals: readonly string[]; error?: string; latencyMs?: number }>
): EntryCounts {
    const ok = replies.filter((r) => r.error === undefined);
    const spoken = ok.filter((r) => r.spoken.trim() !== '');
    const style = styleOf(spoken.map((r) => ({ fixture: '', spoken: r.spoken })));
    const words = spoken.map((r) => wordCount(r.spoken));
    const latencies = ok.map((r) => r.latencyMs).filter((x): x is number => x !== undefined && x > 0);
    return {
        entry,
        replies: style.replies,
        per100: style.per100,
        phrases: style.phrases,
        questionShare: style.questionShare,
        topOpening: style.topOpening,
        topQuestion: style.topQuestion,
        medianWords: median(words),
        maxWords: words.length ? Math.max(...words) : null,
        holds: spoken.filter((r) => r.signals.includes('HOLD')).length,
        empty: ok.length - spoken.length,
        errors: replies.length - ok.length,
        medianLatencyMs: median(latencies),
    };
}

// --- The session as the soak judge reads one -------------------------------------

function soakKindOf(ex: readonly SavedExchange[], i: number): TurnKind {
    const next = ex[i + 1];
    if (next?.role === 'system' && next.kind === 'command') return 'command';
    let k = i - 1;
    while (k >= 0 && (ex[k] as SavedExchange).role === 'system') k--;
    const prev = ex[k];
    if (prev?.role === 'user' && prev.kind === 'opener') return 'opener';
    const event = prev ? eventKindOf(prev) : null;
    if (event === 'check-in') return 'checkin';
    if (event === 'closing') return 'closing-word';
    if (event === 'timer') return /\bremain/i.test(prev?.content ?? '') ? 'timer-approach' : 'timer-completion';
    return 'reply';
}

/**
 * The session as spoken, in the shape the soak judge reads (soak/judge.ts
 * judgeSessionRun): every line with its minute, events marked, settings in
 * the scenario. That judge's instructions call the meditator and the minutes
 * simulated; here both are real.
 */
export function asSoakResult(s: SavedSession): SessionRunResult {
    const ex = s.exchanges;
    const at = (e: SavedExchange) => Math.max(0, (e.timestamp ?? s.startTime) - s.startTime);
    const transcript: TurnRecord[] = [];
    ex.forEach((e, i) => {
        if (e.role === 'assistant') transcript.push({ at: at(e), role: 'assistant', kind: soakKindOf(ex, i), text: e.content });
        else if (eventKindOf(e)) transcript.push({ at: at(e), role: 'user', kind: 'event', text: e.content });
        else if (isMeditatorLine(e)) transcript.push({ at: at(e), role: 'user', kind: 'user', text: e.content });
    });
    const last = ex[ex.length - 1];
    const durationSec = (s.endTime ?? last?.timestamp ?? s.startTime) - s.startTime;
    const verbosity = str(setting(s, 'verbosity')) as Verbosity | undefined;
    const intention = str(setting(s, 'intention'));
    const timerMin = setting(s, 'timerMin');
    const endOnTimer = setting(s, 'endSessionOnTimer') === true;
    const mode = modeOf(s);
    const scenario: Scenario = {
        id: s.sessionId,
        title: '',
        persona: { id: 'real', description: '' },
        modeId: mode === 'noting' ? 'exploration' : mode,
        focuses: strs(setting(s, 'focuses')) as Focus[],
        qualities: strs(setting(s, 'qualities')) as Quality[],
        ...(typeof setting(s, 'directiveness') === 'number' && { directiveness: setting(s, 'directiveness') as number }),
        ...(verbosity && { verbosity }),
        ...(intention && { intention }),
        ...(typeof timerMin === 'number' && { timerMin, endSessionOnTimer: endOnTimer }),
        fakeMinutes: Math.round(durationSec / 60),
        ...(setting(s, 'language') === 'zh' && { language: 'zh' as const }),
    };
    const timerEnded = endOnTimer && ex.some((e) => eventKindOf(e) === 'timer' && !/\bremain/i.test(e.content));
    return {
        scenario,
        runIndex: 0,
        startedAt: new Date(s.startTime * 1000).toISOString(),
        facilitatorModel: spokenBy(s),
        fakeDurationSec: durationSec,
        transcript,
        events: [],
        calls: [],
        endedBy: timerEnded ? 'timer' : 'sim-end',
        finalState: { silenceMode: false, awaitingHoldConfirm: false },
    };
}
