/**
 * The microphone on the setup screen (AppSettings.setupVoice): say "begin" to
 * start a session, or change the setup first ("noting", "twenty minutes",
 * "add playful"; core setup-command.ts). With "end the session" recognized
 * without a judge (core end-command.ts), a whole sitting is hands-free: set
 * up, begin, speak, end, begin again.
 *
 * Listening before a session exists is a different thing from listening inside
 * one, and this is deliberately narrow about it:
 *
 * - It never raises a permission prompt by itself. Where the microphone is
 *   known to be granted it just listens; where that can't be known, the status
 *   line offers to (one tap, which is also where a prompt belongs). The same
 *   goes for aloud cloud's consent sheet (cloud-consent.ts) on hosted
 *   recognition: until the device has agreed, a tap asks.
 * - It closes by itself (`setupListeningLimits`). On a phone that is by the
 *   clock: VOICE_START_WINDOW_MS after the last request it understood, and
 *   VOICE_START_MAX_OPEN_MS after it opened, whatever was said. On a desktop
 *   there is no clock, since a quiet room costs nothing on any recognizer
 *   (speech is found on the device, and only speech is sent). Everywhere it
 *   closes on a run of things heard that were not requests: a room that is
 *   talking, and not to the app. Hosted recognition pays for each of those,
 *   so its run is shorter and counts faster once the room has gone
 *   VOICE_START_WINDOW_MS with nothing asked. The mic beside Begin shows
 *   which, and a tap opens it again.
 * - It is cheap. Whatever recognizer the session would use is the one that
 *   listens, hosted speech recognition included, but under LOBBY_STT: short
 *   utterances, one transcription each. "Begin" is matched locally and
 *   strictly (core begin-command.ts), never by the judge.
 * - It does not hear the app. A recognized request is answered out loud
 *   (setup-speech.ts) with the recognizer stopped, and it starts again a
 *   moment after the line ends.
 * - It waits for a touch only where the page can't make sound without one
 *   (a browser tab nobody has interacted with): a session started there would
 *   be a silent one.
 *
 * A request to begin can name a mode and a length ("begin a twenty minute felt
 * sense session"); the setup screen applies those before it begins. Everything
 * said that is neither a request to begin nor one to change the setup is
 * dropped where it lands.
 */

import type { SttEngine } from '../../src/platform/index.js';
import { parseBeginRequest, type BeginRequest } from '../../src/facilitation/begin-command.js';
import { isHostedSttChoice } from './adapters/stt-picker.js';
import type { SttEngineChoice } from './app-settings.js';
import { appUrl } from './app-base.js';
import { capacitorPlatform, isTauri } from './is-desktop.js';
import { micOpenedThisPage } from './mic-check.js';
import { micGrantHeld } from './mic-permission.js';
import { withTimeout } from './net-timeout.js';

/** How long the mic stays open on the setup screen with nothing asked of it. */
export const VOICE_START_WINDOW_MS = 120_000;

/** Each request understood buys another window, up to this long since the mic
 *  opened. Nothing a television says keeps a microphone open past it. */
export const VOICE_START_MAX_OPEN_MS = 600_000;

/**
 * How many things in a row a free, on-device recognizer may hear that are not
 * requests before the mic closes. Silence costs nothing there; a television
 * does (Whisper transcribing all evening, and each line the parser can't place
 * going to the judge where there is one, against the same daily allowance a
 * session's voice commands use). An utterance is at most ten seconds
 * (LOBBY_STT), so this is five minutes or so of unbroken talk.
 */
export const VOICE_START_LOCAL_UNHEARD = 30;

/**
 * The same count for hosted recognition and a phone's own. Lower, since each
 * thing heard there is a clip sent off the device.
 */
export const VOICE_START_SENT_UNHEARD = 20;

/**
 * What one thing heard that was not a request counts for on hosted
 * recognition at a desktop, once VOICE_START_WINDOW_MS has gone by with
 * nothing asked: by then a talking room is not talking to the app, and four
 * more clips close the mic. There is no clock there, so a quiet room stays
 * open however long.
 */
export const VOICE_START_LATE_UNHEARD_COST = 5;

/** How the mic on the setup screen closes by itself, for a recognizer. */
export interface SetupListeningLimits {
    windowMs: number;
    maxOpenMs: number;
    /** Things heard in a row that were not requests; Infinity for no limit. */
    unheardLimit: number;
    /** This long after the last request understood (or the mic opening), one
     *  of those counts for `lateUnheardCost`. */
    lateAfterMs: number;
    lateUnheardCost: number;
}

/** What is listening on the setup screen, as far as closing by itself goes:
 *  `free` is local Whisper or the browser's recognizer (a browser is a desktop
 *  browser here; phones use the app), `hosted` is hosted recognition at a
 *  desktop, `phone` is any recognizer on a phone. */
export type SetupListener = 'free' | 'hosted' | 'phone';

/**
 * Only a phone keeps the clock: its recognizer is not built to be left
 * running, and an open mic there has costs of its own (call audio on Android).
 * At a desktop a quiet room costs nothing, hosted recognition included, so
 * what closes the mic is the room talking.
 */
export function setupListeningLimits(listener: SetupListener): SetupListeningLimits {
    const never = { windowMs: Infinity, maxOpenMs: Infinity };
    const flat = { lateAfterMs: Infinity, lateUnheardCost: 1 };
    if (listener === 'free') return { ...never, unheardLimit: VOICE_START_LOCAL_UNHEARD, ...flat };
    if (listener === 'hosted') {
        return {
            ...never,
            unheardLimit: VOICE_START_SENT_UNHEARD,
            lateAfterMs: VOICE_START_WINDOW_MS,
            lateUnheardCost: VOICE_START_LATE_UNHEARD_COST,
        };
    }
    return {
        windowMs: VOICE_START_WINDOW_MS,
        maxOpenMs: VOICE_START_MAX_OPEN_MS,
        unheardLimit: VOICE_START_SENT_UNHEARD,
        ...flat,
    };
}

/**
 * What listenOnSetup asks of a recognizer beyond SttEngine, where it has it
 * (WhisperPcmSttEngine, whose capture stream is ours). The browser's and the
 * phones' recognizers have none of it. Being optional, a method renamed on
 * the engine drops out with no type error (voice-start.test.ts checks the
 * engine has them all).
 */
export interface SetupSttEngine extends SttEngine {
    /** Settles once a turn just started can hear: the first frame with sound
     *  in it. Asked as each turn starts, with the recognizer stopped. Absent,
     *  a turn hears as soon as it has started. */
    whenHearing?(): Promise<void>;
    /** A capture opened cold and still coming up, or null. A hold waits for
     *  it before it stops the recognizer and starts its line, so it must
     *  settle by itself. */
    coldOpening?(): Promise<void> | null;
    /** A line of the app's plays from now, audible at once: the speech bar
     *  goes up above its echo, and a turn begun meanwhile is marked
     *  (`startedDuringTts`). For a `continuous` listener. */
    lineStarted?(): void;
    /** That line, and its tail, are over. */
    lineEnded?(): void;
    /** Keep only the last `ms` of what the idle capture held for the next
     *  turn's onset. */
    keepOnsetTail?(ms: number): void;
}

/**
 * Whether the setup screen's listener runs its capture on between turns and
 * hears through the tour's lines (`ListenOnSetupOptions.continuous`): hosted
 * recognition on an engine that can be told of a line, everywhere but an
 * iPhone, whose echo canceller let the facilitator through
 * (meditation-pal-hi6f) and which has not been listened to since. It was
 * built for Android, where a stop closed the engine's audio graph, a
 * call-stream player of its own, as a line began, and the line lost its first
 * words.
 */
export function setupCaptureRunsOn(choice: SttEngineChoice, engine: SetupSttEngine): boolean {
    const toldOfLines = !!engine.lineStarted && !!engine.lineEnded && !!engine.keepOnsetTail;
    return isHostedSttChoice(choice) && toldOfLines && capacitorPlatform() !== 'ios';
}

/** After the app has finished speaking, before the recognizer listens again.
 *  A setup clip's file ends 0.15s after its last sound (render-voice-clips.ts,
 *  voice-clips/tail.ts), so the mic hears about 0.4s after the voice stops:
 *  room for a Bluetooth speaker running a couple of hundred milliseconds
 *  behind the page. What still leaks back is met by the capture's echo
 *  cancellation, and a line's last words heard anyway are dropped
 *  (looksLikeSpokenTail). Longer, and a request said at a natural pace after
 *  an answer loses its first word. */
export const SPEECH_TAIL_MS = 250;

/**
 * Whether the recognizer can hear right now (`onHearing`), for the mic beside
 * Begin, which pulses while it can't: words said then are lost.
 * - `opening`: nothing heard yet since the listener began. A capture opened
 *   afresh on macOS sends digital silence for a second or more.
 * - `paused`: stopped for a line and its tail, an answer, or between turns.
 * - `hearing`: a turn is under way and can hear.
 */
export type SetupHearing = 'opening' | 'paused' | 'hearing';

/** The longest one turn shows it is waiting to hear, should the sign never
 *  come (a mic that sends only silence). As session.ts
 *  MIC_OPENING_STATUS_MAX_MS. */
export const HEARING_WAIT_MAX_MS = 5000;

/**
 * How the recognizer is tuned on the setup screen, in place of a session's
 * pacing. A request is a few words said in one breath, so the turn
 * ends on a short pause (a session waits 3s and more, for someone thinking
 * aloud) and nothing runs longer than a request could.
 *
 * This is also what bounds the cost on hosted speech recognition, which bills
 * by the second of audio sent: no speculative passes, so an utterance is one
 * transcription, and a room with a television in it is cut into ten-second
 * pieces that add up to at most the window. Two minutes of hosted audio is
 * about a third of a cent.
 */
export const LOBBY_STT = {
    silenceBaseMs: 700,
    silenceMaxMs: 1500,
    // A bare "begin" is under half a second of speech, and with speculation
    // off there is no preview to vouch for it (whisper-pcm-stt.ts drops a
    // shorter utterance as a cough). Speech is measured in 85ms frames: a
    // quick "got it" came to 172ms on a phone and was dropped at 200
    // (2026-11-20), so two frames pass and one does not.
    minSpeechDurationMs: 150,
    // Words said over a tour line, on a capture that hears through it
    // (`continuous`). Over a line only frames over the bar count as speech, so
    // a one-syllable command measured 0 to 171ms there and was dropped as a
    // cough; here a miss costs one short transcription and the line plays on,
    // so any turn begun over a line is sent. Lines nobody spoke over peaked at
    // 0.006 at a MacBook's mic (planned for 0.01) and 0.0017 at an Android
    // phone's; commands over them at 0.036 and up, and 0.022 and up
    // (2026-11-19/20). The voice warm-up's bar still holds over the first 3s
    // of voice after a capture opens (whisper-pcm-stt.ts ECHO_WARMUP_MS).
    overLineBar: 0.02,
    overLineMinSpeechMs: 0,
    // The pause that ends such a turn, in place of 0.7s and up, so a "next"
    // cuts the line sooner. Long enough to keep "go back" whole; a word said
    // after it, while the turn is being transcribed, still joins it.
    overLineSilenceMs: 450,
    // Silero's verdict trails a word's loudest part: a "next" that peaked at
    // 0.055 over a line had dropped to the bar by the time Silero called it
    // speech, and opened no turn (a phone, 2026-11-20). A frame under the bar
    // this soon after one over it still counts.
    overLineLatchMs: 400,
    speculation: false,
    maxUtteranceMs: 10_000,
    // Tells each recognizer what the setup screen expects to hear (stt-picker.ts),
    // and marks hosted audio as setup listening, which the server leaves
    // unbilled inside a daily allowance (server routes/stt.ts).
    setupListening: true,
} as const;

/**
 * Whether opening the microphone would raise a permission prompt.
 * - `granted`: it won't, so listening may start by itself.
 * - `ask`: it might, or nothing can say. Listening waits for a tap.
 * - `denied`: it can't be opened at all.
 */
export type MicPermission = 'granted' | 'ask' | 'denied';

/** Why listening isn't running right now, or null when it should be. */
export type VoiceStartBlocker = 'off' | 'not-ready' | 'mic-denied' | 'mic-ask' | 'consent-ask' | 'no-touch-yet';

export function voiceStartBlocker(args: {
    enabled: boolean;
    mic: MicPermission;
    /** False while the recognizer is aloud cloud's and the device has not
     *  agreed to it (cloud-consent.ts): a tap asks. */
    consented?: boolean;
    /** The Begin button's own gate: mic present, provider reachable, model loaded. */
    canBegin: boolean;
    /** False only when this page can't make sound until someone touches it. */
    touched: boolean;
}): VoiceStartBlocker | null {
    if (!args.canBegin) return 'not-ready';
    if (args.mic === 'denied') return 'mic-denied';
    // Switched off, which is the setting and what a tap on the lit mic sets.
    // After the two above: the mic still shows then, and a tap switches it on.
    if (!args.enabled) return 'off';
    // Before the touch: the tap that answers this one is a touch too.
    if (args.mic === 'ask') return 'mic-ask';
    if (args.consented === false) return 'consent-ask';
    if (!args.touched) return 'no-touch-yet';
    return null;
}

/**
 * The desktop shell's reading of the OS grant (src-tauri server.rs
 * mic_permission), or null where it has none. On macOS the webview can't be
 * asked: WKWebView answers `prompt` until the page has captured once in this
 * launch, whatever System Settings says.
 */
async function shellMicPermission(): Promise<MicPermission | null> {
    try {
        const response = await withTimeout(fetch(appUrl('/mic-permission')), 2000, 'mic-permission timed out');
        if (!response.ok) return null;
        const { status } = (await response.json()) as { status?: string };
        if (status === 'granted' || status === 'denied') return status;
        return status === 'prompt' ? 'ask' : null;
    } catch {
        return null;
    }
}

/**
 * Never opens the microphone and never prompts: it only reads what is already
 * decided. Anything short of a clear answer is `ask` (Safari throws on the
 * descriptor; an Android WebView has no answer to give, so the Android app
 * reads its own RECORD_AUDIO grant instead).
 */
export async function micPermission(): Promise<MicPermission> {
    // A capture that succeeded since this page loaded is the best evidence
    // there is, and the only kind some browsers offer.
    if (micOpenedThisPage()) return 'granted';
    if (await micGrantHeld()) return 'granted';
    if (isTauri()) {
        const fromShell = await shellMicPermission();
        if (fromShell) return fromShell;
    }
    try {
        const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
        if (status?.state === 'granted' || status?.state === 'denied') return status.state;
    } catch {
        /* descriptor unsupported */
    }
    return 'ask';
}

/** Has anyone interacted with this page yet? True where the browser can't say. */
export function pageTouched(): boolean {
    const activation = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    return activation ? activation.hasBeenActive : true;
}

export type VoiceStartEnd =
    /** "Begin" was heard; onBegin is about to run. */
    | 'begin'
    /** The listening window ran out. */
    | 'window'
    /** The setup screen went away, or the caller stopped it. */
    | 'stopped'
    /** The recognizer failed. */
    | 'error';

export interface VoiceStartHandle {
    /** Stop listening and close the mic. Safe to call twice. With
     *  `keepMicUntil` the engine's own mic stream stays open until that
     *  settles (createMicHandover). */
    stop(options?: { keepMicUntil?: Promise<unknown> }): Promise<void>;
    /**
     * Stop the recognizer while `during` runs (the app is speaking a line
     * nobody asked for, like a step of the tour), and listen again a moment
     * after it settles. The mic can't hear what plays inside. A capture
     * opened cold is let settle first (`coldOpening`).
     *
     * With `hearThrough`, on a listener that can (`ListenOnSetupOptions.continuous`
     * and `overLine`), the recognizer goes on hearing through the line instead,
     * which waits until the listener has first heard (at most
     * HEARING_WAIT_MAX_MS). What is said over it (begun while it played) goes
     * to `overLine` alone: nothing said over a line begins a session or
     * reaches `onHeard`, since a line can name "begin" or a setting.
     */
    hold<T>(during: () => Promise<T>, hearThrough?: boolean): Promise<T>;
    /**
     * Say a line between turns: the answer `onHeard` gives. Where the capture
     * runs on beneath it (`ListenOnSetupOptions.continuous`) the engine is
     * told a line plays, as for one heard through, until `SPEECH_TAIL_MS`
     * after it; elsewhere the recognizer is already stopped and this only
     * runs `during`. Settles when `during` does: the listener waits a tail of
     * its own before the next turn.
     */
    say<T>(during: () => Promise<T>): Promise<T>;
    /** Start the window over, as a request understood does. */
    keepOpen(): void;
}

export interface ListenOnSetupOptions {
    engine: SetupSttEngine;
    /** False once the setup screen is gone; checked on every tick. */
    alive: () => boolean;
    /** Runs once listening has stopped. Carries what the request named beyond
     *  beginning: a mode, a length. */
    onBegin: (request: BeginRequest) => void;
    /** On "begin", the engine's own mic stream stays open until this settles,
     *  so the session opens its capture beside it (mic-check.ts
     *  holdCaptureForSession). Absent, the mic is released before onBegin. */
    keepMicForBegin?: () => Promise<unknown>;
    /**
     * Anything heard that is not a request to begin. Runs with the recognizer
     * stopped, so whatever it says in answer is not heard; listening resumes
     * SPEECH_TAIL_MS after it settles. Resolves true when it was a request
     * (which keeps the window open) and false when it was only the room.
     */
    onHeard?: (text: string) => boolean | Promise<boolean>;
    /**
     * True when what was heard is the app's own last line coming back.
     * Asked before anything else, "begin" included: a line that ends on the
     * word must not be able to start a session.
     */
    isEcho?: (text: string) => boolean;
    /** What is said over a line held with `hearThrough` (VoiceStartHandle.hold),
     *  in place of `onHeard`. True when it acted. Absent, every line stops the
     *  recognizer. */
    overLine?: (text: string) => boolean;
    /** Why listening ended, for the mic beside Begin. */
    onEnd: (why: VoiceStartEnd) => void;
    /**
     * For an engine whose capture runs on between turns, as a session's does
     * (setupCaptureRunsOn): an echo-cancelled capture that raises its speech
     * bar above a line's echo while told one plays (`lineStarted` /
     * `lineEnded`) and marks a turn begun meanwhile (`startedDuringTts` on its
     * final). With it a turn ends without stopping the recognizer and the
     * capture idles, unheard, until the next, so nothing is torn down and
     * built again around the app's lines; each turn opens with only the last
     * `SPEECH_TAIL_MS` the idle capture held (`keepOnsetTail`), not an answer
     * just spoken (which is said through `say`, so the engine is told of it);
     * and a line held with `hearThrough` is heard through (one held without
     * still stops it). Without it the recognizer stops between turns and for
     * every line.
     */
    continuous?: boolean;
    /** Each change of SetupHearing, which starts at `opening`. Not called once
     *  listening has ended. */
    onHearing?: (hearing: SetupHearing) => void;
    windowMs?: number;
    maxOpenMs?: number;
    /** Close after this many things heard in a row that were not requests. */
    unheardLimit?: number;
    /** SetupListeningLimits: when, and for how much, one of them counts more. */
    lateAfterMs?: number;
    lateUnheardCost?: number;
    now?: () => number;
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Listen on the setup screen until "begin" is heard, the window lapses, or the
 * screen goes away. One utterance at a time, the way a session listens.
 */
export function listenOnSetup(opts: ListenOnSetupOptions): VoiceStartHandle {
    const now = opts.now ?? Date.now;
    const windowMs = opts.windowMs ?? VOICE_START_WINDOW_MS;
    const ceiling = now() + (opts.maxOpenMs ?? VOICE_START_MAX_OPEN_MS);
    let deadline = Math.min(now() + windowMs, ceiling);
    const unheardLimit = opts.unheardLimit ?? Infinity;
    const lateAfterMs = opts.lateAfterMs ?? Infinity;
    const lateUnheardCost = opts.lateUnheardCost ?? 1;
    let unheard = 0;
    // The last request understood, or the mic opening.
    let askedAt = now();
    let ended = false;
    // Settles when nothing is holding the recognizer stopped.
    let held: Promise<void> | null = null;
    let holds = 0;
    // Lines being said that the recognizer hears through (hold's
    // hearThrough), and whether one ever has been: a turn begun over a line
    // may end after it has.
    let linesHeardThrough = 0;
    let heardThroughOnce = false;
    // Waiting for the last line heard through to end (linesOver).
    const linesOverWaiters: Array<() => void> = [];
    const linesOver = (): Promise<void> =>
        linesHeardThrough === 0 ? Promise.resolve() : new Promise((resolve) => linesOverWaiters.push(resolve));
    // Lines the `continuous` engine has been told of and not yet told are
    // over: heard through (hold) or said between turns (say). They overlap
    // when a tap starts a tour line under an answer.
    let linesSounding = 0;
    const lineStarted = (): void => {
        if (linesSounding++ === 0) opts.engine.lineStarted?.();
    };
    const lineEnded = (): void => {
        if (--linesSounding === 0) opts.engine.lineEnded?.();
    };
    // Between turns and under a line the recognizer stops but keeps its mic
    // stream, until listening is over. On macOS, letting an echo-cancelled
    // mic go rebuilds the audio output a second or two later, and a line
    // playing then loses half a second (SttStopOptions.keepMicUntil).
    let letMicGo!: () => void;
    const listeningOver = new Promise<void>((resolve) => (letMicGo = resolve));
    let hearing: SetupHearing = 'opening';
    let heardOnce!: () => void;
    const firstHeard = new Promise<void>((resolve) => (heardOnce = resolve));
    const setHearing = (next: SetupHearing): void => {
        if (next === 'hearing') heardOnce();
        // Until it has heard once, any wait is still the mic opening.
        if (ended || next === hearing || (next === 'paused' && hearing === 'opening')) return;
        hearing = next;
        opts.onHearing?.(next);
    };
    // Bumped by every start and stop of the recognizer: a turn's sign that it
    // hears counts only while that turn is the one running.
    let turnSeq = 0;
    const stopBetweenTurns = (): Promise<void> => {
        turnSeq++;
        setHearing('paused');
        return opts.engine.stop({ keepMicUntil: listeningOver });
    };
    // A turn that has heard something: stopped, or where the capture runs on
    // (`continuous`) left to idle. Stopped, the hosted engine closes its
    // audio graph, and on Android a line begun within a second of that lost
    // its first words (read from the timing on 2026-11-19, not measured).
    const endTurn = (): Promise<void> => {
        if (!opts.continuous) return stopBetweenTurns();
        turnSeq++;
        setHearing('paused');
        return Promise.resolve();
    };
    let turnsBegun = 0;

    const keepOpen = (): void => {
        deadline = Math.min(now() + windowMs, ceiling);
        unheard = 0;
        askedAt = now();
    };

    const end = async (why: VoiceStartEnd, request?: BeginRequest, keepMicUntil?: Promise<unknown>): Promise<void> => {
        if (ended) return;
        ended = true;
        clearInterval(watchdog);
        if (keepMicUntil) {
            await stopBetweenTurns().catch(() => undefined);
            void keepMicUntil.then(letMicGo, letMicGo);
        } else {
            // Release the mic before anything else happens.
            await opts.engine.stop().catch(() => undefined);
            letMicGo();
            await listeningOver;
        }
        opts.onEnd(why);
        if (request) opts.onBegin(request);
    };

    const watchdog = setInterval(() => {
        if (!opts.alive()) void end('stopped');
        // Not while the app is mid-sentence: the line finishes, then it closes.
        else if (now() >= deadline && holds === 0 && linesHeardThrough === 0) void end('window');
    }, 500);

    const hold = async <T>(during: () => Promise<T>, hearThrough = false): Promise<T> => {
        // Not heard through (a voice's sample, a line in a local voice the
        // OS may speak past the echo canceller), the recognizer stops.
        if (hearThrough && opts.overLine && opts.continuous) {
            // The turn running beneath opens the capture after the line has
            // been asked for, so coldOpening alone can still be null here.
            await Promise.race([firstHeard, pause(HEARING_WAIT_MAX_MS)]);
            const opening = opts.engine.coldOpening?.();
            if (opening) await opening.catch(() => undefined);
            linesHeardThrough++;
            heardThroughOnce = true;
            lineStarted();
            try {
                return await during();
            } finally {
                // The engine's bar stays up while the room still rings with
                // the line's last words.
                await pause(SPEECH_TAIL_MS);
                linesHeardThrough--;
                lineEnded();
                if (linesHeardThrough === 0) {
                    for (const resolve of linesOverWaiters.splice(0)) resolve();
                }
            }
        }
        let release!: () => void;
        const mine = new Promise<void>((resolve) => (release = resolve));
        const before = held;
        held = (before ?? Promise.resolve()).then(() => mine);
        const chained = held;
        holds++;
        // Started under a capture opened cold, a line begins late and quiet.
        // The turn runs on meanwhile: its frames are how the engine sees the
        // first sound, and a stop now would close the capture as it opens.
        const opening = opts.engine.coldOpening?.();
        if (opening) await opening.catch(() => undefined);
        await stopBetweenTurns().catch(() => undefined);
        try {
            return await during();
        } finally {
            await pause(SPEECH_TAIL_MS);
            holds--;
            release();
            if (held === chained) held = null;
        }
    };

    const say = async <T>(during: () => Promise<T>): Promise<T> => {
        if (ended || !opts.continuous) return during();
        lineStarted();
        try {
            return await during();
        } finally {
            void pause(SPEECH_TAIL_MS).then(lineEnded);
        }
    };

    void (async () => {
        while (!ended) {
            while (held && !ended) await held;
            if (ended) return;
            let heard = '';
            let failed = false;
            // This turn's words were said over a line: they go to `overLine`.
            let overLine = false;
            if (turnsBegun++ > 0 && opts.continuous) opts.engine.keepOnsetTail?.(SPEECH_TAIL_MS);
            const turn = ++turnSeq;
            const canHear = opts.engine.whenHearing?.().catch(() => undefined) ?? Promise.resolve();
            void Promise.race([canHear, pause(HEARING_WAIT_MAX_MS)]).then(() => {
                if (turn === turnSeq) setHearing('hearing');
            });
            try {
                for await (const event of opts.engine.start()) {
                    if (ended) break;
                    if (event.type === 'error') failed = true;
                    if (event.type === 'final') {
                        // Act on it now: some recognizers take their time
                        // ending a turn by themselves. Stop this one before
                        // leaving the loop, while the engine still holds it;
                        // an engine forgets its recognizer once its iterator
                        // is closed, and stop() after that reaches nothing,
                        // leaving a mic open that no one is reading. (A
                        // `continuous` capture is read between turns too.)
                        heard = event.text;
                        // Begun under a line, it may outlast it. The engine
                        // marks one begun under an answer (say) the same way:
                        // until a line has been heard through, a request.
                        overLine = linesHeardThrough > 0 || (event.startedDuringTts === true && heardThroughOnce);
                        await endTurn().catch(() => undefined);
                        break;
                    }
                }
            } catch {
                failed = true;
            }
            if (ended) return;
            // Stopped from under it by a hold: that is not the recognizer failing.
            if (holds > 0) continue;
            if (failed) {
                // A turn heard through a line can fail under it: ended once
                // the line is over, as the room's limit is below.
                await linesOver();
                return void end('error');
            }
            if (heard && opts.isEcho?.(heard)) heard = '';
            if (heard && overLine) {
                if (opts.overLine?.(heard)) {
                    keepOpen();
                    continue;
                }
                // Not the line's to act on: the room, or the line itself.
                unheard += now() - askedAt >= lateAfterMs ? lateUnheardCost : 1;
                // Closed once the lines are over, not under one: on Android
                // the capture closing ends call mode beneath it.
                if (unheard >= unheardLimit) {
                    await linesOver();
                    return void end('window');
                }
                continue;
            }
            const request = heard ? parseBeginRequest(heard) : null;
            if (request) return void end('begin', request, opts.keepMicForBegin?.());
            if (heard && opts.onHeard) {
                let understood = false;
                holds++;
                try {
                    understood = await opts.onHeard(heard);
                } catch {
                    /* a handler that fails has understood nothing */
                } finally {
                    holds--;
                }
                if (ended) return;
                if (understood) {
                    keepOpen();
                    await pause(SPEECH_TAIL_MS);
                    continue;
                }
            }
            // The room is talking, and not to the app.
            if (heard) {
                unheard += now() - askedAt >= lateAfterMs ? lateUnheardCost : 1;
                if (unheard >= unheardLimit) return void end('window');
            }
            // A recognizer that returns at once with nothing (no speech, or a
            // refusal it reports as an ordinary end) must not spin.
            if (!heard) await pause(300);
        }
    })();

    return { stop: (options) => end('stopped', undefined, options?.keepMicUntil), hold, say, keepOpen };
}

/**
 * The mics of listeners stopped for a recognizer change (a mode with its own
 * pick), each held until the listener replacing them can hear. The last
 * echo-cancelled capture closing on macOS rebuilds the audio output a second
 * or two later, under the line the new card is saying; with the new mic open
 * first, the old one going is never the last.
 */
export interface MicHandover {
    /** Stop `handle`, its mic held until the handover settles, along with any
     *  held already and `owed`: what `handle`'s own listener had taken and was
     *  holding until it could hear, which it never will now. */
    stop(handle: VoiceStartHandle, owed?: (() => void) | null): Promise<void>;
    /** Hold a mic kept by someone else along with these, let go with them:
     *  the last session's, kept past its close (signature-sound.ts
     *  waitForClose). */
    hold(letGo: () => void): void;
    /** Every mic being held, now the caller's to let go. Null when none is. */
    take(): (() => void) | null;
    /** Let every mic being held go. */
    release(): void;
}

export function createMicHandover(): MicHandover {
    let held: (() => void) | null = null;
    const take = (): (() => void) | null => {
        const letGo = held;
        held = null;
        return letGo;
    };
    return {
        stop: (handle, owed) => {
            const before = held;
            let letGo!: () => void;
            const over = new Promise<void>((resolve) => (letGo = resolve));
            held = () => {
                before?.();
                owed?.();
                letGo();
            };
            return handle.stop({ keepMicUntil: over });
        },
        hold: (letGo) => {
            const before = held;
            held = () => {
                before?.();
                letGo();
            };
        },
        take,
        release: () => take()?.(),
    };
}
