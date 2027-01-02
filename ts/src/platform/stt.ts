/**
 * Speech-to-text engine interface, shaped after the native engines (iOS
 * SFSpeechRecognizer, Android SpeechRecognizer, Web Speech): `start()` yields
 * partials then a final and completes; the engine does its own silence
 * detection. `stop()` requests early termination.
 *
 * Keep this file dependency-free so core stays importable in any runtime.
 */

export type SttEvent =
    | {
          type: 'partial';
          text: string;
          /** See the `final` field of the same name. */
          startedDuringTts?: boolean;
          /** How long until the turn ends if nothing more is said. Absent
           *  when the engine can't tell, or more has been said since. */
          endsInMs?: number;
      }
    /** Speech again after a partial that gave `endsInMs`: the turn is not
     *  ending then. Only from an engine asked for it (quickPassLeadMs); one whose
     *  partials come word by word says it with the next partial. */
    | { type: 'resumed' }
    | {
          type: 'final';
          text: string;
          /**
           * Seconds of audio transcribed, when the engine ran billable
           * server-side STT (Whisper); the caller folds it into session usage.
           * Omitted for on-device engines, which consume no metered compute.
           */
          seconds?: number;
          /**
           * True when this utterance's speech STARTED while TTS was audibly
           * playing (continuous-capture engines only). The echo guard keys off
           * this rather than arrival time: VAD trailing silence plus
           * transcription latency can deliver an echo many seconds after playback
           * ended, past any arrival-time window.
           */
          startedDuringTts?: boolean;
          /** How long the turn's transcription took, stage by stage; from
           *  the PCM engines (Whisper, aloud cloud) only. */
          timing?: SttTurnTiming;
      }
    | { type: 'error'; error: unknown };

/**
 * One transcription request a PCM engine sent. Numbers only, never audio or
 * words: it is kept in the saved session (SessionState.sttTiming), which is
 * exported and shared.
 */
export interface SttPassTiming {
    kind: 'spec' | 'final';
    /** The model the reply names, else the one asked for; 'local' for the
     *  desktop's own Whisper. */
    model: string;
    /** Seconds of audio sent. */
    sec: number;
    /** The request leaving the device to its reply read. */
    ms: number;
    /** Of `ms`, the request leaving to its last byte sent: the connection and
     *  the upload. The rest of `ms` is the service answering. Absent where the
     *  platform reported no upload end, or the request was sent more than once. */
    upMs?: number;
    /** It did not simply go to `model` and back: aloud cloud's route
     *  ('reroute', 'fallback', 'hedge'; both models' time is in `ms`), or
     *  'resent' when this client sent it more than once (a refusal, a dropped
     *  connection, a stale token), every try in `ms`. */
    route?: string;
}

/** A transcribed turn's timing, in milliseconds (SttPassTiming: numbers only). */
export interface SttTurnTiming {
    /** First voice to last voice. */
    speechMs: number;
    /** Last voice to the turn judged over: the pause setting, plus holdMs. */
    pauseMs: number;
    /** Of pauseMs, the turn held past its pause for a speculative pass still
     *  in flight: transcription's, not the pause setting's. */
    holdMs: number;
    /** The turn judged over to its transcript handed on. */
    waitMs: number;
    /** The turn judged over to the final request leaving. Absent when no
     *  final request was sent: a speculative pass's text stood in. */
    prepMs?: number;
    /** The final reply read to the transcript handed on; absent with prepMs. */
    handoffMs?: number;
    /** Every request the turn sent, in order; with prepMs, the last is the
     *  final request. */
    passes: SttPassTiming[];
}

export interface SttStopOptions {
    /**
     * Stop listening now, but keep the engine's own mic stream open until this
     * settles. For sound that plays as listening stops: on macOS, closing an
     * echo-cancelled mic makes the OS rebuild its audio output a couple of
     * seconds later, and whatever is playing then drops out. A start() before
     * it settles takes the same stream back instead of opening another, which
     * is how the setup screen stops between turns without letting the mic go.
     * A stream still being granted when the stop lands is kept on arrival, as
     * one in hand would have been. Only engines that hold a stream of their
     * own honor it.
     */
    keepMicUntil?: Promise<unknown>;
}

export interface SttEngine {
    /**
     * Begin a recognition session. Yields events until end-of-speech, an error,
     * or `stop()`; the iterator completes on its own when the engine considers
     * the utterance finished.
     */
    start(): AsyncIterable<SttEvent>;

    /** Request early termination of an in-progress recognition. */
    stop(options?: SttStopOptions): Promise<void>;

    /**
     * Optional: open the mic stream and audio graph WITHOUT beginning an
     * utterance. Engines with an onset pre-buffer (server-Whisper) call this
     * during the opening greeting so a barge-in on the first facilitator turn
     * isn't clipped; otherwise the graph is built lazily on first start() and
     * no onset is buffered yet. Absent on engines that don't need it.
     */
    prime?(): Promise<void>;

    /**
     * Optional: change how much trailing silence ends an utterance, mid-session
     * (the "wait longer before responding" voice command). Only engines that do
     * their own endpointing have it; the browser and native recognizers decide
     * for themselves.
     */
    setPauseWindow?(baseMs: number, maxMs: number): void;

    /**
     * Optional: true while the user is mid-turn - speech heard, turn not yet
     * submitted. The pacing controller only sees completed turns, so this is
     * what keeps a check-in or timer notice from talking over someone still
     * speaking (or pausing between sentences).
     */
    readonly userSpeechActive?: boolean;
}

/**
 * True when a transcript is only non-speech markers or punctuation, so it
 * shouldn't take the user's turn.
 *
 * STT engines annotate non-verbal audio in parens, brackets, or asterisks:
 * "[BLANK_AUDIO]", "[inaudible]", "(coughing)", "*sighs*". Strip those spans;
 * if no Unicode letter or digit remains it was a cough, breath, or noise, not
 * a turn. A digit is a spoken word: "seven" comes back as "7.".
 * (Web Speech yields words or nothing, so this is a no-op there.)
 *
 * Only catches utterances that are ENTIRELY markers. A bare hallucinated word
 * (Whisper's "you"/"Thank you" on silence) has letters and is left alone.
 */
export function isNonSpeechOnly(text: string): boolean {
    if (!text) return true;
    const stripped = text
        .replace(/\([^)]*\)/g, '')
        .replace(/\[[^\]]*\]/g, '')
        .replace(/\*[^*]*\*/g, '');
    return !/[\p{L}\p{N}]/u.test(stripped);
}

/**
 * How long before a long turn's pause closes its last speculative pass goes
 * out, for the audio that pass sends (ms). Longer audio takes longer to come
 * back, and a pass still out when the pause closes holds the turn open. At a
 * flat 1.5 s that was 36 of 102 turns in the dev's Hybrid sessions (December
 * 2026), 0.4 s at the median and 1.9 s at p90; replayed with this lead, 6 of
 * the 78 long ones.
 */
export function terminalPassLeadMs(audioMs: number): number {
    return Math.min(3500, 1500 + Math.max(0, audioMs) * 0.05);
}

/**
 * A hesitation filler: um, uh and their spellings (umm, uhh, uhm, erm, er).
 * Not the reactions (hmm, mm, mhm, oh, ah, huh), which say something a
 * facilitator can answer. Group 1 is the character before it. A whole token
 * only: one joined to a word by a hyphen or an apostrophe is part of that
 * word, so "uh-huh" (a yes), "uh-oh" and "huh-uh" come through whole.
 */
const FILLER = String.raw`(^|[^\p{L}\p{N}'’\-‐])(u+m+|u+h+m*|erm+|er)(?![\p{L}\p{N}'’\-‐])`;
const FILLER_RE = new RegExp(FILLER, 'giu');
/** One that closes the text, whatever punctuation or closing quote follows. */
const LAST_FILLER_RE = new RegExp(FILLER + String.raw`[^\p{L}\p{N}]*$`, 'iu');

/** The same words written with a space ("uh huh", "uh oh", "huh uh"). */
function partOfAWord(token: string, before: string, after: string): boolean {
    return /^u+h+$/iu.test(token) && (/^\s+(?:huh|oh)(?![\p{L}\p{N}])/iu.test(after) || /huh\s+$/iu.test(before));
}

/** Written all in capitals it is an abbreviation ("the ER"), not a filler. */
function isFiller(token: string, before: string, after: string): boolean {
    return token !== token.toUpperCase() && !partOfAWord(token, before, after);
}

/**
 * True when the last word of `text` is a hesitation filler, whatever
 * punctuation follows it: "So I was, um." The speaker stopped to find the
 * next word, and a recognizer closes the clip with a full stop all the same.
 */
export function endsOnFiller(text: string): boolean {
    const m = LAST_FILLER_RE.exec(text);
    return !!m && isFiller(m[2]!, text.slice(0, m.index + m[1]!.length), '');
}

/** How the text before a filler ends, and what punctuation the filler carries. */
type Edge = 'start' | 'word' | 'comma' | 'stop' | 'ellipsis';

function edgeBefore(pre: string): Edge {
    if (!pre) return 'start';
    if (/(?:…|\.{2,})$/u.test(pre)) return 'ellipsis';
    if (/[.!?]$/u.test(pre)) return 'stop';
    if (/[,;:]$/u.test(pre)) return 'comma';
    return 'word';
}

function ownMark(after: string): { mark: string; edge: Edge | null } {
    const mark = /^(?:…|\.{2,}|[.!?]+|[,;:])/u.exec(after)?.[0] ?? '';
    if (!mark) return { mark, edge: null };
    if (/^(?:…|\.{2,})$/u.test(mark)) return { mark, edge: 'ellipsis' };
    return { mark, edge: /^[,;:]$/u.test(mark) ? 'comma' : 'stop' };
}

function capitalized(text: string): string {
    return text.replace(/^([\s"'“‘([]*)(\p{Ll})/u, (_, lead: string, letter: string) => lead + letter.toUpperCase());
}

/** `head` then `tail`, one space between where `tail` opens on space. */
function joined(head: string, tail: string): string {
    return head ? head + tail.replace(/^\s+/u, ' ') : tail.trimStart();
}

/**
 * The transcript without hesitation fillers (FILLER_RE), tidied to read as a
 * recognizer that leaves them out would have written it: "Um, it's" -> "It's",
 * "was um in" -> "was in", "imprinted. um, fears" -> "imprinted. Fears",
 * "thinking, uh." -> "thinking.", "so um... I" -> "so... I". A filler's comma
 * stays when a word comes before it ("in uh, you know" -> "in, you know").
 * A transcript of fillers alone comes back empty. Nothing else is changed: a
 * text with no filler is returned as it came.
 */
export function withoutFillers(text: string): string {
    let out = text;
    let from = 0;
    for (;;) {
        FILLER_RE.lastIndex = from;
        const m = FILLER_RE.exec(out);
        if (!m) return out;
        const at = m.index + m[1]!.length;
        const token = m[2]!;
        const end = at + token.length;
        if (!isFiller(token, out.slice(0, at), out.slice(end))) {
            from = end;
            continue;
        }
        const pre = out.slice(0, at).trimEnd();
        const before = edgeBefore(pre);
        const { mark, edge } = ownMark(out.slice(end));
        const rest = out.slice(end + mark.length);
        const lead = before === 'start' || before === 'stop' ? capitalized(rest) : rest;
        if (before === 'word') {
            // Its punctuation goes to the word before: "in uh, you know" -> "in, you know".
            out = joined(pre + mark, rest);
        } else if (edge === 'stop' || edge === 'ellipsis') {
            if (before === 'comma') out = joined(pre.slice(0, -1) + mark, rest);
            else if (before === 'start' && edge === 'ellipsis' && rest.trim()) out = mark + lead;
            else out = joined(pre, lead);
        } else {
            out = joined(pre, lead);
        }
        from = Math.max(0, pre.length - 1);
    }
}
