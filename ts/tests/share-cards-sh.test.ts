/**
 * scripts/lib/share-cards.sh, the site's link-preview cards redrawn by
 * release.sh at every release and committed when they changed, run through
 * bash under set -e (as release.sh has it) in a throwaway repo whose first
 * commit holds every card. The renderers are stand-ins: node on PATH for the
 * two Chrome scripts, and the repo's own generate-share-cards.sh for the site
 * card. Each logs the card it was asked for in ran.log, then fails for a card
 * named in $FAIL, or writes "new" into a card named in $NEW and "drawn", what
 * every card holds at the first commit, into the rest.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '../../scripts');
const EVALS_CARD = 'docs/assets/aloud-evals-share.png';
const HOWTO_CARD = 'docs/assets/aloud-how-to-share.png';
const TIPS_CARD = 'docs/assets/aloud-tips-share.png';
const VOICE_CARD = 'docs/assets/aloud-voice-commands-share.png';
const SITE_CARD = 'docs/assets/aloud-share.png';
const SUBJECT = 'Site: share cards redrawn from their pages';
const ENV = {
    ...process.env,
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
};

const DRAW = `echo "$card" >> ran.log
case " $FAIL " in *" $card "*) echo "No Chrome at /nowhere (set CHROME_PATH)." >&2; exit 1 ;; esac
out=docs/assets/aloud-$card-share.png
[ "$card" = site ] && out=docs/assets/aloud-share.png
case " $NEW " in *" $card "*) echo new ;; *) echo drawn ;; esac > "$out"
echo "→ $out"
`;

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' });
const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
};
const ran = () => (existsSync(join(dir, 'ran.log')) ? readFileSync(join(dir, 'ran.log'), 'utf8') : '');
const lastCommit = () => git('log', '-1', '--format=%s', '--name-only').trim();

function sh(script: string, env: Record<string, string> = {}): { stdout: string; stderr: string } {
    const res = spawnSync('bash', ['-c', `set -e\n. "${SCRIPTS}/lib/share-cards.sh"\n${script}\necho "returned $?"`], {
        cwd: dir,
        env: { ...ENV, ...env, PATH: `${join(dir, 'bin')}:${process.env.PATH}` },
        input: '',
        encoding: 'utf8',
    });
    return { stdout: res.stdout, stderr: res.stderr };
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aloud-share-cards-'));
    write(
        'bin/node',
        `#!/bin/bash
case "$1" in
    scripts/assets/evals-share-card.mjs) card=evals ;;
    scripts/assets/page-share-card.mjs) card="$2" ;;
    *) echo "unexpected: node $*" >&2; exit 9 ;;
esac
${DRAW}`,
    );
    chmodSync(join(dir, 'bin/node'), 0o755);
    write(
        'scripts/assets/generate-share-cards.sh',
        `#!/bin/bash
[ "$1" = site ] || { echo "unexpected: $0 $*" >&2; exit 9; }
card=site
${DRAW}`,
    );
    for (const card of [EVALS_CARD, HOWTO_CARD, TIPS_CARD, VOICE_CARD, SITE_CARD]) write(card, 'drawn\n');
    git('init', '-q');
    git('add', '.', ':!bin');
    git('commit', '-q', '-m', 'init');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('share_cards_step, in release.sh', () => {
    it('draws every card, and says and commits nothing when none changed', () => {
        expect(sh('share_cards_step').stdout).toBe('returned 0\n');
        expect(ran()).toBe('evals\nhow-to\ntips\nvoice-commands\nsite\n');
        expect(git('log', '--format=%s')).toBe('init\n');
        expect(git('status', '--short', '--untracked-files=no')).toBe('');
    });

    it('commits a changed card alone, and leaves other staged work as it was', () => {
        write('other.txt', 'staged\n');
        git('add', 'other.txt');
        const out = sh('share_cards_step', { NEW: 'how-to' });
        expect(out.stdout).toBe(
            '\n' +
                '  Share cards out of date with their sources: redrawn and committed.\n' +
                `   ${HOWTO_CARD} | 2 +-\n` +
                '   1 file changed, 1 insertion(+), 1 deletion(-)\n' +
                'returned 0\n',
        );
        expect(out.stderr).toBe('');
        expect(lastCommit()).toBe(`${SUBJECT}\n\n${HOWTO_CARD}`);
        expect(git('status', '--short', '--untracked-files=no')).toBe('A  other.txt\n');
        expect(readFileSync(join(dir, HOWTO_CARD), 'utf8')).toBe('new\n');
    });

    it('adds and commits a card that was never committed, missing or already drawn the same', () => {
        git('rm', '-q', '--cached', HOWTO_CARD, VOICE_CARD);
        git('commit', '-q', '--amend', '-m', 'init');
        rmSync(join(dir, VOICE_CARD));
        const out = sh('share_cards_step').stdout;
        expect(out).toContain('2 files changed, 2 insertions(+)');
        expect(lastCommit()).toBe(`${SUBJECT}\n\n${HOWTO_CARD}\n${VOICE_CARD}`);
        expect(git('status', '--short', '--untracked-files=no')).toBe('');
    });

    it('shows a renderer that fails and carries on, and the other cards still commit', () => {
        const out = sh('share_cards_step', { NEW: 'evals how-to voice-commands site', FAIL: 'evals' }).stdout;
        expect(ran()).toBe('evals\nhow-to\ntips\nvoice-commands\nsite\n');
        expect(out).toMatch(
            /^\n {2}No Chrome at \/nowhere \(set CHROME_PATH\)\.\n {2}The share card docs\/assets\/aloud-evals-share\.png could not be redrawn \(above\); carrying on\.\n\n {2}Share cards out of date/,
        );
        expect(out).toMatch(/returned 0\n$/);
        expect(lastCommit()).toBe(`${SUBJECT}\n\n${HOWTO_CARD}\n${SITE_CARD}\n${VOICE_CARD}`);
        expect(readFileSync(join(dir, EVALS_CARD), 'utf8')).toBe('drawn\n');
    });
});
