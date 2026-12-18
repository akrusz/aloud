/**
 * Which prompts changed since the ledger was last stamped, for the release
 * (dev-docs/pre-release-checklist.md, Part E), and the stamp that records
 * what Alex verified. Nothing here runs in tests or CI.
 *
 *   scripts/prompts/check-prompts.sh
 *   scripts/prompts/stamp-prompts.sh [<id-part> ...]
 *   scripts/prompts/stamp-prompts.sh zh     (the parked 中文 pieces, ZH_PASS)
 *   scripts/stamp-prompts.sh                (no arguments: the menu, `stamp --choose`)
 *   npm --prefix ts run prompts:mark -- <id> draft
 *   npm --prefix ts run prompts:adopt -- <YYYY-MM-DD> [--heard]
 *   npm --prefix ts run prompts:status      (scripts/lib/prompt-ledger.sh, for release.sh)
 *
 * `check` is a report and always exits 0. The stamp is Alex's to run, in a
 * terminal; without one it writes nothing. A piece is verified only by his
 * own commit or by his Enter or y to its text shown there: the stamp walks
 * him through each piece that would be draft (session and support, or with
 * id parts, any whose id holds one), then writes the ledger at HEAD and
 * commits it; q ends the walk early and keeps the answers given. With
 * --choose it first offers a menu (those, the dev drafts by group, or typed
 * id parts) and comes back to it after each walk. `mark` only sends a piece
 * back to draft (parked, for a Chinese one). `status` is the check in a few
 * lines, and exits WAITING when prompts wait for him, STALE when the stamp
 * only has something to record. Parked pieces show only in the `zh` walk:
 * the check counts them in its totals and lists them nowhere, and `status`
 * and the menu leave them out.
 *
 * `adopt` gives the pieces the registry lists and the ledger does not an
 * entry each (`adoptedEntry`), from their history since the date given:
 * English text unchanged since then baseline, or verified with --heard when
 * Alex has said he heard it in the app; changed since, draft unless his own
 * commit changed it; 中文 parked. It touches no other entry and not the
 * stamp, and leaves the commit to whoever ran it. For prompts that were in
 * the app before the registry listed them, such as the canned lines.
 *
 * The scripts/ entries are `npm --prefix ts run prompts:check` and
 * `prompts:stamp -- <args>`.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

import { lastChangers, textsAt } from './history.js';
import {
    adopt,
    adoptedEntry,
    compare,
    devGroups,
    differingForAlex,
    hashText,
    IdError,
    isChinese,
    markDraft,
    resolveId,
    samePieces,
    stamp,
    STATUSES,
    toReview,
    ZH_PASS,
    type Entry,
    type Ledger,
    type Piece,
    type Reach,
    type Touch,
} from './ledger.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const LEDGER = fileURLToPath(new URL('../../prompt-ledger.json', import.meta.url));
const DIFF_MAX_LINES = 200;
/** `status`'s exit codes: session or support prompts wait for Alex; or none
 *  do and the stamp would only record (his own changes, dev prompts). */
const WAITING = 10;
const STALE = 11;
const REACHES: ReadonlyArray<[Reach, string]> = [
    ['session', 'what a meditator hears, or what is saved for them'],
    ['support', 'runs in production, never heard'],
    ['dev', 'evals, soak, scripts'],
];

const git = (...args: string[]): string => execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
/** What to type from the repo root: the scripts/ entry where there is one. */
const cmd = (name: 'check' | 'stamp' | 'mark' | 'adopt', args = ''): string =>
    name === 'mark' || name === 'adopt'
        ? `npm --prefix ts run prompts:${name}${args ? ` -- ${args}` : ''}`
        : `scripts/prompts/${name}-prompts.sh${args ? ` ${args}` : ''}`;
/** The top-level shortcut: the stamp's menu. */
const MENU = 'scripts/stamp-prompts.sh';
const USAGE = `Usage: ${cmd('check')} | ${MENU} | ${cmd('stamp', `[<id-part> ...] (${ZH_PASS}: the parked 中文 pieces)`)} | ${cmd('mark', '<id> draft')} | ${cmd('adopt', '<YYYY-MM-DD> [--heard]')}`;

/** The local date: toISOString's is UTC's, a day ahead on an evening stamp here. */
const today = (d = new Date()): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The registry, read once a process, and HEAD read just before it. Its
 *  modules cannot be imported afresh, so once a prompt file changes after
 *  that, only a new process reads it right (`settle`). */
let registry: { at: string; pieces: Promise<Array<Piece & { text: string }>> } | undefined;

function currentPieces(): Promise<Array<Piece & { text: string }>> {
    if (!registry) {
        const at = git('rev-parse', 'HEAD').trim();
        const pieces = import('./registry.js').then(async ({ promptPieces }) => (await promptPieces()).map((p) => ({ ...p, hash: hashText(p.text) })));
        registry = { at, pieces };
    }
    return registry.pieces;
}

function readLedger(): Ledger | null {
    return existsSync(LEDGER) ? (JSON.parse(readFileSync(LEDGER, 'utf8')) as Ledger) : null;
}

function writeLedger(ledger: Ledger): void {
    writeFileSync(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`);
}

/** alexOwn's answers in this process: the lookups take a while, and the menu
 *  and the walk it starts ask the same. */
const ownLookups = new Map<string, Promise<Record<string, string> | null>>();

/** id -> sha for each of `pieces` whose text Alex's own commit last changed,
 *  or null (with a line saying why) when that cannot be looked up. */
function alexOwn(since: string, pieces: readonly Piece[]): Promise<Record<string, string> | null> {
    const key = [since, ...pieces.map((p) => `${p.id} ${p.hash}`)].join('\n');
    if (!ownLookups.has(key)) ownLookups.set(key, lookUpOwn(since, pieces));
    return ownLookups.get(key)!;
}

async function lookUpOwn(since: string, pieces: readonly Piece[]): Promise<Record<string, string> | null> {
    if (!pieces.length) return {};
    try {
        const changers = await lastChangers(since, pieces);
        return Object.fromEntries([...changers].flatMap(([id, t]) => (t?.alexAlone ? [[id, t.sha]] : [])));
    } catch (err) {
        const why = (err as { stderr?: string }).stderr?.trim().split('\n')[0] || String(err);
        console.log(`Could not look up who last changed each piece (${why}), so none counts as Alex's own.`);
        return null;
    }
}

/** A word diff: most prompts here are one long line per paragraph. */
function printDiff(since: string, files: string[]): void {
    const range = `git diff --word-diff ${since.slice(0, 8)} -- ${files.join(' ')}`;
    let diff: string;
    try {
        diff = git('diff', '--word-diff', since, '--', ...files);
    } catch {
        console.log(`\nThe stamp's commit ${since.slice(0, 8)} is not in this clone, so there is no diff to show.`);
        return;
    }
    const lines = diff.split('\n').length;
    if (lines > DIFF_MAX_LINES) {
        console.log(`\nThe diff of those files since the stamp is ${lines} lines (code included); read it from the repo root with:\n  ${range}`);
        console.log(git('diff', '--stat', since, '--', ...files).trimEnd());
    } else {
        console.log(`\nWhat changed in those files since the stamp (${range}):\n\n${diff.trimEnd()}`);
    }
}

/** A word diff of two texts, from the first hunk on. */
function wordDiff(before: string, after: string): string {
    const dir = mkdtempSync(join(tmpdir(), 'prompt-ledger-diff-'));
    try {
        writeFileSync(join(dir, 'before'), `${before}\n`);
        writeFileSync(join(dir, 'after'), `${after}\n`);
        const mode = process.stdout.isTTY ? 'color' : 'plain';
        const res = spawnSync('git', ['diff', '--no-index', '--no-ext-diff', `--word-diff=${mode}`, 'before', 'after'], { cwd: dir, encoding: 'utf8' });
        const lines = res.stdout.split('\n');
        const hunk = lines.findIndex((l) => l.replace(/\x1b\[[0-9;]*m/g, '').startsWith('@@'));
        return lines.slice(Math.max(hunk, 0)).join('\n').trimEnd();
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

async function check(): Promise<void> {
    const ledger = readLedger();
    if (!ledger) {
        console.log(`There is no ledger yet (ts/prompt-ledger.json). ${cmd('stamp')} starts one.`);
        return;
    }
    const current = await currentPieces();
    const all = compare(ledger, current);
    console.log(`Prompt text compared with the ledger stamped at ${ledger.stampedAt.slice(0, 8)} on ${ledger.stampedOn} (uncommitted edits included).`);
    const alex = await alexOwn(ledger.stampedAt, [...all.changed, ...all.added]);
    const next = stamp(ledger, current, { sha: ledger.stampedAt, date: ledger.stampedOn }, [], alex ?? {});
    const shown = (p: { id: string }): boolean => next.pieces[p.id]?.status !== 'parked';
    const d = {
        changed: all.changed.filter(shown),
        added: all.added.filter(shown),
        removed: all.removed.filter((p) => p.status !== 'parked'),
    };
    const rows = [
        ...d.changed.map((p) => ({ what: 'changed', ...p })),
        ...d.added.map((p) => ({ what: 'new', ...p })),
        ...d.removed.map((p) => ({ what: 'removed', ...p })),
    ];
    if (!rows.length) console.log('No prompt has changed since.');
    for (const [reach, about] of REACHES) {
        const mine = rows.filter((r) => r.reach === reach);
        if (!mine.length) continue;
        console.log(`\n${reach} (${about}):`);
        for (const r of mine) {
            const own = alex?.[r.id];
            console.log(`  ${r.what.padEnd(8)}${r.id}   ${r.file}${own ? `   (Alex's commit ${own.slice(0, 8)})` : ''}`);
        }
    }
    const files = [...new Set([...d.changed, ...d.removed].map((p) => p.file))];
    if (files.length) printDiff(ledger.stampedAt, files);
    if (d.added.length) console.log(`\nNew pieces have no earlier text: read them in their files.`);

    const entries = Object.entries(next.pieces);
    const tally = (dev: boolean): string =>
        STATUSES.map((s) => `${entries.filter(([, e]) => e.status === s && (e.reach === 'dev') === dev).length} ${s}`).join(', ');
    console.log(`\nStamped now, the ledger would hold:\n  session and support: ${tally(false)}\n  dev: ${tally(true)}`);
    const waiting = toReview(next, ledger).length;
    const devDrafts = entries.filter(([, e]) => e.status === 'draft' && e.reach === 'dev').length;
    if (waiting) {
        console.log('Draft (written or changed by an agent, not yet verified by Alex):');
        for (const reach of ['session', 'support'] as const) {
            const drafts = entries.filter(([, e]) => e.status === 'draft' && e.reach === reach);
            if (drafts.length) console.log(`  ${reach}: ${drafts.map(([id, e]) => (e.note ? `${id} (${e.note})` : id)).join(', ')}`);
        }
    }
    if (waiting) {
        console.log(
            `\nNext: tell Alex that ${waiting} session and support ${waiting === 1 ? 'piece waits' : 'pieces wait'} for him. ` +
                `He runs this in a terminal, and it shows each one and asks:\n  ${cmd('stamp')}`
        );
    } else if (rows.length) {
        console.log(`\nNext: no session or support piece waits for Alex. He restamps the ledger in a terminal with:\n  ${cmd('stamp')}`);
    }
    if ((waiting || rows.length) && devDrafts) {
        console.log(`${devDrafts} dev ${devDrafts === 1 ? 'piece is' : 'pieces are'} draft; he reads those when he chooses, from the menu of:\n  ${MENU}`);
    }
}

/** The ledger a stamp would write now with nothing answered, and the pieces
 *  it would verify as Alex's own commits. */
async function wouldStamp(ledger: Ledger | null): Promise<{ next: Ledger; alex: Record<string, string> }> {
    const current = await currentPieces();
    if (!ledger) return { next: stamp(null, current, { sha: '', date: '' }), alex: {} };
    const d = compare(ledger, current);
    const alex = (await alexOwn(ledger.stampedAt, [...d.changed, ...d.added])) ?? {};
    return { next: stamp(ledger, current, { sha: ledger.stampedAt, date: ledger.stampedOn }, [], alex), alex };
}

/** The check in a few lines, for release.sh: what waits for Alex, by id. */
async function status(): Promise<void> {
    const ledger = readLedger();
    if (!ledger) {
        console.log('Prompt ledger: there is none yet.');
        return;
    }
    const { next, alex } = await wouldStamp(ledger);
    const review = toReview(next, ledger);
    const stamped = `stamped at ${ledger.stampedAt.slice(0, 8)} on ${ledger.stampedOn}`;
    const own = Object.keys(alex).length;
    const devDrafts = Object.values(next.pieces).filter((e) => e.status === 'draft' && e.reach === 'dev').length;
    const dev = devDrafts ? ` ${devDrafts} dev ${devDrafts === 1 ? 'draft' : 'drafts'}, read when you choose (${MENU}).` : '';
    if (review.length) {
        console.log(`Prompt ledger (${stamped}): ${review.length} session and support ${review.length === 1 ? 'prompt waits' : 'prompts wait'} for you.`);
        for (const r of review) console.log(`  ${(r.since === 'earlier' ? 'draft' : r.since).padEnd(9)}${r.id}`);
        if (own) console.log(`${own} of your own ${own === 1 ? 'change' : 'changes'} will be verified without asking.`);
    } else if (differingForAlex(ledger, next).length) {
        const why = own ? `${own} of your own ${own === 1 ? 'change' : 'changes'} to record` : 'only dev prompts changed';
        console.log(`Prompt ledger (${stamped}): nothing waits for you, and the stamp is out of date (${why}).`);
    } else {
        console.log(`Prompt ledger (${stamped}): nothing waits for you.${dev}`);
        return;
    }
    if (dev) console.log(dev.trim());
    process.exitCode = review.length ? WAITING : STALE;
}

/** Asks one question at a time: the answer trimmed and lowercased, or null
 *  once the input ends. A line typed while no question waits is dropped, so
 *  an early Enter never answers a piece not yet shown. */
function terminal() {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const ended = new Promise<null>((resolve) => rl.once('close', () => resolve(null)));
    const term = {
        /** What Ctrl-C says as it ends the process. */
        onStop: 'Stopped. Nothing was written.',
        ask: async (question: string): Promise<string | null> => {
            const answer = await Promise.race([rl.question(question).catch(() => null), ended]);
            return answer === null ? null : answer.trim().toLowerCase();
        },
        close: () => rl.close(),
    };
    // While readline holds the terminal, Ctrl-C arrives as a key and stops
    // nothing by itself, not even the lookups.
    rl.once('SIGINT', () => {
        rl.close();
        console.log(`\n${term.onStop}`);
        process.exit(130);
    });
    return term;
}
type Terminal = ReturnType<typeof terminal>;

async function stampCommand(args: readonly string[]): Promise<void> {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        console.log(`The stamp is Alex's to run, in a terminal: ${cmd('stamp')}. Nothing was written.`);
        process.exitCode = 1;
        return;
    }
    const choose = args.length === 1 && args[0] === '--choose';
    if (!choose && args.some((p) => p.startsWith('-'))) {
        console.log(USAGE);
        process.exitCode = 1;
        return;
    }
    const term = terminal();
    try {
        if (choose) await stampMenu(term);
        else if (await noSuchId(args)) process.exitCode = 1;
        else await stampWalk(args, [], term);
    } finally {
        term.close();
    }
}

/** Says which of `parts` no prompt id holds; true when there is one. */
async function noSuchId(parts: readonly string[]): Promise<boolean> {
    const pieces = await currentPieces();
    const unknown = parts.filter((p) => p.toLowerCase() !== ZH_PASS && !pieces.some((x) => x.id.toLowerCase().includes(p.toLowerCase())));
    if (unknown.length) console.log(`No prompt id contains ${unknown.map((u) => `"${u}"`).join(' or ')}. Every id is listed in ts/prompt-ledger.json.`);
    return unknown.length > 0;
}

/** Waits until the prompt files are committed and still hold the text this
 *  process read (`registry`). When they changed under it, this command runs
 *  again in a new process, which reads them as they are: 'again'. */
async function settle(term: Terminal): Promise<'ready' | 'stopped' | 'again'> {
    const files = [...new Set((await currentPieces()).map((p) => p.file))];
    let waited = false;
    for (let dirty: string; (dirty = git('status', '--porcelain', '--', ...files).trimEnd()); waited = true) {
        console.log(`\nCommit these first: the stamp records HEAD, and later diffs start from it.\n${dirty}`);
        const answer = await term.ask('Enter checks again, q stops: ');
        if (answer === null || answer === 'q') {
            console.log('Stopped. Nothing was written.');
            return 'stopped';
        }
    }
    if (!waited && !git('diff', '--name-only', registry!.at, 'HEAD', '--', ...files).trim()) return 'ready';
    term.close();
    process.exitCode = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit' }).status ?? 1;
    return 'again';
}

/** What scripts/stamp-prompts.sh opens on: the session and support prompts
 *  that wait, the dev drafts by group, or typed id parts, one walk at a time
 *  until Alex stops. */
async function stampMenu(term: Terminal): Promise<void> {
    if ((await settle(term)) !== 'ready') return;
    for (;;) {
        term.onStop = 'Stopped.';
        const ledger = readLedger();
        const { next } = await wouldStamp(ledger);
        const waiting = toReview(next, ledger).length;
        const changes = differingForAlex(ledger, next).length;
        const groups = devGroups(next);
        const enter = waiting
            ? `the ${waiting} session or support ${waiting === 1 ? 'prompt that waits' : 'prompts that wait'} for you`
            : changes
              ? `restamp: nothing waits for you, ${changes} ${changes === 1 ? 'change' : 'changes'} to record`
              : 'stop, nothing waits for you';
        const width = Math.max(0, ...groups.map((g) => g.group.length)) + 2;
        const digits = Math.max(0, ...groups.map((g) => String(g.drafts).length));
        const devDrafts = groups.reduce((sum, g) => sum + g.drafts, 0);
        const rows: Array<[string, string]> = [
            ['Enter', enter],
            ...groups.map(({ group, drafts }, i): [string, string] => [
                String(i + 1),
                `${group.padEnd(width)}${String(drafts).padStart(digits)}${i ? '' : drafts === 1 ? ' draft' : ' drafts'}`,
            ]),
            ...(groups.length > 1 ? [['a', `all ${devDrafts} dev drafts`] as [string, string]] : []),
            ['q', 'stop'],
        ];
        console.log(ledger ? `\nPrompt ledger, stamped at ${ledger.stampedAt.slice(0, 8)} on ${ledger.stampedOn}.\n` : '\nThere is no prompt ledger yet.\n');
        console.log(rows.map(([key, what]) => `  ${key.padEnd(7)}${what}`).join('\n'));
        console.log(`\nOr type part of an id. Several ${groups.length ? 'numbers or parts' : 'parts'} at once are fine.`);

        const answer = await term.ask('Which: ');
        if (answer === null || answer === 'q' || (answer === '' && !waiting && !changes)) return;
        const parts: string[] = [];
        const chosen: string[] = [];
        const amiss: string[] = [];
        for (const word of answer.split(/\s+/).filter(Boolean)) {
            const numbered = /^\d+$/.test(word) ? groups[Number(word) - 1] : undefined;
            if (word === 'a' && groups.length) chosen.push(...groups.map((g) => g.group));
            else if (numbered) chosen.push(numbered.group);
            else if (word === 'a' || /^\d+$/.test(word)) amiss.push(word);
            else parts.push(word);
        }
        if (amiss.length) console.log(`Nothing is listed as ${amiss.join(' or ')}.`);
        if ((await noSuchId(parts)) || amiss.length) continue;
        if ((await stampWalk(parts, chosen, term)) !== 'done') return;
    }
}

/** Walks Alex through the drafts `parts` and `groups` choose (`toReview`),
 *  or the parked pieces for ZH_PASS, then writes the ledger at HEAD and
 *  commits it. */
async function stampWalk(parts: readonly string[], groups: readonly string[], term: Terminal): Promise<'done' | 'stopped' | 'again'> {
    term.onStop = 'Stopped. Nothing was written.';
    const ready = await settle(term);
    if (ready !== 'ready') return ready;
    const { ask } = term;
    const pieces = await currentPieces();

    const prev = readLedger();
    const at = { sha: git('rev-parse', 'HEAD').trim(), date: today() };
    const d = prev ? compare(prev, pieces) : null;
    const alex = prev && d ? ((await alexOwn(prev.stampedAt, [...d.changed, ...d.added])) ?? {}) : {};
    const review = toReview(stamp(prev, pieces, at, [], alex), prev, parts, groups);
    const froms = [...new Set(review.flatMap((r) => (r.entry.changedFrom ? [r.entry.changedFrom] : [])))];
    const before = new Map(froms.map((sha) => [sha, textsAt(sha).catch(() => undefined)]));
    const textOf = new Map(pieces.map((p) => [p.id, p.text]));
    const zh = review.some((r) => r.entry.status === 'parked');

    const yes: string[] = [];
    let left = 0;
    walk: for (const [i, r] of review.entries()) {
        const text = textOf.get(r.id) ?? '';
        const from = r.entry.changedFrom;
        const was = from ? (await before.get(from))?.[r.id] : undefined;
        const since = r.since === 'new' ? 'new' : from ? `changed since ${from.slice(0, 8)}` : `${r.entry.status} since earlier`;
        console.log(`\n${i + 1}/${review.length}   ${r.id}   ${r.entry.reach}   ${r.entry.file}   ${since}\n`);
        if (was !== undefined && was !== text) console.log(wordDiff(was, text));
        else {
            if (from && was === undefined) console.log(`Its text at ${from.slice(0, 8)} could not be read, so here is all of it:\n`);
            console.log(text);
        }
        for (;;) {
            const answer = await ask(`\nEnter verified, n leave ${r.entry.status === 'parked' ? 'parked' : 'as draft'}, t full text, q finish here: `);
            if (answer === null || answer === 'q') {
                left = review.length - i;
                break walk;
            }
            if (answer === '' || answer === 'y') yes.push(r.id);
            if (answer === '' || answer === 'y' || answer === 'n') break;
            if (answer === 't') console.log(`\n${text}`);
        }
    }

    const next = stamp(prev, pieces, at, yes, alex);
    if (!review.length) console.log('\nNothing to review.');
    if (left) console.log(`\nFinished early: ${left} not answered, left as ${zh ? 'they were' : 'draft'}. Your answers so far are kept.`);
    if (samePieces(prev, next)) {
        console.log('The ledger would not change, so nothing was written.');
        return 'done';
    }
    writeLedger(next);
    const own = Object.entries(alex);
    if (own.length) console.log(`\nVerified as your own commits:\n${own.map(([id, sha]) => `  ${id}   ${sha.slice(0, 8)}`).join('\n')}`);
    const count = (status: string): number => Object.values(next.pieces).filter((e) => e.status === status).length;
    const parked = zh ? `, ${count('parked')} left parked` : '';
    console.log(
        `\nStamped ${pieces.length} prompts at ${at.sha.slice(0, 8)}` +
            (prev
                ? `: ${yes.length} verified by your answer, ${own.length} as your own ${own.length === 1 ? 'commit' : 'commits'}, ${count('draft')} left draft${parked}.`
                : ', all baseline.')
    );
    try {
        git('add', '--', LEDGER);
        console.log(git('commit', '-m', 'Prompt ledger: stamped', '--', LEDGER).split('\n')[0]);
    } catch (err) {
        const why = (err as { stderr?: string }).stderr?.trim().split('\n')[0] || String(err);
        console.log(`The ledger is written, but committing it failed (${why}). Commit ts/prompt-ledger.json by hand.`);
        process.exitCode = 1;
    }
    return 'done';
}

async function markCommand([query, status]: readonly string[]): Promise<void> {
    const ledger = readLedger();
    if (!ledger) {
        console.log(`There is no ledger yet: ${cmd('stamp')} starts one.`);
        process.exitCode = 1;
        return;
    }
    if (!query || status !== 'draft') {
        console.log(
            query && status === 'verified'
                ? `Only Alex verifies, by his Enter or y in the stamp, run in a terminal: ${cmd('stamp', query)}`
                : `Usage: ${cmd('mark', '<id> draft')}`
        );
        process.exitCode = 1;
        return;
    }
    const pieces = await currentPieces();
    const id = resolveId([...new Set([...Object.keys(ledger.pieces), ...pieces.map((p) => p.id)])], query);
    const marked = markDraft(ledger, id, pieces.find((p) => p.id === id));
    writeLedger(marked);
    console.log(`${id} is now ${marked.pieces[id]!.status} in ts/prompt-ledger.json.`);
}

async function adoptCommand(args: readonly string[]): Promise<void> {
    const since = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a));
    const heard = args.includes('--heard');
    if (!since || args.some((a) => a !== since && a !== '--heard')) {
        console.log(`Usage: ${cmd('adopt', '<YYYY-MM-DD> [--heard]')}`);
        process.exitCode = 1;
        return;
    }
    const ledger = readLedger();
    if (!ledger) {
        console.log(`There is no ledger yet: ${cmd('stamp')} starts one, and adopts nothing.`);
        process.exitCode = 1;
        return;
    }
    const current = await currentPieces();
    const fresh = current.filter((p) => !ledger.pieces[p.id]);
    if (!fresh.length) {
        console.log('Every prompt has an entry in the ledger: nothing to adopt.');
        return;
    }
    const committed = await textsAt('HEAD');
    const dirty = committed
        ? fresh.filter((p) => committed[p.id] !== p.text).map((p) => `${p.id}   ${p.file}`)
        : git('status', '--porcelain', '--', ...new Set(fresh.map((p) => p.file))).trimEnd().split('\n').filter(Boolean);
    if (dirty.length) {
        console.log(`Commit these first: an adopted piece records its committed text.\n  ${dirty.join('\n  ')}`);
        process.exitCode = 1;
        return;
    }
    const cutoff = git('rev-list', '-1', '--first-parent', `--before=${since} 00:00`, 'HEAD').trim();
    if (!cutoff) {
        console.log(`No commit on this branch is older than ${since}.`);
        process.exitCode = 1;
        return;
    }

    const english = fresh.filter((p) => !isChinese(p));
    const then = english.length ? await textsAt(cutoff) : {};
    if (!then) console.log(`The prompts at ${cutoff.slice(0, 8)} could not be read, so every English piece counts as changed since.`);
    const before = (p: Piece): string | undefined => (then?.[p.id] === undefined ? undefined : hashText(then[p.id]!));
    const changed = english.filter((p) => before(p) !== p.hash);
    let changers = new Map<string, Touch | undefined>();
    try {
        if (changed.length) changers = await lastChangers(cutoff, changed);
    } catch (err) {
        const why = (err as { stderr?: string }).stderr?.trim().split('\n')[0] || String(err);
        console.log(`Could not look up who last changed each piece (${why}), so none counts as Alex's own.`);
    }
    const heardOn = heard ? today() : undefined;
    const entries: Record<string, Entry> = {};
    for (const p of fresh) {
        const was = before(p);
        const t = changers.get(p.id);
        entries[p.id] = adoptedEntry(p, { cutoff, ...(was ? { before: was } : {}), ...(t?.alexAlone ? { own: t.sha } : {}) }, heardOn);
    }
    writeLedger(adopt(ledger, current, entries));

    const by = (status: string): string[] => fresh.filter((p) => entries[p.id]!.status === status).map((p) => p.id);
    const unchanged = `unchanged since ${since} (${cutoff.slice(0, 8)})`;
    console.log(`Adopted ${fresh.length} prompts into ts/prompt-ledger.json; every other entry and the stamp are as they were.`);
    const verified = by('verified');
    const his = verified.filter((id) => !entries[id]!.note?.startsWith('heard'));
    if (verified.length > his.length) console.log(`  verified, ${unchanged} and heard in the app: ${verified.length - his.length}`);
    if (by('baseline').length) console.log(`  baseline, ${unchanged}: ${by('baseline').length}`);
    for (const id of his) console.log(`  verified, ${entries[id]!.note}: ${id}`);
    for (const id of by('draft')) {
        const t = changers.get(id);
        const last = t ? git('log', '-1', '--date=short', '--format=%h %ad %s', t.sha).trim() : 'who last changed it could not be told';
        console.log(`  draft${entries[id]!.changedFrom ? '' : ', new since then'}: ${id}   (${last})`);
    }
    if (by('parked').length) console.log(`  parked, 中文: ${by('parked').length}`);
    console.log('Commit ts/prompt-ledger.json.');
}

const [command, ...args] = process.argv.slice(2);
try {
    if (command === 'check') await check();
    else if (command === 'status') await status();
    else if (command === 'stamp') await stampCommand(args);
    else if (command === 'mark') await markCommand(args);
    else if (command === 'adopt') await adoptCommand(args);
    else {
        console.log(USAGE);
        process.exitCode = 1;
    }
} catch (err) {
    if (!(err instanceof IdError)) throw err;
    console.log(err.message);
    process.exitCode = 1;
}
