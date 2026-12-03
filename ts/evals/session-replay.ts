/**
 * Real sessions, replayed and judged. Each moment of a saved session (a
 * facilitator reply the model wrote: session-replay-core.ts says which) goes
 * again to the models named, with the session's frozen system prompt and its
 * log up to that point, as the app sent it. The reply that was really spoken
 * rides along everywhere as one more entry, `actual`. Two uses: would another
 * model have said what this one said, and does the blind judge (judge.ts,
 * rubric.md) recognise a reply known to have worked.
 *
 *   scripts/evals/replay-session.sh <session.json | session id> [more...] --models sonnet-5.5,opus-5.5
 *       [--runs N] [--from i --to j | --at i,j,k] [--no-events] [--concurrency N] [--out dir] [--resume] [--dry-run]
 *   scripts/evals/replay-session.sh <same> --judge [--judge-model spec]... [--every N] [--history N] [--models a,b]
 *   scripts/evals/replay-session.sh <same> --session-judge [--judge-model spec]...
 *   scripts/evals/replay-session.sh <same> --help-judge [--judge-model spec]... [--every N] [--models a,b]
 *
 * scripts/evals/replay-session.sh is `npm run evals:replay -- <args>` in ts/.
 *
 * A session id is looked up in the desktop app's sessions folder; a path may
 * be the session file or a folder holding session.json. --from, --to and --at
 * take exchange indices, the "#" of a moment in summary.md. --every N judges
 * one selected moment in N. The judge reads the whole session before the
 * turn; --history N cuts that to the last N spoken lines, and the panel says
 * how many were left out. --help-judge asks the Help question of each reply
 * (session-replay-help.ts), always over the whole session: only upward, in a
 * call of its own, never inside the strict judge's prompt.
 *
 * Writes <out>/<session id>/ (default ts/evals/out/moments/, gitignored):
 * moments.json (every moment, and each reply with its raw text, spoken text,
 * signals, latency and usage), judge-<judge>.json (a JudgeFile, one verdict
 * per moment and run), help-<judge>.json (a HelpFile, one answer per moment
 * and run), session-judge-<judge>.json, and summary.md, rewritten after every
 * step. Reads annotations.json there when one has been written by hand
 * (session-replay-core.ts parseAnnotations). A rerun merges; --resume skips a
 * reply, verdict or Help answer already made from the same request.
 *
 * Real sessions are private: none of this is read into results/ or the
 * report (records.ts readSweeps), and nothing leaves the machine but the
 * calls to the models. Claude runs on the subscription (soak/providers.ts
 * scriptClaude); other agents share it, hence a concurrency of 3.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { LLMProvider } from '../src/llm/index.js';
import { loadServerEnv } from '../soak/env.js';
import { judgeSessionRun } from '../soak/judge.js';
import { buildProviderFromSpec, checkSubscriptionIsolation, claudeVia } from '../soak/providers.js';
import { callCostUsd } from './cost.js';
import type { DimensionId } from './dimensions.js';
import { DEFAULT_JUDGE, judgePanel, readJudgeFile, viaOfSpec } from './judge-call.js';
import { buildPanel, familyOfModelId, isCurrentVerdict, judgeInstructions, panelPrompt } from './judge-core.js';
import { buildProvider, call, pool, usageOf, viaFor } from './model-call.js';
import { ROSTER, type EvalModel } from './models.js';
import { promptHash } from './prompt.js';
import { JUDGE_KIND, SESSION_REPLAY_FILE, baseModelId, type JudgeFile, type JudgeVerdictRecord } from './records.js';
import { loadRubric, type Rubric } from './rubric.js';
import {
    ACTUAL,
    DEFAULT_HISTORY,
    SESSION_JUDGE_KIND,
    SESSION_REPLAY_KIND,
    actualTrial,
    asSoakResult,
    dimsFor,
    findMoments,
    heardBefore,
    mergeReplies,
    momentFixture,
    momentKey,
    parseAnnotations,
    parseReply,
    parseReplayFile,
    parseSavedSession,
    replyKey,
    replyTrial,
    requestOptions,
    selectMoments,
    sessionModelId,
    spokenBy,
    turnLine,
    wireMessages,
    type Annotation,
    type LeftOut,
    type Moment,
    type MomentReply,
    type ReplayFile,
    type SavedSession,
    type Selection,
    type SessionJudgeFile,
} from './session-replay-core.js';
import {
    HELP_KIND,
    askHelp,
    helpInstructions,
    helpKey,
    helpPanelPrompt,
    helpRequestHash,
    helpRubric,
    isCurrentHelp,
    mergeHelpPanels,
    parseHelpFile,
    type HelpFile,
    type HelpInstructions,
    type HelpPanelRecord,
} from './session-replay-help.js';
import { renderSummary } from './session-replay-summary.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = join(HERE, 'out', 'moments');
const DESKTOP_SESSIONS = join(homedir(), 'Library/Application Support/app.aloud.meditation/sessions');
const VALUE_FLAGS = new Set(['--models', '--runs', '--from', '--to', '--at', '--concurrency', '--out', '--judge-model', '--every', '--history']);

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function wholeNumber(flag: string, raw: string | undefined, fallback: number, min: number): number {
    const n = Number(raw ?? fallback);
    if (!Number.isInteger(n) || n < min) fail(`${flag} takes a whole number of at least ${min}.`);
    return n;
}

function parseArgs(argv: string[]) {
    const all = (flag: string): string[] =>
        argv.flatMap((a, i) => (a === flag && argv[i + 1] !== undefined ? [argv[i + 1] as string] : []));
    const get = (flag: string): string | undefined => all(flag)[0];
    const sessions = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.has(argv[i - 1] ?? ''));
    const unknownFlags = argv.filter(
        (a) => a.startsWith('--') && !VALUE_FLAGS.has(a) && !['--resume', '--dry-run', '--judge', '--session-judge', '--help-judge', '--no-events'].includes(a)
    );
    if (unknownFlags.length) fail(`Unknown flag(s): ${unknownFlags.join(', ')}. evals/session-replay.ts lists every flag.`);
    if (sessions.length === 0) fail('Name a session: a session file, a folder holding session.json, or a session id from the desktop app.');
    const modelIds = get('--models')?.split(',').filter(Boolean) ?? [];
    const unknown = modelIds.filter((id) => !ROSTER.some((m) => m.id === id));
    if (unknown.length) fail(`Unknown model id(s): ${unknown.join(', ')}. The roster is in evals/models.ts.`);
    const at = get('--at')?.split(',').filter(Boolean).map(Number);
    if (at?.some((i) => !Number.isInteger(i) || i < 0)) fail('--at takes exchange indices, e.g. --at 12,14,16.');
    const from = get('--from');
    const to = get('--to');
    if (at && (from !== undefined || to !== undefined)) fail('Pick moments with --at, or with --from and --to, not both.');
    const selection: Selection = {
        ...(at && { at }),
        ...(from !== undefined && { from: wholeNumber('--from', from, 0, 0) }),
        ...(to !== undefined && { to: wholeNumber('--to', to, 0, 0) }),
        events: !argv.includes('--no-events'),
    };
    return {
        sessions,
        modelIds,
        models: ROSTER.filter((m) => modelIds.includes(m.id)),
        runs: wholeNumber('--runs', get('--runs'), 1, 1),
        selection,
        concurrency: wholeNumber('--concurrency', get('--concurrency'), 3, 1),
        out: resolve(get('--out') ?? DEFAULT_OUT),
        resume: argv.includes('--resume'),
        dryRun: argv.includes('--dry-run'),
        judge: argv.includes('--judge'),
        sessionJudge: argv.includes('--session-judge'),
        helpJudge: argv.includes('--help-judge'),
        judges: all('--judge-model').length ? all('--judge-model') : [DEFAULT_JUDGE],
        every: wholeNumber('--every', get('--every'), 1, 1),
        history: wholeNumber('--history', get('--history'), DEFAULT_HISTORY, 0),
    };
}

type Opts = ReturnType<typeof parseArgs>;

function git(args: string[]): string | null {
    try {
        return execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).trim();
    } catch {
        return null;
    }
}

function resolveSession(arg: string): string {
    if (existsSync(arg)) {
        if (!statSync(arg).isDirectory()) return resolve(arg);
        const inside = join(arg, 'session.json');
        if (existsSync(inside)) return resolve(inside);
        fail(`${arg} is a folder with no session.json in it.`);
    }
    const byId = join(DESKTOP_SESSIONS, `${arg}.json`);
    if (existsSync(byId)) return byId;
    fail(`No session at ${arg}, and none called ${arg} in ${DESKTOP_SESSIONS}.`);
}

const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');

function readJson(path: string): unknown {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return undefined;
    }
}

function readReplay(dir: string): ReplayFile | null {
    const path = join(dir, SESSION_REPLAY_FILE);
    return existsSync(path) ? parseReplayFile(readJson(path)) : null;
}

function writeJson(path: string, value: unknown): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

/** The replay file as it stands, its moments and source brought up to date. */
function replayFor(session: SavedSession, source: string, moments: Moment[], leftOut: LeftOut[], dir: string): ReplayFile {
    const have = readReplay(dir);
    const now = new Date().toISOString();
    return {
        kind: SESSION_REPLAY_KIND,
        version: 1,
        meta: {
            sessionId: session.sessionId,
            source,
            spokenBy: spokenBy(session),
            startedAt: have?.meta.startedAt ?? now,
            updatedAt: now,
            gitSha: git(['rev-parse', '--short=10', 'HEAD']),
            claudeVia: claudeVia(),
        },
        moments,
        leftOut,
        replies: have?.replies ?? [],
    };
}

function readAnnotations(dir: string, moments: readonly Moment[]): Map<number, Annotation> {
    const path = join(dir, 'annotations.json');
    if (!existsSync(path)) return new Map();
    let json: unknown;
    try {
        json = JSON.parse(readFileSync(path, 'utf8'));
    } catch (err) {
        fail(`${path} is not JSON: ${message(err)}`);
    }
    try {
        const { byIndex, warnings } = parseAnnotations(json, moments);
        for (const w of warnings) console.warn(w);
        console.log(`Annotations: ${byIndex.size} moments marked (${path})`);
        return byIndex;
    } catch (err) {
        fail(message(err));
    }
}

let isolationChecked = false;
/** Once, before the first call through the subscription. */
async function checkIsolation(anthropic: boolean): Promise<void> {
    if (isolationChecked || !anthropic || claudeVia() !== 'subscription') return;
    await checkSubscriptionIsolation();
    isolationChecked = true;
}

const usesClaude = (specs: readonly string[]) => specs.some((s) => /^(anthropic|claude_proxy)(:|$)/.test(s));

function describeLeftOut(leftOut: readonly LeftOut[]): string {
    const groups = new Map<string, number[]>();
    for (const l of leftOut) groups.set(l.why, [...(groups.get(l.why) ?? []), l.index]);
    return [...groups].map(([why, ix]) => `${why} ${ix.map((i) => `#${i}`).join(' ')}`).join('; ');
}

// --- Replay ----------------------------------------------------------------------

async function replayOne(provider: LLMProvider, m: EvalModel, session: SavedSession, moment: Moment, run: number, hash: string): Promise<MomentReply> {
    const system = session.run.systemPrompt;
    const messages = wireMessages(session.exchanges, moment.index);
    const via = viaFor(m);
    const base = { moment: moment.index, model: m.id, run, at: new Date().toISOString(), providerModel: m.model, via, promptHash: hash };
    let lastError = '';
    // One more try on a thrown call: the CLI path hiccups when it is busy.
    for (let attempt = 0; attempt < 2; attempt++) {
        const started = performance.now();
        try {
            const { result, firstTextMs } = await call(provider, messages, { system, ...requestOptions(moment) }, started);
            const latencyMs = Math.round(performance.now() - started);
            const usage = usageOf(result);
            const costUsd = via === 'api' && usage ? callCostUsd(m.provider, m.model, usage) : null;
            return {
                ...base,
                latencyMs,
                ...(firstTextMs !== undefined && { firstTextMs }),
                raw: result.text,
                ...parseReply(moment, result.text, result.finishReason),
                finishReason: result.finishReason,
                ...(usage && { usage }),
                ...(costUsd !== null && { costUsd }),
            };
        } catch (err) {
            lastError = message(err);
        }
    }
    return { ...base, latencyMs: 0, raw: '', spoken: '', signals: [], error: lastError };
}

async function replay(session: SavedSession, source: string, moments: Moment[], leftOut: LeftOut[], selected: Moment[], dir: string, opts: Opts) {
    if (opts.models.length === 0) fail('Name the models to replay on: --models sonnet-5.5,opus-5.5 (roster ids, evals/models.ts).');
    const file = replayFor(session, source, moments, leftOut, dir);
    const system = session.run.systemPrompt;
    const hashOf = new Map(selected.map((m) => [m.index, promptHash(system, wireMessages(session.exchanges, m.index))]));
    const done = new Set(
        opts.resume ? file.replies.filter((r) => !r.error && r.promptHash === hashOf.get(r.moment)).map(replyKey) : []
    );
    const jobs = selected.flatMap((moment) =>
        opts.models.flatMap((m) => Array.from({ length: opts.runs }, (_, run) => ({ moment, m, run })))
    );
    const todo = jobs.filter((j) => !done.has(replyKey({ moment: j.moment.index, model: j.m.id, run: j.run })));
    const turns = moments.filter((m) => m.kind === 'turn').length;
    console.log(
        `${session.sessionId}, spoken by ${spokenBy(session)} (${source})\n` +
            `${moments.length} moments: ${turns} answering the meditator, ${moments.length - turns} answering an automatic event` +
            (leftOut.length ? `. Left out: ${describeLeftOut(leftOut)}` : '') +
            `\n${selected.length} selected x ${opts.models.length} models x ${opts.runs} runs = ${jobs.length} calls` +
            (jobs.length > todo.length ? `, ${jobs.length - todo.length} already done` : '') +
            ` -> ${dir}`
    );
    if (opts.models.some((m) => m.provider === 'anthropic')) {
        console.log(
            claudeVia() === 'api'
                ? 'Claude: API key'
                : 'Claude: your subscription (claude CLI); latencies include its startup. ALOUD_CLAUDE_VIA=api for the key.'
        );
    }
    if (opts.dryRun) {
        const first = selected[0];
        if (!first) return;
        const messages = wireMessages(session.exchanges, first.index);
        console.log(
            `\n--- first moment, #${first.index} (${first.kind === 'event' ? `${first.event} event` : 'turn'}): system prompt, ${system.length} characters ---\n${system}\n` +
                `--- messages, ${messages.length} ---\n${messages.map((m) => `[${m.role}] ${m.content}`).join('\n\n')}\n` +
                `--- options: ${JSON.stringify(requestOptions(first))} ---\n`
        );
        return;
    }
    if (todo.length === 0) return;
    await checkIsolation(opts.models.some((m) => m.provider === 'anthropic'));
    const providers = new Map<string, LLMProvider>();
    for (const m of opts.models) {
        try {
            providers.set(m.id, buildProvider(m));
        } catch (err) {
            console.log(`SKIP ${m.id}: ${message(err)}`);
        }
    }
    const path = join(dir, SESSION_REPLAY_FILE);
    writeJson(path, file);
    let finished = 0;
    const tasks = todo
        .filter((j) => providers.has(j.m.id))
        .map((j) => async () => {
            const reply = await replayOne(providers.get(j.m.id) as LLMProvider, j.m, session, j.moment, j.run, hashOf.get(j.moment.index) as string);
            file.replies = mergeReplies(file.replies, [reply]);
            file.meta.updatedAt = new Date().toISOString();
            writeJson(path, file);
            finished++;
            const what = reply.error
                ? `ERROR ${reply.error.slice(0, 160)}`
                : reply.spoken
                  ? `${reply.spoken.split(/\s+/).length} words${reply.signals.length ? ` [${reply.signals.join(' ')}]` : ''}`
                  : reply.pass
                    ? 'passed'
                    : 'nothing spoken';
            console.log(`${String(finished).padStart(4)}/${todo.length}  #${String(j.moment.index).padEnd(4)} ${j.m.id.padEnd(16)} run ${j.run}  ${(reply.latencyMs / 1000).toFixed(1)} s  ${what}`);
        });
    await pool(tasks, opts.concurrency);
    const spent = file.replies.filter((r) => todo.some((j) => j.moment.index === r.moment && j.m.id === r.model && j.run === r.run)).reduce((a, r) => a + (r.costUsd ?? 0), 0);
    console.log(`Measured API spend: $${spent.toFixed(4)} at list prices (the subscription and Ollama cost nothing here)`);
}

// --- Judge -----------------------------------------------------------------------

const panelKey = (v: { fixture: string; run?: number }) => `${v.fixture}#${v.run ?? 0}`;

/** An entry's model family: the session's own for `actual`, else its roster model's. */
function familyOfEntry(session: SavedSession, model: string): string {
    if (model === ACTUAL) return familyOfModelId(sessionModelId(session));
    return familyOfModelId(ROSTER.find((m) => m.id === baseModelId(model))?.model ?? model);
}

/** The moments --judge and --help-judge take: selected, replayed, one in --every. */
function judgedMoments(selected: readonly Moment[], replies: readonly MomentReply[], every: number): Moment[] {
    return selected.filter((m) => replies.some((r) => r.moment === m.index)).filter((_, i) => i % every === 0);
}

async function judge(session: SavedSession, selected: Moment[], dir: string, annotations: Map<number, Annotation>, opts: Opts, rubric: Rubric) {
    const file = readReplay(dir);
    if (!file || file.replies.length === 0) {
        fail(`Nothing to judge for ${session.sessionId}: no replies in ${dir}. Replay it first (the same command with --models, without --judge).`);
    }
    const sid = session.sessionId;
    const system = session.run.systemPrompt;
    const modelFilter = opts.modelIds.length ? new Set(opts.modelIds) : null;
    const picked = judgedMoments(selected, file.replies, opts.every);
    const familyOf = (model: string) => familyOfEntry(session, model);
    const startedAt = new Date().toISOString();
    const tasks: Array<() => Promise<void>> = [];
    for (const spec of opts.judges) {
        const provider = buildProviderFromSpec(spec);
        const judgeModel = provider.model;
        const via = viaOfSpec(spec);
        const path = join(dir, `judge-${safeName(judgeModel)}.json`);
        const existing = readJudgeFile(path);
        const verdicts = new Map((existing?.verdicts ?? []).map((v) => [panelKey(v), v]));
        const out: JudgeFile = {
            kind: JUDGE_KIND,
            version: 1,
            meta: {
                startedAt: existing?.meta.startedAt ?? startedAt,
                judgeModel,
                judgeVia: via,
                judgeSpec: spec,
                label: `session replay ${sid}`,
                rubricFileHash: rubric.fileHash,
                gitSha: git(['rev-parse', '--short=10', 'HEAD']),
            },
            verdicts: [],
        };
        const save = () => {
            out.verdicts = [...verdicts.values()].sort((a, b) => panelKey(a).localeCompare(panelKey(b), 'en', { numeric: true }));
            writeJson(path, out);
        };
        let queued = 0;
        let skipped = 0;
        for (const m of picked) {
            const fixtureId = momentKey(sid, m.index);
            const dims: DimensionId[] = dimsFor(m, annotations.get(m.index));
            const { fixture, earlierLeftOut } = momentFixture(session, m, dims, opts.history);
            const hash = promptHash(system, wireMessages(session.exchanges, m.index));
            const replies = file.replies.filter((r) => r.moment === m.index && (!modelFilter || modelFilter.has(r.model)));
            for (const run of [...new Set(replies.map((r) => r.run))].sort((a, b) => a - b)) {
                const trials = [...replies.filter((r) => r.run === run).map((r) => replyTrial(r, fixtureId)), actualTrial(m, fixtureId, run, hash)];
                const panel = buildPanel(fixture, run, trials, judgeModel);
                if (panel.replies.length < 2) continue;
                if (panel.replies.length > 26) fail(`#${m.index} has ${panel.replies.length} replies, more than the 26 letters: judge fewer --models at a time.`);
                const ins = judgeInstructions(rubric, fixture);
                const key = `${fixtureId}#${run}`;
                const have = verdicts.get(key);
                if (opts.resume && have && isCurrentVerdict(have, panel, ins.hash)) {
                    skipped++;
                    continue;
                }
                const sameFamily = panel.replies.filter((r) => familyOf(r.model) === familyOfModelId(judgeModel)).map((r) => r.model);
                const prompt = panelPrompt(panel, { earlierLeftOut });
                queued++;
                if (opts.dryRun) {
                    if (queued === 1) console.log(`\n--- ${judgeModel}: first panel (#${m.index}, run ${run}), system ---\n${ins.system}\n--- user ---\n${prompt}\n`);
                    continue;
                }
                tasks.push(async () => {
                    const record: JudgeVerdictRecord = await judgePanel(provider, spec, via, panel, ins, false, sameFamily, prompt);
                    verdicts.set(key, record);
                    save();
                    const rank = record.ranking ? record.ranking.indexOf(ACTUAL) + 1 : 0;
                    const status = record.error
                        ? `ERROR ${record.error.slice(0, 160)}`
                        : `actual ranked ${rank} of ${record.ranking?.length}, ${record.replies?.[ACTUAL]?.fails.length ?? 0} rule breaks on it` +
                          `${record.attempts && record.attempts > 1 ? ' (retried)' : ''}, ${((record.latencyMs ?? 0) / 1000).toFixed(1)} s`;
                    console.log(`${judgeModel.padEnd(20)} #${String(m.index).padEnd(4)} run ${run}  ${status}`);
                });
            }
        }
        console.log(`${judgeModel} (${via}): ${queued} panels to judge${skipped ? `, ${skipped} already current` : ''} -> ${path}`);
    }
    if (opts.dryRun || tasks.length === 0) return;
    await checkIsolation(usesClaude(opts.judges));
    await pool(tasks, opts.concurrency);
}

// --- Help ------------------------------------------------------------------------

async function helpJudge(session: SavedSession, selected: Moment[], dir: string, opts: Opts) {
    const file = readReplay(dir);
    if (!file || file.replies.length === 0) {
        fail(`Nothing to ask Help about for ${session.sessionId}: no replies in ${dir}. Replay it first (the same command with --models, without --help-judge).`);
    }
    const sid = session.sessionId;
    const system = session.run.systemPrompt;
    const modelFilter = opts.modelIds.length ? new Set(opts.modelIds) : null;
    const picked = judgedMoments(selected, file.replies, opts.every);
    let ins: HelpInstructions;
    try {
        ins = helpInstructions(helpRubric());
    } catch (err) {
        fail(message(err));
    }
    const startedAt = new Date().toISOString();
    const tasks: Array<() => Promise<void>> = [];
    for (const spec of opts.judges) {
        const provider = buildProviderFromSpec(spec);
        const judgeModel = provider.model;
        const via = viaOfSpec(spec);
        const path = join(dir, `help-${safeName(judgeModel)}.json`);
        const existing = parseHelpFile(readJson(path));
        let panels: HelpPanelRecord[] = existing?.panels ?? [];
        const have = new Map(panels.map((p) => [helpKey(p), p]));
        const out: HelpFile = {
            kind: HELP_KIND,
            version: 1,
            meta: {
                sessionId: sid,
                startedAt: existing?.meta.startedAt ?? startedAt,
                updatedAt: startedAt,
                judgeModel,
                judgeVia: via,
                judgeSpec: spec,
                gitSha: git(['rev-parse', '--short=10', 'HEAD']),
            },
            panels,
        };
        let queued = 0;
        let skipped = 0;
        for (const m of picked) {
            const { fixture } = momentFixture(session, m, []);
            const heard = heardBefore(session, m);
            const hash = promptHash(system, wireMessages(session.exchanges, m.index));
            const replies = file.replies.filter((r) => r.moment === m.index && (!modelFilter || modelFilter.has(r.model)));
            for (const run of [...new Set(replies.map((r) => r.run))].sort((a, b) => a - b)) {
                const trials = [...replies.filter((r) => r.run === run).map((r) => replyTrial(r, fixture.id)), actualTrial(m, fixture.id, run, hash)];
                const panel = buildPanel(fixture, run, trials, `help#${judgeModel}`);
                if (panel.replies.length < 2) continue;
                if (panel.replies.length > 26) fail(`#${m.index} has ${panel.replies.length} replies, more than the 26 letters: ask fewer --models at a time.`);
                const prompt = helpPanelPrompt(heard, turnLine(m), panel.replies);
                if (opts.resume && isCurrentHelp(have.get(helpKey({ moment: m.index, run })), helpRequestHash(ins, prompt))) {
                    skipped++;
                    continue;
                }
                const sameFamily = panel.replies.filter((r) => familyOfEntry(session, r.model) === familyOfModelId(judgeModel)).map((r) => r.model);
                queued++;
                if (opts.dryRun) {
                    if (queued === 1) console.log(`\n--- Help, ${judgeModel}: first panel (#${m.index}, run ${run}), system ---\n${ins.system}\n--- user ---\n${prompt}\n`);
                    continue;
                }
                tasks.push(async () => {
                    const record = await askHelp(provider, spec, via, panel, ins, prompt, m.index, sameFamily);
                    panels = mergeHelpPanels(panels, [record]);
                    out.panels = panels;
                    out.meta.updatedAt = new Date().toISOString();
                    writeJson(path, out);
                    const counts = Object.values(record.replies ?? {}).map((r) => r.help);
                    const status = record.error
                        ? `ERROR ${record.error.slice(0, 160)}`
                        : `real reply ${record.replies?.[ACTUAL]?.help ?? 'not in the panel'}; ` +
                          `${counts.filter((h) => h === 'yes').length} yes, ${counts.filter((h) => h === 'maybe').length} maybe of ${counts.length}` +
                          `${record.attempts > 1 ? ' (retried)' : ''}, ${(record.latencyMs / 1000).toFixed(1)} s`;
                    console.log(`Help ${judgeModel.padEnd(20)} #${String(m.index).padEnd(4)} run ${run}  ${status}`);
                });
            }
        }
        console.log(`Help, ${judgeModel} (${via}): ${queued} panels to ask${skipped ? `, ${skipped} already current` : ''} -> ${path}`);
    }
    if (opts.dryRun || tasks.length === 0) return;
    await checkIsolation(usesClaude(opts.judges));
    await pool(tasks, opts.concurrency);
}

// --- Whole-session judge ---------------------------------------------------------

async function sessionJudge(session: SavedSession, dir: string, opts: Opts) {
    const result = asSoakResult(session);
    for (const spec of opts.judges) {
        const provider = buildProviderFromSpec(spec);
        const path = join(dir, `session-judge-${safeName(provider.model)}.json`);
        console.log(`Whole-session judge ${provider.model}: ${result.transcript.length} lines over ${Math.round(result.fakeDurationSec / 60)} minutes -> ${path}`);
        if (opts.dryRun) continue;
        await checkIsolation(usesClaude([spec]));
        const base = { kind: SESSION_JUDGE_KIND, judgeModel: provider.model, judgeSpec: spec, at: new Date().toISOString() } as const;
        let record: SessionJudgeFile;
        try {
            const { verdict, usage, latencyMs } = await judgeSessionRun(provider, result);
            record = { ...base, latencyMs, usage, verdict };
            console.log(`  overall ${verdict.overall}/10, ${((latencyMs ?? 0) / 1000).toFixed(1)} s`);
        } catch (err) {
            record = { ...base, error: message(err) };
            console.log(`  ERROR ${message(err).slice(0, 160)}`);
        }
        writeJson(path, record);
    }
}

// --- Summary ---------------------------------------------------------------------

function writeSummary(dir: string, annotations: ReadonlyMap<number, Annotation>, rubric: Rubric): void {
    const replay = readReplay(dir);
    if (!replay) return;
    const files = readdirSync(dir);
    const judges = files
        .filter((f) => /^judge-.+\.json$/.test(f))
        .map((f) => readJudgeFile(join(dir, f)))
        .filter((f): f is JudgeFile => f !== null);
    const sessionJudges = files
        .filter((f) => /^session-judge-.+\.json$/.test(f))
        .map((f) => readJson(join(dir, f)))
        .filter((j): j is SessionJudgeFile => typeof j === 'object' && j !== null && (j as SessionJudgeFile).kind === SESSION_JUDGE_KIND);
    const helps = files
        .filter((f) => /^help-.+\.json$/.test(f))
        .map((f) => parseHelpFile(readJson(join(dir, f))))
        .filter((f): f is HelpFile => f !== null);
    const dimName = (id: string) => rubric.dimensions.get(id as DimensionId)?.name ?? id;
    const path = join(dir, 'summary.md');
    writeFileSync(path, renderSummary({ replay, judges, sessionJudges, helps, annotations, dimName }));
    console.log(`Summary -> ${path}`);
}

async function main() {
    loadServerEnv();
    const opts = parseArgs(process.argv.slice(2));
    const rubric = loadRubric();
    for (const arg of opts.sessions) {
        const source = resolveSession(arg);
        let session: SavedSession;
        let moments: Moment[];
        let leftOut: LeftOut[];
        let selected: Moment[];
        try {
            session = parseSavedSession(JSON.parse(readFileSync(source, 'utf8')), source);
            ({ moments, leftOut } = findMoments(session));
            selected = selectMoments(moments, leftOut, opts.selection);
        } catch (err) {
            fail(message(err));
        }
        if (selected.length === 0) fail(`${session.sessionId}: no moment in the range chosen.`);
        const dir = join(opts.out, session.sessionId);
        const annotations = readAnnotations(dir, moments);
        if (!opts.judge && !opts.sessionJudge && !opts.helpJudge) await replay(session, source, moments, leftOut, selected, dir, opts);
        if (opts.judge) await judge(session, selected, dir, annotations, opts, rubric);
        if (opts.helpJudge) await helpJudge(session, selected, dir, opts);
        if (opts.sessionJudge) {
            if (!opts.dryRun && !readReplay(dir)) writeJson(join(dir, SESSION_REPLAY_FILE), replayFor(session, source, moments, leftOut, dir));
            await sessionJudge(session, dir, opts);
        }
        if (!opts.dryRun) writeSummary(dir, annotations, rubric);
    }
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
