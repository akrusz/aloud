/**
 * Listen to the stored voice-picker previews nobody has heard yet, one at a
 * time, and mark the good ones `heard` in server/preview-clips/manifest.json.
 * A new take (`scripts/voice/render-clips.sh`) starts unheard. From anywhere in the
 * repo (`npm run clips:hear` in ts/ works too):
 *
 *   scripts/voice/hear-clips.sh           # the unheard English takes
 *   scripts/voice/hear-clips.sh --zh      # the unheard Chinese takes
 *   scripts/voice/hear-clips.sh --all     # heard ones too
 *   scripts/voice/hear-clips.sh --list    # no audio: what is unheard, both languages
 *
 * Keys: Enter good (marks it heard today), r replay, s skip, x bad (prints
 * the command for a new take), q quit. Plays with afplay or ffplay; with
 * neither it prints each file's path.
 */

import { resolve } from 'node:path';

import { PREVIEW_CLIPS_DIR } from '../src/providers/preview-clips.js';
import { findPlayer, hear, localDate, terminalKeys } from './voice-clips/hear.js';

const argv = process.argv.slice(2);
const walks = !argv.includes('--list');
if (walks && !process.stdin.isTTY) {
    console.error('clips:hear: needs a terminal to read keys (--list works anywhere).');
    process.exit(1);
}
const keys = walks ? terminalKeys() : null;
try {
    process.exitCode = await hear(argv, {
        manifestPath: resolve(PREVIEW_CLIPS_DIR, 'manifest.json'),
        clipsDir: PREVIEW_CLIPS_DIR,
        write: (text) => process.stdout.write(text),
        play: findPlayer(),
        key: () => keys?.key() ?? Promise.resolve('q'),
        today: () => localDate(),
    });
} finally {
    keys?.close();
}
