/**
 * scripts/: every script lives in a folder, the README lists each folder's
 * scripts exactly, and the top level holds only README.md and shortcuts, each
 * a small file that execs a script that exists, matching the README's
 * Shortcuts list. Also the shared entry helper (scripts/lib/entry.sh): --help
 * never reaches a tool, and relative paths are handed over as absolute ones.
 * The entries run against a stand-in npm that only prints what it was given.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '../../scripts');
const isFile = (path: string) => statSync(path).isFile();
/** A folder's entries, leaving out dot-files (tool caches like .ruff_cache). */
const entries = (dir: string) => readdirSync(dir).filter((name) => !name.startsWith('.'));
const folders = entries(SCRIPTS).filter((name) => !isFile(join(SCRIPTS, name)) && name !== 'lib');
const topFiles = entries(SCRIPTS).filter((name) => isFile(join(SCRIPTS, name)) && name !== 'README.md');

/** README sections by heading: the `name` of each "- `name`: ..." line, and the line itself. */
function sections(): Map<string, { name: string; line: string }[]> {
    const out = new Map<string, { name: string; line: string }[]>();
    let current = '';
    for (const line of readFileSync(join(SCRIPTS, 'README.md'), 'utf8').split('\n')) {
        const heading = /^## (.+)$/.exec(line);
        if (heading) out.set((current = heading[1] as string), []);
        const item = /^- `([^`]+)`:/.exec(line);
        if (item && current) out.get(current)!.push({ name: item[1] as string, line });
    }
    return out;
}

/** What a shortcut execs, relative to scripts/, or null when it is not one. */
function shortcutTarget(name: string): string | null {
    const m = /^exec (?:node )?"\$\(cd "\$\(dirname "\$\{BASH_SOURCE\[0\]\}"\)" && pwd\)\/([^"]+)" "\$@"$/m.exec(readFileSync(join(SCRIPTS, name), 'utf8'));
    return m ? (m[1] as string) : null;
}

describe('scripts/ layout and README', () => {
    const readme = sections();

    it('lists each folder exactly, with lib/ as a line of its own', () => {
        for (const folder of folders) {
            const listed = (readme.get(`${folder}/`) ?? []).map((i) => i.name).sort();
            expect(listed, folder).toEqual(entries(join(SCRIPTS, folder)).filter((n) => isFile(join(SCRIPTS, folder, n))).sort());
        }
        expect(readme.has('lib/')).toBe(true);
        const sectionsForFolders = [...readme.keys()].filter((h) => h.endsWith('/') && h !== 'lib/');
        expect(sectionsForFolders.sort()).toEqual(folders.map((f) => `${f}/`).sort());
    });

    it('keeps only shortcuts at the top level, each running a script that exists', () => {
        for (const name of topFiles) {
            const target = shortcutTarget(name);
            expect(target, `${name} is not a shortcut`).not.toBeNull();
            expect(existsSync(join(SCRIPTS, target!)), `${name} -> ${target}`).toBe(true);
            expect(statSync(join(SCRIPTS, name)).mode & 0o111, `${name} is not executable`).not.toBe(0);
        }
    });

    it('lists the shortcuts on disk under Shortcuts, each naming what it runs', () => {
        const listed = readme.get('Shortcuts') ?? [];
        expect(listed.map((i) => i.name).sort()).toEqual([...topFiles].sort());
        for (const { name, line } of listed) expect(line, name).toContain(`(\`${shortcutTarget(name)}\`)`);
    });
});

describe('scripts/lib/entry.sh', () => {
    let dir: string;
    let path: string;

    beforeAll(() => {
        dir = realpathSync(mkdtempSync(join(tmpdir(), 'aloud-entry-')));
        mkdirSync(join(dir, 'bin'));
        mkdirSync(join(dir, 'caps/run1'), { recursive: true });
        const npm = join(dir, 'bin/npm');
        writeFileSync(npm, '#!/bin/bash\nprintf "%s\\n" "$@"\n');
        chmodSync(npm, 0o755);
        path = `${join(dir, 'bin')}:${process.env.PATH}`;
    });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    const entry = (script: string, ...args: string[]) => {
        const res = spawnSync(join(SCRIPTS, script), args, { cwd: dir, env: { ...process.env, PATH: path }, encoding: 'utf8' });
        return { status: res.status, lines: res.stdout.trimEnd().split('\n') };
    };

    it('prints the header and never runs the tool on --help, wherever it is', () => {
        const res = entry('prompts/stamp-prompts.sh', '--verified', 'x', '--help');
        expect(res.status).toBe(0);
        expect(res.lines[0]).toMatch(/^Restamp ts\/prompt-ledger\.json/);
        expect(res.lines).not.toContain('prompts:stamp');
    });

    it('passes --help on to a tool with a help of its own', () => {
        expect(entry('test/soak.sh', '-h').lines).toEqual(['--prefix', 'ts', 'run', 'soak', '--', '--help']);
    });

    it('hands over a relative path with a / as absolute, and the rest as typed', () => {
        const res = entry('evals/replay-stt.sh', 'caps/run1', 'caps/new', 'nowhere/dir', '--models', 'or:qwen/qwen3-asr', 'bare');
        expect(res.lines).toEqual([
            '--prefix', 'ts', 'run', 'stt:replay', '--',
            `${dir}/caps/run1`, `${dir}/caps/new`, 'nowhere/dir', '--models', 'or:qwen/qwen3-asr', 'bare',
        ]);
    });

    it('runs the same through a shortcut, --help included', () => {
        expect(entry('smoke-test.sh', 'x').lines).toEqual(['--prefix', 'ts', 'run', 'smoke', '--', 'x']);
        expect(entry('smoke-test.sh', '--help').lines[0]).toMatch(/^The smoke suite/);
    });
});
