/**
 * scripts/lib/min-version.sh: release.sh's parse-and-apply of the pre-release
 * check's minimum-version recommendation, run through bash against a copy of
 * the real min-client-version.ts (bash 3.2 on a Mac, newer in CI). With it,
 * scripts/lib/store-versions.sh, which caps a phone's minimum at what its
 * store has live. No test touches the network: the store fetchers read
 * play.html and lookup.json from the temp repo when a test writes them.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const LIB = join(here, '../../scripts/lib/min-version.sh');
const STAMP = 'ts/ios/App/archive/testflight-upload';
const FETCH_STUBS = [
    'store_fetch_play() { if [ -f play.html ]; then cat play.html; fi; }',
    'store_fetch_appstore() { if [ -f lookup.json ]; then cat lookup.json; fi; }',
].join('\n');
/** Cut down from the real listing (2026-12-18): the version, then the
 *  Android API levels and versions it runs on. */
const PLAY_PAGE =
    '<html><script>AF_initDataCallback({key: "ds:5", data:[null,{"140":[["You can request that data be deleted"]],' +
    '"141":[[["3.0.0"]],[[[36]],[[[24,"7.0"]]]]],"145":[null,[null,"  - New icon"]]}]});</script></html>';
const REAL_FILE = join(here, '../server/src/min-client-version.ts');
const REL = 'ts/server/src/min-client-version.ts';

let dir: string;

/** Run `script` in bash with the library sourced, from the temp repo. A
 *  check reply goes in as $REPLY_TEXT, out of the quoting's way. */
function sh(script: string, input = '', reply = ''): { status: number; stdout: string; stderr: string } {
    const res = spawnSync('bash', ['-c', `. "${LIB}"\n${FETCH_STUBS}\n${script}`], {
        cwd: dir,
        input,
        encoding: 'utf8',
        env: {
            ...process.env,
            REPLY_TEXT: reply,
            GIT_AUTHOR_NAME: 'test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
        },
    });
    return { status: res.status ?? -1, stdout: res.stdout, stderr: res.stderr };
}

/** The minimums as checked in, then set to these values. */
function writeMinimums(values: { desktop: string; android: string; ios: string }): void {
    let text = readFileSync(REAL_FILE, 'utf8');
    for (const [platform, version] of Object.entries(values)) {
        text = text.replace(new RegExp(`^    ${platform}: '[0-9.]+',$`, 'm'), `    ${platform}: '${version}',`);
    }
    writeFileSync(join(dir, REL), text);
}

function minimums(): string {
    return sh(`for p in desktop android ios; do printf '%s=%s ' "$p" "$(minver_current "$p" "${REL}")"; done`).stdout.trim();
}

// Every test starts from no minimum at all, whatever is checked in: copied as
// it stands, a raised minimum would make the raises below a lowering.
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aloud-minver-'));
    mkdirSync(join(dir, 'ts/server/src'), { recursive: true });
    writeMinimums({ desktop: '0.0.0', android: '0.0.0', ios: '0.0.0' });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('min-version.sh', () => {
    it('passes bash -n, as release.sh does', () => {
        for (const file of [
            'lib/min-version.sh',
            'lib/store-versions.sh',
            'release/release.sh',
            'release/min-version.sh',
            'release/store-versions.sh',
            'release/ios-archive.sh',
        ]) {
            expect(() => execFileSync('bash', ['-n', join(here, '../../scripts', file)]), file).not.toThrow();
        }
    });

    it('reads every minimum from the real file', () => {
        copyFileSync(REAL_FILE, join(dir, REL));
        expect(minimums()).toMatch(/^desktop=\d+\.\d+\.\d+ android=\d+\.\d+\.\d+ ios=\d+\.\d+\.\d+$/);
    });

    it("finds the reply's last MINVERSION line, markdown stripped, and its reasoning", () => {
        const reply = [
            'Fixed: dev-docs/ts-server.md (one line).',
            'PRERELEASE: FIXED',
            '**Minimum versions:**',
            'Desktop: this release stops re-sending audio, so raise it.',
            '',
            'Android: 2.17.0 is the oldest live build; no change.',
            '`MINVERSION: desktop=2.21.0`',
        ].join('\n');
        expect(sh('minver_recommendation "$REPLY_TEXT"', '', reply).stdout.trim()).toBe('desktop=2.21.0');
        const reasoning = sh('minver_reasoning "$REPLY_TEXT"', '', reply).stdout;
        expect(reasoning).toBe(
            'Desktop: this release stops re-sending audio, so raise it.\nAndroid: 2.17.0 is the oldest live build; no change.\n'
        );
        expect(sh(`minver_recommendation 'no recommendation here'`).stdout.trim()).toBe('');
        expect(sh(`minver_recommendation 'MINVERSION: none'`).stdout.trim()).toBe('none');
    });

    it('plans only raises, never above the release being cut', () => {
        writeMinimums({ desktop: '2.19.0', android: '2.17.0', ios: '0.0.0' });
        const plan = sh(`minver_plan 'desktop=2.21.0 android=2.17.0 ios=2.16.0' ${REL} 2.21.0`);
        expect(plan.status).toBe(0);
        expect(plan.stdout).toBe('desktop 2.19.0 2.21.0\nios 0.0.0 2.16.0\n');
        expect(plan.stderr).toContain('not lowering android');

        expect(sh(`minver_plan 'desktop=2.18.0' ${REL} 2.21.0`).stdout).toBe('');
        expect(sh(`minver_plan 'none' ${REL} 2.21.0`)).toMatchObject({ status: 0, stdout: '' });
        expect(sh(`minver_plan '' ${REL} 2.21.0`)).toMatchObject({ status: 0, stdout: '' });
        expect(sh(`minver_plan 'Desktop=2.20.0, Android=2.18.0' ${REL} 2.21.0`).stdout).toBe(
            'desktop 2.19.0 2.20.0\nandroid 2.17.0 2.18.0\n'
        );
    });

    it('refuses a malformed recommendation outright', () => {
        for (const rec of [
            'desktop=2.21',
            'desktop=v2.21.0',
            'desktop=2.21.0-rc.1',
            'web=2.21.0',
            'desktop',
            'desktop=2.21.0 desktop=2.20.0',
            'desktop=2.22.0',
            'ios=10.0.0',
        ]) {
            const res = sh(`minver_plan '${rec}' ${REL} 2.21.0`);
            expect(res.status, rec).toBe(1);
            expect(res.stdout, rec).toBe('');
        }
    });

    it("refuses a phone above its store's version, and leaves desktop and unknown phones to the other rules", () => {
        const above = sh(`minver_plan 'desktop=3.1.0 android=3.1.0' ${REL} 3.1.0 'android=3.0.0 ios=2.25.0'`);
        expect(above).toMatchObject({ status: 1, stdout: '' });
        expect(above.stderr).toContain('android=3.1.0 is newer than the version in its store (3.0.0)');
        expect(sh(`minver_plan 'ios=3.0.0' ${REL} 3.1.0 'android=3.0.0 ios=2.25.0'`).status).toBe(1);

        expect(sh(`minver_plan 'desktop=3.1.0 android=3.0.0 ios=2.25.0' ${REL} 3.1.0 'android=3.0.0 ios=2.25.0'`)).toMatchObject({
            status: 0,
            stdout: 'desktop 0.0.0 3.1.0\nandroid 0.0.0 3.0.0\nios 0.0.0 2.25.0\n',
        });
        // Desktop has no ceiling, even if one were passed; a phone with none
        // is not refused here (the callers ask about it).
        expect(sh(`minver_plan 'desktop=3.1.0' ${REL} 3.1.0 'desktop=3.0.0'`).stdout).toBe('desktop 0.0.0 3.1.0\n');
        expect(sh(`minver_plan 'ios=3.1.0' ${REL} 3.1.0 'android=3.0.0'`).stdout).toBe('ios 0.0.0 3.1.0\n');
        expect(sh(`minver_plan 'android=3.1.0' ${REL} 3.1.0 ''`).stdout).toBe('android 0.0.0 3.1.0\n');
        // The release ceiling still comes first.
        expect(sh(`minver_plan 'android=3.2.0' ${REL} 3.1.0 'android=3.5.0'`).stderr).toContain('release being cut');
    });

    it('writes a plan into the file, touching nothing else', () => {
        const before = readFileSync(join(dir, REL), 'utf8');
        const res = sh(`minver_apply "$(minver_plan 'desktop=2.21.0 ios=2.17.0' ${REL} 2.21.0)" ${REL}`);
        expect(res.status).toBe(0);
        expect(minimums()).toBe('desktop=2.21.0 android=0.0.0 ios=2.17.0');
        const after = readFileSync(join(dir, REL), 'utf8');
        expect(after.replace("desktop: '2.21.0'", "desktop: '0.0.0'").replace("ios: '2.17.0'", "ios: '0.0.0'")).toBe(
            before
        );
    });

    describe('propose_min_versions, in a repo', () => {
        const reply =
            "PRERELEASE: CLEAN\nMinimum versions:\nDesktop builds before 2.21.0 bill speech twice.\nMINVERSION: desktop=2.21.0";

        beforeEach(() => {
            execFileSync('git', ['init', '-q'], { cwd: dir });
            sh(`git add ${REL} && git commit -q -m init`);
        });

        it('shows the reasoning and, on Enter, writes and commits the raise', () => {
            const res = sh('propose_min_versions "$REPLY_TEXT" 2.21.0', '\n', reply);
            expect(res.status).toBe(0);
            expect(res.stdout).toContain('Desktop builds before 2.21.0 bill speech twice.');
            expect(res.stdout).toContain('desktop: 0.0.0 -> 2.21.0');
            expect(minimums()).toBe('desktop=2.21.0 android=0.0.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('min client version: desktop 2.21.0');
            expect(sh('git status --porcelain').stdout).toBe('');
        });

        it('leaves everything as it was on n', () => {
            const res = sh('propose_min_versions "$REPLY_TEXT" 2.21.0', 'n\n', reply);
            expect(res.status).toBe(0);
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('init');
        });

        it('changes nothing, and asks nothing, for none, no line, or a malformed line', () => {
            for (const r of ['MINVERSION: none', 'PRERELEASE: CLEAN', 'MINVERSION: desktop=two']) {
                const res = sh('propose_min_versions "$REPLY_TEXT" 2.21.0', '', r);
                expect(res.status, r).toBe(0);
                expect(res.stdout, r).not.toContain('Raise them?');
            }
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('init');
        });

        it('raises by hand without asking, and commits that file alone', () => {
            writeFileSync(join(dir, 'other.txt'), 'staged elsewhere\n');
            sh('git add other.txt');
            const res = sh('force_min_versions "desktop=2.21.0 android=2.17.0" 2.21.0 "android=2.17.0"');
            expect(res.status).toBe(0);
            expect(res.stdout).not.toContain('Could not confirm');
            expect(minimums()).toBe('desktop=2.21.0 android=2.17.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('min client version: desktop 2.21.0, android 2.17.0');
            expect(sh('git show --stat --format= HEAD').stdout).not.toContain('other.txt');
        });

        it('by hand, refuses a malformed pair or one past the release, and never lowers', () => {
            for (const pairs of ['desktop=two', 'web=2.21.0', 'desktop=2.22.0']) {
                expect(sh(`force_min_versions "${pairs}" 2.21.0`).status, pairs).not.toBe(0);
            }
            expect(sh('force_min_versions "desktop=0.0.0" 2.21.0').stdout).toContain('Nothing to raise');
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('init');
        });

        it('by hand, looks the stores up and refuses a phone above them', () => {
            writeFileSync(join(dir, 'play.html'), PLAY_PAGE);
            const res = sh('force_min_versions "android=3.1.0" 3.1.0');
            expect(res.status).not.toBe(0);
            expect(res.stderr).toContain('(3.0.0)');
            expect(sh('force_min_versions "android=3.0.0" 3.1.0').stdout).not.toContain('Could not confirm');
            expect(minimums()).toBe('desktop=0.0.0 android=3.0.0 ios=0.0.0');
        });

        it('by hand, asks before raising a phone it could not look up, and Enter leaves it', () => {
            const enter = sh('force_min_versions "ios=3.0.0" 3.1.0', '\n');
            expect(enter.status).toBe(0);
            expect(enter.stdout).toContain('Could not confirm what is live in the store for ios');
            expect(enter.stdout).toContain('[y/N]');
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');
            expect(sh('git log -1 --format=%s').stdout.trim()).toBe('init');

            expect(sh('force_min_versions "ios=3.0.0" 3.1.0 ""', 'y\n').status).toBe(0);
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=3.0.0');
        });

        it("refuses a recommendation above a store's version, and says so for a phone it could not confirm", () => {
            const above = 'Minimum versions:\nAndroid can follow.\nMINVERSION: android=3.1.0';
            const refused = sh('propose_min_versions "$REPLY_TEXT" 3.1.0 "android=3.0.0"', '', above);
            expect(refused.stdout).not.toContain('Raise them');
            expect(refused.stdout).toContain('refused');
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');

            const unknown = 'Minimum versions:\niOS can follow.\nMINVERSION: ios=3.0.0';
            const enter = sh('propose_min_versions "$REPLY_TEXT" 3.1.0 "android=3.0.0"', '\n', unknown);
            expect(enter.stdout).toContain('Could not confirm what is live in the store for ios');
            expect(enter.stdout).toContain('Raise them anyway? [y/N]');
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=0.0.0');

            sh('propose_min_versions "$REPLY_TEXT" 3.1.0 "android=3.0.0"', 'y\n', unknown);
            expect(minimums()).toBe('desktop=0.0.0 android=0.0.0 ios=3.0.0');

            const known = sh('propose_min_versions "$REPLY_TEXT" 3.1.0 "ios=3.0.0"', '\n', 'MINVERSION: android=3.0.0 desktop=3.1.0');
            expect(known.stdout).toContain('Could not confirm what is live in the store for android');
            const both = sh('propose_min_versions "$REPLY_TEXT" 3.1.0 "android=3.0.0"', '\n', 'MINVERSION: desktop=3.1.0 android=3.0.0');
            expect(both.stdout).toContain('Raise them? [Y/n]');
            expect(minimums()).toBe('desktop=3.1.0 android=3.0.0 ios=3.0.0');
        });
    });
});

describe('store-versions.sh', () => {
    it("reads the version off a Play listing, and nothing when it can't tell", () => {
        expect(sh('store_parse_play', PLAY_PAGE).stdout).toBe('3.0.0\n');
        expect(sh('store_parse_play', `${PLAY_PAGE}${PLAY_PAGE}`).stdout).toBe('3.0.0\n');
        expect(sh('store_parse_play', PLAY_PAGE.replace('3.0.0', '3.0')).stdout).toBe('');
        expect(sh('store_parse_play', `${PLAY_PAGE}${PLAY_PAGE.replace('3.0.0', '2.25.0')}`).stdout).toBe('');
        expect(sh('store_parse_play', '<html>We are sorry, the requested URL was not found</html>').stdout).toBe('');
        expect(sh('store_parse_play', '')).toMatchObject({ status: 0, stdout: '' });
    });

    it('reads the App Store lookup: a version, none, or nothing', () => {
        expect(sh('store_parse_appstore', '\n\n\n{\n "resultCount":0,\n "results": []\n}\n').stdout).toBe('none\n');
        const found =
            '{\n "resultCount":1,\n "results": [\n{"minimumOsVersion":"15.0", "trackName":"aloud", ' +
            '"version":"3.1.0", "currentVersionReleaseDate":"2026-12-20T08:00:00Z"}]\n}';
        expect(sh('store_parse_appstore', found).stdout).toBe('3.1.0\n');
        expect(sh('store_parse_appstore', found.replace('"version":"3.1.0"', '"version" : "3.1.1"')).stdout).toBe('3.1.1\n');
        expect(sh('store_parse_appstore', found.replace('"version":"3.1.0", ', '')).stdout).toBe('');
        expect(sh('store_parse_appstore', '<html>503 Service Unavailable</html>').stdout).toBe('');
        expect(sh('store_parse_appstore', '')).toMatchObject({ status: 0, stdout: '' });
    });

    const LOOKUP_NONE = '{"resultCount":0,"results":[]}';
    const LOOKUP_LIVE = '{"resultCount":1,"results":[{"version":"3.1.0"}]}';

    function stamp(text: string): void {
        mkdirSync(join(dir, dirname(STAMP)), { recursive: true });
        writeFileSync(join(dir, STAMP), text);
    }

    it('reports each phone in one line, and the ceilings from the same lookup', () => {
        writeFileSync(join(dir, 'play.html'), PLAY_PAGE);
        writeFileSync(join(dir, 'lookup.json'), LOOKUP_NONE);
        expect(sh('store_versions_report; store_ceilings').stdout).toBe(
            'android: 3.0.0 live on Play\n' +
                'ios: not on the App Store; no TestFlight upload recorded on this Mac\n' +
                'android=3.0.0\n'
        );

        stamp('3.0.0 2026-12-17\n');
        expect(sh('store_versions_report; store_ceilings').stdout).toBe(
            'android: 3.0.0 live on Play\n' +
                'ios: not on the App Store; last TestFlight upload from this Mac: 3.0.0 on 2026-12-17\n' +
                'android=3.0.0 ios=3.0.0\n'
        );

        // On the App Store, its version wins over a later TestFlight upload.
        stamp('3.2.0 2026-12-30\n');
        writeFileSync(join(dir, 'lookup.json'), LOOKUP_LIVE);
        expect(sh('store_versions_report; store_ceilings').stdout).toBe(
            'android: 3.0.0 live on Play\nios: 3.1.0 live on the App Store\nandroid=3.0.0 ios=3.1.0\n'
        );
    });

    it('says unknown when a lookup fails, and leaves that platform out of the ceilings', () => {
        stamp('3.0.0 2026-12-17\n');
        expect(sh('store_versions_report; store_ceilings').stdout).toBe(
            'android: unknown (the Play page could not be read)\nios: unknown (the App Store lookup failed)\n\n'
        );
        writeFileSync(join(dir, 'lookup.json'), LOOKUP_NONE);
        stamp('not a version\n');
        expect(sh('store_versions_report; store_ceilings').stdout).toBe(
            'android: unknown (the Play page could not be read)\n' +
                'ios: not on the App Store; no TestFlight upload recorded on this Mac\n\n'
        );
    });

    it('fetches once per shell when the lookup runs there first', () => {
        const counting = [
            'store_fetch_play() { echo x >> fetches; cat play.html; }',
            'store_fetch_appstore() { echo x >> fetches; cat lookup.json; }',
        ].join('\n');
        writeFileSync(join(dir, 'play.html'), PLAY_PAGE);
        writeFileSync(join(dir, 'lookup.json'), LOOKUP_NONE);
        const res = sh(`${counting}\nstore_lookup\nr=$(store_versions_report)\nc=$(store_ceilings)\necho "$c"; wc -l < fetches`);
        expect(res.stdout.split('\n').map((l) => l.trim())).toEqual(['android=3.0.0', '2', '']);
    });

    it('records a TestFlight upload beside the archive, where the archive step does not delete it', () => {
        expect(sh('store_record_testflight 3.0.0').status).toBe(0);
        const today = sh('date +%Y-%m-%d').stdout.trim();
        expect(readFileSync(join(dir, STAMP), 'utf8')).toBe(`3.0.0 ${today}\n`);
        expect(sh('store_testflight').stdout).toBe(`3.0.0 ${today}\n`);
        expect(dirname(STAMP)).toBe('ts/ios/App/archive');
        const archive = readFileSync(join(here, '../../scripts/release/ios-archive.sh'), 'utf8');
        expect(archive).toContain('rm -rf "$ARCHIVE"');
        expect(archive).toContain('ARCHIVE=$IOS_DIR/archive/App.xcarchive');
    });
});
