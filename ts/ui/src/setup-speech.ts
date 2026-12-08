/**
 * Speech on the setup screen: the line that answers a request made by voice,
 * and the tour's spoken steps (core setup-lines.ts has the words).
 *
 * Nothing here synthesizes on a hosted voice. A hosted session voice is
 * answered with a clip rendered once per house voice
 * (server/scripts/render-voice-clips.ts; voice-clips.json is the list), and a
 * local voice (Piper, `say`, the browser's) says the same words itself, which
 * is free and is already the voice of someone signed out. Where neither can
 * speak, the caption on screen is the answer and this resolves quietly.
 *
 * The caller keeps the microphone from hearing it: lines play with the
 * recognizer stopped (voice-start.ts `onHeard` / `hold`).
 */

import {
    partOfLineNear,
    setupLanguage,
    setupLineText,
    type SetupLineId,
    type SpokenSetupLine,
} from '../../src/facilitation/index.js';
import { createTtsForVoice } from './adapters/tts-picker.js';
import { diag } from './diag.js';
import { orbSpeaks, speakShown } from './orb-voice.js';
import { assetPath } from './route-base.js';
import { isBlockedVoice, previewVoice, stopPreview } from './voice-picker.js';
import manifestJson from './voice-clips.json';

interface ClipEntry {
    /** Path under voice-clips/. Carries a hash of what was rendered, so a
     *  re-rendered line is a new URL. */
    file: string;
    /** Exactly what was synthesized. */
    text: string;
    /** The render script's checks could not pass this one; a person should listen. */
    suspect?: boolean;
}

interface HouseVoiceEntry {
    language: string;
    gender: string;
    /** A styled voice: sessions ignore the speed setting for it, so its clips do too. */
    fixedPace?: boolean;
    clips: Record<string, ClipEntry>;
}

const MANIFEST = manifestJson as { voices: Record<string, HouseVoiceEntry> };

export interface HouseVoice {
    name: string;
    gender: string;
}

/** The house voices that speak `language`, the female one first: she is who
 *  speaks until the tour's voice step has been answered. */
export function houseVoices(language: string): HouseVoice[] {
    const lang = setupLanguage(language);
    return Object.entries(MANIFEST.voices)
        .filter(([, voice]) => voice.language === lang)
        .map(([name, voice]) => ({ name, gender: voice.gender }))
        .sort((a, b) => Number(b.gender === 'female') - Number(a.gender === 'female') || a.name.localeCompare(b.name));
}

/**
 * Which house voice speaks for this session voice: the session voice itself
 * when it is one, else the one picked in the tour, else the default.
 */
export function houseVoiceFor(sessionVoiceId: string | null, picked: string | null, language: string): string | null {
    const offered = houseVoices(language).map((v) => v.name);
    const session = sessionVoiceId?.startsWith('aloud:') ? sessionVoiceId.slice('aloud:'.length) : null;
    if (session && offered.includes(session)) return session;
    if (picked && offered.includes(picked)) return picked;
    return offered[0] ?? null;
}

/**
 * The clip of `id` in `voice`, or null when there is none to play: never
 * rendered, or rendered from words the line no longer has.
 */
export function clipFor(voice: string, id: SetupLineId, language: string): { url: string; fixedPace: boolean } | null {
    const entry = MANIFEST.voices[voice];
    if (!entry || entry.language !== setupLanguage(language)) return null;
    const clip = entry.clips[id];
    if (!clip || clip.text !== setupLineText(id, language, { name: voice })) return null;
    return { url: assetPath(`/voice-clips/${clip.file}`), fixedPace: entry.fixedPace === true };
}

/** A local voice synthesizes on the device; a hosted one (`aloud:`) does not.
 *  Nor does none, or one switched off here (isBlockedVoice): either is the
 *  default, resolved once the setup screen's catalog loads (effectiveVoice),
 *  and until then its lines are the house voice's clips, where that default
 *  lands whenever hosted voices are on offer. */
export function isLocalVoice(voiceId: string | null): boolean {
    return !!voiceId && !voiceId.startsWith('aloud:') && !isBlockedVoice(voiceId);
}

/** The speed setting (words a minute, 160 neutral) as a playback rate. */
export function clipPlaybackRate(wpm: number, fixedPace: boolean): number {
    if (fixedPace || !Number.isFinite(wpm) || wpm <= 0) return 1;
    return Math.min(1.5, Math.max(0.6, wpm / 160));
}

/** A line that has not finished by this long after it should have is given up
 *  on: the listener is waiting on it, and a wedged synthesizer or a stalled
 *  download must not leave the mic shut. */
const CLIP_TIMEOUT_MS = 20_000;
const localTimeoutMs = (text: string): number => 4_000 + text.length * 120;

export interface SetupSpeakerOptions {
    /** The session voice as stored (`aloud:Harper`, `server:...`, `browser:...`). */
    voiceId: () => string | null;
    /** The house voice picked in the tour (AppSettings.houseVoice). */
    houseVoice: () => string | null;
    language: () => string;
    /** The speed setting, in words a minute. */
    rate: () => number;
    /** True while speech is switched off (the tour's mute). */
    muted?: () => boolean;
}

export interface SetupSpeaker {
    /** Say these in order. Resolves when the last has finished, or at once
     *  where nothing here can speak. Never rejects. */
    say(lines: readonly SpokenSetupLine[], as?: { voice?: string }): Promise<void>;
    /** Say one line by its id. */
    sayLine(id: SetupLineId, as?: { voice?: string }): Promise<void>;
    /** Play a voice's sample (voice-picker.ts previewVoice): the answer to
     *  "set the voice to Zoe". A line replaces it and stop() cuts it off, as
     *  for any line. Rejects where the voice can't play, so the caller can
     *  say why. */
    sample(name: string, engine?: string): Promise<void>;
    /** Cut off whatever is playing or on its way; its say() resolves. Leaves
     *  nothing in the browser's speech queue: Begin calls this, and a line
     *  still queued there would play over the session's opening. */
    stop(): void;
    /** What was last said and when it ended, for the listener's echo check. */
    lastSpoken(): { text: string; endedAt: number } | null;
    /** The words of the line playing now, or null: for a listener that hears
     *  through a line (voice-start.ts hold), what may leak back is this. */
    saying(): string | null;
    /** How far into the clip playing now it is and how long it is, in
     *  seconds as heard; null with no clip playing (a local voice says its
     *  line itself, and has no clock to read). */
    playingAt(): { at: number; length: number } | null;
}

/**
 * The words that may still come back past the echo canceller, for a listener
 * that hears through a line (voice-start.ts hold): the line playing, as much
 * of it as is near where it has got to when that can be read (partOfLineNear),
 * and the one before it, whole, if that ended within `windowMs`. An echo begun in one line can
 * land after the next has started ("Harper." from "Hi, I'm Harper." heard
 * while Ethan introduces himself).
 */
export function linesInTheRoom(
    speaker: Pick<SetupSpeaker, 'saying' | 'lastSpoken' | 'playingAt'>,
    windowMs: number,
    now = Date.now()
): string[] {
    const lines: string[] = [];
    const playing = speaker.saying();
    const clock = speaker.playingAt();
    if (playing) lines.push(clock ? partOfLineNear(playing, clock.at, clock.length) : playing);
    const last = speaker.lastSpoken();
    if (last && now - last.endedAt < windowMs && last.text !== playing) lines.push(last.text);
    return lines;
}

export function createSetupSpeaker(opts: SetupSpeakerOptions): SetupSpeaker {
    let playing: HTMLAudioElement | null = null;
    let cancelLocal: (() => void) | null = null;
    // A voice's sample is under way (sample()).
    let sampling = false;
    let generation = 0;
    let last: { text: string; endedAt: number } | null = null;
    let current: string | null = null;

    function playClip(url: string, rate: number): Promise<void> {
        return new Promise((resolve) => {
            // Its own element, not the session's shared one (audio-unlock.ts):
            // a line here must not spend or stand in for the priming a Begin
            // click gives that one. Where the platform wants a gesture this
            // has not had, play() rejects and the caption stands alone.
            const audio = new Audio(url);
            audio.preload = 'auto';
            audio.playbackRate = rate;
            audio.preservesPitch = true;
            // When each clip really starts and how it ends, against the
            // [vad] lines: a clip whose first words go missing on a phone.
            const asked = performance.now();
            const name = url.slice(url.lastIndexOf('/') + 1);
            let finished = false;
            let heard: (() => void) | null = null;
            const started = (): void => {
                diag(`[setup-clip] ${name} playing +${Math.round(performance.now() - asked)}ms`);
                if (!finished) heard = orbSpeaks();
            };
            audio.addEventListener('playing', started, { once: true });
            const done = (event?: Event): void => {
                if (playing === audio) playing = null;
                if (!finished) diag(`[setup-clip] ${name} ${event?.type ?? 'refused'} at ${audio.currentTime.toFixed(2)}s`);
                finished = true;
                heard?.();
                resolve();
            };
            audio.addEventListener('ended', done, { once: true });
            audio.addEventListener('error', done, { once: true });
            // stop() pauses it; a paused clip is a finished one.
            audio.addEventListener('pause', done, { once: true });
            setTimeout(() => {
                if (playing === audio) audio.pause();
            }, CLIP_TIMEOUT_MS);
            playing = audio;
            audio.play().catch(done);
        });
    }

    async function speakLocally(text: string, voiceId: string | null): Promise<void> {
        let cancel: (() => void) | null = null;
        let cancelled = false;
        // The stand-in until there is an engine to cancel: stop() during the
        // lookup still stops this line.
        let release!: () => void;
        const stopped = new Promise<void>((resolve) => (release = resolve));
        const mine = (): void => {
            cancelled = true;
            cancel?.();
            release();
        };
        cancelLocal = mine;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            await Promise.race([
                (async () => {
                    const { engine } = await createTtsForVoice(voiceId, {});
                    if (cancelled) return;
                    cancel = () => void engine.cancel().catch(() => undefined);
                    await speakShown(engine, text, { rate: opts.rate() });
                })(),
                stopped,
                // The lookup of the voice counts too: it can be a fetch.
                new Promise<void>((resolve) => {
                    timer = setTimeout(() => {
                        mine();
                        resolve();
                    }, localTimeoutMs(text));
                }),
            ]);
        } catch {
            /* no voice to say it with: the caption stands alone */
        } finally {
            clearTimeout(timer);
            // Only its own: the next line may already have put its cancel here.
            if (cancelLocal === mine) cancelLocal = null;
        }
    }

    async function say(lines: readonly SpokenSetupLine[], as: { voice?: string } = {}): Promise<void> {
        const mine = ++generation;
        stopPlayback();
        if (opts.muted?.()) return;
        const language = opts.language();
        const voiceId = opts.voiceId();
        for (const line of lines) {
            if (mine !== generation) return;
            current = line.text;
            try {
                if (!as.voice && isLocalVoice(voiceId)) {
                    await speakLocally(line.text, voiceId);
                } else {
                    const voice = as.voice ?? houseVoiceFor(voiceId, opts.houseVoice(), language);
                    const clip = voice ? clipFor(voice, line.id, language) : null;
                    if (!clip) continue;
                    await playClip(clip.url, clipPlaybackRate(opts.rate(), clip.fixedPace));
                }
            } finally {
                if (current === line.text) current = null;
            }
            last = { text: line.text, endedAt: Date.now() };
        }
    }

    async function sample(name: string, engine?: string): Promise<void> {
        const mine = ++generation;
        stopPlayback();
        if (opts.muted?.()) return;
        sampling = true;
        try {
            await previewVoice(name, opts.rate(), engine);
        } finally {
            if (mine === generation) sampling = false;
        }
    }

    function stopPlayback(): void {
        playing?.pause();
        playing = null;
        cancelLocal?.();
        if (sampling) {
            sampling = false;
            stopPreview();
        }
    }

    return {
        say,
        sayLine: (id, as = {}) => {
            const language = opts.language();
            const voice = as.voice ?? houseVoiceFor(opts.voiceId(), opts.houseVoice(), language) ?? '';
            return say([{ id, text: setupLineText(id, language, { name: voice }) }], as);
        },
        sample,
        stop: () => {
            generation++;
            stopPlayback();
            // Whatever is left in speechSynthesis's queue goes too, a sample
            // still on its way included. A sample that outlived the setup
            // screen played over the session's opening sound (Chrome,
            // 2026-11-18).
            stopPreview();
        },
        lastSpoken: () => last,
        saying: () => current,
        playingAt: () =>
            current !== null && playing && playing.duration > 0 && Number.isFinite(playing.duration)
                ? { at: playing.currentTime / playing.playbackRate, length: playing.duration / playing.playbackRate }
                : null,
    };
}
