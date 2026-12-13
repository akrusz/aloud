import { describe, it, expect } from 'vitest';

import {
    buildCheckinReplyEvent,
    buildSmartCheckinEvent,
    checkinSuggestionFor,
    isSmartCheckinEvent,
    parseSmartCheckinReply,
    runCheckinReply,
    runSmartCheckin,
    PASS_PREFIX,
    SMART_CHECKIN_EVENT_PREFIX,
    SMART_CHECKIN_MAX_CHARS,
    SMART_CHECKIN_MAX_TOKENS,
} from '../src/facilitation/smart-checkin.js';
import { isSyntheticEventTurn } from '../src/facilitation/session-timer.js';
import type { LLMProvider, CompletionResult, Message, CompletionOptions } from '../src/llm/index.js';

class StubProvider implements LLMProvider {
    readonly model = 'stub';
    seenSystem: string | undefined = undefined;
    seenMessages: Message[] = [];
    seenMaxTokens: number | undefined = undefined;
    constructor(private readonly response: string | Error) {}
    async complete(messages: Message[], options: CompletionOptions = {}): Promise<CompletionResult> {
        this.seenMessages = messages;
        this.seenSystem = options.system;
        this.seenMaxTokens = options.maxTokens;
        if (this.response instanceof Error) throw this.response;
        return {
            text: this.response,
            finishReason: 'stop',
            tokensUsed: null,
            inputTokens: 120,
            outputTokens: 8,
            cacheReadTokens: 100,
        };
    }
}

describe('buildSmartCheckinEvent', () => {
    it('starts with the stable prefix and names the duration', () => {
        const text = buildSmartCheckinEvent(300, 1);
        expect(text.startsWith(SMART_CHECKIN_EVENT_PREFIX)).toBe(true);
        expect(text).toContain('about 5 minutes');
        expect(text).toContain(PASS_PREFIX);
    });

    it('says "about a minute" for short silences', () => {
        expect(buildSmartCheckinEvent(60, 1)).toContain('about a minute');
    });

    it('mentions prior unanswered check-ins from the second one on', () => {
        expect(buildSmartCheckinEvent(300, 1)).not.toContain('already');
        expect(buildSmartCheckinEvent(600, 2)).toContain('1 time already');
        expect(buildSmartCheckinEvent(900, 3)).toContain('2 times already');
    });

    // A pass is not a check-in "with no reply": the model is told what it did.
    it('after a pass, says so', () => {
        const text = buildSmartCheckinEvent(780, 1, { passedSecAgo: 600 });
        expect(text).toContain('quiet for about 13 minutes');
        expect(text).toContain('You stayed quiet at the last check-in, about 10 minutes ago');
        expect(text).toContain('so nothing has been said since your last reply');
        expect(text).not.toContain('already');
        expect(buildSmartCheckinEvent(300, 1)).not.toContain('stayed quiet');
        expect(buildSmartCheckinEvent(300, 1, { passedSecAgo: null })).not.toContain('stayed quiet');
    });

    it('a pass after an unanswered spoken check-in is stated', () => {
        const text = buildSmartCheckinEvent(600, 2, { passedSecAgo: 300 });
        expect(text).toContain('1 time already with no reply. You stayed quiet at the last check-in, about 5 minutes ago.');
        expect(text).not.toContain('nothing has been said');
    });

    // Speaking is the default at every check-in, and the one sentence that
    // offers the pass says what it is for.
    it('asks for a line outright and keeps the pass for silence they asked for', () => {
        expect(buildSmartCheckinEvent(300, 1, { suggestion: 'offered', withWaitHint: true })).toBe(
            '[Check-in: the meditator has been quiet for about 5 minutes. They have not spoken; this message is ' +
                'automatic. Reply with one short sentence: presence, or if it would help more (they may not know ' +
                'what to do), a suggestion or one thing to notice. If the quiet they asked for is not over yet, ' +
                'reply with exactly [PASS] instead. Either way you may prefix [WAIT:Nm] to set when the next check-in ' +
                'may happen.]'
        );
        for (const suggestion of ['none', 'offered', 'expected'] as const) {
            const withPass = buildSmartCheckinEvent(300, 1, { suggestion });
            const without = buildSmartCheckinEvent(300, 1, { suggestion, offerPass: false });
            expect(withPass).toBe(
                without.replace(/\]$/, ' If the quiet they asked for is not over yet, reply with exactly [PASS] instead.]')
            );
        }
    });

    it('mentions [WAIT:Nm] only when the wait hint is on', () => {
        expect(buildSmartCheckinEvent(300, 1)).not.toContain('[WAIT:');
        expect(buildSmartCheckinEvent(300, 1, { withWaitHint: true })).toContain('[WAIT:Nm]');
    });

    it('maps the guidance levels onto the tiers', () => {
        expect(checkinSuggestionFor(1)).toBe('none');
        expect(checkinSuggestionFor(2)).toBe('offered');
        expect(checkinSuggestionFor(3)).toBe('offered');
        expect(checkinSuggestionFor(4)).toBe('offered');
        expect(checkinSuggestionFor(5)).toBe('expected');
    });

    it('scales how much the line may steer with the suggestion tier', () => {
        const none = buildSmartCheckinEvent(300, 1);
        expect(none).toContain('one short sentence');
        expect(none).not.toContain('suggestion');
        const offered = buildSmartCheckinEvent(300, 1, { suggestion: 'offered' });
        expect(offered).toContain('one short sentence');
        expect(offered).toContain('a suggestion');
        const expected = buildSmartCheckinEvent(300, 1, { suggestion: 'expected' });
        expect(expected).not.toContain('one short sentence');
        expect(expected).toContain('a suggestion');
    });

    it('round-trips through isSmartCheckinEvent', () => {
        expect(isSmartCheckinEvent(buildSmartCheckinEvent(300, 1))).toBe(true);
        expect(isSmartCheckinEvent('I feel some tightness')).toBe(false);
    });

    // Fixed timing, and past the pass budget.
    it('leaves out the pass sentence when no pass is offered', () => {
        expect(buildSmartCheckinEvent(300, 1, { offerPass: false })).toBe(
            '[Check-in: the meditator has been quiet for about 5 minutes. They have not spoken; this message is ' +
                'automatic. Reply with one short sentence to support their practice right now.]'
        );
        expect(buildSmartCheckinEvent(300, 1, { offerPass: false, suggestion: 'offered' })).toContain(
            ' Reply with one short sentence: presence, or if it would help more (they may not know what to do), ' +
                'a suggestion or one thing to notice.]'
        );
        expect(buildSmartCheckinEvent(300, 1, { offerPass: false, suggestion: 'expected' })).toContain(
            ' Offer a word to support their practice right now: an observation, a suggestion, or a possible next ' +
                'step, in a sentence or two.]'
        );
        const offered = buildSmartCheckinEvent(780, 1, { passedSecAgo: 600, suggestion: 'offered', withWaitHint: true });
        const none = buildSmartCheckinEvent(780, 1, {
            passedSecAgo: 600,
            suggestion: 'offered',
            withWaitHint: true,
            offerPass: false,
        });
        expect(none).not.toContain(PASS_PREFIX);
        expect(none).toContain('You stayed quiet at the last check-in, about 10 minutes ago.');
        expect(none).toContain(' You may prefix [WAIT:Nm] to set when the next check-in may happen.]');
        expect(offered).toContain('Either way you may prefix [WAIT:Nm]');
        expect(buildSmartCheckinEvent(600, 2, { offerPass: false })).toContain('1 time already with no reply.');
    });
});

describe('parseSmartCheckinReply', () => {
    it('speaks a short line as-is', () => {
        expect(parseSmartCheckinReply('Take your time with that heaviness.')).toEqual({
            kind: 'speak',
            text: 'Take your time with that heaviness.',
            waitSec: null,
        });
    });

    it('passes on [PASS]', () => {
        expect(parseSmartCheckinReply('[PASS]')).toEqual({ kind: 'pass', waitSec: null });
    });

    it('passes on [PASS] with trailing chatter', () => {
        expect(parseSmartCheckinReply('[PASS] Silence serves them.')).toEqual({ kind: 'pass', waitSec: null });
    });

    it('passes on a bare unbracketed "pass" (small model flubbing the format)', () => {
        expect(parseSmartCheckinReply('PASS')).toEqual({ kind: 'pass', waitSec: null });
        expect(parseSmartCheckinReply('pass.')).toEqual({ kind: 'pass', waitSec: null });
        expect(parseSmartCheckinReply('"pass"')).toEqual({ kind: 'pass', waitSec: null });
    });

    it('does not treat a sentence containing "pass" as a pass', () => {
        expect(parseSmartCheckinReply('Let that pass through you.')).toEqual({
            kind: 'speak',
            text: 'Let that pass through you.',
            waitSec: null,
        });
    });

    it('scrubs a misplaced mid-text token from the spoken line', () => {
        expect(parseSmartCheckinReply('Still here. [HOLD] No rush.')).toEqual({
            kind: 'speak',
            text: 'Still here. No rush.',
            waitSec: null,
        });
    });

    it('treats [HOLD] as a pass (no unconfirmed silence mode)', () => {
        expect(parseSmartCheckinReply('[HOLD] Staying quiet.')).toEqual({ kind: 'pass', waitSec: null });
    });

    it('is case-insensitive on tokens', () => {
        expect(parseSmartCheckinReply('[pass]')).toEqual({ kind: 'pass', waitSec: null });
    });

    it('strips stray leading control tokens and speaks the rest', () => {
        expect(parseSmartCheckinReply('[NEXT] What do you notice?')).toEqual({
            kind: 'speak',
            text: 'What do you notice?',
            waitSec: null,
        });
    });

    it('strips a <think> block first', () => {
        expect(parseSmartCheckinReply('<think>should I speak?</think>[PASS]')).toEqual({
            kind: 'pass',
            waitSec: null,
        });
        expect(parseSmartCheckinReply('<think>hmm</think>Still here.')).toEqual({
            kind: 'speak',
            text: 'Still here.',
            waitSec: null,
        });
    });

    it('captures [WAIT:Nm] on a pass', () => {
        expect(parseSmartCheckinReply('[PASS][WAIT:15m]')).toEqual({
            kind: 'pass',
            waitSec: 900,
        });
        expect(parseSmartCheckinReply('[WAIT:15m] [PASS]')).toEqual({
            kind: 'pass',
            waitSec: 900,
        });
    });

    it('captures [WAIT:Nm] on a spoken line', () => {
        expect(parseSmartCheckinReply('[WAIT:5m] Take your time.')).toEqual({
            kind: 'speak',
            text: 'Take your time.',
            waitSec: 300,
        });
    });

    describe('reasoning written before the tokens', () => {
        const pass = (waitSec: number | null) => ({ kind: 'pass', waitSec });
        it('passes when the tokens trail the reasoning', () => {
            expect(parseSmartCheckinReply('They asked for ten minutes; five have passed.\n\n[WAIT:5m] [PASS]')).toEqual(pass(300));
            expect(parseSmartCheckinReply('They asked for ten minutes; five passed.\n\n[PASS][WAIT:5m]')).toEqual(pass(300));
            expect(parseSmartCheckinReply('They asked to sit quietly, so [PASS].\n\n[WAIT:10m] [PASS]')).toEqual(pass(600));
            expect(parseSmartCheckinReply('They asked for space to sit quietly.\n\n[PASS]')).toEqual(pass(null));
            expect(
                parseSmartCheckinReply(
                    'They asked ten minutes; five passed.\n\n[PASS] [WAIT:5m]\n\nActually format: prefix WAIT then PASS? "reply with exactly [PASS]... you may prefix [WAIT]".\n\n[WAIT:5m] [PASS]'
                )
            ).toEqual(pass(300));
            expect(parseSmartCheckinReply('They asked to sit quietly, so [PASS].')).toEqual(pass(null));
        });

        it('drops the reasoning in front of a [WAIT] that has a line after it', () => {
            expect(
                parseSmartCheckinReply(
                    'They asked for a few minutes; five have passed, so a light presence check is fine.\n\n[WAIT:5m] How are those heavy shoulders doing now?'
                )
            ).toEqual({ kind: 'speak', text: 'How are those heavy shoulders doing now?', waitSec: 300 });
        });

        it('leaves a trailing [WAIT] and the leading forms as they were', () => {
            expect(parseSmartCheckinReply('Still here. [WAIT:5m]')).toEqual({
                kind: 'speak',
                text: 'Still here.',
                waitSec: null,
            });
            expect(
                parseSmartCheckinReply("[WAIT:4m] That's about four minutes. How's your body after all that settling?")
            ).toEqual({
                kind: 'speak',
                text: "That's about four minutes. How's your body after all that settling?",
                waitSec: 240,
            });
            expect(parseSmartCheckinReply('[WAIT:8m] [PASS]')).toEqual(pass(480));
        });
    });

    it('falls back on an empty reply', () => {
        expect(parseSmartCheckinReply('')).toEqual({ kind: 'fallback' });
        expect(parseSmartCheckinReply('   ')).toEqual({ kind: 'fallback' });
    });

    it('salvages the first sentence of a rambling reply', () => {
        const ramble = `I'm right here with you. ${'Also, '.repeat(60)}and more.`;
        expect(ramble.length).toBeGreaterThan(SMART_CHECKIN_MAX_CHARS);
        expect(parseSmartCheckinReply(ramble)).toEqual({
            kind: 'speak',
            text: "I'm right here with you.",
            waitSec: null,
        });
    });

    it('falls back when even the first sentence is too long', () => {
        const run = `${'word '.repeat(80)}word.`;
        expect(parseSmartCheckinReply(run)).toEqual({ kind: 'fallback' });
    });
});

describe('runSmartCheckin', () => {
    const messages: Message[] = [
        { role: 'user', content: 'settling in' },
        { role: 'assistant', content: 'What do you notice?' },
        { role: 'user', content: buildSmartCheckinEvent(300, 1) },
    ];

    it('returns the parsed reply and the usage split', async () => {
        const provider = new StubProvider('Still with you.');
        const { reply, usage } = await runSmartCheckin(provider, messages, { system: 'sys' });
        expect(reply).toEqual({ kind: 'speak', text: 'Still with you.', waitSec: null });
        expect(usage).toMatchObject({ tokensIn: 120, tokensOut: 8, cacheRead: 100 });
        expect(provider.seenSystem).toBe('sys');
        expect(provider.seenMaxTokens).toBe(SMART_CHECKIN_MAX_TOKENS);
        expect(provider.seenMessages).toHaveLength(3);
    });

    it('propagates provider errors (caller falls back)', async () => {
        const provider = new StubProvider(new Error('boom'));
        await expect(runSmartCheckin(provider, messages)).rejects.toThrow('boom');
    });
});

/**
 * A check-in due while a trouble note waits for a reply (troubleNoteUnanswered,
 * stepping-out.ts) asks for an ordinary reply: the note's step-out must not be
 * passed over or cut to one sentence.
 */
describe('buildCheckinReplyEvent', () => {
    it("is the check-in event's opening and nothing more", () => {
        const text = buildCheckinReplyEvent(300);
        expect(text).toBe(
            '[Check-in: the meditator has been quiet for about 5 minutes. They have not spoken; this message is automatic.]'
        );
        expect(buildSmartCheckinEvent(300, 1).startsWith(text.slice(0, -1))).toBe(true);
        expect(buildCheckinReplyEvent(60)).toContain('about a minute');
    });

    it('offers no pass, asks for no single sentence and gives no wait hint', () => {
        const text = buildCheckinReplyEvent(300);
        expect(text).not.toContain(PASS_PREFIX);
        expect(text).not.toContain('sentence');
        expect(text).not.toContain('[WAIT');
    });

    it('is skipped by transcript views like any check-in event', () => {
        expect(isSmartCheckinEvent(buildCheckinReplyEvent(300))).toBe(true);
        expect(isSyntheticEventTurn(buildCheckinReplyEvent(300))).toBe(true);
    });
});

describe('runCheckinReply', () => {
    const messages: Message[] = [
        { role: 'user', content: "I feel like I'm disappearing and it's scaring me." },
        { role: 'assistant', content: 'Notice what that disappearing is like.' },
        { role: 'user', content: buildCheckinReplyEvent(300) },
    ];
    const stepOut =
        'I want to pause the meditation here. If your eyes are closed, open them and look around the room. ' +
        'Feel your feet on the floor, and move your hands a little. Are you okay to keep going? ' +
        "If you'd rather stop for now, that's completely fine, and we can just talk.";

    it('asks with no generation cap of its own and keeps a long reply whole', async () => {
        expect(stepOut.length).toBeGreaterThan(SMART_CHECKIN_MAX_CHARS);
        const provider = new StubProvider(stepOut);
        const { reply, usage } = await runCheckinReply(provider, messages, { system: 'sys' });
        expect(reply.cleanText).toBe(stepOut);
        expect(provider.seenMaxTokens).toBeUndefined();
        expect(provider.seenSystem).toBe('sys');
        expect(provider.seenMessages).toHaveLength(3);
        expect(usage).toMatchObject({ tokensIn: 120, tokensOut: 8, cacheRead: 100 });
    });

    it('never takes [PASS] or [HOLD] as staying quiet: the words after them are the reply', async () => {
        const { reply: passed } = await runCheckinReply(new StubProvider(`[PASS] ${stepOut}`), messages);
        expect(passed.cleanText).toBe(stepOut);
        const { reply: held } = await runCheckinReply(new StubProvider(`[HOLD] ${stepOut}`), messages);
        expect(held).toMatchObject({ hold: true, cleanText: stepOut });
        const { reply: bare } = await runCheckinReply(new StubProvider('[PASS]'), messages);
        expect(bare.cleanText).toBe('');
    });

    it('reads [WAIT:Nm] as a turn does', async () => {
        const { reply } = await runCheckinReply(new StubProvider(`[WAIT:5m] ${stepOut}`), messages);
        expect(reply).toMatchObject({ waitSec: 300, cleanText: stepOut });
    });

    it('propagates provider errors', async () => {
        await expect(runCheckinReply(new StubProvider(new Error('boom')), messages)).rejects.toThrow('boom');
    });
});
