/**
 * Which prompts changed since the ledger was last stamped, for the release
 * (dev-docs/pre-release-checklist.md, Part E). `check` is a report and always
 * exits 0; nothing here runs in tests or CI.
 *
 *   scripts/prompts/check-prompts.sh
 *   scripts/prompts/stamp-prompts.sh [--verified <id,...>]
 *   npm --prefix ts run prompts:mark -- <id> verified|draft
 *
 * The two scripts/ entries are `npm --prefix ts run prompts:check` and
 * `prompts:stamp -- <args>`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { lastChangers } from './history.js';
import { compare, hashText, IdError, mark, resolveId, stamp, STATUSES, type Ledger, type Piece, type Reach } from './ledger.js';
import { promptPieces } from './registry.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const LEDGER = fileURLToPath(new URL('../../prompt-ledger.json', import.meta.url));
const DIFF_MAX_LINES = 200;
const REACHES: ReadonlyArray<[Reach, string]> = [
    ['session', 'what a meditator hears, or what is saved for them'],
    ['support', 'runs in production, never heard'],
    ['dev', 'evals, soak, scripts'],
];

const git = (...args: string[]): string => execFileSync('git', ['-C', REPO, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
/** What to type from the repo root: the scripts/ entry where there is one. */
const cmd = (name: 'check' | 'stamp' | 'mark', args = ''): string =>
    name === 'mark' ? `npm --prefix ts run prompts:mark${args ? ` -- ${args}` : ''}` : `scripts/prompts/${name}-prompts.sh${args ? ` ${args}` : ''}`;
const USAGE = `Usage: ${cmd('check')} | ${cmd('stamp', '[--verified <id,...>]')} | ${cmd('mark', '<id> verified|draft')}`;

/** The local date: toISOString's is UTC's, a day ahead on an evening stamp here. */
const today = (d = new Date()): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function currentPieces(): Promise<Piece[]> {
    return (await promptPieces()).map(({ id, reach, file, text }) => ({ id, reach, file, hash: hashText(text) }));
}

function readLedger(): Ledger | null {
    return existsSync(LEDGER) ? (JSON.parse(readFileSync(LEDGER, 'utf8')) as Ledger) : null;
}

function writeLedger(ledger: Ledger): void {
    writeFileSync(LEDGER, `${JSON.stringify(ledger, null, 2)}\n`);
}

/** id -> sha for each of `pieces` whose text Alex's own commit last changed,
 *  or null (with a line saying why) when that cannot be looked up. */
async function alexOwn(since: string, pieces: readonly Piece[]): Promise<Record<string, string> | null> {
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

async function check(): Promise<void> {
    const ledger = readLedger();
    if (!ledger) {
        console.log(`There is no ledger yet (ts/prompt-ledger.json). ${cmd('stamp')} starts one.`);
        return;
    }
    const d = compare(ledger, await currentPieces());
    console.log(`Prompt text compared with the ledger stamped at ${ledger.stampedAt.slice(0, 8)} on ${ledger.stampedOn} (uncommitted edits included).`);
    const alex = await alexOwn(ledger.stampedAt, [...d.changed, ...d.added]);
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

    const entries = Object.entries(ledger.pieces);
    const counts = STATUSES.map((s) => `${entries.filter(([, e]) => e.status === s).length} ${s}`);
    console.log(`\nIn the ledger: ${counts.join(', ')}. Draft means written or changed by an agent and not yet verified by Alex:`);
    for (const [reach] of REACHES) {
        const drafts = entries.filter(([, e]) => e.status === 'draft' && e.reach === reach);
        if (drafts.length) console.log(`  ${reach}: ${drafts.map(([id, e]) => (e.note ? `${id} (${e.note})` : id)).join(', ')}`);
    }
    if (rows.length) {
        const first = rows.some((r) => r.reach !== 'dev' && !alex?.[r.id])
            ? 'show Alex the session and support changes that are not his own'
            : rows.some((r) => r.reach !== 'dev')
              ? "the session and support changes are all Alex's own"
              : 'only dev prompts changed; Alex reads those when he chooses';
        console.log(
            `\nNext: ${first}. On his word, restamp, naming what he verified:\n` +
                `  ${cmd('stamp', '--verified <id,...>')}\n` +
                `Changed and new pieces not named there become draft, unless Alex's own commit last changed them. One piece without restamping:\n` +
                `  ${cmd('mark', '<id> verified|draft')}\nAn id can be shortened to any unique part of it.`
        );
    }
}

async function stampCommand(args: readonly string[]): Promise<void> {
    if (args.some((a, i) => a !== '--verified' && args[i - 1] !== '--verified')) {
        console.log(USAGE);
        process.exitCode = 1;
        return;
    }
    const pieces = await currentPieces();
    const dirty = git('status', '--porcelain', '--', ...new Set(pieces.map((p) => p.file))).trimEnd();
    if (dirty) {
        console.log(`Commit these first: the stamp records HEAD, and later diffs start from it.\n${dirty}`);
        process.exitCode = 1;
        return;
    }
    const ids = pieces.map((p) => p.id);
    const at = args.indexOf('--verified');
    const verified = at < 0 ? [] : (args[at + 1] ?? '').split(',').filter(Boolean).map((q) => resolveId(ids, q));
    const prev = readLedger();
    const sha = git('rev-parse', 'HEAD').trim();
    const d = prev ? compare(prev, pieces) : null;
    const changes = d ? [...d.changed, ...d.added] : [];
    const alex = prev ? ((await alexOwn(prev.stampedAt, changes.filter((p) => !verified.includes(p.id)))) ?? {}) : {};
    const next = stamp(prev, pieces, { sha, date: today() }, verified, alex);
    writeLedger(next);
    const own = Object.entries(alex);
    if (own.length) console.log(`Verified because Alex's own commit last changed them:\n${own.map(([id, s]) => `  ${id}   ${s.slice(0, 8)}`).join('\n')}`);
    const becameDraft = changes.filter((p) => next.pieces[p.id]?.status === 'draft').length;
    console.log(
        `Stamped ${pieces.length} prompts at ${sha.slice(0, 8)} in ts/prompt-ledger.json` +
            (prev
                ? `: ${becameDraft} changed or new became draft, ${own.length} verified as Alex's own, ${verified.length} verified on his word.`
                : ', all baseline.') +
            ' Commit the ledger.'
    );
}

async function markCommand([query, status]: readonly string[]): Promise<void> {
    const ledger = readLedger();
    if (!query || (status !== 'verified' && status !== 'draft') || !ledger) {
        console.log(ledger ? `Usage: ${cmd('mark', '<id> verified|draft')}` : `There is no ledger yet: ${cmd('stamp')} starts one.`);
        process.exitCode = 1;
        return;
    }
    const pieces = await currentPieces();
    const id = resolveId([...new Set([...Object.keys(ledger.pieces), ...pieces.map((p) => p.id)])], query);
    writeLedger(mark(ledger, id, status, pieces.find((p) => p.id === id)));
    console.log(`${id} is now ${status} in ts/prompt-ledger.json.`);
}

const [command, ...args] = process.argv.slice(2);
try {
    if (command === 'check') await check();
    else if (command === 'stamp') await stampCommand(args);
    else if (command === 'mark') await markCommand(args);
    else {
        console.log(USAGE);
        process.exitCode = 1;
    }
} catch (err) {
    if (!(err instanceof IdError)) throw err;
    console.log(err.message);
    process.exitCode = 1;
}
