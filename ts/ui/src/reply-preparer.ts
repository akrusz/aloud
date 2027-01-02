/**
 * Quicker responses: the reply is asked for while the pause that ends the turn
 * is still running (dev-docs/quicker-responses.md). Nothing of it is heard or
 * logged until the turn ends and the request it sent turns out to be, to the
 * letter, the one that turn sends; otherwise it is dropped.
 *
 * ReplyPreparer decides when to ask; PreparedReply is one reply asked for.
 */

import type { TtsEngine, TtsOptions } from '../../src/platform/index.js';
import type { StreamCompletionOptions, StreamCompletionResult } from './streaming-tts.js';

/**
 * The cost/speed knob: how much sooner a long turn's last transcription pass
 * goes out (WhisperPcmSttEngineOptions.quickPassLeadMs), since the reply can't
 * be asked for before its words are back. 0 saves most of the wait for about a
 * tenth more replies. 1000 takes off another 0.6 s for three times that, and
 * past it nothing gets faster. The measured curve is in the doc.
 */
export const QUICK_PASS_LEAD_MS = 0;

/** How long before the pause closes the reply is asked for, once the words are
 *  back. Past this, more replies are dropped and the wait is the same. */
export const REPLY_LEAD_MS = 2500;

/** A word-by-word recognizer can still revise its last words (Android's own
 *  end of speech comes about 1.5 s on), and a revised turn is a reply lost. */
export const UNSETTLED_WAIT_MS = 1700;

/** What the turn hands a reply it takes over. */
export type ReplyHooks = Pick<StreamCompletionOptions, 'onSpeakStart' | 'onTtsError' | 'speakGate'> & {
    signal: AbortSignal;
    ttsSignal: AbortSignal;
};

/** What `run` must give the completion. */
export type PreparedRun = Required<Pick<StreamCompletionOptions, 'signal' | 'ttsSignal' | 'speakGate' | 'onSpeakStart' | 'onTtsError'>> & {
    tts: TtsEngine;
};

export class PreparedReply {
    /** What was asked, compared whole with what the turn asks. */
    readonly request: string;
    readonly askedAt = Date.now();
    private readonly abort = new AbortController();
    private readonly hush = new AbortController();
    private readonly completion: Promise<StreamCompletionResult>;
    private state: 'waiting' | 'taken' | 'dropped' = 'waiting';
    private failed = false;
    private done: StreamCompletionResult | null = null;
    private hooks: ReplyHooks | null = null;
    private settle!: (taken: boolean) => void;
    /** Synthesis asked for while the voice is held (holdVoice). */
    private voiceHeld = false;
    private waitingVoice: Array<() => void> = [];

    constructor(
        request: string,
        tts: TtsEngine,
        run: (given: PreparedRun) => Promise<StreamCompletionResult>,
        private readonly options: {
            /** A dropped reply that was generated to its end: paid for all the
             *  same. */
            onWasted?: (reply: StreamCompletionResult) => void;
            /** Hanging up on the provider saves nothing: let a dropped reply
             *  run to its end, unheard, so that it is counted. */
            finishDropped?: boolean;
        } = {}
    ) {
        this.request = request;
        const taken = new Promise<boolean>((resolve) => (this.settle = resolve));
        this.completion = run({
            tts: this.quiet(tts),
            signal: this.abort.signal,
            ttsSignal: this.hush.signal,
            speakGate: async () => (await taken) && (this.hooks?.speakGate ? this.hooks.speakGate() : true),
            onSpeakStart: (text) => this.hooks?.onSpeakStart?.(text),
            onTtsError: (err) => this.hooks?.onTtsError?.(err),
        });
        this.completion.then(
            (r) => {
                this.done = r;
                if (this.state === 'dropped') this.options.onWasted?.(r);
            },
            () => (this.failed = true)
        );
    }

    /** The voice, for a reply nobody may hear yet: it synthesizes unless held,
     *  and cancels nothing that is not its own. */
    private quiet(tts: TtsEngine): TtsEngine {
        const prefetch = (text: string, options?: TtsOptions): void => {
            if (this.state === 'dropped') return;
            if (this.voiceHeld) this.waitingVoice.push(() => tts.prefetch?.(text, options));
            else tts.prefetch?.(text, options);
        };
        return {
            speak: (text, options) => tts.speak(text, options),
            prefetch,
            cancel: () => (this.state === 'taken' ? tts.cancel() : Promise.resolve()),
            listVoices: () => tts.listVoices(),
            get reportsMarks() {
                return tts.reportsMarks === true;
            },
        };
    }

    /** The meditator is talking again: no audio is made for this until they
     *  turn out to have said nothing more. */
    holdVoice(held: boolean): void {
        this.voiceHeld = held;
        if (held || this.state === 'dropped') return;
        for (const go of this.waitingVoice.splice(0)) go();
    }

    /** False once it has failed: the turn then asks for itself. */
    get usable(): boolean {
        return this.state === 'waiting' && !this.failed;
    }

    /** The turn is over and this is its reply. */
    take(hooks: ReplyHooks): Promise<StreamCompletionResult> {
        this.state = 'taken';
        this.hooks = hooks;
        chain(hooks.signal, this.abort);
        chain(hooks.ttsSignal, this.hush);
        this.holdVoice(false);
        this.settle(true);
        return this.completion;
    }

    /** Not this turn's reply. Nothing once taken. */
    drop(): void {
        if (this.state !== 'waiting') return;
        this.state = 'dropped';
        this.waitingVoice = [];
        this.settle(false);
        if (this.done) this.options.onWasted?.(this.done);
        this.hush.abort();
        if (!this.options.finishDropped) this.abort.abort();
    }
}

function chain(from: AbortSignal, to: AbortController): void {
    if (from.aborted) to.abort();
    else from.addEventListener('abort', () => to.abort(), { once: true });
}

export interface ReplyPreparerOptions {
    /** Ask for the reply to these words; null when this is no moment for one. */
    prepare: (text: string) => PreparedReply | null;
    leadMs?: number;
}

export class ReplyPreparer {
    private timer: ReturnType<typeof setTimeout> | null = null;
    private ready: { text: string; reply: PreparedReply } | null = null;
    private readonly leadMs: number;
    /** Replies dropped since the last turn took the count (takeDropped). */
    private dropped = 0;

    constructor(private readonly options: ReplyPreparerOptions) {
        this.leadMs = options.leadMs ?? REPLY_LEAD_MS;
    }

    /** A partial transcript. `settled`: its words will not be revised. */
    note(partial: string, endsInMs: number | undefined, settled: boolean): void {
        const text = partial.trim();
        this.unschedule();
        if (this.ready?.text === text) {
            if (endsInMs !== undefined) this.ready.reply.holdVoice(false);
            return;
        }
        this.discard();
        if (!text || endsInMs === undefined) return;
        const wait = Math.max(endsInMs - this.leadMs, settled ? 0 : UNSETTLED_WAIT_MS);
        if (wait >= endsInMs && wait > 0) return;
        this.timer = setTimeout(() => {
            this.timer = null;
            const reply = this.options.prepare(text);
            this.ready = reply && { text, reply };
        }, wait);
    }

    /** Speech again. What was asked is kept, since a breath can be taken for
     *  speech and add no words. */
    resumed(): void {
        this.unschedule();
        this.ready?.reply.holdVoice(true);
    }

    /** Hand over what is prepared, for the caller to take or drop. */
    release(): PreparedReply | null {
        this.unschedule();
        const reply = this.ready?.reply ?? null;
        this.ready = null;
        return reply;
    }

    /** Nothing prepared is wanted: a command, an echo, the session's end. */
    drop(): void {
        this.unschedule();
        this.discard();
    }

    /** One more dropped after release(). */
    countDropped(): void {
        this.dropped++;
    }

    takeDropped(): number {
        const n = this.dropped;
        this.dropped = 0;
        return n;
    }

    private discard(): void {
        if (!this.ready) return;
        this.ready.reply.drop();
        this.ready = null;
        this.dropped++;
    }

    private unschedule(): void {
        if (this.timer) clearTimeout(this.timer);
        this.timer = null;
    }
}
