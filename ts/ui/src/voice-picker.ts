/**
 * Voice picker - scoring, modal rendering, preview. renderVoiceList's classes
 * (.voice-row, .voice-tier-label, …) come from the base CSS.
 *
 * Scoring tiers (descending):
 *   4  Very Good - hosted "value" voices, Chrome's Google voices
 *   3  Good      - "Premium" in the name (Apple Premium), Piper (desktop),
 *                  hosted `good` voices
 *   2  Quality   - "Enhanced", "Online", "Natural"
 *   1  Standard  - Google, known-good macOS voices
 *   0  Other     - everything else
 *
 * A "Best" group sits above the tiers, reserved for hosted "premium" voices
 * and the browser's other cloud voices (Edge's "Online (Natural)"). Per the
 * developer's preference cloud-neural beats local, and the hosted "value" tier
 * sits a notch below "premium", so it drops into "Very Good", and Apple Premium
 * and Piper into "Good": Chrome's Google voices are much the better (dev call,
 * 2026-11-16), and a free pick must not land on Ava (Premium) over them.
 */

import type { TtsEngine } from '../../src/platform/index.js';
import { displayVoiceName, isNoveltyVoice, NOVELTY_VOICE_NOTE } from '../../src/facilitation/index.js';

import { createTtsForVoice, createCloudAloudPreviewTts } from './adapters/tts-picker.js';
import { macVoicesOff } from './adapters/browser-tts.js';
import { rateBadge, RATE_LEGEND, RATE_LEGEND_TITLE } from './credit-rate.js';
import { cloudUrl } from './cloud-base.js';
import { appUrl } from './app-base.js';
import { t, uiLang } from './i18n.js';
import { alertDialog } from './dialog.js';
import { markEggFound } from './eggs.js';
import { manageModalFocus } from './modal-focus.js';
import { readNdjson } from './ndjson.js';
import { speakShown } from './orb-voice.js';
import { purchaseChannel } from './purchase-channel.js';
import { isHiddenVoice } from './hidden-options.js';
import type { NotingParticipantConfig } from './settings.js';

/** Raw voice metadata returned from `/app/v1/voices`. */
export interface ServerVoice {
    name: string;
    lang?: string;
    engine?: string;
    recommended?: boolean;
    needs_download?: boolean;
    downloaded?: boolean;
    size_display?: string;
    /** Shared model-file basename; repeated across multi-speaker voices. */
    model?: string;
}

/** A curated hosted voice from GET /cloud/v1/voices (hand-mirrors the server's
 *  CloudVoice contract). */
export interface CloudVoice {
    name: string;
    /** Names the voice had before: a pick stored under one follows it
     *  (renamedHostedVoice). */
    formerly?: string[];
    gender: 'female' | 'male' | 'androgynous';
    /** Placement bucket: 'premium' lists under Best, 'value' under Very Good.
     *  Optional so an older server that doesn't send it still works. */
    tier?: 'premium' | 'value';
    /** Lists under Good, a rung below the `value` its tier says. */
    good?: boolean;
    /** Estimated credits/hr at a typical talk profile (server-computed). */
    creditsPerHourTypical?: number;
    /** Speaks languages beyond English natively; ungated by session language. */
    multilingual?: boolean;
    /** Native-quality Chinese to a native ear; zh sessions default to and
     *  surface these first. */
    zhNative?: boolean;
    /** Pace fixed server-side (styled voices always synthesize at rate 1). */
    fixedPace?: boolean;
    /** The voice a no-voice hosted request gets. */
    default?: boolean;
    /** A system-prompt rule about the text this voice reads (see
     *  hostedVoicePromptNote). */
    promptNote?: string;
    /** Speak a whole reply as one request (streaming-tts.ts
     *  StreamCompletionOptions.wholeReply). Absent from an older server, which
     *  keeps every voice a sentence per request. */
    wholeReply?: boolean;
    /** An Easter-egg voice, listed only because fetchCloudVoices asks for it:
     *  last in the picker and never picked for anyone. */
    novelty?: boolean;
}

/**
 * The hosted voice that will actually speak, if one will: an explicit
 * `aloud:` pick names it; no pick on the hosted pipeline means the catalog's
 * default (views/session.ts buildTts); a browser or server voice is none.
 */
export function hostedVoiceEntry(
    voiceId: string | null,
    provider: string,
    hosted: readonly CloudVoice[]
): CloudVoice | undefined {
    if (voiceId?.startsWith('aloud:')) {
        const name = voiceId.slice('aloud:'.length);
        return hosted.find((v) => v.name === name);
    }
    if (!voiceId && provider === 'aloud') return hosted.find((v) => v.default);
    return undefined;
}

/** The prompt note of the hosted voice that will actually speak
 *  (hostedVoiceEntry), or '' when none applies. Feeds PromptConfig.voiceNote. */
export function hostedVoicePromptNote(
    voiceId: string | null,
    provider: string,
    hosted: readonly CloudVoice[]
): string {
    return hostedVoiceEntry(voiceId, provider, hosted)?.promptNote ?? '';
}

/** Whether a session read by this voice is the alien easter egg
 *  (NOVELTY_VOICE_NOTE), in English, the only language its voices speak: one
 *  of the Mac's novelty voices, or a hosted voice in `hosted` flagged
 *  `novelty` (XR-7), whose note is its own promptNote. */
export function isNoveltyVoiceSession(
    voiceId: string | null,
    language: string,
    hosted: readonly CloudVoice[] = []
): boolean {
    if (language !== 'en' || !voiceId) return false;
    if (voiceId.startsWith('aloud:')) return hostedVoiceEntry(voiceId, 'aloud', hosted)?.novelty === true;
    return isNoveltyVoice(stripVoicePrefix(voiceId));
}

/** What the voice that will speak adds to the system prompt
 *  (PromptConfig.voiceNote): a hosted voice's own note (XR-7's is the easter
 *  egg's), or the easter egg's for a Mac novelty voice. */
export function voicePromptNote(
    voiceId: string | null,
    provider: string,
    hosted: readonly CloudVoice[],
    language: string
): string {
    if (isNoveltyVoiceSession(voiceId, language)) return NOVELTY_VOICE_NOTE;
    return hostedVoicePromptNote(voiceId, provider, hosted);
}

/** Scored, sorted voice entry for the picker UI. */
export interface ScoredVoice {
    name: string;
    lang: string;
    score: number;
    engine: string | undefined;
    /** Display-only badge override; playback still routes by `engine`. Lets a
     *  browser-sourced macOS voice read "macOS" instead of "Browser". */
    displayEngine?: string;
    /** Backing browser SpeechSynthesisVoice when available. */
    browserVoice?: SpeechSynthesisVoice;
    recommended?: boolean;
    needsDownload?: boolean;
    downloaded?: boolean;
    sizeDisplay?: string;
    /** Shared model-file basename; speakers sharing it download together. */
    model?: string;
    /** Small muted label after the name (e.g. a hosted voice's gender). */
    note?: string;
    /** Estimated credits/hr for a hosted voice (shown in the badge tooltip). */
    creditsPerHour?: number;
    /** Doesn't speak the session's language (meditation-pal-c3a0.6): rendered
     *  dimmed with a tooltip, sunk below its tier-mates, still pickable (the
     *  mismatch is a warning, not a wall). */
    langMismatch?: boolean;
    /** Pace fixed server-side (styled Azure voices; CloudVoice.fixedPace) -
     *  the speed slider grays out while this voice is selected. */
    fixedPace?: boolean;
    /** Native-quality Chinese (CloudVoice.zhNative): sorts first among
     *  zh-capable tier-mates in a zh session, and is what a no-voice zh
     *  session swaps to. */
    zhNative?: boolean;
    /** The server's default hosted voice (CloudVoice.default). */
    hostedDefault?: boolean;
    /** A hosted voice's earlier names (CloudVoice.formerly). */
    formerly?: readonly string[];
    /** The Easter-egg voice (CloudVoice.novelty): last of all, never a
     *  default. */
    novelty?: boolean;
}

export const TIER_LABELS: Record<number, string> = {
    4: 'Very Good',
    3: 'Good',
    2: 'Quality',
    1: 'Standard',
    0: 'Other',
};

export const ENGINE_LABELS: Record<string, string> = {
    macos: 'macOS',
    piper: 'Piper',
    elevenlabs: 'ElevenLabs',
    browser: 'Browser',
    aloud: 'aloud',
};

export const PREVIEW_PHRASE = "Welcome to aloud. I'll be your facilitator.";

/** Map a scored voice's engine + name to the prefixed id stored in
 *  SessionSetup/AppSettings: `browser:` / `aloud:` / `server:` (default). */
export function prefixedVoiceId(engine: string | undefined, name: string): string {
    const prefix = engine === 'browser' ? 'browser:' : engine === 'aloud' ? 'aloud:' : 'server:';
    return `${prefix}${name}`;
}

/** A voice's name as this screen shows it: 大海 for Dahai in the zh UI
 *  (core voice-names.ts). Display only; lookups and storage take the name. */
export function voiceLabel(name: string): string {
    return displayVoiceName(name, uiLang());
}

/** A stored voice id as the raw name the picker lists (strips the engine
 *  prefix prefixedVoiceId adds). */
export function stripVoicePrefix(voice: string | null): string | null {
    if (!voice) return null;
    const m = /^(server|browser|aloud):(.*)$/.exec(voice);
    return m ? (m[2] ?? null) : voice;
}

/**
 * A stored hosted pick the catalog no longer lists (a voice renamed or
 * retired). The server speaks its default in that name's place, so the
 * controls move to the default too. False while no hosted voice has loaded
 * (cloud unreachable): the pick can't be judged then, and must not be lost.
 */
export function isOrphanedHostedVoice(voice: string | null | undefined, voices: readonly ScoredVoice[]): boolean {
    const name = /^aloud:(.+)$/.exec(voice ?? '')?.[1];
    if (!name) return false;
    const hosted = voices.filter((v) => v.engine === 'aloud');
    return hosted.length > 0 && !hosted.some((v) => v.name === name);
}

/** A stored hosted pick under a name the voice has since dropped
 *  (CloudVoice.formerly), as the stored id of its name now; null otherwise. */
export function renamedHostedVoice(voice: string | null | undefined, voices: readonly ScoredVoice[]): string | null {
    const name = /^aloud:(.+)$/.exec(voice ?? '')?.[1];
    if (!name) return null;
    const now = voices.find((v) => v.engine === 'aloud' && v.formerly?.includes(name));
    return now ? prefixedVoiceId(now.engine, now.name) : null;
}

/** A stored pick of a Piper voice whose model is no longer on disk
 *  (uninstalled since): the app backend lists every Piper voice with its
 *  download state, so the loaded catalog says so, and the voice can't speak. */
function isUndownloadedVoice(voice: string | null | undefined, voices: readonly ScoredVoice[]): boolean {
    const name = /^server:(.+)$/.exec(voice ?? '')?.[1];
    if (!name) return false;
    const entry = voices.find((v) => v.name === name && v.engine !== 'browser' && v.engine !== 'aloud');
    return !!entry?.needsDownload && !entry.downloaded;
}

// Known high-quality macOS base voice names (without Premium/Enhanced suffix).
const MACOS_QUALITY_VOICES =
    /^(Ava|Allison|Samantha|Susan|Tom|Zoe|Karen|Daniel|Moira|Fiona|Tessa|Lee|Majed|Luciana|Joana|Mónica)$/i;

/** True on macOS/iOS, where local speechSynthesis voices are Apple's. */
function isMac(): boolean {
    return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
}

/** A stored pick of a browser voice while those are off (macVoicesOff), or
 *  of a hosted voice this platform hides (hidden-options.ts), judged by the
 *  id alone, so it holds before the catalog has loaded. */
export function isBlockedVoice(voice: string | null | undefined): boolean {
    if (voice?.startsWith('aloud:') && isHiddenVoice(voice.slice('aloud:'.length))) return true;
    return macVoicesOff() && (voice?.startsWith('browser:') ?? false);
}

export function scoreVoice(name: string, engine?: string): number {
    const baseName = name.replace(/\s*\(.*\)$/, '');
    // Apple "Premium" system voices: "Good", a rung under Chrome's Google
    // voices (scored in buildScoredVoiceList).
    if (/Premium/i.test(name)) return 3;
    // ElevenLabs is premium cloud TTS - hold it in Quality even though its
    // voice names carry no quality keyword.
    if (engine === 'elevenlabs') return 2;
    if (/Enhanced/i.test(name)) return 2;
    if (/Online|Natural/i.test(name)) return 2;
    if (/^Google/i.test(name)) return 1;
    if (MACOS_QUALITY_VOICES.test(baseName)) return 1;
    // Piper (the desktop's bundled neural voices): genuinely solid, alongside
    // Apple Premium.
    if (engine === 'piper') return 3;
    return 0;
}

/**
 * Scored, sorted voice list from server + browser voices, filtered to English
 * plus the navigator's primary language plus the session language. Server
 * voices lead when present (they're what the app backend's TTS engines
 * actually speak); browser voices fill in when `includeBrowserVoices` and no
 * server voice covers them, and are left out entirely where they are off
 * (macVoicesOff).
 *
 * `sessionLang` (a 2-letter app code, default 'en') marks each entry that
 * can't speak that language with `langMismatch` - the picker dims those and
 * sinks them below their tier-mates rather than hiding them (c3a0.6).
 */
export function buildScoredVoiceList(
    serverVoices: readonly ServerVoice[] | null,
    includeBrowserVoices: boolean,
    hostedVoices: readonly CloudVoice[] = [],
    sessionLang = 'en'
): ScoredVoice[] {
    const langPrefix = (navigator.language || 'en').split(/[-_]/)[0];
    /** '' (unknown) reads as English - the catalog's overwhelming default. */
    const speaks = (voiceLang: string | undefined): boolean =>
        ((voiceLang || 'en').split(/[-_]/)[0] ?? 'en') === sessionLang;
    const browserVoices =
        includeBrowserVoices && typeof speechSynthesis !== 'undefined' && !macVoicesOff()
            ? speechSynthesis.getVoices()
            : [];

    const browserByName = new Map<string, SpeechSynthesisVoice>();
    for (const v of browserVoices) browserByName.set(v.name, v);

    const scored: ScoredVoice[] = [];
    const seen = new Set<string>();

    // Curated hosted voices (present only when the server is reachable and has a
    // TTS key).
    for (const hv of hostedVoices) {
        // "premium" leads Best; "value" drops one rung to "Very Good" (4), and
        // `good` one more. An older server omitting tier defaults to Best, the
        // safe direction. The Easter egg goes in the last group, whatever its
        // tier.
        const isValue = hv.tier === 'value';
        scored.push({
            name: hv.name,
            lang: 'en-US',
            score: hv.novelty ? 0 : isValue && !hv.good ? 4 : 3,
            engine: 'aloud',
            ...(isValue || hv.novelty ? {} : { recommended: true }),
            note: t(hv.gender),
            ...(hv.creditsPerHourTypical != null ? { creditsPerHour: hv.creditsPerHourTypical } : {}),
            ...(hv.multilingual || speaks('en') ? {} : { langMismatch: true }),
            ...(hv.fixedPace ? { fixedPace: true } : {}),
            ...(hv.zhNative ? { zhNative: true } : {}),
            ...(hv.default ? { hostedDefault: true } : {}),
            ...(hv.formerly?.length ? { formerly: hv.formerly } : {}),
            ...(hv.novelty ? { novelty: true } : {}),
        });
        seen.add(hv.name);
    }

    if (serverVoices) {
        for (const sv of serverVoices) {
            const vLang = (sv.lang ?? '').split(/[-_]/)[0];
            if (vLang !== 'en' && vLang !== langPrefix && vLang !== sessionLang) continue;

            const score = scoreVoice(sv.name, sv.engine);

            let browserVoice = browserByName.get(sv.name);
            if (!browserVoice && !sv.name.includes('(')) {
                const baseName = sv.name.replace(/\s*\(.*\)$/, '');
                browserVoice = browserByName.get(baseName);
            }

            const entry: ScoredVoice = {
                name: sv.name,
                lang: sv.lang ?? '',
                score,
                engine: sv.engine,
                ...(speaks(sv.lang) ? {} : { langMismatch: true }),
            };
            if (browserVoice) entry.browserVoice = browserVoice;
            if (sv.needs_download) {
                entry.needsDownload = true;
                if (sv.downloaded) entry.downloaded = true;
                if (sv.size_display) entry.sizeDisplay = sv.size_display;
                if (sv.model) entry.model = sv.model;
            }
            // Deliberately no promotion of server-"recommended" voices (macOS
            // Premium, Piper Libritts) into Best - they sort by score. Best is
            // hosted + browser cloud only.
            scored.push(entry);
            seen.add(sv.name);
            if (browserVoice) seen.add(browserVoice.name);
        }
    }

    // Browser-only voices not already covered.
    for (const v of browserVoices) {
        if (seen.has(v.name)) continue;
        const vLang = (v.lang || '').split(/[-_]/)[0];
        if (vLang !== 'en' && vLang !== langPrefix && vLang !== sessionLang) continue;

        let score = scoreVoice(v.name);
        // Non-local browser voices (Chrome/Edge cloud) are the genuinely good
        // ones - bump them into Best alongside the hosted voices, except
        // Chrome's Google voices, which sit a rung down in Very Good (dev
        // call, 2026-10-17).
        const remote = !v.localService;
        const google = isGoogleVoice(v.name);
        if (remote) score = Math.max(score, google ? 4 : 2);
        const recommended = remote && !google;
        // macOS system voices arrive through the browser (engine stays 'browser'
        // so playback routes to speechSynthesis) but badge as "macOS". Safari
        // exposes a com.apple voiceURI while Chrome on macOS uses a plain-name
        // one, so the reliable signal is "on a Mac, a local voice is an Apple
        // voice" - the only local TTS engine there.
        const isApple =
            (v.voiceURI || '').startsWith('com.apple') || (isMac() && (v.localService ?? false));

        scored.push({
            name: v.name,
            lang: v.lang || '',
            score,
            engine: 'browser',
            ...(isApple ? { displayEngine: 'macos' } : {}),
            browserVoice: v,
            ...(recommended ? { recommended: true } : {}),
            ...(speaks(v.lang) ? {} : { langMismatch: true }),
        });
        seen.add(v.name);
    }

    scored.sort((a, b) => {
        // Last of all, and so last of score 0, the group renderVoiceList draws last.
        if (Boolean(a.novelty) !== Boolean(b.novelty)) return a.novelty ? 1 : -1;
        if (b.score !== a.score) return b.score - a.score;
        // Voices that speak the session language surface above tier-mates that
        // don't (which render dimmed).
        const am = a.langMismatch ? 1 : 0;
        const bm = b.langMismatch ? 1 : 0;
        if (am !== bm) return am - bm;
        // In a zh session, native-audited voices outrank the merely capable.
        if (sessionLang === 'zh') {
            const an = a.zhNative ? 1 : 0;
            const bn = b.zhNative ? 1 : 0;
            if (an !== bn) return bn - an;
        }
        const ar = a.recommended ? 1 : 0;
        const br = b.recommended ? 1 : 0;
        if (ar !== br) return br - ar;
        return a.name.localeCompare(b.name);
    });

    return scored;
}

function isGoogleVoice(name: string): boolean {
    return /^Google/i.test(name);
}

/** The Google voice a default lands on whenever it would be one of them
 *  (dev pick). */
const GOOGLE_DEFAULT_VOICE = 'Google UK English Female';

function preferGoogleDefault(pick: ScoredVoice | null, voices: readonly ScoredVoice[]): ScoredVoice | null {
    if (pick?.engine !== 'browser' || !isGoogleVoice(pick.name) || pick.name === GOOGLE_DEFAULT_VOICE) return pick;
    return voices.find((v) => v.name === GOOGLE_DEFAULT_VOICE && v.engine === 'browser' && !v.langMismatch) ?? pick;
}

/**
 * The voice a setup with none picked lands on: the server's default hosted
 * voice (Harper), or in a zh session one a native speaker signed off on - even
 * where the session could otherwise run free, the start gate offers a free
 * voice then (cloud-gate). With no hosted voices, the best-ranked (list is
 * best-first) that doesn't need downloading, one speaking the session language
 * first.
 */
export function defaultVoicePick(voices: readonly ScoredVoice[], sessionLang = 'en'): ScoredVoice | null {
    const hosted =
        (sessionLang === 'zh' ? voices.find((v) => v.zhNative && !v.langMismatch) : undefined) ??
        voices.find((v) => v.hostedDefault && !v.langMismatch);
    if (hosted) return hosted;
    const ready = voices.filter((v) => !v.needsDownload && !v.novelty);
    return preferGoogleDefault(ready.find((v) => !v.langMismatch) ?? ready[0] ?? null, voices);
}

/** A stored voice that can't speak as itself, by the id alone or (when the
 *  catalog has loaded) by what the catalog says of it: switched off here
 *  (isBlockedVoice), a Piper model since uninstalled, a hosted voice gone. */
function isDeadVoice(voice: string | null, voices: readonly ScoredVoice[]): boolean {
    return isBlockedVoice(voice) || isUndownloadedVoice(voice, voices) || isOrphanedHostedVoice(voice, voices);
}

/**
 * The voice a stored pick speaks with: the pick itself (under its new name if
 * its hosted voice was renamed), or the default (defaultVoicePick) when there
 * is none or it can't speak as itself (isDeadVoice). Resolved at use and never
 * stored, so someone who never picked follows a later default, and a pick
 * comes back once its voice can speak again (the switch lifted, the model
 * downloaded). With no voices to choose from, the stored value as it is,
 * unless it can't speak.
 */
export function effectiveVoice(stored: string | null, voices: readonly ScoredVoice[], sessionLang = 'en'): string | null {
    const renamed = renamedHostedVoice(stored, voices);
    if (renamed) return renamed;
    const dead = isDeadVoice(stored, voices);
    if (stripVoicePrefix(stored) && !dead) return stored;
    const top = defaultVoicePick(voices, sessionLang);
    if (top) return prefixedVoiceId(top.engine, top.name);
    return dead ? null : stored;
}

/**
 * Move each noting participant whose voice can't speak as itself
 * (isDeadVoice) onto the session's voice, already resolved (effectiveVoice);
 * one under a renamed hosted voice's old name follows it. True when any
 * moved, for the caller to save: participants save whole, so unlike the
 * session's voice this move is stored. With no catalog, only the switch
 * (isBlockedVoice) is judged.
 */
export function resolveParticipantVoices(
    participants: readonly NotingParticipantConfig[],
    sessionVoice: string | null,
    voices: readonly ScoredVoice[] = []
): boolean {
    let moved = false;
    for (const p of participants) {
        if (p.type === 'sound' || !p.voice) continue;
        const next = renamedHostedVoice(p.voice, voices) ?? (isDeadVoice(p.voice, voices) ? sessionVoice : p.voice);
        if (next === p.voice) continue;
        p.voice = next;
        moved = true;
    }
    return moved;
}

/**
 * The best voice in a buildScoredVoiceList result (best-first) that costs
 * nothing to speak with and is ready now: not hosted, not ElevenLabs (the
 * user's own metered key), not a Piper model still to download. One that
 * speaks the session language cleanly wins over a better-ranked one that
 * doesn't.
 */
export function bestFreeVoice(voices: readonly ScoredVoice[]): ScoredVoice | null {
    const free = voices.filter(
        (v) => v.engine !== 'aloud' && v.engine !== 'elevenlabs' && (!v.needsDownload || v.downloaded)
    );
    return preferGoogleDefault(free.find((v) => !v.langMismatch) ?? free[0] ?? null, free);
}

export interface RenderListOptions {
    /** Show an engine badge (e.g. "macOS") after the voice name. */
    showEngine?: boolean;
    /** Show an Uninstall button for downloaded Piper voices. */
    showUninstall?: boolean;
    /** List un-downloaded Piper voices instead of collapsing them behind the
     *  "Show Piper voices" line. Set internally when that line is clicked. */
    showLockedPiper?: boolean;
    /** Session pickers (setup + in-session): hide voices that can't speak the
     *  session language, plus not-yet-downloaded Piper voices, behind one
     *  "Show all voices" line. Settings omits this and shows the full
     *  catalog. */
    hideIncompatible?: boolean;
    /** Internal: the "Show all voices" line was clicked. */
    showAll?: boolean;
}

/** Render the modal list: recommended voices in their own section, the rest
 *  grouped by tier. */
export function renderVoiceList(
    listEl: HTMLElement,
    voices: readonly ScoredVoice[],
    selectedName: string | null,
    options: RenderListOptions = {}
): void {
    listEl.innerHTML = '';

    if (voices.length === 0) {
        listEl.innerHTML =
            `<div class="voice-tier-label">${t('No text-to-speech voices available')}</div>`;
        return;
    }

    // A pickerful of not-yet-downloaded Piper rows is noise for anyone who
    // hasn't opted into local voices: until a first model is installed, they
    // collapse behind a single "Show Piper voices" line.
    const lockedPiper = new Set(
        voices.filter((v) => v.engine === 'piper' && v.needsDownload && !v.downloaded)
    );
    const collapsePiper =
        !options.hideIncompatible &&
        !options.showLockedPiper &&
        lockedPiper.size > 0 &&
        !voices.some((v) => v.engine === 'piper' && v.downloaded);

    // Session pickers hide language-incompatible voices and locked Piper
    // voices behind one "Show all voices" line (the model picker's expander
    // pattern). The current selection always stays visible, even incompatible -
    // hiding what's selected would misreport the session.
    const hidden = new Set<ScoredVoice>();
    if (options.hideIncompatible && !options.showAll) {
        for (const v of voices) {
            if (v.name === selectedName) continue;
            if (v.langMismatch || lockedPiper.has(v)) hidden.add(v);
        }
    }

    const recommended: ScoredVoice[] = [];
    const tiers: Record<number, ScoredVoice[]> = {};
    for (const v of voices) {
        if (collapsePiper && lockedPiper.has(v)) continue;
        if (hidden.has(v)) continue;
        if (v.recommended) {
            recommended.push(v);
        } else {
            (tiers[v.score] ??= []).push(v);
        }
    }

    if (recommended.length > 0) {
        appendTierLabel(listEl, t('Best'));
        for (const v of recommended) appendRow(listEl, v, selectedName, options);
    }

    for (const tier of [4, 3, 2, 1, 0] as const) {
        const items = tiers[tier];
        if (!items || items.length === 0) continue;
        appendTierLabel(listEl, t(TIER_LABELS[tier] ?? 'Other'));
        for (const v of items) appendRow(listEl, v, selectedName, options);
    }

    if (collapsePiper) {
        const more = document.createElement('button');
        more.type = 'button';
        more.className = 'voice-more-piper';
        more.textContent = t('More options: show {n} Piper voices (local, free download)', { n: lockedPiper.size });
        more.onclick = () =>
            rerenderFromExpander(listEl, more, () =>
                renderVoiceList(listEl, voices, selectedName, { ...options, showLockedPiper: true })
            );
        listEl.appendChild(more);
    }

    if (options.hideIncompatible && (hidden.size > 0 || options.showAll)) {
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'voice-more-piper';
        toggle.textContent = options.showAll ? t('Show fewer voices ▲') : t('Show all voices ▼');
        toggle.onclick = () =>
            rerenderFromExpander(listEl, toggle, () =>
                renderVoiceList(listEl, voices, selectedName, { ...options, showAll: !options.showAll })
            );
        listEl.appendChild(toggle);
    }

    // Show the "☁ per hour" legend in the header only when a paid hosted voice
    // is actually listed, so a local-only picker stays clean.
    const legend = listEl.closest('.voice-modal')?.querySelector('.voice-modal-legend');
    if (legend) {
        legend.classList.toggle('hidden', !voices.some((v) => rateBadge(v.creditsPerHour)));
    }
}

/**
 * Re-render the list from one of its own expander buttons. The button goes
 * with the old rows, which would drop a keyboard or screen-reader user to the
 * page behind the modal, so focus moves to the first row the re-render
 * revealed, or to the new expander when it hid rows (Show fewer).
 */
function rerenderFromExpander(listEl: HTMLElement, btn: HTMLElement, rerender: () => void): void {
    const hadFocus = document.activeElement === btn;
    const fromKeys = hadFocus && focusedFromKeyboard(btn);
    const before = new Set(
        Array.from(listEl.querySelectorAll<HTMLElement>('.voice-row'), (r) => r.dataset['voiceName'])
    );
    rerender();
    if (!hadFocus) return;
    const fresh = Array.from(listEl.querySelectorAll<HTMLElement>('.voice-row')).find(
        (r) => !before.has(r.dataset['voiceName'])
    );
    (fresh?.querySelector<HTMLElement>('button:not(:disabled)') ?? listEl.querySelector<HTMLElement>('.voice-more-piper'))
        ?.focus({ preventScroll: !fromKeys });
}

/** Whether `el` has focus the browser would ring (reached by keyboard). */
function focusedFromKeyboard(el: Element | null): boolean {
    try {
        return el?.matches(':focus-visible') ?? false;
    } catch {
        // iOS 15.0-15.3 has no :focus-visible, and matches() throws on it.
        return false;
    }
}

function appendTierLabel(parent: HTMLElement, text: string): void {
    const el = document.createElement('div');
    el.className = 'voice-tier-label';
    el.textContent = text;
    parent.appendChild(el);
}

/**
 * One picker row, a voice here or a sound in the setup view: its label is a
 * real button, so Tab reaches it and Enter or Space presses it, the click
 * bubbling to the list's handler as a tap anywhere on the row does.
 * aria-pressed says which row is the current choice. Preview and the row's
 * other buttons go beside the label, never inside it: a screen reader
 * flattens a control nested in another.
 */
export function createPickerRow(label: string, selected: boolean): { row: HTMLDivElement; choose: HTMLButtonElement } {
    const row = document.createElement('div');
    row.className = 'voice-row';
    const choose = document.createElement('button');
    choose.type = 'button';
    choose.className = 'voice-row-name';
    choose.textContent = label;
    row.appendChild(choose);
    setPickerRowSelected(row, selected);
    return { row, choose };
}

/** Mark a picker row chosen or not: the accent and ✓ for the eye, and
 *  aria-pressed on its label for a screen reader. */
export function setPickerRowSelected(row: HTMLElement, selected: boolean): void {
    row.classList.toggle('selected', selected);
    const choose = row.querySelector<HTMLElement>('.voice-row-name');
    choose?.setAttribute('aria-pressed', String(selected));
    const check = row.querySelector<HTMLElement>('.voice-row-check');
    if (selected && !check) {
        const mark = document.createElement('span');
        mark.className = 'voice-row-check';
        mark.textContent = '✓';
        mark.setAttribute('aria-hidden', 'true');
        if (choose) choose.after(mark);
        else row.prepend(mark);
    } else if (!selected && check) {
        check.remove();
    }
}

function appendRow(
    parent: HTMLElement,
    entry: ScoredVoice,
    selectedName: string | null,
    options: RenderListOptions
): void {
    const { row, choose } = createPickerRow(voiceLabel(entry.name), entry.name === selectedName);
    if (entry.needsDownload && !entry.downloaded) {
        row.classList.add('voice-row-locked');
        choose.disabled = true;
    }
    if (entry.langMismatch) row.classList.add('voice-row-lang-mismatch');
    row.dataset['voiceName'] = entry.name;
    // Speakers sharing a model file share data-model, so an in-flight download
    // can disable all their Download buttons at once.
    if (entry.model) row.dataset['model'] = entry.model;

    if (entry.note) {
        const note = document.createElement('span');
        note.className = 'voice-row-engine';
        note.textContent = entry.note;
        choose.appendChild(note);
    }
    // Hosted-voice rate badge: "N☁" ≈ N credits/hr.
    const rateText = rateBadge(entry.creditsPerHour);
    if (rateText) {
        const cost = document.createElement('span');
        cost.className = 'voice-row-cost';
        cost.textContent = rateText;
        cost.title = t('≈ {rate} credits/hour', { rate: entry.creditsPerHour!.toFixed(1) });
        choose.appendChild(cost);
    }
    if (options.showEngine && (entry.displayEngine ?? entry.engine)) {
        const eng = entry.displayEngine ?? entry.engine!;
        const badge = document.createElement('span');
        badge.className = 'voice-row-engine';
        badge.textContent = eng === 'browser' ? t('Browser') : (ENGINE_LABELS[eng] ?? eng);
        choose.appendChild(badge);
    }
    // No badge: the dimmed style plus this tooltip carry it. On the label too,
    // where a screen reader reads it.
    if (entry.langMismatch) row.title = choose.title = t('This voice may not speak the session language well');

    if (entry.needsDownload) {
        if (entry.downloaded) {
            if (options.showUninstall) {
                const unBtn = document.createElement('button');
                unBtn.type = 'button';
                unBtn.className = 'voice-row-uninstall';
                unBtn.textContent = t('Uninstall');
                unBtn.dataset['voiceName'] = entry.name;
                unBtn.dataset['engine'] = entry.engine ?? '';
                row.appendChild(unBtn);
            }
        } else {
            if (entry.sizeDisplay) {
                const size = document.createElement('span');
                size.className = 'voice-row-size';
                size.textContent = entry.sizeDisplay;
                row.appendChild(size);
            }
            const dlBtn = document.createElement('button');
            dlBtn.type = 'button';
            dlBtn.className = 'voice-row-download';
            dlBtn.textContent = t('Download');
            dlBtn.dataset['voiceName'] = entry.name;
            dlBtn.dataset['engine'] = entry.engine ?? '';
            row.appendChild(dlBtn);
        }
    }

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'voice-row-preview';
    previewBtn.textContent = t('Preview');
    // A screen reader lists a page's buttons out of their rows.
    previewBtn.setAttribute('aria-label', t('Preview {name}', { name: voiceLabel(entry.name) }));
    previewBtn.dataset['voiceName'] = entry.name;
    if (entry.needsDownload && !entry.downloaded) {
        previewBtn.classList.add('preview-unavailable');
        previewBtn.title = t('Download this voice first to preview it');
    }
    row.appendChild(previewBtn);

    parent.appendChild(row);
}

/** Update the checkmark/selected state without re-rendering the list. */
export function updateVoiceSelection(
    listEl: HTMLElement,
    selectedName: string
): void {
    listEl.querySelectorAll<HTMLElement>('.voice-row').forEach((row) => {
        setPickerRowSelected(row, row.dataset['voiceName'] === selectedName);
    });
}

/**
 * Keyboard and screen-reader wiring for a picker modal just shown: focus
 * moves onto the current choice (else the first control) and stays in the
 * modal (manageModalFocus), and Escape closes it. Call what it returns from
 * the modal's close.
 */
export function wirePickerModalKeys(modal: HTMLElement, close: () => void): () => void {
    // Opened from the keyboard, the current choice scrolls into view; opened
    // by a tap, the list stays where it opens.
    const fromKeys = focusedFromKeyboard(document.activeElement);
    const releaseFocus = manageModalFocus(modal);
    modal
        .querySelector<HTMLElement>('.voice-row.selected .voice-row-name:not(:disabled)')
        ?.focus({ preventScroll: !fromKeys });
    const onKey = (e: KeyboardEvent): void => {
        // A dialog over the picker (a preview's error) takes its own Escape.
        if (e.key === 'Escape' && !e.defaultPrevented) close();
    };
    document.addEventListener('keydown', onKey);
    return () => {
        document.removeEventListener('keydown', onKey);
        releaseFocus();
    };
}

let activePreviewEngine: TtsEngine | null = null;
// Bumped by every stopPreview(), the one at the start of each preview
// included: a preview whose number has moved on was stopped or replaced.
let previewGeneration = 0;

/**
 * Speak the preview phrase through the right engine for a voice. `voiceName` is
 * the raw name, not the prefixed id SessionSetup stores; `engine` forces a
 * backend when the same name exists across several.
 *
 * Rejects on a real failure (not signed in, out of credits, server unreachable,
 * autoplay blocked) so the caller can say WHY a preview was silent. Cancelling
 * one preview by starting another resolves quietly, and so does stopPreview().
 */
export async function previewVoice(
    voiceName: string,
    rate?: number,
    engine?: string
): Promise<void> {
    stopPreview();
    const mine = previewGeneration;
    let ttsEngine: TtsEngine | null = null;
    try {
        if (engine === 'aloud') {
            // Hosted voices preview through the PUBLIC, free endpoint - no
            // sign-in, no credits. Selecting one for a real session still goes
            // through the authed, metered path.
            ttsEngine = createCloudAloudPreviewTts(voiceName);
        } else {
            // Prefixed id for createTtsForVoice; assume server unless the engine
            // is explicitly 'browser'.
            const id = engine === 'browser' ? `browser:${voiceName}` : `server:${voiceName}`;
            ({ engine: ttsEngine } = await createTtsForVoice(id));
        }
        // Stopped while its engine was being found (a Begin, another preview):
        // stopPreview() had nothing to cancel yet, so it must not start now.
        if (mine !== previewGeneration) return;
        activePreviewEngine = ttsEngine;
        const zarvox = voiceName === 'Zarvox';
        const text = zarvox ? 'Come. On. Fahoogwuhgods.' : t(PREVIEW_PHRASE);
        const spoken = speakShown(ttsEngine, text, rate !== undefined ? { rate } : {});
        if (zarvox) void markEggFound('zarvox', spoken);
        await spoken;
    } finally {
        // Only its own: a preview that replaced this one is active by now.
        if (ttsEngine && activePreviewEngine === ttsEngine) {
            // Engines handle double-cancel safely.
            void ttsEngine.cancel();
            activePreviewEngine = null;
        }
    }
}

/**
 * A previewVoice() rejection as a short user-facing line, shared so all three
 * pickers (setup / settings / in-session) report the same way. Matches on error
 * name/message rather than importing the cloud error classes, which keeps this
 * free of cloud-auth coupling and node-testable.
 */
export function previewErrorMessage(err: unknown): string {
    const name = err instanceof Error ? err.name : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (name === 'CloudSignInRequiredError') {
        return t('Sign in to aloud cloud (in Settings) to preview these voices.');
    }
    // The iOS/mobile autoplay gate: the fetch consumes the tap's user-gesture
    // window, so the play that follows is blocked with NotAllowedError.
    if (name === 'NotAllowedError') {
        return t('Tap preview again to play this voice (your browser blocked the first play).');
    }
    if (/\b401\b/.test(msg)) return t('aloud cloud needs you to sign in again (in Settings).');
    if (/\b402\b/.test(msg) || /credit/i.test(msg)) {
        // A build that sells nothing says what the start gate says there
        // (cloud-gate.ts), with no call to buy.
        return purchaseChannel() === 'none'
            ? t("You're out of clouds")
            : t('aloud cloud voices need credits to preview. Add credits, or pick a free voice.');
    }
    if (/\b403\b/.test(msg)) return t('Verify your email to use aloud cloud voices.');
    // A speechSynthesis voice that couldn't render, most often a Microsoft
    // "Online (Natural)" voice, which needs a live connection.
    if (/^speechSynthesis /.test(msg)) {
        return t("That browser voice wouldn't play - the “Online” / “Natural” voices need a connection and aren't always available. Try another voice, or aloud cloud.");
    }
    // The server answered, so "check your connection" would send the user
    // chasing the wrong thing: say the service had the problem, with the
    // status so a report carries it.
    if (/\b429\b/.test(msg)) return t('Too many previews at once - wait a moment and try again.');
    // The provider behind the voice refused aloud's account (trial ended, key
    // revoked): retrying won't help, another voice (another provider) might.
    if (/provider_unavailable/.test(msg)) {
        return t("That voice isn't available right now. Try another voice.");
    }
    const status = /\bendpoint (\d{3})\b/.exec(msg)?.[1];
    if (status && /^5/.test(status)) {
        return t('The voice service had a problem (error {status}). Try again in a moment.', { status });
    }
    if (status) return t("That voice couldn't be previewed (error {status}). Try another voice.", { status });
    if (/timed out/i.test(msg)) return t('The voice service took too long to answer. Try again.');
    return t("Couldn't play that voice preview. Check your connection and try again.");
}

/** Stop a preview playing or on its way, and empty the browser's speech queue. */
export function stopPreview(): void {
    previewGeneration++;
    if (activePreviewEngine) {
        void activePreviewEngine.cancel();
        activePreviewEngine = null;
    }
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

export interface VoiceModalConfig {
    modalId: string;
    closeId: string;
    listId: string;
    title?: string;
    /** Speed slider - omit to hide the footer. */
    speedSliderId?: string;
    speedLabelId?: string;
    /** Initial slider value (wpm). */
    speedValue?: number;
}

export function voiceHasFixedPace(
    voiceName: string | null,
    list: readonly ScoredVoice[]
): boolean {
    return Boolean(voiceName && list.find((v) => v.name === voiceName)?.fixedPace);
}

/** The pace half of a voice label: "160 wpm", or "fixed speed" when the voice's
 *  rate is set server-side. Every surface that pairs a voice with its wpm goes
 *  through this so none of them promise a speed the server won't apply. */
export function voiceRateLabel(
    voiceName: string | null,
    list: readonly ScoredVoice[],
    wpm: number
): string {
    return voiceHasFixedPace(voiceName, list) ? t('fixed speed') : t('{rate} wpm', { rate: wpm });
}

/**
 * Gray the modal's speed footer while a fixed-pace voice is selected (styled
 * Azure voices: the rate knob no-ops server-side, so an active slider would
 * lie). Call on modal open and again on every selection change; `wpm` restores
 * the readout when the pick moves back to an adjustable voice.
 */
export function syncSpeedControlForVoice(
    slider: HTMLInputElement,
    label: HTMLElement,
    voiceName: string | null,
    list: readonly ScoredVoice[],
    wpm: number
): void {
    const fixed = voiceHasFixedPace(voiceName, list);
    slider.disabled = fixed;
    slider.closest('.voice-modal-footer')?.classList.toggle('voice-modal-footer-fixed', fixed);
    label.textContent = voiceRateLabel(voiceName, list, wpm);
}

export function renderVoiceModalHTML(cfg: VoiceModalConfig): string {
    const title = cfg.title ?? t('Choose Voice');
    const speedValue = cfg.speedValue ?? 110;
    const footer = cfg.speedSliderId
        ? `
        <div class="voice-modal-footer">
            <label class="voice-modal-speed-label" for="${cfg.speedSliderId}">${t('Speed')}</label>
            <input type="range" id="${cfg.speedSliderId}" class="slider-stops" min="60" max="240"
                value="${speedValue}" step="10">
            <span class="voice-modal-speed-value" id="${cfg.speedLabelId ?? ''}">${t('{wpm} wpm', { wpm: speedValue })}</span>
        </div>`
        : '';
    return `
    <div class="voice-modal-overlay hidden" id="${cfg.modalId}">
        <div class="voice-modal" role="dialog" aria-modal="true" aria-label="${title}">
            <div class="voice-modal-header">
                <span class="voice-modal-titlewrap">
                    <span class="voice-modal-title">${title}</span>
                    <span class="voice-modal-legend hidden" title="${t(RATE_LEGEND_TITLE)}">${t(RATE_LEGEND)}</span>
                </span>
                <button type="button" class="voice-modal-close" id="${cfg.closeId}" aria-label="${t('Close')}">&times;</button>
            </div>
            <div class="voice-modal-list" id="${cfg.listId}"></div>${footer}
        </div>
    </div>`;
}

const SERVER_VOICES_URL = '/voices';
let serverVoicesCache: ServerVoice[] | null = null;

export async function fetchServerVoices(force = false): Promise<ServerVoice[] | null> {
    if (!force && serverVoicesCache !== null) return serverVoicesCache;
    try {
        const response = await fetch(appUrl(SERVER_VOICES_URL));
        if (!response.ok) return null;
        const data = (await response.json()) as ServerVoice[];
        serverVoicesCache = data;
        return serverVoicesCache;
    } catch {
        // The app backend isn't reachable - we'll fall back to browser voices only.
        return null;
    }
}

export function invalidateServerVoicesCache(): void {
    serverVoicesCache = null;
}

const DOWNLOAD_MODEL_URL = '/tts/download-model';
const UNINSTALL_MODEL_URL = '/tts/uninstall-model';

export interface DownloadProgress {
    /** Cumulative bytes downloaded across the voice's files. */
    completed: number;
    /** Content-length of the file currently downloading (0 if unknown). */
    total: number;
    file: string;
}

/**
 * Download a Piper voice model, streaming byte progress via `onProgress`.
 * Consumes the desktop Rust server's NDJSON stream so callers stay
 * backend-agnostic; resolves once the model is on disk, rejects on an error line
 * or transport failure.
 *
 * Multi-speaker voices share one model file, so after this resolves a re-fetch
 * of /app/v1/voices reports `downloaded:true` for every speaker of that model.
 */
export async function downloadVoiceModel(
    voiceName: string,
    engine: string | undefined,
    onProgress?: (p: DownloadProgress) => void
): Promise<void> {
    const resp = await fetch(appUrl(DOWNLOAD_MODEL_URL), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voice: voiceName, engine: engine ?? '' }),
    });
    if (!resp.ok || !resp.body) throw new Error(`server returned ${resp.status}`);

    // "done"/"already_downloaded" need no action - the stream just ends.
    await readNdjson(
        resp.body,
        (msg) => {
            if (msg.status === 'downloading' && onProgress) {
                onProgress({
                    completed: msg.completed ?? 0,
                    total: msg.total ?? 0,
                    file: msg.file ?? '',
                });
            }
        },
        'download failed'
    );
}

/**
 * Download a picker row's Piper voice with live percent on its button, locking
 * sibling speakers of the same model meanwhile. True once it's on disk; on
 * failure the button is restored, the error alerted, and it resolves false.
 */
export async function downloadVoiceFromRow(
    listEl: HTMLElement | null,
    btn: HTMLButtonElement,
    name: string,
    engine: string | undefined
): Promise<boolean> {
    const model = btn.closest<HTMLElement>('.voice-row')?.dataset['model'];
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = '0%';
    if (listEl) setModelDownloadsDisabled(listEl, model, true, btn);
    try {
        await downloadVoiceModel(name, engine, (p) => {
            btn.textContent = `${downloadPercent(p)}%`;
        });
        return true;
    } catch (err) {
        btn.disabled = false;
        btn.textContent = original ?? t('Download');
        if (listEl) setModelDownloadsDisabled(listEl, model, false, btn);
        void alertDialog(t('Could not download: {message}', { message: (err as Error).message }));
        return false;
    }
}

export async function uninstallVoiceModel(
    voiceName: string,
    engine: string | undefined
): Promise<void> {
    const resp = await fetch(appUrl(UNINSTALL_MODEL_URL), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ voice: voiceName, engine: engine ?? '' }),
    });
    if (!resp.ok) throw new Error(`server returned ${resp.status}`);
}

/**
 * Disable (or re-enable) the Download buttons of every row sharing `model`,
 * while one speaker of a multi-speaker model downloads, so the user can't kick
 * off the same 100 MB fetch from a sibling. `exceptBtn` (the clicked button,
 * showing live percent) is left alone.
 */
export function setModelDownloadsDisabled(
    listEl: HTMLElement,
    model: string | undefined,
    disabled: boolean,
    exceptBtn?: HTMLButtonElement
): void {
    if (!model) return;
    const sel =
        typeof CSS !== 'undefined' && CSS.escape
            ? `.voice-row[data-model="${CSS.escape(model)}"] .voice-row-download`
            : `.voice-row[data-model="${model}"] .voice-row-download`;
    listEl.querySelectorAll<HTMLButtonElement>(sel).forEach((b) => {
        if (b !== exceptBtn) b.disabled = disabled;
    });
}

/**
 * Cumulative download percent (0–100). `completed` spans all files while `total`
 * is only the current file's size, so `completed` exceeds `total` once we roll
 * onto the tiny `.onnx.json`; taking the larger keeps the bar monotonic and
 * pinned near 100% for that last hop.
 */
export function downloadPercent(p: DownloadProgress): number {
    const denom = Math.max(p.total, p.completed);
    if (denom <= 0) return 0;
    return Math.min(100, Math.round((p.completed / denom) * 100));
}

let cloudVoicesCache: CloudVoice[] | null = null;
/** The language the cached list was asked for in: the server lists some
 *  voices to one language only (CuratedVoice.only). */
let cloudVoicesLang: string | null = null;

/**
 * Fetch the curated hosted voices: [] when the server is unreachable or has no
 * TTS key, so the picker only surfaces hosted voices that can actually speak
 * (availability-driven menus). Only an answer is cached: a failed fetch (an
 * app opened before the phone had a network) would otherwise leave every
 * picker empty until restart.
 */
export async function fetchCloudVoices(force = false): Promise<CloudVoice[]> {
    const lang = uiLang();
    if (!force && cloudVoicesCache !== null && cloudVoicesLang === lang) return cloudVoicesCache;
    try {
        const response = await fetch(cloudUrl(`/voices?lang=${lang}&novelty=1`));
        if (!response.ok) return [];
        cloudVoicesCache = ((await response.json()) as CloudVoice[]).filter((v) => !isHiddenVoice(v.name));
        cloudVoicesLang = lang;
        return cloudVoicesCache;
    } catch {
        return [];
    }
}

export function invalidateCloudVoicesCache(): void {
    cloudVoicesCache = null;
}

/**
 * The full picker catalog for `language`: hosted, app-backend, and browser
 * voices, scored and sorted. Gives speechSynthesis a moment first, since it
 * often loads its list async on first call.
 */
export async function loadScoredVoices(language: string): Promise<ScoredVoice[]> {
    if (typeof speechSynthesis !== 'undefined' && speechSynthesis.getVoices().length === 0) {
        await new Promise<void>((resolve) => {
            const done = () => {
                speechSynthesis.removeEventListener('voiceschanged', done);
                resolve();
            };
            speechSynthesis.addEventListener('voiceschanged', done);
            setTimeout(done, 600);
        });
    }
    const [server, hosted] = await Promise.all([fetchServerVoices(), fetchCloudVoices()]);
    return buildScoredVoiceList(server, true, hosted, language);
}

/** A session's voice, with none picked (or one switched off) resolved to the
 *  default over the full catalog (effectiveVoice). For a Begin that beat the
 *  setup screen's own catalog load. */
export async function sessionVoice(voice: string | null, language: string): Promise<string | null> {
    if (stripVoicePrefix(voice) && !isBlockedVoice(voice)) return voice;
    return effectiveVoice(voice, await loadScoredVoices(language), language);
}
