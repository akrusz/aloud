/**
 * scripts/lib/evals-page.sh, the model evals page kept up to date after an
 * eval run and in release.sh, run through bash in a throwaway repo against a
 * stand-in npm: what the generator prints or writes is set per test. Also an
 * eval entry keeping its tool's exit status through the hook.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '../../scripts');
const PAGE = 'docs/model-evals/index.html';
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
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' });

/** The stand-in generator: runs `body` in bash, from the repo, whatever it is given. */
function generator(body: string): void {
    writeFileSync(join(dir, 'bin/npm'), `#!/bin/bash\n${body}\n`);
    chmodSync(join(dir, 'bin/npm'), 0o755);
}

function sh(script: string): { status: number; stdout: string } {
    const res = spawnSync('bash', ['-c', `. "${SCRIPTS}/lib/evals-page.sh"\n${script}\necho "returned $?"`], {
        cwd: dir,
        env: { ...ENV, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
        input: '',
        encoding: 'utf8',
    });
    return { status: res.status ?? -1, stdout: res.stdout };
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aloud-evals-page-'));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'docs/model-evals'), { recursive: true });
    writeFileSync(join(dir, PAGE), 'old\n');
    git('init', '-q');
    git('add', '.');
    git('commit', '-q', '-m', 'init');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('evals_page_refresh, after an eval run', () => {
    it('says nothing when the generator does (the page is not generated yet)', () => {
        generator('exit 0');
        expect(sh('evals_page_refresh').stdout).toBe('returned 0\n');
    });

    it('prints a build error and still returns 0', () => {
        generator('echo "site-page.md line 3: no sweep \\"x\\" in ts/evals/results"; exit 1');
        const out = sh('evals_page_refresh').stdout;
        expect(out).toContain('site-page.md line 3: no sweep "x"');
        expect(out).toContain('could not be rebuilt (above); the eval run is not affected.\nreturned 0\n');
    });
});

describe('evals_page_step, in release.sh', () => {
    it('commits a rebuilt page alone, without asking', () => {
        writeFileSync(join(dir, 'other.txt'), 'staged\n');
        git('add', 'other.txt');
        generator(`echo new > ${PAGE}; echo "The model evals page changed; commit it:"`);
        const out = sh('evals_page_step').stdout;
        expect(out).toContain('rebuilt and committed.\n');
        expect(out).toContain(`${PAGE} | 2 +-`);
        expect(out).toMatch(/returned 0\n$/);
        expect(git('log', '-1', '--format=%s', '--name-only').trim()).toBe(`Site evals: the page rebuilt from site-page.md\n\n${PAGE}`);
        expect(git('status', '--short', '--untracked-files=no')).toBe('A  other.txt\n');
        expect(readFileSync(join(dir, PAGE), 'utf8')).toBe('new\n');
    });

    it('says nothing when the page is unchanged or not generated, and carries on past a build error', () => {
        generator('echo "The model evals page is unchanged."');
        expect(sh('evals_page_step').stdout).toBe('returned 0\n');
        generator('echo boom >&2; exit 1');
        expect(sh('evals_page_step').stdout).toBe('\n  boom\n  The model evals page could not be rebuilt (above); carrying on.\nreturned 0\n');
        expect(git('log', '--format=%s').trim()).toBe('init');
    });
});

describe('an eval entry with the hook', () => {
    it("exits with its tool's status after the hook", () => {
        writeFileSync(join(dir, 'bin/npx'), '#!/bin/bash\necho tool ran\nexit 2\n');
        chmodSync(join(dir, 'bin/npx'), 0o755);
        generator('echo "The model evals page is unchanged."');
        const res = spawnSync(join(SCRIPTS, 'evals/run-evals.sh'), ['--models', 'x'], {
            cwd: dir,
            env: { ...ENV, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
            encoding: 'utf8',
        });
        expect([res.status, res.stdout]).toEqual([2, 'tool ran\n\nThe model evals page is unchanged.\n']);
    });
});
