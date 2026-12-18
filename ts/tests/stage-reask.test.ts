/**
 * A staged mode that asks again on a move (ModeSpec.reaskOnStageChange): the
 * reply that opens with [NEXT] or [BACK] is never heard or kept, the new
 * stage's note goes in behind the meditator's words, and the reply asked for
 * with it is the turn's. Here: the hush that keeps the first reply from the
 * voice (stage-hush.ts), the order the session view does it in (read off the
 * source, as session-cut-order.test.ts does), the soak mirror, and the eval
 * log builder. The cache-prefix invariant for it is in cache-prefix.test.ts.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { messagesFor } from '../evals/prompt.js';
import type { Fixture } from '../evals/fixtures.js';
import { runChecks } from '../soak/checks.js';
import { runSoakSession } from '../soak/orchestrator.js';
import type { SimAction, SimUser, SimView } from '../soak/sim-user.js';
import type { Scenario } from '../soak/types.js';
import {
    OUTCOME_CHAIN_MODE,
    PromptBuilder,
    STEPPING_OUT_NOTE,
    StagedModeController,
    type ModeSpec,
} from '../src/facilitation/index.js';
import type { CompletionOptions, CompletionResult, LLMProvider, Message, StreamChunk } from '../src/llm/index.js';
import type { TtsEngine, TtsOptions, TtsVoice } from '../src/platform/index.js';
import { stageMoveHush } from '../ui/src/stage-hush.js';
import { streamCompletionWithChunkedTts } from '../ui/src/streaming-tts.js';

const REASK: ModeSpec = {
    id: 'test_reask',
    label: 'Test',
    basePrompt: 'base',
    reaskOnStageChange: true,
    phases: [
        { id: 'one', label: 'first', summary: 'the first step', prompt: 'Guidance one.' },
        { id: 'two', label: 'second', summary: 'the middle step', prompt: 'Guidance two.' },
        { id: 'three', label: 'third', summary: 'the last step', prompt: 'Guidance three.' },
    ],
};

class Streaming implements LLMProvider {
    readonly model = 'fake';
    constructor(private readonly chunks: readonly string[]) {}
    async complete(): Promise<CompletionResult> {
        return { text: this.chunks.join(''), finishReason: 'stop', tokensUsed: 9, inputTokens: 6, outputTokens: 3 };
    }
    async *completeStream(_m: Message[], _o: CompletionOptions = {}): AsyncIterable<StreamChunk> {
        for (const c of this.chunks) yield { text: c, done: false };
        yield { text: '', done: true, finishReason: 'stop', tokensUsed: 9, inputTokens: 6, outputTokens: 3 };
    }
}

/** Records what was said and what was synthesized ahead of being said. */
class Voice implements TtsEngine {
    spoken: string[] = [];
    prefetched: string[] = [];
    constructor(readonly reportsMarks = false) {}
    async speak(text: string, opts?: TtsOptions): Promise<void> {
        this.spoken.push(text);
        opts?.onStart?.();
    }
    prefetch(text: string): void {
        this.prefetched.push(text);
    }
    async cancel(): Promise<void> {}
    async listVoices(): Promise<TtsVoice[]> {
        return [];
    }
}

async function streamed(
    chunks: string[],
    opts: { phase?: string; wholeReply?: boolean; streams?: boolean; turnHush?: AbortController } = {}
) {
    const stager = new StagedModeController(REASK, opts.phase);
    const turnHush = opts.turnHush ?? new AbortController();
    const hush = stageMoveHush(stager, turnHush.signal);
    const voice = new Voice(opts.wholeReply === true);
    const streaming = new Streaming(chunks);
    const provider: LLMProvider = opts.streams === false ? { model: 'fake', complete: () => streaming.complete() } : streaming;
    const result = await streamCompletionWithChunkedTts(provider, voice, [], {
        ttsSignal: hush.signal,
        onTextDelta: hush.watch,
        ...(opts.wholeReply && { wholeReply: true }),
    });
    await result.ttsDone;
    return { voice, result, hushed: hush.signal.aborted, stager };
}

describe('stageMoveHush', () => {
    const moving = ['[NE', 'XT] Let it have that, ', 'completely, just as it is. ', 'And what does it want now?'];

    it('keeps a reply that opens with a move from the voice: nothing said or synthesized, all of it generated', async () => {
        const { voice, result, hushed, stager } = await streamed(moving);
        expect(hushed).toBe(true);
        expect(voice.spoken).toEqual([]);
        expect(voice.prefetched).toEqual([]);
        expect(result.text).toBe(moving.join(''));
        expect(result.usage.tokensOut).toBe(3);
        expect(result.heard().text).toBe('');
        // The hush moves nothing: the turn applies the move.
        expect(stager.phase.id).toBe('one');
    });

    it('does the same on a voice given the whole reply, and with no stream at all', async () => {
        for (const opts of [{ wholeReply: true }, { streams: false }]) {
            const { voice, hushed } = await streamed(moving, opts);
            expect(hushed).toBe(true);
            expect(voice.spoken).toEqual([]);
            expect(voice.prefetched).toEqual([]);
        }
    });

    it('lets a reply with no move be heard, and one whose move the arc clamps', async () => {
        const plain = await streamed(['Let it have that, completely. ', 'What does it want now?']);
        expect(plain.hushed).toBe(false);
        expect(plain.voice.spoken.join(' ')).toContain('What does it want now?');
        const clamped = await streamed(['[BACK] Let it have that, completely. ', 'What does it want now?']);
        expect(clamped.hushed).toBe(false);
        expect(clamped.voice.spoken.join(' ')).toContain('Let it have that');
    });

    it('falls with the turn hush, as a barge-in hushes any reply', () => {
        const turn = new AbortController();
        const hush = stageMoveHush(new StagedModeController(REASK), turn.signal);
        expect(hush.signal.aborted).toBe(false);
        turn.abort();
        expect(hush.signal.aborted).toBe(true);
        const already = new AbortController();
        already.abort();
        expect(stageMoveHush(new StagedModeController(REASK), already.signal).signal.aborted).toBe(true);
    });
});

/** respondTo in views/session.ts, comments out. Mounting the view takes a
 *  harness these tests don't have, so the order is pinned on the source. */
describe('the view asks again on a move', () => {
    const UI_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'src');
    const withoutComments = (code: string): string =>
        code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const source = withoutComments(readFileSync(join(UI_SRC, 'views', 'session.ts'), 'utf8'));
    const start = source.indexOf('async function respondTo(');
    const turn = source.slice(start, source.indexOf('async function listenLoop(', start));
    const at = (needle: string, from = 0): number => {
        const i = turn.indexOf(needle, from);
        expect(i, needle).toBeGreaterThan(-1);
        return i;
    };

    it('hushes only the replies asked before a move', () => {
        expect(turn).toMatch(/reaskOnMove && moved === 'none' \? stageMoveHush\(stager, myTtsAbort\.signal\)/);
        expect(turn).toMatch(/ttsSignal: hush\?\.signal \?\? myTtsAbort\.signal/);
        expect(turn).toMatch(/onTextDelta: hush\.watch/);
    });

    it('retries a blank first, then moves, notes behind their words, asks again, and only then reads the reply', () => {
        const firstRetry = at('if (!(await retryIfBlank())) return;');
        const moves = at('if (stager.moves(lead))', firstRetry);
        const note = at("session.appendSystemNote(stager.phaseNote(lead), 'phase');", moves);
        const trouble = at("if (troubled) session.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');", note);
        const again = at('await attemptCompletion(bubble));', trouble);
        const tapped = at("tapCall('stage-reask'", again);
        const secondRetry = at('if (!(await retryIfBlank())) return;', tapped);
        const read = at('const { hold, stage, waitSec, cleanText, reasoning } = parseTurnSignals(rawText);', secondRetry);
        expect(at("tapCall('turn', turnLatencyMs);")).toBeLessThan(read);
        expect(at("tapCall('turn', turnLatencyMs);")).toBeGreaterThan(secondRetry);
        // The move's note goes in now, never queued for after the reply, and
        // says the reply is still owed; a move in a mode without this does not.
        expect(turn.slice(moves, again)).not.toMatch(/queueSystemNote/);
        expect(turn).toMatch(/session\.queueSystemNote\(stager\.phaseNote\(\), 'phase'\);/);
        // The first reply's usage is tallied; it is never an entry.
        expect(turn.slice(moves, again)).toMatch(/session\.recordLlmUsage\(usage\)/);
        expect(turn.slice(moves, again)).not.toMatch(/addAssistantMessage/);
    });

    it('takes one move a turn and names it on the reply', () => {
        expect(turn).toMatch(/if \(moved !== 'none'\) \{\s*tapEvent\('stage', 'ignored'/);
        expect(turn).toMatch(/turnSignalNames\(\{ hold, stage: moved === 'none' \? stage : moved, waitSec \}\)/);
        // A reply that is only a stage token it does not take is no signal-only turn.
        expect(turn).toMatch(/if \(rawText\.trim\(\) && !reasoning && !lastBare\)/);
    });

    it('takes a reply of only a clamped stage token as blank: retried on aloud cloud, tapped apart', () => {
        expect(turn).toMatch(/stager\?\.bareStageToken\(raw, moved !== 'none'\)/);
        expect(turn).toMatch(/!\(!rawText\.trim\(\) \|\| firstReasoning \|\| firstBare\)/);
        expect(turn).toMatch(/if \(firstBare === 'clamped-only'\) tapClampedBlank\(rawText\);/);
        expect(turn).toMatch(/tapEvent\('stage', 'clamped-blank'/);
        expect(turn).toMatch(/\} else if \(lastBare === 'clamped-only'\) \{\s*tapClampedBlank\(rawText\);\s*\} else \{\s*tapEvent\('stage', 'clamped'/);
        // Read before the stage block, while the clamp is still a clamp.
        expect(at('const lastBare = bareStage(rawText);')).toBeLessThan(at("if (stager && !ephemeral && stage !== 'none')"));
    });
});

class Script implements SimUser {
    constructor(private readonly lines: string[]) {}
    async nextAction(_v: SimView): Promise<SimAction> {
        const text = this.lines.shift();
        return text === undefined
            ? { waitSec: 30, text: null, end: true, raw: '' }
            : { waitSec: 20, text, end: false, raw: '' };
    }
}

/** A facilitator replying from a script, keeping every request it was sent. */
function scripted(model: string, replies: string[]): { provider: LLMProvider; sent: Message[][] } {
    const sent: Message[][] = [];
    return {
        sent,
        provider: {
            model,
            async complete(messages: Message[]): Promise<CompletionResult> {
                sent.push(messages.map((m) => ({ ...m })));
                return { text: replies.shift() ?? 'Mm.', finishReason: 'stop', tokensUsed: 2, inputTokens: 1, outputTokens: 1 };
            },
        },
    };
}

const utility = (troubledBy: RegExp): LLMProvider => ({
    model: 'utility-stub',
    async complete(messages: Message[]): Promise<CompletionResult> {
        const text = messages[messages.length - 1]?.content ?? '';
        return { text: troubledBy.test(text) ? 'YES' : 'NO', finishReason: 'stop', tokensUsed: null };
    },
});

const scenario: Scenario = {
    id: 'stage-reask',
    title: 'asking again on a move',
    persona: { id: 'p', description: 'test' },
    modeId: 'outcome_chain',
    fakeMinutes: 30,
};

describe('the soak mirror asks again on a move', () => {
    it('drops the reply that moved, notes behind the words, and keeps the one asked again', async () => {
        const { provider, sent } = scripted('claude-sonnet-5-5', [
            'Take a moment to settle.',
            '[NEXT]',
            'Ask it what it wants for you when it does this.',
            'Let it have that, completely. What does it want through having it?',
            '[NEXT] Let it be here, peace. Would you like some quiet?',
            '[BACK] [HOLD] Take all the time you need.',
        ]);
        const result = await runSoakSession({
            scenario,
            facilitator: provider,
            utility: utility(/^$/),
            simUser: new Script(['I snap at my partner, it is in my chest.', 'To be heard.', 'Peace. Nothing more.']),
        });
        expect(result.error).toBeUndefined();

        // Spoken: the opener and one reply per meditator turn, never a reply that moved.
        const said = result.transcript.filter((t) => t.role === 'assistant').map((t) => t.text);
        expect(said).toEqual([
            'Take a moment to settle.',
            'Ask it what it wants for you when it does this.',
            'Let it have that, completely. What does it want through having it?',
            'Take all the time you need.',
        ]);
        const replies = result.transcript.filter((t) => t.kind === 'reply');
        expect(replies.map((t) => t.movedBy)).toEqual(['[NEXT]', undefined, '[NEXT] Let it be here, peace. Would you like some quiet?']);

        // Two requests on a turn that moved, the second ending in their words and the new note.
        expect(result.calls.filter((c) => c.kind === 'turn')).toHaveLength(3);
        expect(result.calls.filter((c) => c.kind === 'stage-reask')).toHaveLength(2);
        const askedAgain = sent[2]!;
        expect(askedAgain.slice(-2).map((m) => m.role)).toEqual(['user', 'system']);
        expect(askedAgain.at(-2)!.content).toBe('I snap at my partner, it is in my chest.');
        expect(askedAgain.at(-1)!.content).toContain('stage 2 of 5');
        expect(askedAgain.at(-1)!.content).toContain('You sent [NEXT], and the app has just moved to this stage.');
        expect(sent[1]!.filter((m) => m.role === 'system').every((m) => !m.content.includes('You sent'))).toBe(true);
        expect(sent[2]!.slice(0, sent[1]!.length)).toEqual(sent[1]);

        // The second move's reply carried [BACK]: not taken, one move a turn.
        expect(result.events.filter((e) => e.kind === 'stage').map((e) => [e.detail, e.data?.phase])).toEqual([
            ['advance', 'wanting'],
            ['advance', 'resting'],
            ['ignored', 'resting'],
        ]);
        expect(result.finalState.phase).toBe('resting');
        // Its [HOLD] is the reply asked again's own, and it bids.
        expect(result.finalState.awaitingHoldConfirm).toBe(true);
    });

    it('puts the trouble note behind the stage note again on a frightened turn', async () => {
        const { provider, sent } = scripted('kimi-k2', ['Take a moment to settle.', '[BACK]', 'I am here with you. Can you feel your feet on the floor?']);
        const result = await runSoakSession({
            scenario: { ...scenario, phase: 'wanting' },
            facilitator: provider,
            utility: utility(/scared/),
            simUser: new Script(['It wants me to disappear and I am scared.']),
        });
        expect(result.error).toBeUndefined();
        const askedAgain = sent[2]!;
        const tail = askedAgain.slice(-4);
        expect(tail[0]).toEqual({ role: 'user', content: 'It wants me to disappear and I am scared.' });
        expect(tail.slice(1).map((m) => m.content.startsWith('Stage note') ? 'stage' : m.content === STEPPING_OUT_NOTE ? 'trouble' : m.content)).toEqual([
            'trouble',
            'stage',
            'trouble',
        ]);
        expect(result.finalState.phase).toBe('choosing');
    });

    it('takes a move on the reply that moved only when it changes the stage: a clamped one stands', async () => {
        const { provider, sent } = scripted('claude-sonnet-5-5', ['Take a moment to settle.', '[BACK] What would you like to work with?']);
        const result = await runSoakSession({
            scenario,
            facilitator: provider,
            utility: utility(/^$/),
            simUser: new Script(['I am not sure yet.']),
        });
        expect(sent).toHaveLength(2);
        expect(result.transcript.filter((t) => t.kind === 'reply').map((t) => t.text)).toEqual(['What would you like to work with?']);
        expect(result.events.filter((e) => e.kind === 'stage').map((e) => e.detail)).toEqual(['clamped']);
    });

    describe('a reply of only a stage token the arc clamps is blank', () => {
        const run = async (modeId: Scenario['modeId'], phase: string, reply: string) => {
            const { provider, sent } = scripted('claude-sonnet-5-5', ['Take a moment to settle.', reply]);
            const result = await runSoakSession({
                scenario: { ...scenario, modeId, phase },
                facilitator: provider,
                utility: utility(/^$/),
                simUser: new Script(['It is quiet now.']),
            });
            expect(result.error).toBeUndefined();
            return {
                sent,
                result,
                stage: result.events.filter((e) => e.kind === 'stage').map((e) => e.detail),
                empty: result.events.find((e) => e.kind === 'error' && e.detail === 'empty-reply')?.data,
                signalOnly: result.events.some((e) => e.detail === 'signal-only-reply'),
            };
        };

        it('[NEXT] on the last stage and [BACK] on the first', async () => {
            for (const [phase, token] of [['closing', '[NEXT]'], ['choosing', '[BACK]'], ['closing', '**[NEXT]**']] as const) {
                const r = await run('outcome_chain', phase, token);
                expect(r.sent, token).toHaveLength(2);
                expect(r.stage, token).toEqual(['clamped-blank']);
                expect(r.empty, token).toMatchObject({ clampedOnly: true });
                expect(r.signalOnly, token).toBe(false);
                expect(r.result.finalState.phase).toBe(phase);
                const ids = runChecks(r.result).map((f) => f.id);
                expect(ids, token).toContain('clamped-only-reply');
                expect(ids, token).not.toContain('signal-only-reply');
                expect(ids, token).not.toContain('stage-clamped');
            }
        });

        it('stands with words, [HOLD] or [WAIT] beside it', async () => {
            const words = await run('outcome_chain', 'closing', '[NEXT] Take your time coming back.');
            expect(words.stage).toEqual(['clamped']);
            expect(words.result.transcript.filter((t) => t.kind === 'reply').map((t) => t.text)).toEqual(['Take your time coming back.']);
            for (const reply of ['[NEXT] [HOLD]', '[BACK] [WAIT:3m]']) {
                const r = await run('outcome_chain', reply.startsWith('[NEXT]') ? 'closing' : 'choosing', reply);
                expect(r.stage, reply).toEqual(['clamped']);
                expect(r.empty, reply).toBeUndefined();
                expect(r.signalOnly, reply).toBe(true);
            }
        });

        it('stays a choice to say nothing in a mode that does not ask again', async () => {
            const r = await run('felt_sense', 'receiving', '[NEXT]');
            expect(r.stage).toEqual(['clamped']);
            expect(r.empty).toBeUndefined();
            expect(r.signalOnly).toBe(true);
        });
    });

    it('reads a reply asked again that is only a stage token as blank, not as a choice to stay quiet', async () => {
        const { provider } = scripted('claude-sonnet-5-5', ['Take a moment to settle.', '[NEXT]', '[NEXT]']);
        const result = await runSoakSession({
            scenario,
            facilitator: provider,
            utility: utility(/^$/),
            simUser: new Script(['My jaw clenches when I am criticized. I welcome it.']),
        });
        expect(result.events.find((e) => e.kind === 'error' && e.detail === 'empty-reply')?.data).toMatchObject({ stageOnly: true });
        expect(result.events.some((e) => e.detail === 'signal-only-reply')).toBe(false);
        expect(result.finalState.phase).toBe('wanting');
    });
});

describe("an eval fixture's log in a mode that asks again on a move", () => {
    const history: Fixture['history'] = [
        { role: 'assistant', content: 'Take a moment to settle.' },
        { role: 'user', content: 'I snap at my partner.' },
        { role: 'assistant', content: '[NEXT] Ask it what it wants for you.' },
        { role: 'user', content: 'To be heard.' },
    ];
    const fixture = (mode: Fixture['mode']): Fixture => ({
        id: 't',
        mode,
        history,
        dims: [],
        expect: {},
        description: '',
    });
    const shape = (messages: Message[]): string[] =>
        messages.map((m) => (m.role === 'system' ? `note:${/stage (\d)/.exec(m.content)?.[1]}` : `${m.role}:${m.content.slice(0, 12)}`));

    it('puts the new note in front of the reply that stands for the one asked again, saying the move was made', () => {
        const notes = messagesFor(fixture('outcome_chain')).filter((m) => m.role === 'system');
        expect(notes.map((m) => m.content.includes('You sent [NEXT], and the app has just moved'))).toEqual([false, true]);
        expect(messagesFor(fixture('felt_sense')).some((m) => m.content.includes('You sent'))).toBe(false);
    });

    it('puts the new note in front of the reply that stands for the one asked again', () => {
        expect(shape(messagesFor(fixture('outcome_chain')))).toEqual([
            `user:${new PromptBuilder({ mode: OUTCOME_CHAIN_MODE, random: () => 0 }).buildOpenerPrompt().slice(0, 12)}`,
            'note:1',
            'assistant:Take a momen',
            'user:I snap at my',
            'note:2',
            'assistant:Ask it what ',
            'user:To be heard.',
        ]);
    });

    it('keeps felt sense the way it was: the note after the next meditator turn', () => {
        expect(shape(messagesFor(fixture('felt_sense'))).slice(3)).toEqual([
            'user:I snap at my',
            'assistant:Ask it what ',
            'user:To be heard.',
            'note:2',
        ]);
    });
});
