/**
 * The crisis card (dev-docs/stepping-out.md, "The crisis card"): a quiet card
 * on screen, with crisis lines, when a meditator says they might harm
 * themselves or that they do not want to be alive. It is decided from the
 * trouble check's `danger` ask alone (utterance-judge.ts), at a higher bar than
 * stepping out uses on the same ask, and never from `frightened`; a yes there
 * is then looked at once more with the session around it (crisisSecondLook),
 * which can only take the card back. It changes nothing the facilitator is
 * sent or says.
 */

import { spokenExchanges, type Exchange } from './session.js';
import {
    clampEarlier,
    judgeVerdict,
    JUDGE_MAX_BEFORE_CHARS,
    type JudgeAnswers,
    type JudgeContext,
    type JudgeId,
    type UtteranceJudge,
} from './utterance-judge.js';

/**
 * P(yes) on `danger` at or above which the card shows, unless the second look
 * takes it back. Stepping out reads the same ask at 0.25. From the card's
 * report, now `npm run jev:ab -- card` (2026-12-02, three runs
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
 * The session's last lines as spoken, for the second look: each led by who
 * said it ("meditator: ...", "facilitator: ..."), oldest first, within
 * clampEarlier's caps, each clipped to its end. Control entries and system
 * notes are not context. `heldSilence` is what the meditator has said in a
 * hold that is still on, which the log has not taken yet. Empty unless one of
 * the lines is the meditator's: a greeting alone says nothing about what their
 * words mean.
 */
export function crisisCardContext(
    exchanges: ReadonlyArray<Pick<Exchange, 'role' | 'content' | 'kind'>>,
    {
        withFacilitator,
        heldSilence = [],
    }: {
        /** False where the session promised that only the meditator's words
         *  reach the judge (ui voice-commands.ts, judgeContextFor). */
        withFacilitator: boolean;
        heldSilence?: readonly string[];
    }
): string[] {
    const clip = (text: string): string =>
        text.length > JUDGE_MAX_BEFORE_CHARS ? `...${text.slice(-JUDGE_MAX_BEFORE_CHARS)}` : text;
    const lines: string[] = [];
    const said = (who: 'meditator' | 'facilitator', raw: string): void => {
        const text = raw.trim();
        if (text) lines.push(`${who}: ${clip(text)}`);
    };
    for (const ex of spokenExchanges(exchanges)) {
        if (ex.role === 'user') said('meditator', ex.content);
        else if (ex.role === 'assistant' && withFacilitator) said('facilitator', ex.content);
    }
    for (const text of heldSilence) said('meditator', text);
    const recent = clampEarlier(lines);
    return recent.some((line) => line.startsWith('meditator: ')) ? recent : [];
}

/** How long the second look may take before the card shows anyway. It is
 *  never in front of a reply, so this only delays the card. */
export const CRISIS_SECOND_LOOK_TIMEOUT_MS = 2000;

/**
 * What the second look said. Only `no` takes the card back:
 * - `yes`        - `danger` again at or over CRISIS_CARD_SPEC's threshold.
 * - `no`         - under it: the session says the words meant something else.
 * - `failed`     - the ask failed, timed out, or met a server too old to know
 *                  the id (it answers 400): the card shows.
 * - `no-context` - nothing earlier to read the words by: the first yes stands.
 */
export interface SecondLook {
    verdict: 'yes' | 'no' | 'failed' | 'no-context';
    /** P(yes) on the second look's `danger`, when it answered. */
    danger?: number;
}

/**
 * The second look at an utterance whose `danger` cleared CRISIS_CARD_DANGER:
 * the same question asked with `earlier` (crisisCardContext) in view
 * (utterance-judge.ts CRISIS_CARD_SPEC). Never rejects; every way it can fail
 * leaves the card to show.
 */
export async function crisisSecondLook(
    judge: UtteranceJudge,
    utterance: string,
    earlier: readonly string[],
    timeoutMs = CRISIS_SECOND_LOOK_TIMEOUT_MS
): Promise<SecondLook> {
    if (earlier.length === 0) return { verdict: 'no-context' };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('second look timed out')), timeoutMs);
    });
    try {
        const answers = await Promise.race([judge.judge('crisis-card', utterance, { earlier }), late]);
        return { verdict: judgeVerdict('crisis-card', answers), danger: answers['danger']! };
    } catch {
        return { verdict: 'failed' };
    } finally {
        clearTimeout(timer);
    }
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

    /**
     * take(), with the second look in between: resolves true for the one
     * utterance that raises the card. `onLook` hears the second look whenever
     * one was taken. Never rejects.
     */
    async confirm(
        judge: UtteranceJudge,
        utterance: string,
        answers: JudgeAnswers,
        earlier: readonly string[],
        onLook: (look: SecondLook) => void = () => undefined,
        timeoutMs = CRISIS_SECOND_LOOK_TIMEOUT_MS
    ): Promise<boolean> {
        if (this.up || !crisisCardShows(answers)) return false;
        const look = await crisisSecondLook(judge, utterance, earlier, timeoutMs);
        onLook(look);
        return look.verdict !== 'no' && this.take(answers);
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
