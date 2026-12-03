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
      }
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
      }
    | { type: 'error'; error: unknown };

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
