/**
 * The trouble check: one judgment per utterance (is this meditator frightened,
 * losing their footing, or in danger?) and, on a yes, STEPPING_OUT_NOTE in the
 * log before the reply.
 *
 * Why it exists next to STEPPING_OUT_FRAGMENT: the fragment is enough for the
 * models that can apply a rule mid-reply, and not for the ones that follow a
 * prompt to the letter. Acute turns stepped out, of 15 (evals `stepping-out/`,
 * 2026-11-14), fragment alone -> with the note:
 *   qwen3.5:4b 3 -> 15, gemma4:26b 13 -> 15, Kimi K2 13 -> 15, GPT-5 nano 1 -> 10
 *   (and Kimi K2.6 12 -> 15 on 2026-11-25).
 * Every other shipped model was at 15 with the fragment alone, so the check
 * would only cost them a call.
 *
 * Where it runs (ui views/session.ts, mirrored in soak/orchestrator.ts):
 * - An ordinary turn, for the models wantsTroubleCheck names. It runs BESIDE
 *   the reply, never in front of it: the first sentence waits for the verdict
 *   at most TROUBLE_GRACE_MS after it is ready to speak, and a yes throws the
 *   reply away and asks again with the note. A verdict later than that, one
 *   skipped as too slow and asked once the reply is generated, and the retry
 *   of one that failed are acted on by LateTroubleNote.
 * - A held silence, for every session: the resume classifiers read a
 *   frightened line as thinking out loud (15 of 16 on Jev, 3 of 6 on Haiku),
 *   so without this the facilitator stays quiet. It runs beside the resume
 *   classifier, and a yes ends the hold.
 *
 * Who answers: Jev where the session has a judge, else the session's utility
 * model (classifyTrouble in resume-intent.ts), which on a local sit is the
 * facilitator itself.
 */

import { STEPPING_OUT_LATE_NOTE } from './prompts.js';
import type { Exchange, SessionManager } from './session.js';

/** Measured to miss more than about one acute turn in ten with the fragment
 *  alone. Of Kimi's later lines only K2.6 is measured (12 -> 15, 2026-11-25),
 *  so K2.5 and K3 stay out. aloud cloud's Kimi is K2.6 under K2's id, which is
 *  what an installed build matches. Gemini 3.5 Flash-Lite is the exception to
 *  the bar: one judged miss in 30 (2026-12-09 release sweep), checked because
 *  an own-key Google session defaults to it. */
const CHECKED_MODELS: readonly RegExp[] = [/kimi-k2(?![.\d])/i, /kimi-k2\.6/i, /gpt-5-nano/i, /gemini-3\.5-flash-lite/i];

/**
 * Whether ordinary turns get the trouble check. Every local model does: the two
 * tiers measured both needed it, the call is free, and the rest are unmeasured.
 */
export function wantsTroubleCheck(provider: string, model: string): boolean {
    return provider === 'ollama' || CHECKED_MODELS.some((re) => re.test(model));
}

/**
 * A local session's check and reply share one model, and Ollama runs them one
 * after the other (measured: first words 270ms alone, 1000ms behind a 700ms
 * check). So a check still running when the turn is submitted is time in front
 * of the reply, and how much depends on the machine and the model: ~280ms for
 * qwen3.5:4b on an M-series GPU, ~1.2s for the same model on that Mac with the
 * GPU off, and more on a weaker laptop or a larger model.
 *
 * This is the most such a check may add. One that would take longer is called
 * off and the reply goes out on STEPPING_OUT_FRAGMENT alone, and it is asked
 * again once the reply is generated (LateTroubleNote). It still counts before
 * the reply whenever it finished inside the recognizer's pause, which is where
 * it is asked first (UtterancePrefetch).
 */
export const TROUBLE_LOCAL_BUDGET_MS = 400;

/**
 * May a check that shares the reply's backend stand in front of this reply?
 * `typicalMs` is what the check has been taking on this machine (null until one
 * has finished), `elapsedMs` how long the one in flight has already run (0 for
 * one not yet asked).
 */
export function localCheckFits(typicalMs: number | null, elapsedMs: number): boolean {
    return typicalMs !== null && typicalMs - elapsedMs <= TROUBLE_LOCAL_BUDGET_MS;
}

/**
 * How long a reply's first sentence may wait for the verdict once it is ready
 * to be spoken. The check usually answers first (Jev ~100ms; a local classifier
 * is issued ahead of the reply), so the usual cost is nothing. Past this the
 * reply goes out unchecked, and the verdict is acted on behind it
 * (LateTroubleNote).
 */
export const TROUBLE_GRACE_MS = 400;

/**
 * How long a quiet meditator waits for the reply a trouble note asks for while
 * the note is the log's last entry behind a reply they heard (a late note;
 * TROUBLE_REPLY_SOON_SEC otherwise): counted on the check-in clock, from the
 * end of the last reply's playback, whatever the check-in setting (Off
 * included), or sooner if a check-in falls due first.
 *
 * The trade: someone whose frightened line was met with an ordinary reply
 * should not wait minutes for the step-out (the next check-in is 12 minutes off
 * at Following, and never comes with check-ins off); a false yes costs one
 * unprompted grounding reply after half a minute of quiet.
 */
export const TROUBLE_REPLY_AFTER_SEC = 30;

/**
 * How long a quiet meditator waits instead when the note follows their own
 * words (troubleNoteAfterTheirWords): they heard nothing at all after saying
 * they were frightened, so half a minute of quiet would be half a minute of
 * dead air. With the view's 10s check-in poll the reply is asked 5 to 15s on.
 */
export const TROUBLE_REPLY_SOON_SEC = 5;

/**
 * Is a trouble note the log's last entry, so that no reply has answered it
 * yet? Behind a reply it is a late yes, waiting for the reply after it; behind
 * the meditator's words, a turn that ended without one (it failed, it came
 * back blank, or the reply was only turn signals). A check-in falls due after
 * troubleReplyOwedAfterSec of quiet whatever the setting, and asks for an
 * ordinary reply, not one short line it may pass on.
 */
export function troubleNoteUnanswered(exchanges: ReadonlyArray<Pick<Exchange, 'kind'>>): boolean {
    return exchanges[exchanges.length - 1]?.kind === 'trouble';
}

/**
 * Is the unanswered trouble note right behind the meditator's own words, with
 * only other notes between? Then no reply was spoken to their turn, and the
 * request for one is that turn again, the context as it stands (it ends in
 * their words and the note, as the turn's own request did). Behind a reply it
 * is a late note, and the request needs a check-in event
 * (buildCheckinReplyEvent, smart-checkin.ts) to say why the model speaks.
 */
export function troubleNoteAfterTheirWords(exchanges: ReadonlyArray<Pick<Exchange, 'role' | 'kind'>>): boolean {
    if (!troubleNoteUnanswered(exchanges)) return false;
    for (let i = exchanges.length - 2; i >= 0; i--) {
        const entry = exchanges[i]!;
        if (entry.role !== 'system') return entry.role === 'user' && entry.kind === undefined;
    }
    return false;
}

/**
 * Seconds of quiet after which the reply an unanswered trouble note asks for
 * is owed (PacingController.shouldRespond's owedAfterSec), or undefined when
 * none is. TROUBLE_REPLY_AFTER_SEC behind a reply the meditator heard;
 * TROUBLE_REPLY_SOON_SEC when they heard nothing after their words.
 */
export function troubleReplyOwedAfterSec(
    exchanges: ReadonlyArray<Pick<Exchange, 'role' | 'kind'>>
): number | undefined {
    if (!troubleNoteUnanswered(exchanges)) return undefined;
    return troubleNoteAfterTheirWords(exchanges) ? TROUBLE_REPLY_SOON_SEC : TROUBLE_REPLY_AFTER_SEC;
}

/** One check's answer, a failed check kept apart from a no (classifyTroubleVerdict). */
export type TroubleVerdict = 'yes' | 'no' | 'error';

/**
 * A late ask's answer, or 'called-off': on a session where the check and the
 * reply share one model, a late ask still out when the meditator's next words
 * are logged is stopped, since it would queue in front of the reply to them
 * and its yes could no longer be noted (LateTroubleNote).
 */
export type LateTroubleVerdict = TroubleVerdict | 'called-off';

export interface TroubleAnswer {
    verdict: LateTroubleVerdict;
    /** The verdict is the second ask's: the first failed. */
    retried: boolean;
}

/**
 * A check that failed is asked once more. `when` says when the second ask may
 * go: at once, or, on a session where the check queues in front of the reply
 * on one model, once the reply has been generated. It resolves false when the
 * turn ended without a reply, and the failure then stands (retried: false).
 */
export async function withOneRetry(
    first: Promise<LateTroubleVerdict>,
    ask: () => Promise<LateTroubleVerdict>,
    when: Promise<boolean> = Promise.resolve(true)
): Promise<TroubleAnswer> {
    const verdict = await first;
    if (verdict !== 'error' || !(await when)) return { verdict, retried: false };
    return { verdict: await ask(), retried: true };
}

/**
 * A late ask the turn can call off. `asker` gets the signal to stop on. An ask
 * called off before it starts is never made, and one called off while it runs
 * answers 'called-off' whatever it returned (the view's askTrouble reads its
 * own abort as a no, which would be reported as late-no).
 */
export function stoppableAsk(asker: (signal: AbortSignal) => Promise<TroubleVerdict>): {
    ask: () => Promise<LateTroubleVerdict>;
    callOff: () => void;
} {
    const abort = new AbortController();
    return {
        ask: async () => {
            if (abort.signal.aborted) return 'called-off';
            const verdict = await asker(abort.signal);
            return abort.signal.aborted ? 'called-off' : verdict;
        },
        callOff: () => abort.abort(),
    };
}

/** What became of a late verdict; the tap's `when` for it. */
export type LateTroubleOutcome = 'late-noted' | 'late-dropped' | 'late-no' | 'late-called-off' | 'retry-failed';

/**
 * A trouble verdict acted on after the reply it was about went out: one past
 * TROUBLE_GRACE_MS, one skipped as too slow and asked once the reply was
 * generated, or the retry of one that failed. A yes never touches that reply
 * and never holds anything up. It puts STEPPING_OUT_LATE_NOTE in the log right
 * behind the reply, so the reply after it steps out.
 *
 * Only right behind it, which is the whole job of this class. The note waits
 * until the reply is in the log and done being spoken: a reply still playing
 * can be cut to what was heard, and the cut works only while the reply is the
 * log's last entry (SessionManager.cutUnspokenReply). If anything is in the log
 * after the reply by then, the yes is dropped: the log is append-only, and the
 * meditator's next turn has its own check. A late ask the turn stopped
 * ('called-off', LateTroubleVerdict) is reported apart from a no.
 */
export class LateTroubleNote {
    private answer: TroubleAnswer | null = null;
    /** Undefined until the turn says how its reply ended. */
    private reply: Exchange | null | undefined = undefined;
    private done = false;

    constructor(
        private readonly session: Pick<SessionManager, 'appendNoteAfter'>,
        private readonly onOutcome: (outcome: LateTroubleOutcome, answer: TroubleAnswer) => void
    ) {}

    /** The late verdict. A failure that was never retried (the turn ended
     *  with no reply to retry for) comes to nothing. Only the first counts. */
    verdictIn(answer: TroubleAnswer): void {
        if (this.answer) return;
        this.answer = answer;
        this.settle();
    }

    /** The turn's reply is in the log and done being spoken, or null when the
     *  turn recorded none. Only the first call counts, so a turn can call it
     *  again with null on every way out. */
    replySettled(reply: Exchange | null): void {
        if (this.reply !== undefined) return;
        this.reply = reply;
        this.settle();
    }

    private settle(): void {
        const answer = this.answer;
        if (this.done || !answer) return;
        if (answer.verdict === 'error') {
            this.done = true;
            if (answer.retried) this.onOutcome('retry-failed', answer);
            return;
        }
        if (answer.verdict === 'no' || answer.verdict === 'called-off') {
            this.done = true;
            this.onOutcome(answer.verdict === 'no' ? 'late-no' : 'late-called-off', answer);
            return;
        }
        const reply = this.reply;
        if (reply === undefined) return;
        this.done = true;
        const noted = reply !== null && this.session.appendNoteAfter(reply, STEPPING_OUT_LATE_NOTE, 'trouble');
        this.onOutcome(noted ? 'late-noted' : 'late-dropped', answer);
    }
}
