/**
 * Quicker responses: when the reply is asked for (ReplyPreparer), and what one
 * asked for early does and does not do before the turn is its own
 * (PreparedReply over the real streamCompletionWithChunkedTts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PreparedReply, ReplyPreparer, UNSETTLED_WAIT_MS } from '../ui/src/reply-preparer.js';
import { streamCompletionWithChunkedTts } from '../ui/src/streaming-tts.js';
import type { CompletionOptions, LLMProvider, Message, StreamChunk } from '../src/llm/index.js';
import type { TtsEngine } from '../src/platform/index.js';
import { SessionManager } from '../src/facilitation/session.js';
import { quickRepliesFree, quickRepliesOn } from '../ui/src/quick-replies.js';

class Voice implements TtsEngine {
    log: string[] = [];
    prefetch(text: string): void {
        this.log.push(`make ${text}`);
    }
    async speak(text: string): Promise<void> {
        this.log.push(`say ${text}`);
    }
    async cancel(): Promise<void> {
        this.log.push('cancel');
    }
    async listVoices() {
        return [];
    }
    said = (): string[] => this.log.filter((l) => l.startsWith('say'));
    made = (): string[] => this.log.filter((l) => l.startsWith('make'));
}

/** Two sentences, `gapMs` before each. */
class Model implements LLMProvider {
    readonly model = 'fake';
    signal: AbortSignal | undefined;
    finished = false;
    constructor(
        private readonly gapMs = 100,
        private readonly fails = false
    ) {}
    async complete(): Promise<never> {
        throw new Error('streams only');
    }
    async *completeStream(_m: Message[], options: CompletionOptions = {}): AsyncIterable<StreamChunk> {
        this.signal = options.signal;
        for (const text of ['I hear you, and it sounds heavy. ', 'What is it like to notice that now?']) {
            await new Promise((r) => setTimeout(r, this.gapMs));
            if (this.fails) throw new Error('endpoint 500');
            if (options.signal?.aborted) throw new DOMException('aborted', 'AbortError');
            yield { text, done: false };
        }
        this.finished = true;
        yield { text: '', done: true, finishReason: 'stop', tokensUsed: 10, inputTokens: 8, outputTokens: 2 };
    }
}

function prepare(model: Model, voice: Voice, options?: ConstructorParameters<typeof PreparedReply>[3]) {
    return new PreparedReply(
        'request',
        voice,
        ({ tts, ...given }) => streamCompletionWithChunkedTts(model, tts, [{ role: 'user', content: 'hi' }], given),
        options
    );
}
const turn = () => ({ full: new AbortController(), hush: new AbortController() });
const hooks = (t: ReturnType<typeof turn>) => ({ signal: t.full.signal, ttsSignal: t.hush.signal });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('a reply asked for before the turn is over', () => {
    it('is generated and voiced, and not heard, until the turn takes it', async () => {
        const voice = new Voice();
        const reply = prepare(new Model(), voice);
        await pass(5000);
        expect(voice.made().length).toBeGreaterThan(0);
        expect(voice.said()).toEqual([]);

        const shown: string[] = [];
        const result = reply.take({ ...hooks(turn()), onSpeakStart: (s) => shown.push(s) });
        await pass(0);
        expect(voice.said()).toHaveLength(2);
        expect(shown).toHaveLength(2);
        expect((await result).text).toContain('What is it like');
    });

    it('is never heard once dropped, and stops its model', async () => {
        const voice = new Voice();
        const model = new Model();
        const reply = prepare(model, voice);
        await pass(150);
        reply.drop();
        await pass(5000);
        expect(model.signal?.aborted).toBe(true);
        expect(model.finished).toBe(false);
        expect(voice.said()).toEqual([]);
        expect(reply.usable).toBe(false);
    });

    it('cancels no voice but its own: dropped, it leaves what is playing alone', async () => {
        const voice = new Voice();
        const reply = prepare(new Model(), voice);
        await pass(150);
        reply.drop();
        await pass(5000);
        expect(voice.log).not.toContain('cancel');
    });

    it('runs to its end and is counted where hanging up saves nothing, with no more audio', async () => {
        const voice = new Voice();
        const model = new Model();
        const wasted: number[] = [];
        const reply = prepare(model, voice, {
            finishDropped: true,
            onWasted: (r) => wasted.push(r.usage.tokensOut ?? 0),
        });
        reply.drop();
        await pass(5000);
        expect(model.finished).toBe(true);
        expect(wasted).toEqual([2]);
        expect(voice.log).toEqual([]);
    });

    it('is counted once when it had finished before it was dropped', async () => {
        const wasted: number[] = [];
        const reply = prepare(new Model(), new Voice(), { onWasted: (r) => wasted.push(r.usage.tokensOut ?? 0) });
        await pass(5000);
        reply.drop();
        reply.drop();
        await pass(10);
        expect(wasted).toEqual([2]);
    });

    it('makes no audio while the meditator is talking again, and makes it when they said no more', async () => {
        const voice = new Voice();
        const reply = prepare(new Model(), voice);
        reply.holdVoice(true);
        await pass(5000);
        expect(voice.made()).toEqual([]);
        reply.holdVoice(false);
        expect(voice.made().length).toBeGreaterThan(0);
    });

    it('is not usable once it has failed, so the turn asks for itself', async () => {
        const reply = prepare(new Model(100, true), new Voice());
        expect(reply.usable).toBe(true);
        await pass(200);
        expect(reply.usable).toBe(false);
    });

    it("follows the turn's own stops once taken: hushed by a barge-in, ended by a newer turn", async () => {
        const voice = new Voice();
        const t = turn();
        const model = new Model(1000);
        const result = prepare(model, voice).take(hooks(t));
        result.catch(() => {});
        t.hush.abort();
        await pass(1500);
        expect(voice.said()).toEqual([]);
        expect(model.signal?.aborted).toBe(false);
        t.full.abort();
        expect(model.signal?.aborted).toBe(true);
    });

    it("waits for the turn's own gate after it is taken", async () => {
        const voice = new Voice();
        let open!: (ok: boolean) => void;
        const reply = prepare(new Model(), voice);
        await pass(5000);
        void reply.take({ ...hooks(turn()), speakGate: () => new Promise((r) => (open = r)) });
        await pass(100);
        expect(voice.said()).toEqual([]);
        open(true);
        await pass(0);
        expect(voice.said()).toHaveLength(2);
    });
});

describe('when the reply is asked for', () => {
    const setup = (leadMs = 2000) => {
        const asked: string[] = [];
        const replies: PreparedReply[] = [];
        const preparer = new ReplyPreparer({
            leadMs,
            prepare: (text) => {
                asked.push(text);
                const reply = prepare(new Model(), new Voice());
                replies.push(reply);
                return reply;
            },
        });
        return { asked, replies, preparer };
    };

    it('the lead before the pause closes, however long the pause', async () => {
        const { asked, preparer } = setup();
        preparer.note('I feel tired', 6000, true);
        await pass(3900);
        expect(asked).toEqual([]);
        await pass(200);
        expect(asked).toEqual(['I feel tired']);
    });

    it('at once when less than the lead is left', async () => {
        const { asked, preparer } = setup();
        preparer.note('I feel tired', 900, true);
        await pass(0);
        expect(asked).toEqual(['I feel tired']);
    });

    it('not at all when they go on first', async () => {
        const { asked, preparer } = setup();
        preparer.note('I feel tired', 4000, true);
        await pass(1000);
        preparer.resumed();
        await pass(10_000);
        expect(asked).toEqual([]);
        expect(preparer.release()).toBeNull();
    });

    it('not for words whose turn has no known ending', async () => {
        const { asked, preparer } = setup();
        preparer.note('I feel tired', undefined, true);
        await pass(10_000);
        expect(asked).toEqual([]);
    });

    it('waits for a recognizer that may still revise its words, and not at all when the turn ends first', async () => {
        const { asked, preparer } = setup(5000);
        preparer.note('I feel', 3000, false);
        await pass(1000);
        preparer.note('I feel tired', 3000, false);
        await pass(UNSETTLED_WAIT_MS - 50);
        expect(asked).toEqual([]);
        await pass(100);
        expect(asked).toEqual(['I feel tired']);
        preparer.note('Yes', 1000, false);
        await pass(5000);
        expect(asked).toHaveLength(1);
    });

    it('keeps a reply through a breath that added no words, and drops it for new ones', async () => {
        const { asked, replies, preparer } = setup();
        preparer.note('I feel tired', 2000, true);
        await pass(0);
        preparer.resumed();
        preparer.note('I feel tired', 2500, true);
        await pass(3000);
        expect(asked).toHaveLength(1);
        expect(replies[0]!.usable).toBe(true);

        preparer.note('I feel tired and sad', 2000, true);
        expect(replies[0]!.usable).toBe(false);
        await pass(0);
        expect(asked).toEqual(['I feel tired', 'I feel tired and sad']);
        expect(preparer.release()).toBe(replies[1]);
        expect(preparer.takeDropped()).toBe(1);
        expect(preparer.takeDropped()).toBe(0);
    });

    it('drops what is left for a turn that took no reply', async () => {
        const { replies, preparer } = setup();
        preparer.note('mute', 100, true);
        await pass(0);
        preparer.drop();
        expect(replies[0]!.usable).toBe(false);
        expect(preparer.release()).toBeNull();
    });
});

describe('the request a reply is prepared on', () => {
    it('is the one the turn sends, notes waiting for it included, and leaves the log alone', () => {
        const session = new SessionManager({});
        session.startSession('');
        session.addUserMessage('Hello');
        session.addAssistantMessage('Hi. What is here?');
        session.queueSystemNote('Ten minutes have passed.', 'trouble');
        const before = JSON.stringify(session.state!.exchanges);
        const early = session.contextWithUserMessage('A heaviness');
        expect(JSON.stringify(session.state!.exchanges)).toBe(before);
        session.addUserMessage('A heaviness');
        expect(early).toEqual(session.getContextMessages());
        expect(early.at(-1)!.content).toContain('Ten minutes');
    });
});

describe('who has Quicker responses', () => {
    const off = { sttSpeculation: true, quickReplies: false };
    const on = { sttSpeculation: true, quickReplies: true };
    const local = { provider: 'claude_proxy', voice: 'server:Samantha', stt: 'whisper' } as const;

    it('a session that pays for nothing by use, always', () => {
        expect(quickRepliesFree(local)).toBe(true);
        expect(quickRepliesOn(off, local)).toBe(true);
        expect(quickRepliesOn(off, { ...local, provider: 'ollama', voice: null })).toBe(true);
    });

    it('any other only once switched on', () => {
        for (const paid of [
            { ...local, provider: 'aloud' },
            { ...local, provider: 'anthropic' },
            { ...local, voice: 'aloud:Harper' },
            { ...local, stt: 'aloud-parakeet' as const },
        ]) {
            expect(quickRepliesOn(off, paid)).toBe(false);
            expect(quickRepliesOn(on, paid)).toBe(true);
        }
    });

    it('nobody whose recognizer is told to make no passes during a pause', () => {
        expect(quickRepliesOn({ ...on, sttSpeculation: false }, local)).toBe(false);
        expect(quickRepliesOn({ ...on, sttSpeculation: false }, { ...local, stt: 'web-speech' })).toBe(true);
    });
});
