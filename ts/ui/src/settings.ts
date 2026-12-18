/**
 * Typed setup state + persistence. Maps the setup-form shape onto the
 * PromptBuilder's config. The guidance level is 1 to 5 here as everywhere
 * (DIRECTIVENESS_ADDITIONS keys); setups saved before that are read through
 * upgradeStoredSetup.
 */

import type {
    Focus,
    Quality,
    Verbosity,
} from '../../src/facilitation/index.js';
import type { KvStorage } from '../../src/platform/storage.js';
import { createKv } from './adapters/kv.js';
import { LocalStorageKv } from './adapters/localstorage-kv.js';
import { isCapacitor } from './is-desktop.js';
import { fieldsToStore, loadAppSettings, parseStoredSettings, type AppSettings } from './app-settings.js';
import type { Capability, Capabilities } from './capabilities.js';
import { offeredMode } from './beta-modes.js';

export type Provider =
    | 'aloud'
    | 'ollama'
    | 'claude_proxy'
    | 'anthropic'
    | 'openai'
    | 'openrouter'
    | 'venice'
    | 'groq';

export interface ProviderMeta {
    value: Provider;
    label: string;
    needsKey: boolean;
    /** Capability this provider needs. Omitted = always available (BYOK works
     *  from any browser with a key). The menu hides providers whose capability
     *  the environment can't reach. */
    requires?: Capability;
}

export const ALL_PROVIDERS: ReadonlyArray<ProviderMeta> = [
    // Credits-metered premium LLMs, no key or local model. The web tier's LLM
    // source unless BYOK is opted into (meditation-pal-vd3).
    { value: 'aloud', label: 'aloud cloud', needsKey: false, requires: 'cloud' },
    // Only when a local daemon is reachable (so, not on the hosted website).
    { value: 'ollama', label: 'Ollama (Local)', needsKey: false, requires: 'ollama' },
    // Shells out to the local `claude` CLI via the app backend - desktop only.
    { value: 'claude_proxy', label: 'Anthropic (Subscription)', needsKey: false, requires: 'shell' },
    { value: 'anthropic', label: 'Anthropic (API Key)', needsKey: true },
    { value: 'openai', label: 'OpenAI (API Key)', needsKey: true },
    { value: 'groq', label: 'Groq (API Key)', needsKey: true },
    { value: 'openrouter', label: 'OpenRouter (API Key)', needsKey: true },
    { value: 'venice', label: 'Venice.ai (API Key)', needsKey: true },
];

export interface ProviderAvailabilityOpts {
    /** Web mode (app-mode.isWebMode()): local providers off, BYOK off unless
     *  opted in. */
    webMode?: boolean;
    /** User opted into bring-your-own-key in web mode. */
    allowByok?: boolean;
}

/** Whether a provider belongs in the menu on this platform: a structural
 *  filter, NOT a runtime-readiness check. Readiness (key entered, Ollama daemon
 *  up, `claude` CLI logged in) shows via the ⚙/✱ markers (provider-markers.ts),
 *  not by removing the option.
 *
 *  - Web: only browser-runnable providers. Ollama and claude_proxy can never run
 *    in a tab, so they're hidden regardless of what a stray local probe found;
 *    BYOK is opt-in (asking a public site's visitors for their key feels wrong).
 *  - Local (desktop / dev): nothing is removed; the markers say what's ready. */
export function isProviderAvailable(
    meta: ProviderMeta,
    caps: Capabilities,
    opts: ProviderAvailabilityOpts = {}
): boolean {
    if (opts.webMode) {
        if (meta.requires === 'ollama' || meta.requires === 'shell') return false;
        // Always offered on web - it's the point of the hosted app. Whether
        // it's reachable right now is a transient question, surfaced at the
        // model picker + Begin gate so the option never vanishes on a blip.
        if (meta.requires === 'cloud') return true;
        return opts.allowByok === true;
    }
    return true;
}

/** The providers the menu lists here, in its order. */
export function listedProviders(caps: Capabilities, opts: ProviderAvailabilityOpts = {}): ProviderMeta[] {
    return ALL_PROVIDERS.filter((p) => isProviderAvailable(p, caps, opts));
}

export function providerNeedsKey(p: Provider): boolean {
    return ALL_PROVIDERS.find((x) => x.value === p)?.needsKey ?? false;
}

/**
 * Pick a provider that can actually run in the current mode, given a seeded
 * default. A setting saved on the desktop may name one a browser can't run
 * (Ollama, the subscription), and the model picker must not show a
 * nonsensical "Install Ollama" there.
 * On web, an unavailable seed falls back to the first available provider, then
 * to 'aloud' when none is reachable, so the picker surfaces the "cloud
 * unreachable" message rather than the Ollama one. Local mode returns the seed
 * unchanged (readiness shows via markers).
 */
export function resolveSetupProvider(
    provider: Provider,
    caps: Capabilities,
    opts: ProviderAvailabilityOpts
): Provider {
    if (!opts.webMode) return provider;
    const available = listedProviders(caps, opts);
    if (available.some((p) => p.value === provider)) return provider;
    return (available[0]?.value ?? 'aloud') as Provider;
}

/** The modes the setup tab bar offers - ModeSpec ids from facilitation/modes.ts.
 *  (SessionState.meditationType is a plain string for forward compatibility;
 *  this union is just the UI's closed list of tabs.) */
export type MeditationType = 'exploration' | 'noting' | 'felt_sense' | 'outcome_chain';

/** The staged modes (ModeSpec.phases). They share one setup panel and its
 *  check-in settings, feltSensePace and feltSenseCheckins, named for the
 *  first of them; each keeps its own intention. */
export const STAGED_MODES = ['felt_sense', 'outcome_chain'] as const satisfies readonly MeditationType[];
export type StagedMode = (typeof STAGED_MODES)[number];

export function isStagedMode(mode: string | undefined): mode is StagedMode {
    return (STAGED_MODES as readonly string[]).includes(mode ?? '');
}

export interface SessionSetup {
    meditationType: MeditationType;
    /**
     * The ACTIVE mode's intention - what sessions, prompts, and history consume.
     * The setup view keeps it in sync with intentionByMode[meditationType] (and
     * load normalizes it), so downstream code never sees the per-mode split.
     *
     * NOTE: **noting has no intention field**, so in a noting session this is
     * ALWAYS ''. Only exploration and felt sense collect one. Code reached from
     * the noting view must not treat it as a fallback - it reads as one and is
     * silently empty every time.
     */
    intention: string;
    /**
     * Per-mode intention drafts. Exploration's "intention" and felt sense's
     * "something to sit with" are different inputs, so each tab keeps its own
     * text rather than leaking one value across mode switches. Noting has no
     * intention field.
     */
    intentionByMode: Partial<Record<MeditationType, string>>;
    focuses: Focus[];
    qualities: Quality[];
    /** The guidance level, 1 (Following) to 5 (Directing). */
    directiveness: number;
    /**
     * The staged modes' "Check-in pace" slider (one for all of them, named
     * for felt sense), 1 to 5 on the guidance scale but kept separate: it
     * drives ONLY smart check-in timing (patient <-> attentive), never the
     * guidance, which the mode's protocol owns.
     */
    feltSensePace: number;
    /**
     * The staged modes' "Check in if I'm quiet" toggle. They own their
     * check-in timing rather than deferring to the app-level Check-In Timing
     * setting (which isn't reachable from the setup page): on = smart timing
     * paced by feltSensePace, off = no silence check-ins at all.
     */
    feltSenseCheckins: boolean;
    verbosity: Verbosity;
    customInstructions: string;
    /**
     * Session language: a 2-letter code from app-settings.LANGUAGES. Drives the
     * STT recognizer AND (for zh) the facilitation language - prompts and canned
     * lines (src/facilitation/language.ts). Mirrors AppSettings.language like
     * voice/rate - Settings is canonical, there's no per-session pick; a
     * resumed session keeps the language it was started in
     * (meditation-pal-c3a0.2).
     */
    language: string;
    provider: Provider;
    model: string;
    /**
     * Prefixed voice id (voice-picker.ts prefixedVoiceId): 'browser:<name>',
     * 'aloud:<name>' or 'server:<name>'. null = none picked: the setup screen
     * and a session start resolve it to the default (voice-picker.ts
     * effectiveVoice) in memory, and it stays unstored. A null that reaches a
     * TTS engine speaks in the browser's voice, or aloud cloud's default where
     * browser voices are off (adapters/tts-picker.ts browserVoiceTts).
     */
    voice: string | null;
    /** TTS rate in words-per-minute. Browser TTS normalizes; server TTS passes through. */
    ttsRate: number;
    /**
     * Noting circle participants (noting mode only). Empty = solo noting. Each
     * LLM participant takes a turn after you with a 1-2 word label in its own
     * voice.
     */
    notingParticipants: NotingParticipantConfig[];
    /** Play a sound when it becomes the user's turn in the noting circle. */
    notingUserTurnCue: boolean;
    /** Which cue sound to play; null = the built-in synth chime. */
    notingUserTurnCueSound: NotingSound | null;
    /** The preset last picked (core SETUP_PRESETS, by id), selected again the
     *  next time the presets show. Null until one is. */
    selectedPreset: string | null;
    /**
     * An exploration runs on that preset and not on the fields above, which
     * stay the person's own: applied only to the copy a session begins on
     * (presets.ts withPreset). Off again on the way into Custom Exploration.
     */
    presetInUse: boolean;
    /**
     * A first session, begun from the setup steps (first-sit.ts
     * firstSitFromSteps): an introduction to the format comes before the
     * opener and silences are checked on sooner. Set only on the copy handed
     * to the session, never on the saved setup: loadSetup spreads whatever is
     * stored, so a persisted true would turn every later session into a first
     * one.
     */
    firstSit?: boolean;
}

export type NotingReactive = 'none' | 'low' | 'high';
export type NotingTiming = 'adaptive' | 'fixed';

/** Sound effects bundled in ui/public/audio, in picker order. */
export const NOTING_SOUNDS = [
    'bike-bell',
    'bottle',
    'bowl',
    'card',
    'crow',
    'plop',
    'poof',
    'rattle',
    'rin',
] as const;
export type NotingSound = (typeof NOTING_SOUNDS)[number];

const NOTING_SOUND_LABELS: Record<NotingSound | 'chime', string> = {
    'bike-bell': 'Bike bell',
    bottle: 'Bottle',
    bowl: 'Bowl',
    card: 'Playing card',
    chime: 'Chime',
    crow: 'Crow',
    plop: 'Plop',
    poof: 'Poof',
    rattle: 'Rattle',
    rin: 'Rin',
};

/** English label (a t() key) for a bundled sound or the synth 'chime'. */
export function notingSoundLabel(name: string): string {
    return NOTING_SOUND_LABELS[name as NotingSound | 'chime'] ?? name;
}

/**
 * One noting-circle participant: an AI noting a generated label, a fixed phrase
 * spoken aloud, or a sound effect. Timing is adaptive (matches the user's
 * cadence) or a fixed number of seconds before the turn.
 */
export type NotingParticipantConfig =
    | {
          type: 'llm';
          /** Prefixed voice id, as SessionSetup.voice; null speaks in that one. */
          voice: string | null;
          /** How much this participant reacts to what others have noted. */
          reactive: NotingReactive;
          timing: NotingTiming;
          /** Seconds before this turn, when timing === 'fixed'. */
          fixedDelaySec: number;
      }
    | {
          type: 'fixed';
          voice: string | null;
          /** The phrase this participant always says. */
          phrase: string;
          timing: NotingTiming;
          fixedDelaySec: number;
      }
    | {
          type: 'sound';
          /** A bundled effect, or 'chime' for the built-in synth chime. */
          sound: NotingSound | 'chime';
          timing: NotingTiming;
          fixedDelaySec: number;
      };

/**
 * Whether a session in this mode will actually call an LLM.
 *
 * Exploration and the staged modes always do. A noting circle only does when a
 * participant is an AI: 'fixed' participants speak a set phrase and 'sound'
 * ones play a cue, and the facilitator's opener is NOTING_STATIC_OPENER, so a
 * circle of those (or a solo circle with none at all) generates no text.
 *
 * One predicate because three places have to agree - the cloud gate, the setup
 * pickers, and the noting view. If they disagree, a circle that makes zero LLM
 * calls still demands sign-in, breaking the "noting works with no account"
 * claim the store listing rests on (meditation-pal-vr3w).
 */
export function sessionNeedsLlm(
    mode: MeditationType,
    participants: NotingParticipantConfig[] | undefined
): boolean {
    if (mode !== 'noting') return true;
    return (participants ?? []).some((p) => p.type === 'llm');
}

/** Display names for the guidance levels. */
export const GUIDANCE_LEVEL_LABELS: Readonly<Record<number, string>> = {
    1: 'Following',
    2: 'Somewhat following',
    3: 'Balanced',
    4: 'Somewhat directing',
    5: 'Directing',
};

/** Display names for the felt-sense check-in pace (feltSensePace). Same wait
 *  mapping as the guidance levels (12m -> 45s), framed as presence during
 *  silence rather than directiveness. */
export const CHECKIN_PACE_LABELS: Readonly<Record<number, string>> = {
    1: 'Very patient',
    2: 'Patient',
    3: 'Moderate',
    4: 'Attentive',
    5: 'Very attentive',
};

export const VERBOSITY_LABELS: Readonly<Record<Verbosity, string>> = {
    low: 'Brief',
    medium: 'Medium',
    high: 'Longer',
};

export const FOCUS_LABELS: Readonly<Record<Focus, string>> = {
    body_sensations: 'Body & sensations',
    emotions: 'Emotions & feeling tone',
    inner_parts: 'Parts & inner world',
    open_awareness: 'Open awareness',
};

export const QUALITY_LABELS: Readonly<Record<Quality, string>> = {
    playful: 'Playful & light',
    compassionate: 'Compassionate',
    loving: 'Loving & kind',
    spacious: 'Spacious',
    effortless: 'Effortless',
    feeling_good: 'Feeling good',
};

export const defaultSetup: SessionSetup = {
    meditationType: 'exploration',
    intention: '',
    intentionByMode: {},
    focuses: ['body_sensations', 'emotions'],
    qualities: ['feeling_good'],
    directiveness: 3,
    feltSensePace: 2,
    feltSenseCheckins: true,
    verbosity: 'medium',
    customInstructions: '',
    selectedPreset: null,
    presetInUse: false,
    language: 'en',
    provider: 'aloud',
    model: '',
    voice: null,
    ttsRate: 140,
    // One sound participant on adaptive timing: a companion in the circle that
    // calls no model, so noting needs no account (sessionNeedsLlm). An AI
    // participant here would make the very first thing a new user touches
    // demand sign-in - on mobile there is no local provider, so 'aloud' is the
    // only option there (meditation-pal-vr3w). A solo circle would also be free
    // but sits oddly: noting alone with nothing answering.
    // Revisit when mobile can run a model for free: meditation-pal-c17d.
    notingParticipants: [{ type: 'sound', sound: 'plop', timing: 'adaptive', fixedDelaySec: 4 }],
    notingUserTurnCue: false,
    notingUserTurnCueSound: null,
};

const SETTINGS_KEY = 'preview:setup';
// Lazy for the same reason as app-settings.ts.
let lazyKv: KvStorage | null = null;
function kv(): KvStorage {
    if (!lazyKv) lazyKv = createKv();
    return lazyKv;
}

/** One-time lift of a setup an older mobile build left in the webview's
 *  localStorage (which iOS can evict - meditation-pal-76cs; same class as the
 *  auth token, 7n22) into the platform KV, rather than resetting a tester's
 *  mode/intention/circle at the upgrade. Native only, and only when the
 *  durable slot is empty. */
let legacyLifted = false;
async function loadRawSetup(): Promise<string | null> {
    const raw = await kv().get(SETTINGS_KEY);
    if (raw !== null || legacyLifted || !isCapacitor()) return raw;
    legacyLifted = true;
    try {
        const legacy = new LocalStorageKv();
        const old = await legacy.get(SETTINGS_KEY);
        if (!old) return null;
        await kv().set(SETTINGS_KEY, old);
        await legacy.delete(SETTINGS_KEY);
        return old;
    } catch {
        return null;
    }
}

/**
 * Setups saved before the guidance level ran 1 to 5 hold the slider's
 * position, 0 to 4, as `dirStep` and `feltSensePaceStep`. A value alone
 * can't say which scale it is on (an old 2 is Balanced, a new 2 Somewhat
 * following), so the field name does: an old field is read into the new one,
 * a level up, and dropped, so the next save writes only the new field and it
 * stays a pick. If both are there the new one wins.
 */
const STEP_FIELDS = [
    ['dirStep', 'directiveness'],
    ['feltSensePaceStep', 'feltSensePace'],
] as const;

export function upgradeStoredSetup(stored: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const out = { ...stored };
    for (const [old, now] of STEP_FIELDS) {
        if (!Object.hasOwn(out, old)) continue;
        const step = out[old];
        delete out[old];
        if (!Object.hasOwn(out, now) && typeof step === 'number' && Number.isFinite(step)) {
            out[now] = Math.max(1, Math.min(5, Math.round(step) + 1));
        }
    }
    return out;
}

function parseStoredSetup(raw: string | null): Record<string, unknown> {
    return upgradeStoredSetup(parseStoredSettings(raw));
}

// One at a time, and loads wait for them, as with app settings (app-settings.ts).
let setupWrites: Promise<void> = Promise.resolve();
function queueSetupWrite(write: () => Promise<void>): Promise<void> {
    const done = setupWrites.then(write);
    setupWrites = done.catch(() => undefined);
    return done;
}

/** What loadSetup gives a field nothing is stored for. The copies of app
 *  settings (MIRRORED_FIELDS) take theirs from there whatever is stored. */
function setupDefaults(s: AppSettings): SessionSetup {
    return {
        ...defaultSetup,
        provider: s.defaultProvider,
        model: s.defaultModel,
        voice: s.defaultVoice,
        ttsRate: s.defaultTtsRate,
        language: s.language,
    };
}

/**
 * Copies of app settings that loadSetup always takes from there, and a save
 * drops. The app-level value is canonical: there is no per-session voice
 * (the setup screen's picker writes through, views/setup.ts
 * persistDefaultVoice), and the provider and model are chosen in Settings
 * alone. A stored copy, which older setups hold, would shadow the Settings
 * value with no way to see it (meditation-pal-9hu).
 */
const MIRRORED_FIELDS = ['provider', 'model', 'voice', 'ttsRate', 'language'] as const satisfies readonly (keyof SessionSetup)[];

export async function loadSetup(): Promise<SessionSetup> {
    await setupWrites;
    const s = await loadAppSettings();
    const base = setupDefaults(s);
    const raw = await loadRawSetup();
    const merged: SessionSetup = { ...base, ...(parseStoredSetup(raw) as Partial<SessionSetup>) };
    // The app-level values win over anything an older 'preview:setup' has
    // (loadAppSettings has already normalized the language).
    for (const field of MIRRORED_FIELDS) Object.assign(merged, { [field]: base[field] });
    // Read past, never rewritten: the stored pick comes back with the gate.
    merged.meditationType = offeredMode(merged.meditationType);
    // `intention` is canonical for the active mode, so another tab's value
    // can't leak in.
    merged.intention = merged.intentionByMode[merged.meditationType] ?? '';
    // A sound renamed or removed since this setup was saved would 404 silently.
    const known = (x: string) => (NOTING_SOUNDS as readonly string[]).includes(x);
    if (merged.notingUserTurnCueSound && !known(merged.notingUserTurnCueSound)) {
        merged.notingUserTurnCueSound = null;
    }
    merged.notingParticipants = (merged.notingParticipants ?? []).map((p) =>
        p.type === 'sound' && p.sound !== 'chime' && !known(p.sound) ? { ...p, sound: 'plop' } : p
    );
    return merged;
}

/** Save the setup, storing only what differs from the defaults loadSetup
 *  would fill in, or was stored already (app-settings.ts fieldsToStore). */
export function saveSetup(setup: SessionSetup): Promise<void> {
    return queueSetupWrite(async () => {
        const raw = await loadRawSetup();
        const next: Partial<SessionSetup> = { ...setup };
        const stored = parseStoredSetup(raw);
        for (const field of MIRRORED_FIELDS) {
            delete next[field];
            delete stored[field];
        }
        const out = fieldsToStore(stored, next, setupDefaults(await loadAppSettings()));
        if (raw === null && Object.keys(out).length === 0) return;
        await kv().set(SETTINGS_KEY, JSON.stringify(out));
    });
}

/** Store what someone chose for the setup away from the setup screen, over
 *  whatever else is stored (as patchAppSettings does for the app settings). */
export function patchSetup(patch: Partial<SessionSetup>): Promise<void> {
    return queueSetupWrite(async () => {
        const stored = parseStoredSetup(await loadRawSetup());
        await kv().set(SETTINGS_KEY, JSON.stringify({ ...stored, ...patch }));
    });
}

/** Drop fields from the stored setup, so loadSetup fills them from the
 *  defaults again (settings-reset.ts). */
export function unsetSetupFields(fields: readonly (keyof SessionSetup)[]): Promise<void> {
    return editStoredSetup((stored) => {
        for (const field of fields) delete stored[field];
    });
}

/** The same, for every field but `kept`, so a field added later is covered. */
export function unsetSetupFieldsExcept(kept: readonly (keyof SessionSetup)[]): Promise<void> {
    return editStoredSetup((stored) => {
        for (const field of Object.keys(stored)) {
            if (!(kept as readonly string[]).includes(field)) delete stored[field];
        }
    });
}

function editStoredSetup(edit: (stored: Record<string, unknown>) => void): Promise<void> {
    return queueSetupWrite(async () => {
        const raw = await loadRawSetup();
        if (raw === null) return;
        let stored: Record<string, unknown>;
        try {
            stored = upgradeStoredSetup(JSON.parse(raw) as Record<string, unknown>);
        } catch {
            // Unreadable already loads as the defaults.
            return;
        }
        edit(stored);
        if (Object.keys(stored).length === 0) await kv().delete(SETTINGS_KEY);
        else await kv().set(SETTINGS_KEY, JSON.stringify(stored));
    });
}
