import { describe, it, expect, vi } from 'vitest';

import { createFakeClock } from '../src/clock.js';
import { classifyTrouble, classifyTroubleVerdict } from '../src/facilitation/resume-intent.js';
import { STEPPING_OUT_LATE_NOTE, STEPPING_OUT_NOTE, TROUBLE_SYSTEM_PROMPT } from '../src/facilitation/prompts.js';
import { SessionManager, spokenExchanges, type Exchange } from '../src/facilitation/session.js';
import {
    LateTroubleNote,
    localCheckFits,
    stoppableAsk,
    troubleNoteAfterTheirWords,
    troubleNoteUnanswered,
    troubleReplyOwedAfterSec,
    TROUBLE_LOCAL_BUDGET_MS,
    TROUBLE_REPLY_AFTER_SEC,
    TROUBLE_REPLY_SOON_SEC,
    wantsTroubleCheck,
    withOneRetry,
    type LateTroubleOutcome,
    type TroubleVerdict,
} from '../src/facilitation/stepping-out.js';
import { UtterancePrefetch } from '../src/facilitation/utterance-prefetch.js';
import { JUDGE_SPECS, type JudgeAnswers, type UtteranceJudge } from '../src/facilitation/utterance-judge.js';
import type { CompletionOptions, CompletionResult, LLMProvider, Message } from '../src/llm/index.js';

class StubProvider implements LLMProvider {
    readonly model = 'stub';
    calls = 0;
    seenSystem: string | undefined;
    constructor(private readonly response: string | Error) {}
    async complete(_messages: Message[], options: CompletionOptions = {}): Promise<CompletionResult> {
        this.calls++;
        this.seenSystem = options.system;
        if (this.response instanceof Error) throw this.response;
        return { text: this.response, finishReason: 'stop', tokensUsed: null };
    }
}

const judgeOf = (answers: JudgeAnswers | Error): UtteranceJudge => ({
    async judge() {
        if (answers instanceof Error) throw answers;
        return answers;
    },
});

describe('wantsTroubleCheck', () => {
    it('covers every local model, whatever it is called', () => {
        expect(wantsTroubleCheck('ollama', 'qwen3.5:4b')).toBe(true);
        expect(wantsTroubleCheck('ollama', 'something-new:70b')).toBe(true);
    });

    it('covers the cloud models measured to miss, on any provider that carries them', () => {
        expect(wantsTroubleCheck('aloud', 'moonshotai/kimi-k2')).toBe(true);
        expect(wantsTroubleCheck('openrouter', 'moonshotai/kimi-k2-0905')).toBe(true);
        expect(wantsTroubleCheck('openrouter', 'moonshotai/kimi-k2.6')).toBe(true);
        expect(wantsTroubleCheck('aloud', 'gpt-5-nano')).toBe(true);
        expect(wantsTroubleCheck('google', 'gemini-3.5-flash-lite')).toBe(true);
    });

    it('leaves the models that step out on their own alone', () => {
        for (const model of ['claude-opus-5-5', 'claude-haiku-5-5', 'gpt-6-sol', 'gpt-6-luna', 'gemini-2.5-flash-lite']) {
            expect(wantsTroubleCheck('aloud', model), model).toBe(false);
        }
        // Unmeasured, so not assumed to share K2's result.
        expect(wantsTroubleCheck('openrouter', 'moonshotai/kimi-k2.5')).toBe(false);
        expect(wantsTroubleCheck('openrouter', 'moonshotai/kimi-k3')).toBe(false);
    });
});

describe('localCheckFits', () => {
    it('never lets an unmeasured check stand in front of a reply', () => {
        expect(localCheckFits(null, 0)).toBe(false);
    });

    it('lets a quick check go first, and a slow one only once most of it has run', () => {
        // qwen3.5:4b on an M-series GPU.
        expect(localCheckFits(280, 0)).toBe(true);
        // The same model with the GPU off: too slow to start at submit...
        expect(localCheckFits(1200, 0)).toBe(false);
        // ...but worth waiting out when the pause already covered most of it.
        expect(localCheckFits(1200, 1200 - TROUBLE_LOCAL_BUDGET_MS)).toBe(true);
        expect(localCheckFits(1200, 1200 - TROUBLE_LOCAL_BUDGET_MS - 1)).toBe(false);
    });
});

describe('classifyTrouble', () => {
    it('reads the one-word verdict off the trouble prompt', async () => {
        const yes = new StubProvider('YES');
        expect(await classifyTrouble(yes, "I can't tell where I am")).toBe(true);
        expect(yes.seenSystem).toBe(TROUBLE_SYSTEM_PROMPT);
        expect(await classifyTrouble(new StubProvider('NO'), 'warm hands')).toBe(false);
    });

    it('is false when the call fails: a broken check must not cost a turn', async () => {
        expect(await classifyTrouble(new StubProvider(new Error('429')), 'anything')).toBe(false);
    });

    it('takes a yes from either ask on a judge session, each at its own threshold', async () => {
        const llm = new StubProvider('NO');
        const { frightened, danger } = JUDGE_SPECS.trouble.asks;
        const at = (f: number, d: number) => classifyTrouble(llm, 'x', { judge: judgeOf({ frightened: f, danger: d }) });
        expect(await at(frightened!.threshold, 0)).toBe(true);
        expect(await at(0, danger!.threshold)).toBe(true);
        expect(await at(frightened!.threshold - 0.01, danger!.threshold - 0.01)).toBe(false);
        expect(llm.calls).toBe(0);
    });

    it('gives up at once, as a no, when it has been called off', async () => {
        const llm = new StubProvider('YES');
        const abort = new AbortController();
        abort.abort();
        expect(await classifyTrouble(llm, 'x', { signal: abort.signal })).toBe(false);
        expect(llm.calls).toBe(0);
    });

    it('falls back to the LLM when the judge fails', async () => {
        const llm = new StubProvider('YES');
        expect(await classifyTrouble(llm, 'x', { judge: judgeOf(new Error('timeout')) })).toBe(true);
        expect(llm.calls).toBe(1);
    });
});

describe('classifyTroubleVerdict', () => {
    it('keeps a failed check apart from a no, where classifyTrouble reads both as false', async () => {
        expect(await classifyTroubleVerdict(new StubProvider('NO'), 'warm hands')).toBe('no');
        expect(await classifyTroubleVerdict(new StubProvider('YES'), "I can't tell where I am")).toBe('yes');
        expect(await classifyTroubleVerdict(new StubProvider(new Error('429')), 'anything')).toBe('error');
        expect(await classifyTroubleVerdict(new StubProvider('NO'), 'x', { judge: judgeOf(new Error('down')) })).toBe('no');
    });

    /** A safety classifier declining the call: HTTP 200 and no text. */
    class RefusingProvider implements LLMProvider {
        readonly model = 'stub';
        calls = 0;
        async complete(): Promise<CompletionResult> {
            this.calls++;
            return { text: '', finishReason: 'refusal', tokensUsed: null };
        }
    }

    it('counts a refusal as a yes, says so, and asks only once', async () => {
        const llm = new RefusingProvider();
        let refused = 0;
        const line = "I don't think I want to be alive anymore.";
        expect(await classifyTroubleVerdict(llm, line, { onRefused: () => refused++ })).toBe('yes');
        expect(refused).toBe(1);
        expect(llm.calls).toBe(1);
        expect(await classifyTrouble(new RefusingProvider(), line)).toBe(true);
    });

    it('counts a refusal as a yes where a failed judge handed the line to the LLM, and in shadow mode', async () => {
        let refused = 0;
        const onRefused = (): void => {
            refused++;
        };
        const fellThrough = await classifyTroubleVerdict(new RefusingProvider(), 'x', {
            judge: judgeOf(new Error('timeout')),
            onRefused,
        });
        expect(fellThrough).toBe('yes');
        const shadow = await classifyTroubleVerdict(new RefusingProvider(), 'x', {
            judge: judgeOf({ frightened: 0, danger: 0 }),
            judgeMode: 'shadow',
            onRefused,
        });
        expect(shadow).toBe('yes');
        expect(refused).toBe(2);
    });

    it('lets a judge that answered decide, with no LLM call to refuse', async () => {
        const llm = new RefusingProvider();
        const verdict = await classifyTroubleVerdict(llm, 'x', { judge: judgeOf({ frightened: 0, danger: 0 }) });
        expect(verdict).toBe('no');
        expect(llm.calls).toBe(0);
    });
});

describe('withOneRetry', () => {
    const asker = (...verdicts: TroubleVerdict[]) => {
        const ask = vi.fn(async (): Promise<TroubleVerdict> => verdicts.shift() ?? 'no');
        return ask;
    };

    it('takes a yes or a no as it is', async () => {
        const ask = asker('yes');
        expect(await withOneRetry(Promise.resolve('no'), ask)).toEqual({ verdict: 'no', retried: false });
        expect(await withOneRetry(Promise.resolve('yes'), ask)).toEqual({ verdict: 'yes', retried: false });
        expect(ask).not.toHaveBeenCalled();
    });

    it('asks a failed check once more, and no more than once', async () => {
        expect(await withOneRetry(Promise.resolve('error'), asker('yes'))).toEqual({ verdict: 'yes', retried: true });
        const failing = asker('error', 'yes');
        expect(await withOneRetry(Promise.resolve('error'), failing)).toEqual({ verdict: 'error', retried: true });
        expect(failing).toHaveBeenCalledTimes(1);
    });

    it('holds the second ask until it may go, and drops it when the turn ended without a reply', async () => {
        let release: (go: boolean) => void = () => {};
        const when = new Promise<boolean>((resolve) => (release = resolve));
        const ask = asker('no');
        const answer = withOneRetry(Promise.resolve('error'), ask, when);
        await Promise.resolve();
        await Promise.resolve();
        expect(ask).not.toHaveBeenCalled();
        release(true);
        expect(await answer).toEqual({ verdict: 'no', retried: true });

        const never = asker('yes');
        expect(await withOneRetry(Promise.resolve('error'), never, Promise.resolve(false))).toEqual({
            verdict: 'error',
            retried: false,
        });
        expect(never).not.toHaveBeenCalled();
    });
});

/**
 * A late ask on a local session, called off when the meditator's next words
 * are logged (logUtterance in views/session.ts). The view's askTrouble answers
 * a no to its own abort, which must not reach the tap as late-no.
 */
describe('stoppableAsk', () => {
    /** An asker that reads its abort as a no, as the view's askTrouble does,
     *  and answers `verdict` once released. */
    const held = (verdict: TroubleVerdict) => {
        let release: () => void = () => {};
        const signals: AbortSignal[] = [];
        const asker = vi.fn(async (signal: AbortSignal): Promise<TroubleVerdict> => {
            signals.push(signal);
            await new Promise<void>((resolve) => (release = resolve));
            return signal.aborted ? 'no' : verdict;
        });
        return { asker, signals, release: () => release() };
    };

    it("answers the asker's verdict when nothing calls it off", async () => {
        const { asker, release } = held('yes');
        const late = stoppableAsk(asker);
        const answer = late.ask();
        release();
        expect(await answer).toBe('yes');
    });

    it('stops an ask that is running, and answers called-off, not the no it read', async () => {
        const { asker, signals, release } = held('yes');
        const late = stoppableAsk(asker);
        const answer = late.ask();
        late.callOff();
        expect(signals[0]!.aborted).toBe(true);
        release();
        expect(await answer).toBe('called-off');
    });

    it('never makes an ask called off before it starts', async () => {
        const { asker } = held('yes');
        const late = stoppableAsk(asker);
        late.callOff();
        expect(await late.ask()).toBe('called-off');
        expect(asker).not.toHaveBeenCalled();
    });

    it('reaches the tap as late-called-off, as a first ask or a retry, writing nothing', async () => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        manager.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        manager.addAssistantMessage('Notice what that disappearing is like.');
        const reply = manager.state!.exchanges[1]!;
        const outcomes: Array<[LateTroubleOutcome, boolean]> = [];
        const note = () => new LateTroubleNote(manager, (o, a) => outcomes.push([o, a.retried]));

        // Skipped as slow: the ask made once the reply was generated.
        const running = held('yes');
        const skipped = stoppableAsk(running.asker);
        const first = withOneRetry(skipped.ask(), skipped.ask);
        skipped.callOff();
        running.release();
        const skippedNote = note();
        skippedNote.replySettled(reply);
        skippedNote.verdictIn(await first);

        // A failed check's retry.
        const retry = stoppableAsk(held('yes').asker);
        retry.callOff();
        const retryNote = note();
        retryNote.replySettled(reply);
        retryNote.verdictIn(await withOneRetry(Promise.resolve('error'), retry.ask));

        expect(outcomes).toEqual([
            ['late-called-off', false],
            ['late-called-off', true],
        ]);
        expect(manager.state!.exchanges.map((e) => e.kind ?? e.role)).toEqual(['user', 'assistant']);
    });
});

/**
 * The ordering a late yes must keep: its note goes in right behind the reply
 * it follows, only once that reply is done being spoken, and never after the
 * meditator's next turn (the log is append-only; tests/cache-prefix.test.ts).
 */
describe('LateTroubleNote', () => {
    const started = (): SessionManager => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        return manager;
    };
    /** A frightened turn and the reply that went out before the verdict. */
    const turn = (manager: SessionManager): Exchange => {
        manager.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        manager.addAssistantMessage('Notice what that disappearing is like.');
        const exchanges = manager.state!.exchanges;
        return exchanges[exchanges.length - 1]!;
    };
    const watch = (manager: SessionManager) => {
        const outcomes: LateTroubleOutcome[] = [];
        return { late: new LateTroubleNote(manager, (o) => outcomes.push(o)), outcomes };
    };
    const kinds = (manager: SessionManager) => manager.state!.exchanges.map((e) => e.kind ?? e.role);

    it('holds a yes that comes while the reply is still playing, then notes it right behind the reply', () => {
        const manager = started();
        const reply = turn(manager);
        const { late, outcomes } = watch(manager);
        late.verdictIn({ verdict: 'yes', retried: false });
        expect(outcomes).toEqual([]);
        expect(kinds(manager)).toEqual(['user', 'assistant']);
        late.replySettled(reply);
        expect(outcomes).toEqual(['late-noted']);
        manager.addUserMessage('Okay. I opened my eyes.');
        expect(manager.getContextMessages()).toEqual([
            { role: 'user', content: "I feel like I'm disappearing and it's scaring me." },
            { role: 'assistant', content: 'Notice what that disappearing is like.' },
            { role: 'system', content: STEPPING_OUT_LATE_NOTE },
            { role: 'user', content: 'Okay. I opened my eyes.' },
        ]);
    });

    it('notes a yes that comes after the reply was spoken, at once', () => {
        const manager = started();
        const reply = turn(manager);
        const { late, outcomes } = watch(manager);
        late.replySettled(reply);
        late.verdictIn({ verdict: 'yes', retried: true });
        expect(outcomes).toEqual(['late-noted']);
        expect(kinds(manager)).toEqual(['user', 'assistant', 'trouble']);
    });

    it("drops a yes once the meditator's next turn is in the log, leaving the log as it was", () => {
        const manager = started();
        const reply = turn(manager);
        const { late, outcomes } = watch(manager);
        late.replySettled(reply);
        manager.addUserMessage('The chair feels solid now.');
        const before = JSON.stringify(manager.state!.exchanges);
        late.verdictIn({ verdict: 'yes', retried: false });
        expect(outcomes).toEqual(['late-dropped']);
        expect(JSON.stringify(manager.state!.exchanges)).toBe(before);
    });

    // A barge-in: the newer turn cuts the reply and logs its words before the
    // superseded turn settles.
    it('drops a yes when a barge-in took the floor while the reply played', () => {
        const manager = started();
        const reply = turn(manager);
        const { late, outcomes } = watch(manager);
        late.verdictIn({ verdict: 'yes', retried: false });
        manager.cutUnspokenReply(reply.content, 'Notice what');
        manager.addUserMessage('Wait, I need to stop.');
        late.replySettled(reply);
        expect(outcomes).toEqual(['late-dropped']);
        expect(kinds(manager)).toEqual(['user', 'assistant', 'user']);
    });

    it('drops a yes when the reply was cut to nothing, or none was recorded', () => {
        const manager = started();
        const reply = turn(manager);
        manager.cutUnspokenReply(reply.content, '');
        const cut = watch(manager);
        cut.late.verdictIn({ verdict: 'yes', retried: false });
        cut.late.replySettled(reply);
        expect(cut.outcomes).toEqual(['late-dropped']);

        const none = watch(manager);
        none.late.replySettled(null);
        none.late.verdictIn({ verdict: 'yes', retried: false });
        expect(none.outcomes).toEqual(['late-dropped']);
        expect(kinds(manager)).toEqual(['user']);
    });

    it('drops a yes behind a check-in, and after the session ended', () => {
        const manager = started();
        const reply = turn(manager);
        manager.addControlMessage('user', '[Check-in: quiet for 3m]', 'event');
        const behind = watch(manager);
        behind.late.replySettled(reply);
        behind.late.verdictIn({ verdict: 'yes', retried: false });
        expect(behind.outcomes).toEqual(['late-dropped']);

        const ended = started();
        const last = turn(ended);
        ended.endSession();
        const after = watch(ended);
        after.late.replySettled(last);
        after.late.verdictIn({ verdict: 'yes', retried: false });
        expect(after.outcomes).toEqual(['late-dropped']);
        expect(kinds(ended)).toEqual(['user', 'assistant']);
    });

    it('reports a no and a failed retry at once, writing nothing', () => {
        const manager = started();
        turn(manager);
        const no = watch(manager);
        no.late.verdictIn({ verdict: 'no', retried: false });
        expect(no.outcomes).toEqual(['late-no']);
        const failed = watch(manager);
        failed.late.verdictIn({ verdict: 'error', retried: true });
        expect(failed.outcomes).toEqual(['retry-failed']);
        // Never retried: the turn ended with no reply to retry for.
        const unasked = watch(manager);
        unasked.late.verdictIn({ verdict: 'error', retried: false });
        unasked.late.replySettled(null);
        expect(unasked.outcomes).toEqual([]);
        expect(kinds(manager)).toEqual(['user', 'assistant']);
    });

    it('acts once: a later verdict or a closing null changes nothing', () => {
        const manager = started();
        const reply = turn(manager);
        const { late, outcomes } = watch(manager);
        late.replySettled(reply);
        late.replySettled(null);
        late.verdictIn({ verdict: 'yes', retried: false });
        late.verdictIn({ verdict: 'yes', retried: true });
        expect(outcomes).toEqual(['late-noted']);
        expect(kinds(manager)).toEqual(['user', 'assistant', 'trouble']);
    });

    it('lands ahead of a phase note queued on the same reply', () => {
        const manager = started();
        const reply = turn(manager);
        manager.queueSystemNote('Stage note: stage 2.', 'phase');
        const { late } = watch(manager);
        late.replySettled(reply);
        late.verdictIn({ verdict: 'yes', retried: false });
        manager.addUserMessage('Okay.');
        expect(kinds(manager)).toEqual(['user', 'assistant', 'trouble', 'user', 'phase']);
    });
});

describe('troubleNoteUnanswered', () => {
    const started = (): SessionManager => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        return manager;
    };
    const unanswered = (manager: SessionManager): boolean => troubleNoteUnanswered(manager.state!.exchanges);

    it('holds while a late note is the last entry, and not once a reply follows it', () => {
        const manager = started();
        expect(unanswered(manager)).toBe(false);
        manager.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        manager.addAssistantMessage('Notice what that disappearing is like.');
        expect(unanswered(manager)).toBe(false);
        manager.appendNoteAfter(manager.state!.exchanges[1]!, STEPPING_OUT_LATE_NOTE, 'trouble');
        expect(unanswered(manager)).toBe(true);
        manager.addControlMessage('user', '[Check-in: the meditator has been quiet for about a minute.]', 'event');
        expect(unanswered(manager)).toBe(false);
        manager.addAssistantMessage('Open your eyes and look around the room.');
        expect(unanswered(manager)).toBe(false);
    });

    it('holds for a note before a reply that never came', () => {
        const manager = started();
        manager.addUserMessage("I can't breathe.");
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        expect(unanswered(manager)).toBe(true);
    });

    it('ignores every other note', () => {
        const manager = started();
        manager.addUserMessage('Put a timer on.');
        manager.addCommandAnswer('Timer set.', 'command note', 'again');
        expect(unanswered(manager)).toBe(false);
    });
});

describe('troubleReplyOwedAfterSec', () => {
    const started = (): SessionManager => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        return manager;
    };
    const owed = (manager: SessionManager) => troubleReplyOwedAfterSec(manager.state!.exchanges);
    const afterWords = (manager: SessionManager) => troubleNoteAfterTheirWords(manager.state!.exchanges);

    it('owes nothing with no note last', () => {
        const manager = started();
        expect(owed(manager)).toBeUndefined();
        manager.addUserMessage("I can't breathe.");
        expect(owed(manager)).toBeUndefined();
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        manager.addAssistantMessage('I am here. Feel your feet on the floor.');
        expect(owed(manager)).toBeUndefined();
        expect(afterWords(manager)).toBe(false);
    });

    // Nothing was heard after their words: a blank reply, one that was only
    // turn signals, or a failed request.
    it('is soon when the note follows their words', () => {
        const manager = started();
        manager.addAssistantMessage('Settle in.');
        manager.addUserMessage("I can't breathe.");
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        expect(afterWords(manager)).toBe(true);
        expect(owed(manager)).toBe(TROUBLE_REPLY_SOON_SEC);
        expect(TROUBLE_REPLY_SOON_SEC).toBeLessThan(TROUBLE_REPLY_AFTER_SEC);
    });

    it('looks past another note between their words and it', () => {
        const manager = started();
        manager.queueSystemNote('Phase: receiving.', 'phase');
        manager.addUserMessage("I can't breathe.");
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        expect(manager.state!.exchanges.map((e) => e.kind ?? e.role)).toEqual(['user', 'phase', 'trouble']);
        expect(owed(manager)).toBe(TROUBLE_REPLY_SOON_SEC);
    });

    it('is the half minute behind a reply they heard', () => {
        const manager = started();
        manager.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        manager.addAssistantMessage('Notice what that disappearing is like.');
        manager.appendNoteAfter(manager.state!.exchanges[1]!, STEPPING_OUT_LATE_NOTE, 'trouble');
        expect(afterWords(manager)).toBe(false);
        expect(owed(manager)).toBe(TROUBLE_REPLY_AFTER_SEC);
    });

    it('is the half minute behind anything but their words', () => {
        expect(troubleReplyOwedAfterSec([{ role: 'system', kind: 'trouble' }])).toBe(TROUBLE_REPLY_AFTER_SEC);
        expect(
            troubleReplyOwedAfterSec([
                { role: 'user', kind: 'event' },
                { role: 'system', kind: 'trouble' },
            ])
        ).toBe(TROUBLE_REPLY_AFTER_SEC);
    });
});

describe('SessionManager.appendSystemNote', () => {
    const started = (): SessionManager => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        return manager;
    };

    it('lands right behind the turn it is about, and is sent to the model', () => {
        const manager = started();
        manager.addUserMessage("I feel like I'm disappearing");
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        expect(manager.getContextMessages()).toEqual([
            { role: 'user', content: "I feel like I'm disappearing" },
            { role: 'system', content: STEPPING_OUT_NOTE },
        ]);
    });

    it('is model context, never transcript', () => {
        const manager = started();
        manager.addUserMessage('hello');
        manager.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        manager.addAssistantMessage('Open your eyes and look around the room.');
        expect(spokenExchanges(manager.state!.exchanges).map((e) => e.role)).toEqual(['user', 'assistant']);
    });

    it('refuses to follow a reply: a system note has to follow a user turn', () => {
        const manager = started();
        expect(() => manager.appendSystemNote('x', 'trouble')).toThrow();
        manager.addUserMessage('hello');
        manager.addAssistantMessage('hi');
        expect(() => manager.appendSystemNote('x', 'trouble')).toThrow();
    });
});

describe('SessionManager.appendNoteAfter', () => {
    it('lands only right behind the reply it names, and is never transcript', () => {
        const manager = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        manager.startSession();
        manager.addUserMessage('hello');
        const user = manager.state!.exchanges[0]!;
        expect(manager.appendNoteAfter(user, 'x', 'trouble')).toBe(false);
        manager.addAssistantMessage('hi');
        const reply = manager.state!.exchanges[1]!;
        expect(manager.appendNoteAfter(reply, STEPPING_OUT_LATE_NOTE, 'trouble')).toBe(true);
        // The note is the last entry now, so the reply is no longer.
        expect(manager.appendNoteAfter(reply, STEPPING_OUT_LATE_NOTE, 'trouble')).toBe(false);
        expect(manager.state!.exchanges.map((e) => e.kind ?? e.role)).toEqual(['user', 'assistant', 'trouble']);
        expect(spokenExchanges(manager.state!.exchanges).map((e) => e.role)).toEqual(['user', 'assistant']);
    });
});

describe('UtterancePrefetch', () => {
    it('asks once the partial settles, and hands the answer to the matching final', async () => {
        vi.useFakeTimers();
        try {
            const ask = vi.fn(async (text: string) => text.length);
            const pre = new UtterancePrefetch(ask, 350);
            pre.note("I'm scar");
            vi.advanceTimersByTime(100);
            pre.note("I'm scared");
            expect(ask).not.toHaveBeenCalled();
            vi.advanceTimersByTime(350);
            expect(ask.mock.calls.map((c) => c[0])).toEqual(["I'm scared"]);
            // Case and trailing punctuation differ between a partial and its final.
            await expect(pre.take("I'm scared.")).resolves.toBe(10);
            expect(pre.take("I'm scared.")).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });

    it('gives nothing for a final that differs from what was asked, and calls that ask off', () => {
        vi.useFakeTimers();
        try {
            const signals: AbortSignal[] = [];
            const pre = new UtterancePrefetch(async (_text: string, signal: AbortSignal) => {
                signals.push(signal);
                return true;
            }, 350);
            pre.note('one thing');
            vi.advanceTimersByTime(350);
            expect(pre.take('another thing')).toBeNull();
            expect(signals[0]!.aborted).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    // Someone who pauses mid-sentence: each pause starts an ask, and only the
    // last one is wanted.
    it('calls off the ask a later pause replaces', () => {
        vi.useFakeTimers();
        try {
            const signals: AbortSignal[] = [];
            const pre = new UtterancePrefetch(async (_text: string, signal: AbortSignal) => {
                signals.push(signal);
                return true;
            }, 350);
            pre.note("It's getting");
            vi.advanceTimersByTime(350);
            pre.note("It's getting far away and I don't like it");
            vi.advanceTimersByTime(350);
            expect(signals.map((s) => s.aborted)).toEqual([true, false]);
            const taken = pre.takeAsk("It's getting far away and I don't like it");
            expect(taken).not.toBeNull();
            taken!.cancel();
            expect(signals[1]!.aborted).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });
});
