/**
 * App-wide settings - cross-session defaults plus chrome (theme, text scale).
 * Distinct from SessionSetup (per-session intention, focuses, qualities); a
 * fresh setup view inherits these where it has no override.
 *
 * Persisted to KvStorage under one key, with no version normalization: added
 * fields get defaults from the loader, removed ones are silently dropped.
 *
 * Only an active pick is stored (fieldsToStore): a field nobody changed stays
 * out of storage and follows the default, including a default a later release
 * changes. A page that edits the whole object passes it to saveAppSettings,
 * which drops what merely equals the default; a caller that knows what was
 * chosen names it to patchAppSettings. Something resolved from the defaults at use (the voice,
 * defaultVoicePick) is resolved in memory and never saved as if picked.
 */

import { createKv } from './adapters/kv.js';
import { isCapacitor } from './is-desktop.js';
import { isWebMode } from './app-mode.js';
import type { KvStorage } from '../../src/platform/storage.js';
import type { Provider } from './settings.js';
import type { GazeObject } from './gaze-object.js';
import type { ParticleChoice } from './particle-kinds.js';
import type { SignatureSound } from './signature-sound.js';

export type ThemeMode = 'auto' | 'dark' | 'light';
export type TtsEngineChoice = 'cloud' | 'macos' | 'piper' | 'browser';
/** The aloud cloud STT choices, labelled by their model (GPT, Grok, and
 *  Parakeet, no longer offered), or Hybrid, which routes each pass to GPT or
 *  Parakeet (adapters/stt-picker.ts HOSTED_STT). Each id names a model family,
 *  not a version, so a stored pick outlives an upgrade. */
export type HostedSttChoice = 'aloud-gpt-transcribe' | 'aloud-hybrid' | 'aloud-parakeet' | 'aloud-grok';
/** Speech-to-text source. Always an explicit pick (no hidden "automatic") so
 *  the user controls where audio goes and knows when it costs credits. A stored
 *  null means the mode's flow default (resolveSttChoice in adapters/stt-picker). */
export type SttEngineChoice = 'whisper' | 'web-speech' | HostedSttChoice | 'capacitor';

/** When the facilitator checks in during silence: never, after a fixed
 *  interval (silenceCheckinSec), or model-set ('smart': the LLM prefixes
 *  [WAIT:Nm] to say how long the next silence stays protected, and may stay
 *  quiet). The model writes every check-in either way. */
export type CheckinTiming = 'none' | 'simple' | 'smart';

/** What the session clock reads out: time since the session started, the time
 *  of day, or a countdown to a set duration ('timer'). Tapping the clock opens
 *  the picker; the choice persists across sessions. */
export type SessionClockMode = 'elapsed' | 'wall' | 'timer';

export interface AppSettings {
    // Provider defaults for new sessions
    defaultProvider: Provider;
    defaultModel: string;
    /** On the hosted/website build, show bring-your-own-key providers (off by
     *  default - the hosted proxy is the intended path there). No effect on a
     *  local build, where BYOK is always shown. */
    enableByok: boolean;
    /** Show the expanded tier of hosted models (older and niche models kept for
     *  their distinct voices) in the model picker. Off by default so new users
     *  see a short curated list; toggled inline in the picker itself. */
    showAllModels: boolean;
    /** Keep an aloud cloud model pick after it leaves the curated shortlist,
     *  instead of moving it on (model-picker.ts followShortlist). */
    keepModelOffShortlist: boolean;

    // Look and feel
    /** The sound that opens and closes a session ('none' for neither). Read
     *  through resolveSignatureSound, so a retired preset falls to the default. */
    signatureSound: SignatureSound;
    textScale: number;
    themeMode: ThemeMode;
    /** What flies in a session on the light theme and on the dark: a kind,
     *  or 'season' for the calendar's (particle-kinds.ts). */
    particlesDay: ParticleChoice;
    particlesNight: ParticleChoice;
    /** What kasina gazing puts in the middle of the screen. */
    gazeObject: GazeObject;
    /** Show the live cloud credit balance during a session. Off by default: a
     *  ticking balance is distracting mid-meditation, and it's a tap away on the
     *  setup pill and in Settings. meditation-pal-14s. */
    showSessionBalance: boolean;
    sessionClockMode: SessionClockMode;
    /** Timer length in minutes, remembered so a daily 20-minute sit re-arms
     *  itself. Only meaningful under sessionClockMode 'timer'. */
    sessionTimerMin: number;
    /** Show the clock readout during a session (default on). Independent of the
     *  mode ON PURPOSE: "run a 20 minute timer with no ticking clock, just tell
     *  me when" is a real ask, and hiding the readout must not disarm the
     *  timer's spoken notices. */
    showSessionClock: boolean;
    /** End the session once the timer's closing word has been spoken (default
     *  off: the timer only says the time is up and the sit stays open). Either
     *  way nothing ends the session without a spoken close. */
    endSessionOnTimer: boolean;
    /** Keep a local log of sessions (default on). When on, every turn autosaves
     *  without an LLM summary, so a crash or going offline still leaves a
     *  recoverable transcript (the detailed summary is generated only on a clean
     *  end). When off, the end-session dialog still offers a one-tap save. */
    saveSessionLogs: boolean;
    /** The phone apps only: let the phone's backup (Google's or iCloud, and a
     *  transfer to a new phone) carry saved sessions and settings, never the
     *  sign-in or own keys. Off by default. Read straight out of the stored
     *  settings by DeviceBackupAgent.java on Android and by ios-kv.ts on iOS,
     *  both taking a missing field as off: a default changed here would not
     *  reach them. */
    deviceBackup: boolean;
    /** When continuing a saved session, seed the model's context from the stored
     *  recap + last few exchanges instead of replaying the whole transcript, so
     *  a long session resumes for a few cents. The UI still shows the full
     *  transcript. Default on. */
    resumeFromSummary: boolean;
    /** Auto-save and end after this many minutes of no user activity: an open
     *  session keeps listening and checking in, slowly burning cloud TTS/STT
     *  credit. Default on; minutes clamped 10-300. */
    autoQuitAfterSilence: boolean;
    autoQuitSilenceMin: number;

    // TTS preferences
    ttsEngine: TtsEngineChoice;
    defaultVoice: string | null;
    defaultTtsRate: number;

    // Speech recognition
    language: string;
    /** Local Whisper model size, sent per stt request (with `language`) so the
     *  desktop shell downloads/loads the matching whisper.cpp model. Named
     *  sttWhisperModel (not the pre-2.4 `whisperModel`) ON PURPOSE: the old key
     *  never did anything and everyone has its 'small' default persisted -
     *  honoring it now would silently pull a 466 MB model for every desktop
     *  user. The rename drops stored values once; explicit picks stick. */
    sttWhisperModel: 'tiny' | 'base' | 'small' | 'medium' | 'large';
    /** Where speech-to-text runs, or null to use the mode's flow default. See
     *  SttEngineChoice + resolveSttChoice. */
    sttEngine: SttEngineChoice | null;
    /** The same for the sparse-speech modes (ModeSpec.sparseSpeech, today
     *  noting), kept apart (sttSettingKey): they hear one-word labels and no
     *  facilitator, so the phone's free recognizer is good enough there and is
     *  their mobile default, while the conversational modes default to aloud
     *  cloud. */
    sparseSttEngine: SttEngineChoice | null;
    /** Capture device (MediaDeviceInfo.deviceId) for the mic-capturing STT
     *  paths (Whisper / aloud cloud); null = the system default. Applied as an
     *  `ideal` constraint, so an unplugged saved mic falls back to the default
     *  instead of a dead mic. Web Speech and native mobile pick their own. */
    micDeviceId: string | null;
    /** Speculative (mid-pause) transcription passes for the mic-capturing STT
     *  paths: the live preview and the dangling-clause hold. Off saves the
     *  re-sent audio on hosted STT (roughly half its billed seconds) at the
     *  cost of a turn that can end at a mid-thought pause. Default on. */
    sttSpeculation: boolean;
    /** Quicker responses, where they cost something (quickRepliesOn): the
     *  reply is asked for during the pause. Off by default, since a reply
     *  dropped to someone who goes on is paid for. */
    quickReplies: boolean;

    // Pacing - used by both the session view's PacingController and
    // the STT adapter's client-side VAD.
    silenceBaseMs: number;
    silenceMaxMs: number;
    responseDelayMs: number;
    /**
     * Pause-detection window (VAD trailing-silence submit base + max) for the
     * Claude subscription, which streamed nothing when these were named, and
     * for any provider that doesn't stream. Subscription users pay
     * by subscription, so a too-early submit that a resumed utterance
     * supersedes (respondTo's turnGen/activeFullAbort) costs no money, and the
     * window is shorter than the streaming one to cut latency. It is not free:
     * a soft resumption does not cancel the pending reply, which then plays
     * over the meditator (base 1500 did that three times in one session,
     * meditation-pal-nt3s). Floored at 1s.
     */
    nonStreamingSilenceBaseMs: number;
    nonStreamingSilenceMaxMs: number;
    silenceCheckinSec: number;
    checkinTiming: CheckinTiming;
    /** Spoken commands on sessions that don't run on aloud cloud (BYOK, local):
     *  sends utterances to /cloud/v1/judge, which those sessions otherwise
     *  never touch, so it is a consent and defaults off. aloud cloud sessions
     *  ignore it (always on). See voice-commands.ts. */
    voiceCommandsViaCloud: boolean;
    /** Listen on the setup screen for "begin" and for changes to the setup
     *  (voice-start.ts). On by default; the mic never opens where that would
     *  raise a permission prompt (voiceStartBlocker). A new key, not the
     *  `voiceStart` that shipped off in 2.20.1: everyone who saved settings
     *  under that release holds a stored `false` they never chose. */
    setupVoice: boolean;
    /** The setup screen as one page with every option, instead of in steps
     *  (setup-steps.ts). Off for everyone until switched on in Settings. */
    fullSetup: boolean;
    /** The house voice that speaks the setup screen's lines when the session
     *  voice has no clips of its own (setup-speech.ts); null until the tour's
     *  voice step has been answered. */
    houseVoice: string | null;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
    defaultProvider: 'aloud',
    defaultModel: '',
    enableByok: false,
    showAllModels: false,
    keepModelOffShortlist: false,
    signatureSound: 'bloom',
    textScale: 1.0,
    themeMode: 'auto',
    particlesDay: 'season',
    particlesNight: 'season',
    gazeObject: 'orb',
    showSessionBalance: false,
    sessionClockMode: 'elapsed',
    sessionTimerMin: 20,
    showSessionClock: true,
    endSessionOnTimer: false,
    saveSessionLogs: true,
    deviceBackup: false,
    resumeFromSummary: true,
    autoQuitAfterSilence: true,
    autoQuitSilenceMin: 60,
    ttsEngine: 'cloud',
    defaultVoice: null,
    // 140, not the engines' neutral 160 (rate multiplier 1 = 160 wpm): the
    // neutral pace reads hurried for facilitation (dev + native-listener pass,
    // 2026-08-31).
    defaultTtsRate: 140,
    language: 'en',
    sttWhisperModel: 'base',
    sttEngine: null,
    sparseSttEngine: null,
    micDeviceId: null,
    sttSpeculation: true,
    quickReplies: false,
    silenceBaseMs: 3000,
    silenceMaxMs: 5000,
    responseDelayMs: 2000,
    nonStreamingSilenceBaseMs: 2500,
    nonStreamingSilenceMaxMs: 4000,
    silenceCheckinSec: 300,
    // Smart by default: the model paces the silences ([WAIT:Nm], guidance-biased
    // defaults).
    checkinTiming: 'smart',
    voiceCommandsViaCloud: false,
    setupVoice: true,
    fullSetup: false,
    houseVoice: null,
};

/**
 * Session languages on offer. Single source of truth: the Settings dropdown
 * renders these and `detectLocale()` validates against them.
 *
 * Deliberately just the languages the app actually FACILITATES in (canned
 * pools, prompt fragment, mute command - src/facilitation/language.ts). A
 * recognizer-only language half-works: STT hears you and the model usually
 * mirrors you, but every canned line stays English. The STT plumbing accepts
 * any 2-letter code, so adding a language is one row here plus its
 * facilitation strings.
 */
export const LANGUAGES: ReadonlyArray<[string, string]> = [
    ['en', 'English'],
    ['zh', '中文 (Beta)'],
];

const SUPPORTED_LANGUAGE_CODES = new Set(LANGUAGES.map(([code]) => code));

/** The browser's UI language as a supported 2-letter code, or 'en' when it
 *  isn't listed (or there's no navigator, e.g. in tests). */
export function detectLocale(): string {
    if (typeof navigator === 'undefined') return 'en';
    const base = (navigator.language || 'en').slice(0, 2).toLowerCase();
    return SUPPORTED_LANGUAGE_CODES.has(base) ? base : 'en';
}

const KEY = 'app:settings';
// Lazy: constructing a backend at module scope makes merely IMPORTING this file
// (or anything that re-exports through settings.ts) throw outside a browser,
// e.g. in a Node test that only wants a pure helper. Same as cloud-auth.ts.
let lazyKv: KvStorage | null = null;
function kv(): KvStorage {
    if (!lazyKv) lazyKv = createKv();
    return lazyKv;
}

/** What loadAppSettings gives a field nothing is stored for. */
function appDefaults(): AppSettings {
    // On a phone the setup screen's mic starts switched off: opening it there
    // puts Android into call audio (Bluetooth drops to call quality, other
    // apps' sound is affected) before anyone has asked for anything. The mic
    // still shows, and a tap switches it on for good. Language is seeded from
    // the browser locale.
    return { ...DEFAULT_APP_SETTINGS, setupVoice: !isCapacitor(), language: detectLocale() };
}

/** The stored object as written, {} when there is none or it can't be read
 *  (both load as the defaults). */
export function parseStoredSettings(raw: string | null): Record<string, unknown> {
    if (!raw) return {};
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
        return {};
    }
}

/**
 * What a save writes, given what is stored, the object being saved and the
 * defaults the loader would fill in. A field is written when it is already
 * stored (an active pick, kept even once it is back at the default) or when
 * it differs from its default; otherwise it stays out, so it follows the
 * default, today's and any later one. Stored fields `next` lacks are kept.
 */
export function fieldsToStore(
    stored: Readonly<Record<string, unknown>>,
    next: object,
    defaults: object
): Record<string, unknown> {
    const out: Record<string, unknown> = { ...stored };
    const fallback = defaults as Record<string, unknown>;
    for (const [field, value] of Object.entries(next)) {
        if (Object.hasOwn(stored, field) || !sameSetting(value, fallback[field])) out[field] = value;
    }
    return out;
}

/** Deep equality over JSON-shaped values: some settings are arrays or objects. */
function sameSetting(a: unknown, b: unknown): boolean {
    if (a === b) return true;
    if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
    const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => sameSetting((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

// Every write reads what is stored before writing, so writes run one at a
// time in the order asked. A load waits for the writes asked before it: a
// write lands a few turns after the call, and a view remounted straight after
// a save (a language change) must read it back.
let writes: Promise<void> = Promise.resolve();
function queueWrite(write: () => Promise<void>): Promise<void> {
    const done = writes.then(write);
    writes = done.catch(() => undefined);
    return done;
}

export async function loadAppSettings(): Promise<AppSettings> {
    await writes;
    const defaults = appDefaults();
    const parsed = parseStoredSettings(await kv().get(KEY)) as Partial<AppSettings>;
    // Language must be an offered code: the pre-c3a0 list had ~30, so a
    // stored 'es'/'ja' from that era normalizes back to the browser seed
    // rather than persisting invisibly under a select that can't show it.
    const language =
        parsed.language && SUPPORTED_LANGUAGE_CODES.has(parsed.language) ? parsed.language : defaults.language;
    return { ...defaults, ...parsed, language };
}

/** Set once keepEarlierProvider has looked at this install. */
const PROVIDER_KEPT_KEY = 'app:provider-kept';

/**
 * Through 3.0 the default provider was Ollama, on the desktop the only place
 * it could run, and a missing one was swapped for another and stored. So a
 * desktop install with settings stored and no provider among them was running
 * on Ollama: it keeps it, now that the default is aloud cloud. Looked at once,
 * on the first boot of a release with the new default: a new install stores
 * its settings without a provider too, and must not be taken for an old one
 * on its second launch.
 */
export function keepEarlierProvider(): Promise<void> {
    return queueWrite(async () => {
        if (isWebMode() || (await kv().get(PROVIDER_KEPT_KEY)) !== null) return;
        await kv().set(PROVIDER_KEPT_KEY, '1');
        const raw = await kv().get(KEY);
        if (raw === null) return;
        const stored = parseStoredSettings(raw);
        if (Object.hasOwn(stored, 'defaultProvider')) return;
        await kv().set(KEY, JSON.stringify({ ...stored, defaultProvider: 'ollama' }));
    });
}

/** Save the settings, storing only the active picks (fieldsToStore). */
export function saveAppSettings(settings: AppSettings): Promise<void> {
    return queueWrite(async () => {
        const raw = await kv().get(KEY);
        const out = fieldsToStore(parseStoredSettings(raw), settings, appDefaults());
        if (raw === null && Object.keys(out).length === 0) return;
        await kv().set(KEY, JSON.stringify(out));
    });
}

/**
 * Store what someone just chose, whatever its value: a choice that happens to
 * equal today's default ("twenty minutes") is still one, and saveAppSettings
 * cannot tell it from a field nobody touched. For the caller that knows which
 * fields were chosen; a page that edits a whole object uses saveAppSettings.
 */
export function patchAppSettings(patch: Partial<AppSettings>): Promise<void> {
    return queueWrite(async () => {
        const stored = parseStoredSettings(await kv().get(KEY));
        await kv().set(KEY, JSON.stringify({ ...stored, ...patch }));
    });
}

/** The fields the stored settings hold; every other one follows its default. */
export async function storedAppSettingFields(): Promise<ReadonlySet<string>> {
    await writes;
    return new Set(Object.keys(parseStoredSettings(await kv().get(KEY))));
}

/** Drop fields from the stored settings, so loadAppSettings fills them from
 *  the defaults again, today's and any later ones (settings-reset.ts). Removed,
 *  not written with the current default, which would freeze it. */
export function unsetAppSettings(fields: readonly (keyof AppSettings)[]): Promise<void> {
    return queueWrite(async () => {
        const raw = await kv().get(KEY);
        if (!raw) return;
        let stored: Record<string, unknown>;
        try {
            stored = JSON.parse(raw) as Record<string, unknown>;
        } catch {
            // Unreadable already loads as the defaults.
            return;
        }
        for (const field of fields) delete stored[field];
        await kv().set(KEY, JSON.stringify(stored));
    });
}

/**
 * Apply chrome-level settings (text scale, theme) to the live document, at boot
 * and after a save. Theme also persists to localStorage (theme.ts owns the key)
 * so the FOUC preempt in index.html picks it up.
 */
export function applyChromeSettings(settings: AppSettings): void {
    document.documentElement.style.setProperty('--text-scale', String(settings.textScale));
    if (settings.themeMode === 'auto') {
        // theme.ts handles auto resolution; clear any explicit override.
        localStorage.removeItem('themeMode');
    } else {
        localStorage.setItem('themeMode', settings.themeMode);
        document.documentElement.setAttribute('data-theme', settings.themeMode);
    }
}
