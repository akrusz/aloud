/**
 * Where saved sessions are found on the Mac, and reading them for report.ts.
 * Reads only.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { dedupe, sessionsInText, timedSession, type TimedSession } from './report.js';

/** The desktop app's sessions, the dev build's too (the same app id). */
export const DESKTOP_SESSIONS = join(homedir(), 'Library/Application Support/app.aloud.meditation/sessions');
const DOWNLOADS = join(homedir(), 'Downloads');
/** History > Export sessions (any platform), and a browser's per-session
 *  downloads (Settings > Developer > Save each session as a file). */
const EXPORT_NAME = /^aloud-sessions?-.*\.json$/;
const ANDROID_APP = 'app.aloud.meditation';

export interface Read {
    sessions: TimedSession[];
    /** Distinct sessions read, timed or not. */
    sessionsSeen: number;
    sources: string[];
}

/** Files read together, under one name in the report. */
export interface Source {
    label: string;
    files: string[];
}

/** The files a path stands for: itself, or a folder's .json and .xml files. */
export function filesAt(path: string): string[] {
    if (!existsSync(path)) return [];
    if (!statSync(path).isDirectory()) return [path];
    return readdirSync(path)
        .filter((n) => /\.(json|xml)$/.test(n))
        .sort()
        .map((n) => join(path, n));
}

/** What is read with no paths given: the desktop app's sessions and any
 *  exports in ~/Downloads. */
export function defaultSources(): Source[] {
    const exports = existsSync(DOWNLOADS)
        ? readdirSync(DOWNLOADS)
              .filter((n) => EXPORT_NAME.test(n))
              .sort()
              .map((n) => join(DOWNLOADS, n))
        : [];
    return [
        { label: 'the desktop app', files: filesAt(DESKTOP_SESSIONS) },
        { label: 'exports in ~/Downloads', files: exports },
    ];
}

/** A path given on the command line, as a source. */
export function pathSource(path: string): Source {
    return { label: path.replace(homedir(), '~'), files: filesAt(path) };
}

/** The Android app's storage, pulled over USB. A debug build only: Android
 *  refuses run-as on a release build, and the reason comes back instead. */
export function pullPhoneStorage(): { text: string } | { error: string } {
    const r = spawnSync('adb', ['exec-out', 'run-as', ANDROID_APP, 'cat', 'shared_prefs/CapacitorStorage.xml'], {
        encoding: 'utf8',
        maxBuffer: 512 * 1024 * 1024,
    });
    if (r.error) return { error: `adb did not run (${r.error.message})` };
    if (r.status !== 0 || !r.stdout.trimStart().startsWith('<')) {
        return { error: (r.stderr || r.stdout).trim().split('\n')[0] || `adb exited ${r.status}` };
    }
    return { text: r.stdout };
}

/** Every session in `sources` and `texts` (already read, labelled), one copy
 *  of each. */
export function readSessions(
    sources: readonly Source[],
    texts: ReadonlyArray<{ label: string; text: string }> = []
): Read {
    const seen = new Set<string>();
    const timed: TimedSession[] = [];
    const read: string[] = [];
    const take = (text: string): number => {
        const raws = sessionsInText(text);
        for (const raw of raws) {
            const id = (raw as { sessionId?: unknown } | null)?.sessionId;
            if (typeof id === 'string') seen.add(id);
            const t = timedSession(raw);
            if (t) timed.push(t);
        }
        return raws.length;
    };
    for (const { label, files } of sources) {
        let n = 0;
        for (const file of files) n += take(readFileSync(file, 'utf8'));
        if (files.length > 0) read.push(`${label} (${n})`);
    }
    for (const { label, text } of texts) read.push(`${label} (${take(text)})`);
    return { sessions: dedupe(timed), sessionsSeen: seen.size, sources: read };
}
