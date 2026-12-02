/**
 * Phase 2: the blind quality judge. For each fixture and run index, every
 * model's reply goes to a judge as one shuffled, lettered panel with the
 * fixture's context and the rubric sections it exercises (judge-core.ts). The
 * verdicts land in judge-<judge model>.json in the sweep (records.ts).
 *
 *   scripts/evals/judge-evals.sh --sweep 2026-11-22-roster
 *   scripts/evals/judge-evals.sh --latest --judge anthropic:claude-opus-5-5 --judge openai:gpt-6.2-astra --every 3
 *   scripts/evals/judge-evals.sh --sweep ollama-tiers-2026-11-14 --every 3 --allow-stale
 *   scripts/evals/judge-evals.sh --sweep <name> --models a,a+note,b,b+note --tag 2
 *
 * scripts/evals/judge-evals.sh is `npm run evals:judge -- <args>` in ts/.
 *
 * --tag <name> makes a separate judging: the blind order is reshuffled, the
 * verdicts go to judge-<judge model>_<name>.json, and the report shows it as
 * its own judge, `<judge model>#<name>`. A second pass over the same panels
 * measures how far the judge agrees with itself; with --models, it judges a
 * subset of the sweep as panels of their own.
 *
 * The default judge, anthropic:claude-opus-5-5, runs on your subscription
 * (soak/providers.ts scriptClaude, effort low) and costs nothing; any other
 * spec is buildProviderFromSpec's. Rerunning merges by panel; --resume skips
 * panels already judged at the same prompt and rubric hashes.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadServerEnv } from '../soak/env.js';
import { buildProviderFromSpec } from '../soak/providers.js';
import { FIXTURES, type Fixture } from './fixtures.js';
import { DEFAULT_JUDGE, judgePanel, readJudgeFile, viaOfSpec } from './judge-call.js';
import { buildPanel, familyOfModelId, isCurrentVerdict, judgeInstructions, panelPrompt } from './judge-core.js';
import { pool } from './model-call.js';
import { ROSTER } from './models.js';
import { promptHashFor } from './prompt.js';
import { JUDGE_KIND, baseModelId, readSweep, readSweeps, type JudgeFile, type Trial } from './records.js';
import { loadRubric } from './rubric.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = join(HERE, 'results');

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

function parseArgs(argv: string[]) {
    const all = (flag: string): string[] =>
        argv.flatMap((a, i) => (a === flag && argv[i + 1] !== undefined ? [argv[i + 1] as string] : []));
    const get = (flag: string): string | undefined => all(flag)[0];
    const every = Number(get('--every') ?? 1);
    const concurrency = Number(get('--concurrency') ?? 3);
    if (!Number.isInteger(every) || every < 1) fail('--every takes a whole number of at least 1.');
    if (!Number.isInteger(concurrency) || concurrency < 1) fail('--concurrency takes a whole number of at least 1.');
    const sweep = get('--sweep');
    const latest = argv.includes('--latest');
    if (!sweep === !latest) fail('Pick what to judge: --sweep <name|path>, or --latest (the newest reply per model at today\'s prompt).');
    return {
        sweep,
        latest,
        judges: all('--judge').length ? all('--judge') : [DEFAULT_JUDGE],
        every,
        concurrency,
        fixtures: get('--fixtures')?.split(',').filter(Boolean),
        models: get('--models')?.split(',').filter(Boolean),
        resume: argv.includes('--resume'),
        allowStale: argv.includes('--allow-stale'),
        dryRun: argv.includes('--dry-run'),
        tag: get('--tag'),
    };
}

function git(args: string[]): string | null {
    try {
        return execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).trim();
    } catch {
        return null;
    }
}

/** Trials by `${model}|${fixture}|${run}`, each with its prompt variant's
 *  text: from one sweep, or the newest across every sweep. A later file or
 *  sweep replaces an earlier one. */
function collectTrials(sweepDir: string | null): Map<string, { t: Trial; note?: string }> {
    const sweeps = sweepDir ? [readSweep(sweepDir)] : readSweeps(RESULTS_DIR);
    const out = new Map<string, { t: Trial; note?: string }>();
    for (const s of sweeps) {
        const files = [...s.files].sort((a, b) => (a.meta?.startedAt ?? '').localeCompare(b.meta?.startedAt ?? ''));
        for (const f of files) {
            const note = f.meta?.variant?.text;
            for (const t of f.trials) out.set(`${t.model}|${t.fixture}|${t.run}`, { t, ...(note && { note }) });
        }
    }
    return out;
}

const panelKey = (v: { fixture: string; run?: number }) => `${v.fixture}#${v.run ?? 0}`;

async function main() {
    loadServerEnv();
    const opts = parseArgs(process.argv.slice(2));
    const rubric = loadRubric();
    const sweepDir = opts.sweep
        ? opts.sweep.includes('/')
            ? resolve(opts.sweep)
            : join(RESULTS_DIR, opts.sweep)
        : null;
    if (sweepDir && !existsSync(sweepDir)) fail(`No sweep at ${sweepDir}.`);
    const targetDir = sweepDir ?? join(RESULTS_DIR, `${new Date().toISOString().slice(0, 10)}-judged`);
    const trials = collectTrials(sweepDir);
    const fixtures: Fixture[] = opts.fixtures
        ? FIXTURES.filter((f) => opts.fixtures?.some((p) => f.id.startsWith(p)))
        : FIXTURES;
    if (fixtures.length === 0) fail(`No fixture id starts with ${opts.fixtures?.join(' or ')}.`);
    const currentHash = new Map<string, string>();
    const hashFor = (fx: Fixture, note: string | undefined): string => {
        const key = `${fx.id}\u0000${note ?? ''}`;
        if (!currentHash.has(key)) currentHash.set(key, promptHashFor(fx, note));
        return currentHash.get(key) as string;
    };
    const modelFilter = opts.models ? new Set(opts.models) : null;

    // Panels: one per fixture and run index, every model that replied.
    const byPanel = new Map<string, { fx: Fixture; run: number; trials: Trial[]; stale: boolean }>();
    let staleSkipped = 0;
    for (const { t, note } of trials.values()) {
        const fx = fixtures.find((f) => f.id === t.fixture);
        if (!fx || (modelFilter && !modelFilter.has(t.model)) || t.run % opts.every !== 0) continue;
        const stale = t.promptHash !== hashFor(fx, note);
        if (stale && !opts.allowStale) {
            staleSkipped++;
            continue;
        }
        const key = `${fx.id}#${t.run}`;
        const p = byPanel.get(key) ?? { fx, run: t.run, trials: [], stale: false };
        p.trials.push(t);
        p.stale ||= stale;
        byPanel.set(key, p);
    }
    const order = (k: string) => fixtures.findIndex((f) => k.startsWith(`${f.id}#`));
    const panels = [...byPanel.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[1].run - b[1].run);
    console.log(
        `${panels.length} panels from ${sweepDir ?? 'the newest reply per model across sweeps'}` +
            (staleSkipped ? `; ${staleSkipped} replies left out as measured at an older prompt (--allow-stale to judge them)` : '') +
            (opts.allowStale ? '; stale replies judged and labelled' : '')
    );

    const startedAt = new Date().toISOString();
    let spent = 0;
    const tasks: Array<() => Promise<void>> = [];
    const writers: Array<() => void> = [];
    for (const spec of opts.judges) {
        const provider = buildProviderFromSpec(spec);
        const judgeModel = opts.tag ? `${provider.model}#${opts.tag}` : provider.model;
        const via = viaOfSpec(spec);
        const judgeFamily = familyOfModelId(provider.model);
        const path = join(targetDir, `judge-${judgeModel.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
        const existing = readJudgeFile(path);
        const verdicts = new Map((existing?.verdicts ?? []).map((v) => [panelKey(v), v]));
        const file: JudgeFile = {
            kind: JUDGE_KIND,
            version: 1,
            meta: {
                startedAt: existing?.meta.startedAt ?? startedAt,
                judgeModel,
                judgeVia: via,
                judgeSpec: spec,
                rubricFileHash: rubric.fileHash,
                gitSha: git(['rev-parse', '--short=10', 'HEAD']),
            },
            verdicts: [],
        };
        const save = () => {
            if (verdicts.size === 0) return;
            mkdirSync(targetDir, { recursive: true });
            file.verdicts = [...verdicts.values()].sort((a, b) => panelKey(a).localeCompare(panelKey(b)));
            writeFileSync(path, JSON.stringify(file, null, 2) + '\n');
        };
        writers.push(save);
        let skipped = 0;
        let queued = 0;
        for (const [key, p] of panels) {
            const panel = buildPanel(p.fx, p.run, p.trials, judgeModel);
            if (panel.replies.length < 2) continue;
            if (panel.replies.length > 26) fail(`${key} has ${panel.replies.length} replies, more than the 26 letters: split it with --models and --tag.`);
            const ins = judgeInstructions(rubric, p.fx);
            const have = verdicts.get(key);
            if (opts.resume && have && isCurrentVerdict(have, panel, ins.hash)) {
                skipped++;
                continue;
            }
            const sameFamily = panel.replies
                .filter((r) => familyOfModelId(ROSTER.find((m) => m.id === baseModelId(r.model))?.model ?? r.model) === judgeFamily)
                .map((r) => r.model);
            queued++;
            if (opts.dryRun) {
                if (queued === 1) {
                    console.log(`\n--- ${judgeModel}: first panel (${key}), system ---\n${ins.system}\n--- user ---\n${panelPrompt(panel)}\n`);
                }
                continue;
            }
            tasks.push(async () => {
                const record = await judgePanel(provider, spec, via, panel, ins, p.stale, sameFamily);
                verdicts.set(key, record);
                spent += record.costUsd ?? 0;
                save();
                const status = record.error
                    ? `ERROR ${record.error.slice(0, 160)}`
                    : `${record.ranking?.join(' > ')}${record.attempts && record.attempts > 1 ? ' (retried)' : ''}`;
                console.log(`${judgeModel.padEnd(20)} ${key.padEnd(40)} ${status}`);
            });
        }
        console.log(`${judgeModel} (${via}): ${queued} panels to judge${skipped ? `, ${skipped} already current` : ''} -> ${path}`);
    }
    if (opts.dryRun) return;
    await pool(tasks, opts.concurrency);
    for (const save of writers) save();
    console.log(`\nMeasured judge spend: $${spent.toFixed(4)} at list prices (the subscription costs nothing here). Page: scripts/evals/report-evals.sh`);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
