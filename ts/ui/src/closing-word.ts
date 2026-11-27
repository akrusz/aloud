/**
 * The session view's half of the closing word (core closing-word.ts,
 * meditation-pal-89ii): the request sent as the end question starts, and what
 * a yes does with it. Apart from views/session.ts so the yes can be tested
 * without mounting a session.
 */

import type { ClosingWordReply } from '../../src/facilitation/index.js';

/** What the yes found. */
export type ClosingWordTake =
    | ClosingWordReply
    /** Still on its way when the wait ran out. */
    | { kind: 'late' }
    /** The request failed, or was dropped (an End tap). */
    | { kind: 'failed' };

/**
 * One closing-word request, sent before anyone has answered the question.
 * Holds the event it sent and how long the log was then, so a yes can log
 * exactly what the model read and tell when the log has moved on since.
 */
export class ClosingWordPrefetch {
    readonly event: string;
    readonly logLength: number;
    private readonly abort = new AbortController();
    private readonly reply: Promise<ClosingWordTake>;
    private dropped: () => void = () => {};
    private readonly whenDropped = new Promise<ClosingWordTake>((resolve) => {
        this.dropped = () => resolve({ kind: 'failed' });
    });

    constructor(event: string, logLength: number, request: (signal: AbortSignal) => Promise<ClosingWordReply>) {
        this.event = event;
        this.logLength = logLength;
        this.reply = request(this.abort.signal).then(
            (r) => r,
            () => ({ kind: 'failed' }) as const
        );
    }

    /** The reply, if it is in within `ms` and nothing dropped this first. */
    within(ms: number): Promise<ClosingWordTake> {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<ClosingWordTake>((resolve) => {
            timer = setTimeout(() => resolve({ kind: 'late' }), Math.max(0, ms));
        });
        return Promise.race([this.reply, this.whenDropped, late]).finally(() => clearTimeout(timer));
    }

    /** Abort it: a no, another line, the session ending. Idempotent. */
    drop(): void {
        this.abort.abort();
        this.dropped();
    }
}

export interface ClosingWordClose {
    prefetch: ClosingWordPrefetch;
    /** How long to wait for a reply not in yet. */
    waitMs: number;
    /** The session has ended under us (an End tap, a teardown). */
    ended: () => boolean;
    /** Log the event and the line, and speak the line. */
    speak: (event: string, line: string) => Promise<void>;
    /** The close a yes always made: sound, summary, save. */
    close: () => Promise<void>;
    /** Told what happened, before the close starts. */
    onOutcome?: (outcome: ClosingWordOutcome) => void;
}

export type ClosingWordOutcome = 'spoke' | 'pass' | 'late' | 'failed' | 'ended';

/**
 * What a yes does: speak the closing word if it is in time and is one, then
 * close. Anything else closes at once, as a yes did before, with nothing
 * logged. An end that came first (End tapped while waiting, or during the
 * line) has closed already, so nothing more happens here.
 */
export async function closeWithClosingWord(o: ClosingWordClose): Promise<ClosingWordOutcome> {
    const done = (outcome: ClosingWordOutcome): ClosingWordOutcome => {
        o.onOutcome?.(outcome);
        return outcome;
    };
    const take = await o.prefetch.within(o.waitMs);
    if (o.ended()) return done('ended');
    let outcome: ClosingWordOutcome;
    if (take.kind === 'speak') {
        await o.speak(o.prefetch.event, take.text);
        if (o.ended()) return done('ended');
        outcome = 'spoke';
    } else {
        // A late one may still be generating.
        o.prefetch.drop();
        outcome = take.kind;
    }
    done(outcome);
    await o.close();
    return outcome;
}
