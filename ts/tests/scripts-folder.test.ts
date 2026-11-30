/**
 * scripts/: its README names every script there is and none that is gone,
 * and the shared entry helper (scripts/lib/entry.sh) keeps --help from
 * reaching a tool and hands relative paths over as absolute ones. The entries
 * run against a stand-in npm that only prints what it was given.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '../../scripts');
const FOLDERS = ['', 'assets', 'promo', 'tools'];

describe('scripts/README.md', () => {
    const readme = readFileSync(join(SCRIPTS, 'README.md'), 'utf8');
    const listed = new Set([...readme.matchAll(/^- `([^`]+)`:/gm)].map((m) => m[1] as string));

    it('lists every script in the top level and in assets/, promo/ and tools/', () => {
        const files = FOLDERS.flatMap((folder) =>
            readdirSync(join(SCRIPTS, folder)).filter((name) => name !== 'README.md' && statSync(join(SCRIPTS, folder, name)).isFile())
        );
        expect(files.filter((name) => !listed.has(name))).toEqual([]);
    });

    it('lists nothing that is not there', () => {
        const there = (name: string) => FOLDERS.some((folder) => existsSync(join(SCRIPTS, folder, name)));
        expect([...listed].filter((name) => !there(name))).toEqual([]);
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

    const entry = (name: string, ...args: string[]) => {
        const res = spawnSync(join(SCRIPTS, name), args, { cwd: dir, env: { ...process.env, PATH: path }, encoding: 'utf8' });
        return { status: res.status, lines: res.stdout.trimEnd().split('\n') };
    };

    it('prints the header and never runs the tool on --help, wherever it is', () => {
        const res = entry('stamp-prompts.sh', '--read', 'x', '--help');
        expect(res.status).toBe(0);
        expect(res.lines[0]).toMatch(/^Restamp ts\/prompt-ledger\.json/);
        expect(res.lines).not.toContain('prompts:stamp');
    });

    it('passes --help on to a tool with a help of its own', () => {
        expect(entry('soak.sh', '-h').lines).toEqual(['--prefix', 'ts', 'run', 'soak', '--', '--help']);
    });

    it('hands over a relative path with a / as absolute, and the rest as typed', () => {
        const res = entry('replay-stt.sh', 'caps/run1', 'caps/new', 'nowhere/dir', '--models', 'or:qwen/qwen3-asr', 'bare');
        expect(res.lines).toEqual([
            '--prefix', 'ts', 'run', 'stt:replay', '--',
            `${dir}/caps/run1`, `${dir}/caps/new`, 'nowhere/dir', '--models', 'or:qwen/qwen3-asr', 'bare',
        ]);
    });
});
