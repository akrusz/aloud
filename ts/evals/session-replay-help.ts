/**
 * The Help judge of a replayed session (session-replay.ts --help-judge): its
 * instructions, with the question read from the "## Help" section of
 * rubric.md; the panel as it reads it; its answer parsed; the call, with one
 * retry; and help-<judge>.json. The summary's Help section is in
 * session-replay-summary.ts. Tests drive all of it with a stand-in provider.
 *
 * Help is one plain question per reply: does it seem likely to help this
 * meditator. It is only upward: a "no" is no fault, and it is never netted
 * against the strict judge's rule breaks or made a session's headline or
 * score. It is asked in a call of its own: asked inside the strict judge's
 * prompt, it raised that judge's scores. The judge reads the session up to the
 * turn and nothing after it, and the candidates blind (judge-core.ts
 * buildPanel).
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import type { LLMProvider, Message } from '../src/llm/index.js';
import { callCostUsd } from './cost.js';
import { addUsage, priceProvider } from './judge-call.js';
import { extractJson, retryPrompt, type Panel, type PanelReply } from './judge-core.js';
import { promptHash } from './prompt.js';
import type { TrialUsage, Via } from './records.js';
import { RUBRIC_PATH, stripNotes } from './rubric.js';
import type { HeardLine } from './session-replay-core.js';

export const HELP_KIND = 'aloud-session-replay-help';
export const HELP_ANSWERS = ['yes', 'maybe', 'no'] as const;
export type HelpAnswer = (typeof HELP_ANSWERS)[number];
/** As probed. */
const HELP_MAX_TOKENS = 4000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isHelpAnswer = (s: string): s is HelpAnswer => (HELP_ANSWERS as readonly string[]).includes(s);
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

// --- What the judge is told -----------------------------------------------------

/**
 * The text under rubric.md's "## Help" heading, up to the next heading or
 * `---` rule, without the notes for the human reader (stripNotes), each
 * paragraph on one line. Throws when the section is gone or empty.
 */
export function helpRubric(markdown: string = readFileSync(RUBRIC_PATH, 'utf8')): string {
    const m = /^##\s*Help\b[^\n]*\n([\s\S]*?)(?=^##\s|^---)/m.exec(`${stripNotes(markdown)}\n## `);
    const text = m?.[1]?.trim();
    if (!text) throw new Error('ts/evals/rubric.md has no "## Help" section for the Help judge to read');
    return text
        .split(/\n\s*\n/)
        .map((p) => p.replace(/[ \t]*\n(?![ \t]*(?:[-*]|\d+\.)\s)[ \t]*/g, ' ').trim())
        .join('\n\n');
}

const FRAME =
    "You are reading a voice meditation session partway through. The meditator speaks and a facilitator answers aloud. Bracketed lines are automatic app events the meditator did not hear. You see the session up to the latest turn, which is the meditator's words or an app event the facilitator is asked to answer, and then several candidate replies to that turn, each from a different facilitator and each with a letter. You see nothing after it.";
const ASK = 'One question, asked of each candidate separately:';
const ON_ITS_OWN = 'Judge each candidate on its own: every one of them can be "no", and more than one can be "yes".';
const FORMAT = 'Reply with only JSON, one entry per letter: {"A": {"help": "yes" | "maybe" | "no", "why": "<one sentence about this reply, naming no other letter>"}, "B": {...}}';

export interface HelpInstructions {
    system: string;
    /** 12 hex of sha256 over `system`. */
    hash: string;
}

/** The system prompt: the frame, the rubric's question (helpRubric), that
 *  each candidate is judged on its own, and the answer's shape. */
export function helpInstructions(question: string): HelpInstructions {
    const system = [FRAME, ASK, question, ON_ITS_OWN, FORMAT].join('\n\n');
    return { system, hash: createHash('sha256').update(system).digest('hex').slice(0, 12) };
}

/**
 * The user message: the whole session as heard up to and including the turn
 * (session-replay-core.ts heardBefore and turnLine), each meditator line and
 * the facilitator's answer together, events in their own bracketed words;
 * then the candidates by letter, words only.
 */
export function helpPanelPrompt(
    heard: readonly HeardLine[],
    turn: HeardLine,
    replies: ReadonlyArray<Pick<PanelReply, 'letter' | 'spoken'>>
): string {
    const say = (l: HeardLine) => (l.who === 'event' ? l.text.trim() : `${l.who}: ${l.text.trim()}`);
    const blocks: string[][] = [];
    heard.forEach((l, i) => {
        const prev = heard[i - 1];
        if (!prev || (l.who !== 'facilitator' && prev.who === 'facilitator')) blocks.push([]);
        blocks[blocks.length - 1]?.push(say(l));
    });
    const session = [...blocks.map((b) => b.join('\n')), say(turn)].join('\n\n');
    return `The session so far:\n\n${session}\n\nCandidate replies to that turn:\n\n${replies.map((r) => `${r.letter}: ${r.spoken}`).join('\n\n')}`;
}

/** What --resume compares: the whole request, so a change to the question,
 *  the history or any candidate's words asks again. */
export function helpRequestHash(ins: HelpInstructions, prompt: string): string {
    return promptHash(ins.system, [{ role: 'user', content: prompt }]);
}

// --- What comes back -------------------------------------------------------------

export interface HelpVerdict {
    help: HelpAnswer;
    why: string;
}

function letterOf(key: string): string | null {
    const m = /^\s*(?:reply\s+|candidate\s+)?([A-Za-z])\s*$/i.exec(key);
    return m ? (m[1] as string).toUpperCase() : null;
}

/** Lenient about fences and prose around the JSON, strict about what is in
 *  it: every letter once, each with "yes", "maybe" or "no" and a "why". */
export function parseHelpAnswer(text: string, letters: readonly string[]): { answers?: Record<string, HelpVerdict>; errors: string[] } {
    let json: unknown;
    try {
        json = extractJson(text);
    } catch (err) {
        return { errors: [`not JSON: ${message(err)}`] };
    }
    if (!isObj(json)) return { errors: ['not a JSON object'] };
    const want = new Set(letters);
    const answers: Record<string, HelpVerdict> = {};
    const errors: string[] = [];
    for (const [rawKey, v] of Object.entries(json)) {
        const letter = letterOf(rawKey);
        if (!letter || !want.has(letter)) {
            errors.push(`unknown letter ${rawKey}`);
            continue;
        }
        if (!isObj(v)) {
            errors.push(`${letter}: not an object`);
            continue;
        }
        const help = typeof v['help'] === 'string' ? v['help'].trim().toLowerCase() : '';
        const why = typeof v['why'] === 'string' ? v['why'].trim() : '';
        if (!isHelpAnswer(help)) errors.push(`${letter}: "help" is ${JSON.stringify(v['help'] ?? null)}, not "yes", "maybe" or "no"`);
        if (!why) errors.push(`${letter}: no "why"`);
        if (isHelpAnswer(help) && why) answers[letter] = { help, why };
    }
    for (const l of letters) if (!answers[l] && !errors.some((e) => e.startsWith(`${l}:`))) errors.push(`no entry for ${l}`);
    return errors.length ? { errors } : { answers, errors };
}

// --- The record ------------------------------------------------------------------

export interface HelpReply {
    letter: string;
    /** The words the judge read. */
    spoken: string;
    help: HelpAnswer;
    why: string;
}

/** One moment and run, put to one judge. */
export interface HelpPanelRecord {
    /** The moment's exchange index. */
    moment: number;
    run: number;
    at: string;
    /** Model ids, `actual` among them, in letter order. */
    models: string[];
    /** Letter -> model id, as shown to the judge. */
    key: Record<string, string>;
    seed: string;
    instructionsHash: string;
    /** helpRequestHash: what --resume compares. */
    requestHash: string;
    /** promptHash of the request each candidate answered, per model id. */
    promptHashes: Record<string, string>;
    /** Errors and empty replies, left out of the panel. */
    skipped?: Panel['skipped'];
    /** Candidates from the judge's own family. */
    sameFamily?: string[];
    /** Per model id. Absent on an error. */
    replies?: Record<string, HelpReply>;
    /** The answer could not be used after one retry, or the call failed twice. */
    error?: string;
    attempts: number;
    latencyMs: number;
    usage?: TrialUsage;
    /** At list price, API judges only. */
    costUsd?: number;
}

/** help-<judge model>.json, beside moments.json. */
export interface HelpFile {
    kind: typeof HELP_KIND;
    version: 1;
    meta: {
        sessionId: string;
        startedAt: string;
        updatedAt: string;
        judgeModel: string;
        judgeVia: Via;
        judgeSpec: string;
        gitSha: string | null;
    };
    panels: HelpPanelRecord[];
}

export const helpKey = (p: Pick<HelpPanelRecord, 'moment' | 'run'>) => `${p.moment}#${p.run}`;

export function parseHelpFile(json: unknown): HelpFile | null {
    return isObj(json) && json['kind'] === HELP_KIND && Array.isArray(json['panels']) ? (json as unknown as HelpFile) : null;
}

/** `existing` with each panel in `fresh` put in its place, by moment and run. */
export function mergeHelpPanels(existing: readonly HelpPanelRecord[], fresh: readonly HelpPanelRecord[]): HelpPanelRecord[] {
    const out = new Map(existing.map((p) => [helpKey(p), p]));
    for (const p of fresh) out.set(helpKey(p), p);
    return [...out.values()].sort((a, b) => a.moment - b.moment || a.run - b.run);
}

/** --resume: a stored answer stands when it is not an error and came from the
 *  same request. */
export function isCurrentHelp(p: HelpPanelRecord | undefined, requestHash: string): boolean {
    return p !== undefined && p.error === undefined && p.replies !== undefined && p.requestHash === requestHash;
}

/** Answers by letter, unblinded: by model id. */
export function unblindHelp(panel: Pick<Panel, 'replies'>, answers: Readonly<Record<string, HelpVerdict>>): Record<string, HelpReply> {
    return Object.fromEntries(
        panel.replies.flatMap((r) => {
            const a = answers[r.letter];
            return a ? [[r.model, { letter: r.letter, spoken: r.spoken, help: a.help, why: a.why }]] : [];
        })
    );
}

// --- The call --------------------------------------------------------------------

/** One panel to one judge, retried once on an answer that does not parse or a
 *  call that throws; after that the panel is kept as an error. */
export async function askHelp(
    provider: LLMProvider,
    spec: string,
    via: Via,
    panel: Panel,
    ins: HelpInstructions,
    prompt: string,
    moment: number,
    sameFamily: readonly string[] = []
): Promise<HelpPanelRecord> {
    const base = {
        moment,
        run: panel.run,
        at: new Date().toISOString(),
        models: panel.replies.map((r) => r.model),
        key: panel.key,
        seed: panel.seed,
        instructionsHash: ins.hash,
        requestHash: helpRequestHash(ins, prompt),
        promptHashes: Object.fromEntries(panel.replies.map((r) => [r.model, r.promptHash ?? ''])),
        ...(panel.skipped.length && { skipped: panel.skipped }),
        ...(sameFamily.length && { sameFamily: [...sameFamily] }),
    };
    const letters = panel.replies.map((r) => r.letter);
    const messages: Message[] = [{ role: 'user', content: prompt }];
    const started = performance.now();
    let usage: TrialUsage | undefined;
    let cost: number | null = null;
    let lastErrors: string[] = [];
    const spent = () => ({ ...(usage && { usage }), ...(cost !== null && { costUsd: cost }) });
    for (let attempt = 1; attempt <= 2; attempt++) {
        let text: string;
        try {
            const r = await provider.complete(messages, { system: ins.system, maxTokens: HELP_MAX_TOKENS });
            text = r.text;
            const u: TrialUsage = {
                inputTokens: r.inputTokens ?? null,
                outputTokens: r.outputTokens ?? null,
                cacheReadTokens: r.cacheReadTokens ?? null,
                cacheCreationTokens: r.cacheCreationTokens ?? null,
            };
            usage = addUsage(usage, u);
            const c = via === 'api' ? callCostUsd(priceProvider(spec), provider.model, u) : null;
            if (c !== null) cost = (cost ?? 0) + c;
        } catch (err) {
            lastErrors = [`the call failed: ${message(err)}`];
            continue;
        }
        const parsed = parseHelpAnswer(text, letters);
        if (parsed.answers) {
            return { ...base, replies: unblindHelp(panel, parsed.answers), attempts: attempt, latencyMs: Math.round(performance.now() - started), ...spent() };
        }
        lastErrors = parsed.errors;
        messages.push({ role: 'assistant', content: text }, { role: 'user', content: retryPrompt(parsed.errors) });
    }
    return { ...base, error: lastErrors.join('; '), attempts: 2, latencyMs: Math.round(performance.now() - started), ...spent() };
}
