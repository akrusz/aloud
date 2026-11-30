/**
 * Listening to the stored voice-picker previews (server/preview-clips/) and
 * marking the good ones `heard` in their manifest. The CLI is
 * scripts/hear-preview-clips.ts; the player, the keys and the date come in
 * through HearDeps so a test can stand in for all three.
 */

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join, relative, resolve } from 'node:path';

import type { PreviewLang } from '../../src/providers/preview-clips.js';
import { serializeManifest, type ClipManifest } from './plan.js';

export interface PreviewTake {
    voice: string;
    lineId: string;
    lang: PreviewLang;
    text: string;
    file: string;
    heard?: string;
}

const LANGUAGE: Record<PreviewLang, string> = { en: 'English', zh: 'Chinese' };

/** Every take the manifest names, by voice and then line. */
export function previewTakes(manifest: ClipManifest): PreviewTake[] {
    return Object.entries(manifest.voices)
        .sort(([a], [b]) => a.localeCompare(b))
        .flatMap(([voice, entry]) =>
            Object.entries(entry.clips)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([lineId, clip]) => ({
                    voice,
                    lineId,
                    lang: lineId === 'preview-zh' ? ('zh' as const) : ('en' as const),
                    text: clip.text,
                    file: clip.file,
                    ...(clip.heard ? { heard: clip.heard } : {}),
                }))
        );
}

export function takesToHear(takes: readonly PreviewTake[], lang: PreviewLang, all: boolean): PreviewTake[] {
    return takes.filter((t) => t.lang === lang && (all || !t.heard));
}

/** "4 unheard: 0 English, 4 Chinese", or null when every take is heard. */
export function unheardSummary(manifest: ClipManifest): string | null {
    const unheard = previewTakes(manifest).filter((t) => !t.heard);
    if (!unheard.length) return null;
    const count = (lang: PreviewLang) => `${unheard.filter((t) => t.lang === lang).length} ${LANGUAGE[lang]}`;
    return `${unheard.length} unheard: ${count('en')}, ${count('zh')}`;
}

export function readPreviewManifest(path: string): ClipManifest {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<ClipManifest> | null;
    if (!parsed?.voices || typeof parsed.voices !== 'object') throw new Error(`${path} has no "voices" object`);
    return parsed as ClipManifest;
}

export function renderCommand(take: PreviewTake): string {
    return `scripts/voice/render-clips.sh --voice ${take.voice} --only ${take.lineId} --force --yes`;
}

export interface HearDeps {
    manifestPath: string;
    clipsDir: string;
    write: (text: string) => void;
    /** Plays a file to its end; null when there is no player. */
    play: ((path: string) => Promise<void>) | null;
    /** The next key pressed: '\r' for Enter. */
    key: () => Promise<string>;
    /** YYYY-MM-DD. */
    today: () => string;
}

const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..', '..');

function shown(path: string): string {
    const rel = relative(REPO_ROOT, path);
    return rel.startsWith('..') ? path : rel;
}

/** Runs the CLI on `argv` and returns its exit code. */
export async function hear(argv: readonly string[], deps: HearDeps): Promise<number> {
    let lang: PreviewLang = 'en';
    let all = false;
    let list = false;
    for (const arg of argv) {
        if (arg === '--zh') lang = 'zh';
        else if (arg === '--all') all = true;
        else if (arg === '--list') list = true;
        else {
            deps.write(`clips:hear: unknown argument "${arg}" (flags: --zh, --all, --list)\n`);
            return 1;
        }
    }
    const manifest = readPreviewManifest(deps.manifestPath);
    const takes = previewTakes(manifest);
    const pathOf = (take: PreviewTake) => resolve(deps.clipsDir, take.file);
    const missing = (take: PreviewTake) => !existsSync(pathOf(take));

    if (list) {
        const unheard = takes.filter((t) => !t.heard);
        for (const t of unheard)
            deps.write(`${t.voice.padEnd(9)}${LANGUAGE[t.lang].padEnd(9)}${shown(pathOf(t))}${missing(t) ? '  (file missing)' : ''}\n`);
        deps.write(`${unheardSummary(manifest) ?? 'Every preview take has been heard'}.\n`);
        return 0;
    }

    const queue = takesToHear(takes, lang, all);
    if (!queue.length) {
        const other: PreviewLang = lang === 'en' ? 'zh' : 'en';
        const waiting = takesToHear(takes, other, false).length;
        const pointer = waiting ? ` (${waiting} ${LANGUAGE[other]}: scripts/voice/hear-clips.sh${other === 'zh' ? ' --zh' : ''})` : '';
        deps.write(`No ${all ? '' : 'unheard '}${LANGUAGE[lang]} preview takes${pointer}.\n`);
        return 0;
    }
    deps.write(`${queue.length} ${LANGUAGE[lang]} preview take${queue.length === 1 ? '' : 's'} to hear.\n`);
    if (!deps.play) deps.write('No audio player found (afplay, ffplay): play each file yourself.\n');

    const tally = { heard: 0, skipped: 0, bad: 0 };
    let changed = false;
    const entryOf = (take: PreviewTake) => manifest.voices[take.voice]!.clips[take.lineId]!;
    const save = () => {
        writeFileSync(deps.manifestPath, serializeManifest(manifest));
        changed = true;
    };
    walk: for (const [i, take] of queue.entries()) {
        deps.write(`\n${take.voice}, ${LANGUAGE[take.lang]} (${i + 1} of ${queue.length})${take.heard ? `, heard ${take.heard}` : ''}\n`);
        deps.write(`  "${take.text}"\n`);
        if (missing(take)) {
            deps.write(`  File missing: ${shown(pathOf(take))} (scripts/voice/check-clips.sh)\n`);
            tally.skipped++;
            continue;
        }
        for (let playIt = true; ; ) {
            if (!deps.play) deps.write(`  ${pathOf(take)}\n`);
            else if (playIt) await deps.play(pathOf(take));
            playIt = false;
            deps.write('  Enter good, r replay, s skip, x bad, q quit: ');
            const key = await deps.key().catch(() => 'q');
            if (key === '\r' || key === '\n') {
                entryOf(take).heard = deps.today();
                save();
                deps.write('good\n');
                tally.heard++;
                break;
            } else if (key === 'r' || key === 'R') {
                deps.write('replay\n');
                playIt = true;
            } else if (key === 's' || key === 'S') {
                deps.write('skipped\n');
                tally.skipped++;
                break;
            } else if (key === 'x' || key === 'X') {
                if (entryOf(take).heard) {
                    delete entryOf(take).heard;
                    save();
                }
                deps.write(`bad, left unheard. A new take:\n    ${renderCommand(take)}\n`);
                tally.bad++;
                break;
            } else if (key === 'q' || key === 'Q' || key === '\u0003' || key === '\u0004') {
                deps.write('quit\n');
                break walk;
            } else {
                deps.write('\n');
            }
        }
    }
    deps.write(`\n${tally.heard} good, ${tally.skipped} skipped, ${tally.bad} bad.\n`);
    if (changed) deps.write(`Commit ${shown(deps.manifestPath)}.\n`);
    return 0;
}

// ---------------------------------------------------------------------------
// The terminal's side, for the CLI
// ---------------------------------------------------------------------------

function onPath(command: string): boolean {
    return (process.env['PATH'] ?? '').split(delimiter).some((dir) => dir && existsSync(join(dir, command)));
}

export function findPlayer(): ((path: string) => Promise<void>) | null {
    const players: [string, string[]][] = [
        ['afplay', []],
        ['ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet']],
    ];
    const found = players.find(([command]) => onPath(command));
    if (!found) return null;
    const [command, args] = found;
    return (path) =>
        new Promise((done) => {
            const child = spawn(command, [...args, path], { stdio: 'ignore' });
            child.on('exit', () => done());
            child.on('error', () => done());
        });
}

/** Single keys from a terminal in raw mode. A key pressed while nobody is
 *  waiting (while a take plays) is dropped, so a second Enter can't approve
 *  the next take before it has been heard. */
export function terminalKeys(): { key: () => Promise<string>; close: () => void } {
    const stdin = process.stdin;
    let waiting: ((key: string) => void) | null = null;
    const onData = (chunk: string) => {
        const done = waiting;
        waiting = null;
        done?.(chunk[0] ?? '');
    };
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    stdin.resume();
    return {
        key: () => new Promise((done) => (waiting = done)),
        close: () => {
            stdin.off('data', onData);
            stdin.setRawMode(false);
            stdin.pause();
        },
    };
}

export function localDate(now = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
