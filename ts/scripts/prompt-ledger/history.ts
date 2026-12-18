/**
 * Who last changed each piece since the stamp, and each piece's text at the
 * stamp, for cli.ts. A piece is made from several constants and builders, so
 * this reads its hash from the registry as it was at each commit that touched
 * the piece's file and at that commit's parent, each run in a copy of that
 * commit's ts/ tree. Today's canned.ts runs there too, so the app's fixed
 * lines can be read at a commit whose registry did not list them yet.
 * lastChanger in ledger.ts decides from those.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { alexAlone, lastChanger, type Piece, type Touch } from './ledger.js';

const run = promisify(execFile);
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const TS = join(REPO, 'ts');
const HASHES = fileURLToPath(new URL('./hashes.ts', import.meta.url));
const CANNED = fileURLToPath(new URL('./canned.ts', import.meta.url));
/** Where the copy of canned.ts goes in a commit's tree, under ts/. */
const CANNED_COPY = 'scripts/prompt-ledger/canned-now.ts';
const AT_ONCE = 4;
/** Each copy is ts/ less these, for speed. A registry that comes to read from
 *  one of them, or from outside ts/, fails in the copy, and every change
 *  looked up comes out draft. */
const SKIP = ['ts/ui/public', 'ts/evals/results', 'ts/ios', 'ts/android', 'ts/src-tauri/icons', 'ts/src-tauri/patches', 'ts/scripts/setup-voice'];

interface Commit {
    sha: string;
    parent: string | undefined;
    alexAlone: boolean;
}

const git = async (...args: string[]): Promise<string> => (await run('git', ['-C', REPO, ...args], { maxBuffer: 1 << 26 })).stdout;

/** The commits since `since` on HEAD's first-parent line that touched `file`,
 *  newest first. A merge shows when it changed the file. */
async function touching(since: string, file: string, email: string): Promise<Commit[]> {
    const log = await git('log', '--first-parent', '--topo-order', '--format=%H%x1f%P%x1f%ae%x1f%B%x1e', `${since}..HEAD`, '--', file);
    return log
        .split('\x1e')
        .filter((record) => record.trim())
        .map((record) => {
            const [sha = '', parents = '', authorEmail = '', message = ''] = record.replace(/^\n/, '').split('\x1f');
            const all = parents.split(' ').filter(Boolean);
            return { sha, parent: all[0], alexAlone: alexAlone({ email: authorEmail, parents: all.length, message }, email) };
        });
}

/** id -> hash, or id -> text, for each piece the registry at `sha` lists, or
 *  undefined when it cannot be run there. */
async function registryAt(sha: string, root: string, what: 'hashes' | 'texts'): Promise<Record<string, string> | undefined> {
    const dir = await mkdtemp(join(root, 'commit-'));
    try {
        await git('archive', `--output=${join(dir, 'ts.tar')}`, sha, '--', 'ts', ...SKIP.map((p) => `:(exclude)${p}`));
        await run('tar', ['-xf', 'ts.tar'], { cwd: dir });
        await symlink(join(TS, 'node_modules'), join(dir, 'ts/node_modules'));
        if (existsSync(join(dir, 'ts/server'))) await symlink(join(TS, 'server/node_modules'), join(dir, 'ts/server/node_modules'));
        await mkdir(join(dir, 'ts/scripts/prompt-ledger'), { recursive: true });
        await copyFile(CANNED, join(dir, 'ts', CANNED_COPY));
        const tsx = join(TS, 'node_modules/.bin/tsx');
        await run('nice', [tsx, '--tsconfig', 'server/tsconfig.json', HASHES, 'scripts/prompt-ledger/registry.ts', '../out.json', what, CANNED_COPY], {
            cwd: join(dir, 'ts'),
        });
        return JSON.parse(await readFile(join(dir, 'out.json'), 'utf8')) as Record<string, string>;
    } catch {
        return undefined;
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
}

/** id -> text for each piece the registry at `sha` lists, or undefined when
 *  it cannot be run there. */
export async function textsAt(sha: string): Promise<Record<string, string> | undefined> {
    const root = await mkdtemp(join(tmpdir(), 'prompt-ledger-'));
    try {
        return await registryAt(sha, root, 'texts');
    } finally {
        await rm(root, { recursive: true, force: true });
    }
}

/** For each piece, the commit that last changed its text since `since`, or
 *  undefined where that cannot be told. Throws when git cannot list the
 *  commits, as when `since` is not in this clone. */
export async function lastChangers(since: string, pieces: readonly Piece[]): Promise<Map<string, Touch | undefined>> {
    const email = (await git('config', 'user.email').catch(() => '')).trim();
    const files = [...new Set(pieces.map((p) => p.file))];
    const byFile = new Map(await Promise.all(files.map(async (f) => [f, await touching(since, f, email)] as const)));
    const shas = [...new Set([...byFile.values()].flat().flatMap((c) => (c.parent ? [c.sha, c.parent] : [c.sha])))];
    // On stderr: release.sh keeps `status`'s stdout to compare one run with the next.
    if (shas.length) console.error(`Reading the prompts at ${shas.length} earlier commits to see who last changed each piece...`);

    const hashes = new Map<string, Record<string, string> | undefined>();
    const root = await mkdtemp(join(tmpdir(), 'prompt-ledger-'));
    try {
        let next = 0;
        const worker = async (): Promise<void> => {
            while (next < shas.length) {
                const sha = shas[next++]!;
                hashes.set(sha, await registryAt(sha, root, 'hashes'));
            }
        };
        await Promise.all(Array.from({ length: AT_ONCE }, worker));
    } finally {
        await rm(root, { recursive: true, force: true });
    }

    const out = new Map<string, Touch | undefined>();
    for (const p of pieces) {
        const touches: Touch[] = [];
        for (const c of byFile.get(p.file) ?? []) {
            const at = hashes.get(c.sha);
            const before = c.parent ? hashes.get(c.parent) : {};
            if (!at || !before) break;
            touches.push({ sha: c.sha, alexAlone: c.alexAlone, hash: at[p.id] ?? null, parentHash: before[p.id] ?? null });
        }
        out.set(p.id, lastChanger(p.hash, touches));
    }
    return out;
}
