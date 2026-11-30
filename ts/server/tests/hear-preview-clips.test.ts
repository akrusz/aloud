import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { hear, previewTakes, takesToHear, unheardSummary, type HearDeps } from '../scripts/voice-clips/hear.js';
import {
    newTakeEntry,
    planClips,
    pruneManifest,
    relevelledEntry,
    serializeManifest,
    type ClipManifest,
    type HouseVoice,
} from '../scripts/voice-clips/plan.js';

const EN = "Welcome to aloud. I'll be your facilitator.";
const ZH = '欢迎来到 aloud。我是你的引导者。';

function manifest(): ClipManifest {
    const details = { gender: 'female', fixedPace: true };
    return {
        voices: {
            Harper: {
                ...details,
                language: 'en',
                clips: {
                    'preview-en': { file: 'harper-en.11111111.mp3', text: EN, levelled: true, heard: '2026-11-30' },
                    'preview-zh': { file: 'harper-zh.22222222.mp3', text: ZH, levelled: true },
                },
            },
            Ethan: {
                ...details,
                language: 'en',
                clips: {
                    'preview-en': { file: 'ethan-en.33333333.mp3', text: EN, levelled: true },
                    'preview-zh': { file: 'ethan-zh.44444444.mp3', text: ZH, levelled: true },
                },
            },
            Xiaoyue: {
                ...details,
                language: 'zh',
                clips: { 'preview-zh': { file: 'xiaoyue-zh.55555555.mp3', text: ZH, levelled: true } },
            },
        },
    };
}

let dir: string;
let manifestPath: string;

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'hear-preview-'));
    manifestPath = join(dir, 'manifest.json');
    writeFileSync(manifestPath, serializeManifest(manifest()));
    for (const t of previewTakes(manifest())) writeFileSync(join(dir, t.file), 'mp3');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A run with a fake player that records what it played and keys pressed in order. */
async function run(argv: string[], keys: string[], opts: { player?: boolean } = {}) {
    let out = '';
    const played: string[] = [];
    const deps: HearDeps = {
        manifestPath,
        clipsDir: dir,
        write: (text) => (out += text),
        play: opts.player === false ? null : async (path) => void played.push(path),
        key: async () => keys.shift() ?? 'q',
        today: () => '2026-12-01',
    };
    const code = await hear(argv, deps);
    const saved = JSON.parse(readFileSync(manifestPath, 'utf8')) as ClipManifest;
    return { code, out, played: played.map((p) => p.slice(dir.length + 1)), saved };
}

describe('preview takes and their heard marks', () => {
    it('selects the unheard takes of one language, or all of it', () => {
        const takes = previewTakes(manifest());
        const ids = (ts: typeof takes) => ts.map((t) => `${t.voice}/${t.lineId}`);
        expect(ids(takesToHear(takes, 'en', false))).toEqual(['Ethan/preview-en']);
        expect(ids(takesToHear(takes, 'en', true))).toEqual(['Ethan/preview-en', 'Harper/preview-en']);
        expect(ids(takesToHear(takes, 'zh', false))).toEqual(['Ethan/preview-zh', 'Harper/preview-zh', 'Xiaoyue/preview-zh']);
        expect(unheardSummary(manifest())).toBe('4 unheard: 1 English, 3 Chinese');
    });

    it('--list prints each unheard take and a count by language, without playing anything', async () => {
        const { code, out, played } = await run(['--list'], []);
        expect(code).toBe(0);
        expect(played).toEqual([]);
        const lines = out.trimEnd().split('\n');
        expect(lines).toHaveLength(5);
        expect(lines[0]).toMatch(/^Ethan\s+English\s+\S*ethan-en\.33333333\.mp3$/);
        expect(lines.slice(1, 4).every((l) => /^\S+\s+Chinese\s+\S+\.mp3$/.test(l))).toBe(true);
        expect(lines[4]).toBe('4 unheard: 1 English, 3 Chinese.');
    });

    it('--list says so in one line when every take is heard', async () => {
        const all = manifest();
        for (const v of Object.values(all.voices)) for (const c of Object.values(v.clips)) c.heard = '2026-11-30';
        writeFileSync(manifestPath, serializeManifest(all));
        const { code, out } = await run(['--list'], []);
        expect(code).toBe(0);
        expect(out).toBe('Every preview take has been heard.\n');
    });

    it('Enter marks the take heard today and writes the manifest', async () => {
        const { code, out, played, saved } = await run([], ['\r']);
        expect(code).toBe(0);
        expect(played).toEqual(['ethan-en.33333333.mp3']);
        expect(out).toContain(`Ethan, English (1 of 1)\n  "${EN}"`);
        expect(saved.voices['Ethan']!.clips['preview-en']!.heard).toBe('2026-12-01');
        expect(saved.voices['Ethan']!.clips['preview-zh']!.heard).toBeUndefined();
        expect(saved.voices['Harper']!.clips['preview-en']!.heard).toBe('2026-11-30');
    });

    it('r replays, s skips, q stops, and none of them marks anything', async () => {
        const { played, saved } = await run(['--zh'], ['r', 's', 'q']);
        expect(played).toEqual(['ethan-zh.44444444.mp3', 'ethan-zh.44444444.mp3', 'harper-zh.22222222.mp3']);
        expect(readFileSync(manifestPath, 'utf8')).toBe(serializeManifest(manifest()));
        expect(saved.voices['Xiaoyue']!.clips['preview-zh']!.heard).toBeUndefined();
    });

    it('x leaves the take unheard and prints the command for a new take', async () => {
        const { out, saved } = await run([], ['x']);
        expect(out).toContain('scripts/voice/render-clips.sh --voice Ethan --only preview-en --force --yes');
        expect(saved.voices['Ethan']!.clips['preview-en']!.heard).toBeUndefined();
    });

    it('--all replays heard takes too, and x there takes the mark away', async () => {
        const { played, saved } = await run(['--all'], ['\r', 'x']);
        expect(played).toEqual(['ethan-en.33333333.mp3', 'harper-en.11111111.mp3']);
        expect(saved.voices['Ethan']!.clips['preview-en']!.heard).toBe('2026-12-01');
        expect(saved.voices['Harper']!.clips['preview-en']!.heard).toBeUndefined();
    });

    it('prints the absolute path when there is no player', async () => {
        const { out } = await run([], ['s'], { player: false });
        expect(out).toContain('No audio player found');
        expect(out).toContain(`  ${join(dir, 'ethan-en.33333333.mp3')}\n`);
    });

    it('says so in one line when the language has nothing to hear', async () => {
        const heard = manifest();
        heard.voices['Ethan']!.clips['preview-en']!.heard = '2026-11-30';
        writeFileSync(manifestPath, serializeManifest(heard));
        const { code, out, played } = await run([], []);
        expect(code).toBe(0);
        expect(played).toEqual([]);
        expect(out).toBe('No unheard English preview takes (3 Chinese: scripts/voice/hear-clips.sh --zh).\n');
    });

    it('refuses an unknown flag', async () => {
        expect((await run(['--zn'], [])).code).toBe(1);
    });
});

describe('the render keeps a heard mark only on a file it leaves alone', () => {
    const harper: HouseVoice = { name: 'Harper', language: 'en', gender: 'female', providerVoiceId: 'x', style: 'calm' };
    const fileFor = (_v: HouseVoice, id: string) => manifest().voices['Harper']!.clips[id]!.file;

    it('plans a heard take as current and prunes and writes it with its mark', () => {
        const m = manifest();
        const plan = planClips([harper], ['preview-en'], () => EN, m, () => true, fileFor);
        expect(plan.map((t) => t.status)).toEqual(['current']);
        const pruned = pruneManifest(m, [harper, { ...harper, name: 'Ethan' }, { ...harper, name: 'Xiaoyue', language: 'zh' }], ['preview-en', 'preview-zh']);
        expect(pruned.manifest.voices['Harper']!.clips['preview-en']!.heard).toBe('2026-11-30');
        expect(serializeManifest(pruned.manifest)).toContain('"heard": "2026-11-30"');
    });

    it('writes a new take, a forced one under the same name included, without it', () => {
        const old = manifest().voices['Harper']!.clips['preview-en']!;
        const entry = newTakeEntry({ file: old.file, text: EN, levelled: true, faults: [] });
        expect(entry).toEqual({ file: old.file, text: EN, levelled: true });
    });

    it('drops it when a gain change moves the take to a new file', () => {
        const old = { ...manifest().voices['Harper']!.clips['preview-en']!, suspect: true as const, gainDb: 1 };
        expect(relevelledEntry(old, 'harper-en.99999999.mp3', 2)).toEqual({
            file: 'harper-en.99999999.mp3',
            text: EN,
            levelled: true,
            suspect: true,
            gainDb: 2,
        });
    });
});
