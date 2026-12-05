/**
 * Hidden developer mode.
 *
 * Toggled by tapping the About-box version line 7 times; persisted in
 * localStorage. Gates the Settings Developer section and the check-in debug
 * HUD. No ordinary settings checkbox, so a fresh install never sees it.
 *
 * SECURITY: dev mode only gates debug conveniences harmless anywhere (a pacing
 * HUD, a fake update banner). The dev-BUILD-only overrides (?mode=, ?dev cloud
 * bypass) keep their compile-time import.meta.env.DEV gate in app-mode.ts, so
 * enabling dev mode in a release build cannot reach them.
 */

const DEV_MODE_KEY = 'aloud:devMode';
const DEBUG_CHECKIN_KEY = 'aloud:debugCheckin';
const DEBUG_AEC_OFF_KEY = 'aloud:debugAecOff';
const JEV_CLASSIFIERS_KEY = 'aloud:jevClassifiers';
const DEBUG_STT_CLIPS_KEY = 'aloud:debugSttClips';
const DEBUG_STT_FULL_PASSES_KEY = 'aloud:debugSttFullPasses';
const DEBUG_SESSION_FILES_KEY = 'aloud:debugSessionFiles';
const SETUP_CARDS_KEY = 'aloud:setupCards';

/** A '1'-valued localStorage flag. Storage unavailable reads as off, and a
 *  write just doesn't persist. */
function readFlag(key: string): boolean {
    try {
        return localStorage.getItem(key) === '1';
    } catch {
        return false;
    }
}

function writeFlag(key: string, on: boolean): void {
    try {
        if (on) localStorage.setItem(key, '1');
        else localStorage.removeItem(key);
    } catch {
        /* ignore */
    }
}

/** Taps on the About-box version line needed to toggle dev mode. */
export const DEV_MODE_TAPS = 7;

export function isDevMode(): boolean {
    return readFlag(DEV_MODE_KEY);
}

export function setDevMode(on: boolean): void {
    writeFlag(DEV_MODE_KEY, on);
}

/**
 * The query typed into the Developer section's URL-params field, without its
 * `?`. The field stands in for the URL bar the desktop and mobile shells lack,
 * so `mode=web&dev`, `?mode=web&dev` and a pasted full URL all mean the same.
 */
export function typedUrlParams(raw: string): string {
    const typed = raw.trim();
    const mark = typed.indexOf('?');
    const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(typed);
    const query = mark >= 0 ? typed.slice(mark + 1) : isUrl ? '' : typed;
    return query.replace(/#.*$/, '').replace(/^&+|&+$/g, '');
}

/**
 * Adopt a `?debug=checkin` (also `1`, `true`, `pacing`) URL param for the tab;
 * `?debug=off` drops it again. Called once at boot (main.ts): the HUD is
 * decided when a session mounts, by which time the router has long since
 * stripped the query off the URL.
 */
export function adoptCheckinDebugParam(): void {
    try {
        const q = new URLSearchParams(location.search).get('debug');
        if (q === null) return;
        if (/^(1|true|checkin|pacing)$/i.test(q)) sessionStorage.setItem(DEBUG_CHECKIN_KEY, '1');
        else if (/^(0|off)$/i.test(q)) sessionStorage.removeItem(DEBUG_CHECKIN_KEY);
    } catch {
        /* no URL or storage to work with */
    }
}

/** Mount the check-in/[WAIT] HUD: the persisted toggle, or the URL param
 *  adopted for this tab. */
export function isCheckinDebugOn(): boolean {
    try {
        if (sessionStorage.getItem(DEBUG_CHECKIN_KEY) === '1') return true;
    } catch {
        /* fall through to the persisted toggle */
    }
    return readFlag(DEBUG_CHECKIN_KEY);
}

/** The persisted toggle alone: what the Developer checkbox renders, since a
 *  URL param shouldn't show as a checked setting. */
export function getCheckinDebugSetting(): boolean {
    return readFlag(DEBUG_CHECKIN_KEY);
}

export function setCheckinDebug(on: boolean): void {
    writeFlag(DEBUG_CHECKIN_KEY, on);
}

/** Developer switch: open the cloud-STT capture stream with
 *  echoCancellation:false. On Android, EC puts the WebView in
 *  MODE_IN_COMMUNICATION, so TTS during a cloud sit plays on the call stream
 *  (meditation-pal-0ecr); this is the experiment that measures what the
 *  platform AEC was buying us (judge by the "[vad] tts window" lines). Applies
 *  at the next capture, i.e. the next session. */
export function isAecOffDebug(): boolean {
    return readFlag(DEBUG_AEC_OFF_KEY);
}

export function setAecOffDebug(on: boolean): void {
    writeFlag(DEBUG_AEC_OFF_KEY, on);
}

/** Developer switch: keep each transcription pass's audio and transcript and
 *  download them when the sit ends (stt-clip-recorder.ts). */
export function isSttClipsDebug(): boolean {
    return readFlag(DEBUG_STT_CLIPS_KEY);
}

export function setSttClipsDebug(on: boolean): void {
    writeFlag(DEBUG_STT_CLIPS_KEY, on);
}

/** Developer switch: a browser downloads each session's JSON as it is saved
 *  to History (session-file-log.ts). */
export function isSessionFilesDebug(): boolean {
    return readFlag(DEBUG_SESSION_FILES_KEY);
}

export function setSessionFilesDebug(on: boolean): void {
    writeFlag(DEBUG_SESSION_FILES_KEY, on);
}

/** Developer switch: the setup screen opens on the preset cards
 *  (setup-cards.ts, meditation-pal-qavo) and the welcome card stays away.
 *  Read when the setup screen mounts. Only in developer mode, so switching
 *  that off is a way back too. */
export function isSetupCardsOn(): boolean {
    return isDevMode() && readFlag(SETUP_CARDS_KEY);
}

/** The stored switch alone, for the Developer checkbox. */
export function getSetupCardsSetting(): boolean {
    return readFlag(SETUP_CARDS_KEY);
}

export function setSetupCards(on: boolean): void {
    writeFlag(SETUP_CARDS_KEY, on);
}

/** Soak-harness switch with no UI (soak/browser/scenarios.ts `pauses-full`
 *  seeds it): every STT pass sends the turn from its start, never
 *  incrementally (stt-picker.ts incrementalFor), for an A/B on one script.
 *  Read when the engine is built. */
export function isSttFullPassesDebug(): boolean {
    return readFlag(DEBUG_STT_FULL_PASSES_KEY);
}

/**
 * Jev on the silence classifiers, hosted sessions only (v36y). `on` is the
 * default: Jev decides, the LLM classifier is the fallback. `shadow` runs both
 * and acts on the LLM, for measuring a question change; `off` is the LLM alone.
 * Read at session start.
 */
export type JevClassifierMode = 'off' | 'shadow' | 'on';

export function getJevClassifierMode(): JevClassifierMode {
    try {
        const v = localStorage.getItem(JEV_CLASSIFIERS_KEY);
        return v === 'shadow' || v === 'off' ? v : 'on';
    } catch {
        return 'on';
    }
}

export function setJevClassifierMode(mode: JevClassifierMode): void {
    try {
        if (mode === 'on') localStorage.removeItem(JEV_CLASSIFIERS_KEY);
        else localStorage.setItem(JEV_CLASSIFIERS_KEY, mode);
    } catch {
        /* ignore */
    }
}
