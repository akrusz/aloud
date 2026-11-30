/**
 * scripts/lib/clean-tree.sh: release.sh's wait for a clean tree, run through
 * bash in a throwaway repo. Only the paths without a terminal run here, the
 * ones that must never wait; the asking loop needs a pty.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIB = join(dirname(fileURLToPath(import.meta.url)), '../../scripts/lib/clean-tree.sh');
const ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
};

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: ENV, stdio: 'ignore' });

/** wait_for_clean_tree with stdin a pipe holding Enters, as a run with no terminal would see. */
function waitForClean(): { status: number; stdout: string; stderr: string } {
    const res = spawnSync('bash', ['-c', `. "${LIB}"\nwait_for_clean_tree "Error: dirty"\necho PROCEEDED`], {
        cwd: dir,
        env: ENV,
        input: '\n\n\n',
        encoding: 'utf8',
        timeout: 10_000,
    });
    return { status: res.status ?? -1, stdout: res.stdout, stderr: res.stderr };
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aloud-clean-tree-'));
    git('init', '-q');
    writeFileSync(join(dir, 'a.txt'), 'one\n');
    git('add', 'a.txt');
    git('commit', '-q', '-m', 'init');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('wait_for_clean_tree without a terminal', () => {
    it('returns on a clean tree', () => {
        expect(waitForClean()).toMatchObject({ status: 0, stdout: 'PROCEEDED\n' });
    });

    it('does not count an untracked file', () => {
        writeFileSync(join(dir, 'new.txt'), 'untracked\n');
        expect(waitForClean()).toMatchObject({ status: 0, stdout: 'PROCEEDED\n' });
    });

    it('exits 1 with the message, without asking, on an unstaged change', () => {
        writeFileSync(join(dir, 'a.txt'), 'two\n');
        expect(waitForClean()).toEqual({ status: 1, stdout: '', stderr: 'Error: dirty\n' });
    });

    it('exits 1 on a staged change', () => {
        writeFileSync(join(dir, 'a.txt'), 'two\n');
        git('add', 'a.txt');
        expect(waitForClean()).toEqual({ status: 1, stdout: '', stderr: 'Error: dirty\n' });
    });
});
