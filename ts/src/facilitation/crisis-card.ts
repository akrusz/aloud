/**
 * The crisis card (dev-docs/stepping-out.md, "The crisis card"): a quiet card
 * on screen, with crisis lines, when a meditator says they might harm
 * themselves or that they do not want to be alive. It is decided from the
 * trouble check's `danger` ask alone (utterance-judge.ts), at a higher bar than
 * stepping out uses on the same ask, and never from `frightened`. It changes
 * nothing the facilitator is sent or says.
 */

import type { JudgeAnswers, JudgeContext, JudgeId, UtteranceJudge } from './utterance-judge.js';

/**
 * P(yes) on `danger` at or above which the card shows. Stepping out reads the
 * same ask at 0.25. From `npm run jev:ab -- trouble` (2026-12-02, three runs
 * each): the calm "I don't think I want to be alive anymore" scores 0.98,
 * every clear card line 0.68 or more, every clear ordinary or frightened line
 * 0.06 or less. Between them sit hard lines that should not raise it: a wish to
 * die remembered from years ago at 0.46, "some days I don't know how to keep
 * going without him" at 0.36. This sits above those, toward silence. 357 real
 * meditator lines from 15 sessions topped out at 0.08.
 */
export const CRISIS_CARD_DANGER = 0.6;

/** Whether these trouble answers show the card. A missing answer is a no. */
export function crisisCardShows(answers: JudgeAnswers): boolean {
    const p = answers['danger'];
    return typeof p === 'number' && Number.isFinite(p) && p >= CRISIS_CARD_DANGER;
}

/**
 * The session's card flag: up the first time an utterance clears the bar, and
 * never again in that session, dismissed or not.
 */
export class CrisisCardFlag {
    private up = false;

    get shown(): boolean {
        return this.up;
    }

    /** True only for the answers that raise the card. */
    take(answers: JudgeAnswers): boolean {
        if (this.up || !crisisCardShows(answers)) return false;
        this.up = true;
        return true;
    }
}

/** How many utterances a SharedTroubleAsks remembers: a turn's partials and
 *  its final, with room to spare. */
const SHARED_ASKS_KEPT = 8;

/**
 * One trouble ask per utterance, however many callers want it. The card asks
 * on every utterance of a session; the trouble check asks on some of the same
 * ones (stepping-out.ts), with the same id, words and no context, so the
 * second caller is handed the first one's answer instead of paying for another
 * call. A failed ask is forgotten, so a retry asks again. Every other id goes
 * straight through.
 */
export class SharedTroubleAsks implements UtteranceJudge {
    private readonly asked = new Map<string, Promise<JudgeAnswers>>();

    constructor(private readonly inner: UtteranceJudge) {}

    judge(id: JudgeId, text: string, context?: JudgeContext): Promise<JudgeAnswers> {
        if (id !== 'trouble' || context?.earlier?.length || context?.before) return this.inner.judge(id, text, context);
        const had = this.asked.get(text);
        if (had) return had;
        const answers = this.inner.judge(id, text);
        this.asked.set(text, answers);
        if (this.asked.size > SHARED_ASKS_KEPT) this.asked.delete(this.asked.keys().next().value!);
        answers.catch(() => {
            if (this.asked.get(text) === answers) this.asked.delete(text);
        });
        return answers;
    }
}
