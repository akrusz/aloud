import { describe, it, expect } from 'vitest';

import {
    buildClosingWordEvent,
    parseClosingWordReply,
    runClosingWord,
    CLOSING_WORD_EVENT_PREFIX,
    CLOSING_WORD_MAX_CHARS,
    CLOSING_WORD_MAX_TOKENS,
} from '../src/facilitation/closing-word.js';
import { isSyntheticEventTurn } from '../src/facilitation/session-timer.js';
import { isControlExchange } from '../src/facilitation/session.js';
import { PASS_PREFIX } from '../src/facilitation/smart-checkin.js';
import type { CompletionOptions, CompletionResult, LLMProvider, Message } from '../src/llm/index.js';

describe('the closing event', () => {
    const event = buildClosingWordEvent();

    it('is a synthetic event turn, never a spoken one', () => {
        expect(event.startsWith(CLOSING_WORD_EVENT_PREFIX)).toBe(true);
        expect(isSyntheticEventTurn(event)).toBe(true);
        // A session saved without the entry's kind still reads it as control.
        expect(isControlExchange({ role: 'user', content: event })).toBe(true);
        expect(isSyntheticEventTurn('I said yes, end the session')).toBe(false);
    });

    it('offers a pass, and carries no em-dash', () => {
        expect(event).toContain(PASS_PREFIX);
        expect(event).not.toContain('\u2014');
    });
});

describe('parseClosingWordReply', () => {
    const speak = (text: string) => ({ kind: 'speak', text });
    const pass = { kind: 'pass' };

    it('speaks a plain closing line', () => {
        expect(parseClosingWordReply('Thank you for sitting with this today.')).toEqual(
            speak('Thank you for sitting with this today.')
        );
    });

    it('passes on [PASS], wherever it is and however it is written', () => {
        expect(parseClosingWordReply('[PASS]')).toEqual(pass);
        expect(parseClosingWordReply('  **[ pass ]**  ')).toEqual(pass);
        expect(parseClosingWordReply('Rest well. [PASS]')).toEqual(pass);
        expect(parseClosingWordReply('(PASS)')).toEqual(pass);
        expect(parseClosingWordReply('Pass.')).toEqual(pass);
    });

    it('strips every other turn signal and speaks what is left', () => {
        // Seen on Kimi K2.6: a [HOLD] bid on a goodbye.
        expect(parseClosingWordReply('[HOLD] Good being with you.')).toEqual(speak('Good being with you.'));
        expect(parseClosingWordReply('[NEXT] Let it all settle now.')).toEqual(speak('Let it all settle now.'));
        expect(parseClosingWordReply('Let it all settle now. [BACK]')).toEqual(speak('Let it all settle now.'));
        expect(parseClosingWordReply('[WAIT:5m] [HOLD] Rest well.')).toEqual(speak('Rest well.'));
    });

    it('strips a leading signal on a later line too', () => {
        // Also Kimi: [WAIT:5m] on a line of its own, then the sentence.
        expect(parseClosingWordReply('[WAIT:5m]\nRest well.')).toEqual(speak('Rest well.'));
        expect(parseClosingWordReply('Thank you.\nHOLD] Rest well.')).toEqual(speak('Thank you. Rest well.'));
    });

    it('passes when nothing speakable is left', () => {
        // Kimi again: hundreds of these and not a word.
        expect(parseClosingWordReply('[WAIT:0s]\n'.repeat(300))).toEqual(pass);
        expect(parseClosingWordReply('[HOLD]')).toEqual(pass);
        expect(parseClosingWordReply('')).toEqual(pass);
        expect(parseClosingWordReply('<think>They said yes, so a goodbye.</think>')).toEqual(pass);
    });

    it('speaks around reasoning that was closed off, a [PASS] weighed inside it included', () => {
        expect(parseClosingWordReply('<think>A goodbye fits.</think> Rest well.')).toEqual(speak('Rest well.'));
        expect(parseClosingWordReply('<think>Not [PASS]: they were steady.</think> Rest well.')).toEqual(speak('Rest well.'));
    });

    it('passes on a reply cut off at the token cap', () => {
        expect(parseClosingWordReply('Thank you for', 'length')).toEqual(pass);
        expect(parseClosingWordReply('Thank you for', 'max_tokens')).toEqual(pass);
        expect(parseClosingWordReply('Thank you.', 'stop')).toEqual(speak('Thank you.'));
        expect(parseClosingWordReply('Thank you.', 'end_turn')).toEqual(speak('Thank you.'));
    });

    it('passes on a reply far past a sentence or two, rather than speak part of it', () => {
        const long = `${'Let the breath move on its own and notice how the body rests '.repeat(9).trim()}.`;
        expect(long.length).toBeGreaterThan(CLOSING_WORD_MAX_CHARS);
        expect(parseClosingWordReply(long)).toEqual(pass);
        expect(parseClosingWordReply('Rest. Breathe. Soften. Let go.')).toEqual(pass);
        expect(parseClosingWordReply('Thank you. Rest well. Take care.')).toEqual(speak('Thank you. Rest well. Take care.'));
    });

    it('counts 中文 sentences, where the character cap is loose', () => {
        expect(parseClosingWordReply('谢谢你今天的陪伴,好好休息。')).toEqual(speak('谢谢你今天的陪伴,好好休息。'));
        expect(parseClosingWordReply('谢谢你。好好休息。慢慢回来。睁开眼睛。')).toEqual(pass);
    });
});

describe('runClosingWord', () => {
    it('asks with a small token cap and the session system prompt, and parses with the finish reason', async () => {
        const seen: Array<{ messages: Message[]; options: CompletionOptions | undefined }> = [];
        const reply = (text: string, finishReason: string): LLMProvider => ({
            model: 'stub',
            async complete(messages: Message[], options?: CompletionOptions): Promise<CompletionResult> {
                seen.push({ messages, options });
                return { text, finishReason, tokensUsed: null, inputTokens: 900, outputTokens: 9, cacheReadTokens: 800 };
            },
        });
        const signal = new AbortController().signal;
        const messages: Message[] = [{ role: 'user', content: buildClosingWordEvent() }];
        const ok = await runClosingWord(reply('[WAIT:5m] Rest well.', 'stop'), messages, { system: 'sys', signal });
        expect(ok.reply).toEqual({ kind: 'speak', text: 'Rest well.' });
        expect(ok.usage).toMatchObject({ tokensIn: 900, tokensOut: 9, cacheRead: 800 });
        expect(seen[0]?.options).toMatchObject({ maxTokens: CLOSING_WORD_MAX_TOKENS, system: 'sys', signal });
        expect(seen[0]?.messages).toBe(messages);

        const cut = await runClosingWord(reply('Thank you for all', 'length'), messages);
        expect(cut.reply).toEqual({ kind: 'pass' });
    });
});
