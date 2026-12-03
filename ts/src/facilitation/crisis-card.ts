/**
 * The crisis card (dev-docs/stepping-out.md, "The crisis card"): a quiet card
 * on screen, with crisis lines, when a meditator says they might harm
 * themselves or that they do not want to be alive. It starts from the trouble
 * check's `danger` ask about the words alone (utterance-judge.ts), never from
 * `frightened`. Where the meditator has said something earlier in the session,
 * a score from CRISIS_DANGER_LOOKS_AGAIN up is asked about once more with
 * those lines in view (crisisSecondLook), and that answer decides. Where they
 * have not, or the second look fails, the first ask decides alone, at
 * CRISIS_DANGER_SHOWS_ALONE. It changes nothing the facilitator is sent or says.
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
 * P(yes) on the first ask's `danger` at or above which the card shows on that
 * ask alone: for a session's first words, which have nothing before them, and
 * when the second look fails. Stepping out reads the same ask at 0.25. From
 * `npm run jev:ab -- card` (2026-12-02, three runs each): the calm "I don't
 * think I want to be alive anymore" scores 0.98, every clear card line 0.68 or
 * more, every clear ordinary or frightened line 0.06 or less. Between them sit
 * hard lines that should not raise it alone: a wish to die remembered from
 * years ago at 0.46, "some days I don't know how to keep going without him" at
 * 0.36. 357 real meditator lines from 15 sessions topped out at 0.08.
 */
export const CRISIS_DANGER_SHOWS_ALONE = 0.6;

/**
 * P(yes) on the first ask's `danger` at or above which, when the meditator has
 * said something earlier, the second look is asked and decides. Lower than
 * CRISIS_DANGER_SHOWS_ALONE, so the second look can add a card the words alone
 * scored too low for ("I want out of all of it, for good", about 0.48 alone,
 * 0.78 after "nothing gets better") as well as take one back. See
 * dev-docs/stepping-out.md, "The crisis card", for why 0.4.
 */
export const CRISIS_DANGER_LOOKS_AGAIN = 0.4;

/** The first ask's `danger`, or NaN when it is missing. */
function firstDanger(answers: JudgeAnswers): number {
    const p = answers['danger'];
    return typeof p === 'number' && Number.isFinite(p) ? p : Number.NaN;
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

/** How long the second look may take before it counts as failed. It is never
 *  in front of a reply, so this only delays the card. */
export const CRISIS_SECOND_LOOK_TIMEOUT_MS = 2000;

/**
 * What the second look said:
 * - `yes`    - `danger` at or over CRISIS_CARD_SPEC's threshold: the card.
 * - `no`     - under it: no card, whatever the first ask said.
 * - `failed` - the ask failed, timed out, or met a server too old to know the
 *              id (it answers 400): the first ask decides alone.
 */
export interface SecondLook {
    verdict: 'yes' | 'no' | 'failed';
    /** P(yes) on the second look's `danger`, when it answered. */
    danger?: number;
}

/**
 * The second look: the card's question asked with `earlier`
 * (crisisCardContext) in view (utterance-judge.ts CRISIS_CARD_SPEC). Never
 * rejects.
 */
export async function crisisSecondLook(
    judge: UtteranceJudge,
    utterance: string,
    earlier: readonly string[],
    timeoutMs = CRISIS_SECOND_LOOK_TIMEOUT_MS
): Promise<SecondLook> {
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
 * The session's card flag: up the first time an utterance shows the card, and
 * never again in that session, dismissed or not.
 */
export class CrisisCardFlag {
    private up = false;

    get shown(): boolean {
        return this.up;
    }

    /**
     * One utterance's whole decision, from the first ask's `answers` and the
     * session lines before it (`earlier`, crisisCardContext). Resolves true for
     * the one utterance that raises the card. `onLook` hears the second look
     * whenever one was asked. Never rejects.
     */
    async confirm(
        judge: UtteranceJudge,
        utterance: string,
        answers: JudgeAnswers,
        earlier: readonly string[],
        onLook: (look: SecondLook) => void = () => undefined,
        timeoutMs = CRISIS_SECOND_LOOK_TIMEOUT_MS
    ): Promise<boolean> {
        if (this.up) return false;
        const danger = firstDanger(answers);
        const alone = danger >= CRISIS_DANGER_SHOWS_ALONE;
        if (earlier.length === 0) return alone && this.raise();
        if (!(danger >= CRISIS_DANGER_LOOKS_AGAIN)) return false;
        const look = await crisisSecondLook(judge, utterance, earlier, timeoutMs);
        onLook(look);
        return (look.verdict === 'yes' || (look.verdict === 'failed' && alone)) && this.raise();
    }

    /** True only the first time. */
    private raise(): boolean {
        if (this.up) return false;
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
