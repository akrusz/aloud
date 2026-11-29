/**
 * Developer capture of finished sessions in a browser (dev-mode.ts
 * isSessionFilesDebug). A web session lives only in localStorage, where
 * nothing outside the browser can read it; with the flag on, each session's
 * final save to History also downloads it as aloud-session-<id>.json, the
 * state exactly as stored, `run` included.
 *
 * Browser only. The desktop shell already writes a file per session
 * (backend-session-store.ts), and on a phone saveTextFile opens the system
 * save picker, which must not come up at the end of a meditation.
 */

import type { SessionState } from '../../src/facilitation/index.js';
import { isSessionFilesDebug } from './dev-mode.js';
import { saveTextFile } from './file-export.js';
import { isCapacitor, isTauri } from './is-desktop.js';

/** Whether this platform downloads session files at all: the Developer
 *  checkbox shows only where it does something. */
export function sessionFilesSupported(): boolean {
    return !isTauri() && !isCapacitor();
}

/** Download the session just saved, when the flag is on. Never throws or
 *  waits: a failure is logged and the session ends as it would anyway. */
export function downloadSessionFile(state: SessionState): void {
    if (!isSessionFilesDebug() || !sessionFilesSupported()) return;
    try {
        saveTextFile(
            `aloud-session-${state.sessionId}.json`,
            JSON.stringify(state, null, 2),
            'application/json'
        ).catch((err: unknown) => console.warn('Session file download failed', err));
    } catch (err) {
        console.warn('Session file download failed', err);
    }
}
