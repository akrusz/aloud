/**
 * The prompt-cache invariant (meditation-pal-8qai): every request a sit makes
 * begins byte-for-byte with the one before it, so each turn reads the prefix
 * from cache instead of re-billing it. A feature that edits the system prompt
 * mid-sit, drops a one-shot message it sent, or rewrites an earlier entry
 * fails here instead of on the invoice.
 *
 * Drives the soak orchestrator (the live wiring, on a fake clock) against a
 * real AnthropicProvider whose fetch records each request body.
 */

import { describe, expect, it } from 'vitest';

import { AnthropicProvider, supportsMidConversationSystem } from '../src/llm/anthropic.js';
import type { CompletionResult, LLMProvider, Message } from '../src/llm/index.js';
import { systemNoteAsUserText } from '../src/llm/base.js';
import { runSoakSession } from '../soak/orchestrator.js';
import type { SimAction, SimUser, SimView } from '../soak/sim-user.js';
import type { Scenario } from '../soak/types.js';
import {
    COMMAND_ANSWER_AGAIN,
    COMMAND_ANSWER_NOTE,
    FELT_SENSE_MODE,
    LateTroubleNote,
    PromptBuilder,
    STEPPING_OUT_LATE_NOTE,
    STEPPING_OUT_NOTE,
    SessionManager,
    StagedModeController,
    type Exchange,
    appControlsChangeNote,
    buildCheckinReplyEvent,
    buildClosingWordEvent,
    isSyntheticEventTurn,
    parseTurnSignals,
    runCheckinReply,
    spokenExchanges,
    troubleNoteAfterTheirWords,
    troubleNoteUnanswered,
    turnSignalNames,
} from '../src/facilitation/index.js';
import { createFakeClock } from '../src/clock.js';
import { CREDITS_LOW_LINES } from '../ui/src/low-balance.js';

interface WireMessage {
    role: string;
    content: string | Array<{ type: string; text: string; cache_control?: unknown }>;
}

interface WireBody {
    system?: Array<{ type: string; text: string }>;
    messages: WireMessage[];
}

/** A message as the cache sees its content: cache_control markers move turn
 *  to turn by design, and a one-block array is the same text as a string. */
function plain(m: WireMessage): { role: string; text: string } {
    return {
        role: m.role,
        text: typeof m.content === 'string' ? m.content : m.content.map((b) => b.text).join(''),
    };
}

function startsWith<T>(whole: readonly T[], prefix: readonly T[]): boolean {
    if (prefix.length > whole.length) return false;
    return prefix.every((p, i) => JSON.stringify(p) === JSON.stringify(whole[i]));
}

function lastSpokenText(body: WireBody): string {
    for (let i = body.messages.length - 1; i >= 0; i--) {
        const m = plain(body.messages[i]!);
        if (m.role === 'user' && !m.text.startsWith('<system-reminder>')) return m.text;
    }
    return '';
}

/** A facilitator on the real Anthropic request builder, replying from a
 *  script: event turns get their own replies, everything else takes the next
 *  scripted turn. */
function recordingFacilitator(model: string, script: {
    turns: string[];
    checkins: string[];
}): { provider: LLMProvider; bodies: WireBody[] } {
    const bodies: WireBody[] = [];
    const turns = [...script.turns];
    const checkins = [...script.checkins];
    const fetchImpl = async (_url: unknown, init?: RequestInit): Promise<Response> => {
        const body = JSON.parse(init!.body as string) as WireBody;
        bodies.push(body);
        const last = lastSpokenText(body);
        const text = last.startsWith('[Check-in:')
            ? (checkins.shift() ?? '[PASS]')
            : last.startsWith('[Timer:')
              ? 'Our time is nearly done.'
              : (turns.shift() ?? 'Mm. Stay with that.');
        return new Response(
            JSON.stringify({
                content: [{ type: 'text', text }],
                stop_reason: 'end_turn',
                usage: { input_tokens: 1, output_tokens: 1 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
        );
    };
    const provider = new AnthropicProvider({ apiKey: 'k', model, fetchImpl: fetchImpl as typeof fetch });
    return { provider, bodies };
}

const utilityStub: LLMProvider = {
    model: 'utility-stub',
    async complete(messages: Message[]): Promise<CompletionResult> {
        const text = messages[messages.length - 1]?.content ?? '';
        return {
            text: /\b(yes|yeah|ready|continue|back)\b/i.test(text) ? 'YES' : 'NO',
            finishReason: 'stop',
            tokensUsed: null,
        };
    },
};

class ScriptedSimUser implements SimUser {
    private readonly actions: SimAction[];
    constructor(actions: Array<Partial<SimAction> & { waitSec: number }>) {
        this.actions = actions.map((a) => ({ text: null, end: false, raw: '', ...a }));
    }
    async nextAction(_view: SimView): Promise<SimAction> {
        return this.actions.shift() ?? { waitSec: 600, text: null, end: true, raw: '' };
    }
}

const scenario: Scenario = {
    id: 'cache-prefix',
    title: 'cache prefix invariant',
    persona: { id: 'p', description: 'test' },
    modeId: 'felt_sense',
    timerMin: 20,
    fakeMinutes: 30,
};

async function runSit(model: string): Promise<WireBody[]> {
    const { provider, bodies } = recordingFacilitator(model, {
        turns: [
            'Welcome. Let yourself arrive.',
            '[NEXT] Now sense the whole of it in the body.',
            'Mm. Take your time with that.',
            '[NEXT] Is there a word that fits?',
            '[BACK] Let us go back to sensing it as a whole.',
            '[NEXT] See if a word comes now.',
        ],
        // The first check-in passes (never logged), the second speaks.
        checkins: ['[PASS]', 'I am still here with you.'],
    });
    const sim = new ScriptedSimUser([
        { waitSec: 20, text: 'I feel a bit scattered' },
        { waitSec: 30, text: 'there is something heavy in my chest' },
        { waitSec: 30, text: 'it is sort of grey' },
        // A long quiet: check-ins fire (one pass, one spoken).
        { waitSec: 400, text: 'hmm, heavy, maybe stuck' },
        { waitSec: 20, text: 'no that is not quite it' },
        { waitSec: 30, text: 'stuck, yes' },
        { waitSec: 30, end: true },
    ]);
    const result = await runSoakSession({ scenario, facilitator: provider, utility: utilityStub, simUser: sim });
    expect(result.error).toBeUndefined();
    return bodies;
}

describe.each(['claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001'])('prompt-cache prefix invariant (%s)', (model) => {
    it('every request extends the one before it, with one frozen system prompt', async () => {
        const bodies = await runSit(model);
        expect(bodies.length).toBeGreaterThan(6);

        const system = JSON.stringify(bodies[0]!.system);
        for (const b of bodies) expect(JSON.stringify(b.system)).toBe(system);

        for (let i = 1; i < bodies.length; i++) {
            const prev = bodies[i - 1]!.messages.map(plain);
            const next = bodies[i]!.messages.map(plain);
            if (startsWith(next, prev)) continue;
            // The one allowed break: the previous request was a check-in or
            // timer event whose reply was never spoken ([PASS]), so the event
            // was never logged. Everything before it must still hold.
            const prevLast = prev[prev.length - 1]!;
            expect(isSyntheticEventTurn(prevLast.text), `request ${i} broke the prefix`).toBe(true);
            expect(startsWith(next, prev.slice(0, -1)), `request ${i} broke the prefix`).toBe(true);
        }
    });

    it('marks one 5m breakpoint per request, on its last cacheable message', async () => {
        const bodies = await runSit(model);
        for (const [i, b] of bodies.entries()) {
            const marks = b.messages.flatMap((m, at) =>
                Array.isArray(m.content)
                    ? m.content.filter((block) => block.cache_control).map((block) => ({ at, mark: block.cache_control }))
                    : []
            );
            let tail = b.messages.length - 1;
            while (b.messages[tail]!.role === 'system') tail--;
            // One entry per request, at its tail, which the keep-alive re-reads
            // and the next request extends. No second (1h) mark behind it.
            expect(marks, `request ${i}`).toEqual([{ at: tail, mark: { type: 'ephemeral' } }]);
        }
    });

    it('carries phase moves as notes in the log, never on a cache breakpoint', async () => {
        const bodies = await runSit(model);
        const last = bodies[bodies.length - 1]!;
        const notes = last.messages.map(plain).filter((m) => m.text.includes('Stage note'));
        // The opening phase plus the four moves.
        expect(notes.length).toBe(5);
        const expectedRole = supportsMidConversationSystem(model) ? 'system' : 'user';
        // The last note may still be waiting on its reply; the ones before it
        // sit between a user turn and an assistant turn.
        for (const n of notes.slice(0, -1)) expect(n.role).toBe(expectedRole);
        for (const b of bodies) {
            for (const m of b.messages) {
                if (m.role !== 'system') continue;
                expect(typeof m.content).toBe('string');
            }
        }
        // The first request is the opener: its instruction, then the phase.
        const first = bodies[0]!.messages.map(plain);
        expect(first[0]!.role).toBe('user');
        expect(first[1]!.text).toContain('stage 1 of');
    });
});

/**
 * A mode that asks again on a move (ModeSpec.reaskOnStageChange): the reply
 * that moved is never logged, so the request asked again is the one that drew
 * it plus the new stage's note, and the reply to it follows the note. Driven
 * through the soak orchestrator, which mirrors the view's turn.
 */
describe.each(['claude-sonnet-5-5', 'claude-haiku-4-5-20251001'])('asking again on a stage move (%s)', (model) => {
    async function runUnderneath(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: [
                'Take a moment to settle.',
                '[NEXT]',
                'Ask it what it wants for you when it does this.',
                'Let it have that, completely. What does it want through having it?',
                '[NEXT] Let it be here. Would you like some quiet?',
                'Let it be here, in your body. Would you like some quiet to rest in it?',
                'Mm. Stay with that.',
                '[BACK]',
                '[NEXT] And what does it want through having peace?',
            ],
            checkins: ['[PASS]', 'I am still here with you.'],
        });
        const sim = new ScriptedSimUser([
            { waitSec: 20, text: 'I snap at my partner. It is a heat in my chest. I can welcome it.' },
            { waitSec: 30, text: 'To be heard.' },
            { waitSec: 30, text: 'Peace. Nothing more.' },
            // A long quiet: check-ins fire (one pass, one spoken).
            { waitSec: 400, text: 'no, I want to rest a while' },
            { waitSec: 20, text: 'actually it still wants something' },
            { waitSec: 30, end: true },
        ]);
        const result = await runSoakSession({
            scenario: { ...scenario, id: 'cache-prefix-underneath', modeId: 'outcome_chain' },
            facilitator: provider,
            utility: utilityStub,
            simUser: sim,
        });
        expect(result.error).toBeUndefined();
        return bodies;
    }

    it('every request extends the one before it, with one frozen system prompt', async () => {
        const bodies = await runUnderneath();
        const system = JSON.stringify(bodies[0]!.system);
        for (const b of bodies) expect(JSON.stringify(b.system)).toBe(system);
        for (let i = 1; i < bodies.length; i++) {
            const prev = bodies[i - 1]!.messages.map(plain);
            const next = bodies[i]!.messages.map(plain);
            if (startsWith(next, prev)) continue;
            const prevLast = prev[prev.length - 1]!;
            expect(isSyntheticEventTurn(prevLast.text), `request ${i} broke the prefix`).toBe(true);
            expect(startsWith(next, prev.slice(0, -1)), `request ${i} broke the prefix`).toBe(true);
        }
    });

    it('asks again with only the stage note added, and logs no reply that moved', async () => {
        const bodies = await runUnderneath();
        const all = bodies.map((b) => b.messages.map(plain));
        const asked = all.filter((m, i) => i > 0 && all[i - 1]!.length + 1 === m.length && m.at(-1)!.text.includes('Stage note'));
        // The two moves that went through, and the [BACK]: three asked again.
        expect(asked).toHaveLength(3);
        const last = all.at(-1)!;
        for (const moved of ['Let it be here. Would you like some quiet?', 'And what does it want through having peace?']) {
            expect(last.some((m) => m.text.includes(moved)), moved).toBe(false);
        }
        // Every stage note after the first sits right behind the meditator's
        // words, and a reply follows it (the last request is still asking
        // for its own).
        const notes = last.map((m, i) => ({ m, i })).filter(({ m }) => m.text.includes('Stage note'));
        expect(notes).toHaveLength(4);
        // The note a move enters says so, with the token that moved; the one
        // the session started on does not.
        expect(notes.map(({ m }) => /You sent (\[NEXT\]|\[BACK\]), and the app has just moved/.exec(m.text)?.[1] ?? null)).toEqual([
            null,
            '[NEXT]',
            '[NEXT]',
            '[BACK]',
        ]);
        for (const { i } of notes.slice(1)) {
            expect(last[i - 1]!.role, `note at ${i}`).toBe('user');
            expect(last[i - 1]!.text).not.toContain('Stage note');
            if (i < last.length - 1) expect(last[i + 1]!.role, `note at ${i}`).toBe('assistant');
        }
        expect(notes.at(-1)!.i).toBe(last.length - 1);
    });
});

/**
 * A spoken command's answer is logged with a note behind it saying it was the
 * app's, in full the first time and short after (SessionManager.addCommandAnswer). The soak harness has no spoken
 * commands, so this drives the session log as views/session.ts does: a turn
 * sends the log, a check-in sends the log plus its event and logs the event
 * only once it speaks.
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])("a command's answer and its note (%s)", (model) => {
    async function runCommands(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, { turns: [], checkins: ['Still here with you.'] });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<void> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(text);
        };
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage('My shoulders are tight.');
        await turn();
        session.addUserMessage('Could you leave a longer gap before you answer?');
        session.addCommandAnswer("Okay, I'll wait a bit longer.", COMMAND_ANSWER_NOTE, COMMAND_ANSWER_AGAIN);
        // A check-in right after the command reads the note too.
        const event = '[Check-in: quiet for 3m]';
        const checkin = await provider.complete([...session.getContextMessages(), { role: 'user', content: event }], {
            system,
        });
        session.addControlMessage('user', event, 'event');
        session.addAssistantMessage(checkin.text);
        session.addUserMessage('Thanks. The tightness is easing.');
        await turn();
        // A natively placed note next to the command's, where the model takes one.
        session.queueSystemNote(appControlsChangeNote('voice'), 'setting');
        session.addUserMessage('Put a timer on, would you?');
        session.addCommandAnswer("I didn't catch how long.", COMMAND_ANSWER_NOTE, COMMAND_ANSWER_AGAIN);
        session.addUserMessage('Never mind. My jaw is loose now.');
        await turn();
        return bodies;
    }

    it('every request extends the one before it', async () => {
        const bodies = await runCommands();
        expect(bodies.length).toBe(5);
        for (let i = 1; i < bodies.length; i++) {
            const prev = bodies[i - 1]!.messages.map(plain);
            const next = bodies[i]!.messages.map(plain);
            expect(startsWith(next, prev), `request ${i} broke the prefix`).toBe(true);
        }
    });

    it('sends the note as user text right behind each line, in full only the first time, on every model', async () => {
        const bodies = await runCommands();
        const last = bodies[bodies.length - 1]!.messages.map(plain);
        for (const [line, note] of [
            ["Okay, I'll wait a bit longer.", COMMAND_ANSWER_NOTE],
            ["I didn't catch how long.", COMMAND_ANSWER_AGAIN],
        ] as const) {
            const at = last.findIndex((m) => m.text === line);
            expect(last[at]?.role).toBe('assistant');
            expect(last[at + 1]).toEqual({ role: 'user', text: systemNoteAsUserText(note) });
        }
        const setting = last.find((m) => m.text.includes('Setting change'));
        expect(setting?.role).toBe(supportsMidConversationSystem(model) ? 'system' : 'user');
    });
});

/**
 * A first session (views/session.ts speakOpener): the introduction is spoken
 * while the opener is asked for, the opener instruction quotes it, and the log
 * keeps it at the head of the facilitator's first message, cut to what was
 * heard like any reply. The soak harness runs no first sessions, so this drives
 * the log as the view does, in felt sense for its phase note. Felt sense's own
 * introduction (session-intros.ts) rides the same way, after the first
 * session's or alone.
 */
describe.each([
    ['claude-opus-5-5', "a first session's", true, null],
    ['claude-haiku-4-5-20251001', "a first session's", true, null],
    ['claude-opus-5-5', "a first session's and felt sense's", true, 'felt_sense'],
    ['claude-haiku-4-5-20251001', "felt sense's own", false, 'felt_sense'],
] as const)('%s: %s introduction', (model, _name, firstSession, kind) => {
    const OPENER = 'When you feel ready, let your attention settle into the middle of your body.';

    /** `heard`: what a barge-in left of the first message, if one came. */
    async function runFirst(heard?: (intro: string) => string): Promise<{ bodies: WireBody[]; log: Exchange[]; intro: string }> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: [OPENER, 'Mm. Stay with that tightness.', 'Let it soften in its own time.'],
            checkins: [],
        });
        const builder = new PromptBuilder({ mode: FELT_SENSE_MODE, random: () => 0 });
        const stager = new StagedModeController(FELT_SENSE_MODE);
        const system = builder.buildSystemPrompt(stager.promptSection());
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession(FELT_SENSE_MODE.id);
        session.queueSystemNote(stager.phaseNote(), 'phase');
        const intro = builder.openingIntro(firstSession, kind);
        session.addControlMessage('user', builder.buildOpenerPrompt('', { intro }), 'opener');
        const { text } = await provider.complete(session.getContextMessages(), { system });
        const full = `${intro} ${text}`;
        session.addAssistantMessage(full);
        if (heard) session.cutUnspokenReply(full, heard(intro));
        for (const said of ['There is a tightness in my chest.', 'It is softening a little.']) {
            session.addUserMessage(said);
            const reply = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(reply.text);
        }
        return { bodies, log: session.state!.exchanges, intro };
    }

    it.each([
        ['heard whole', undefined],
        ['cut in the introduction', (intro: string) => intro.split('. ')[0]! + '.'],
    ] as const)('every request extends the one before it (%s)', async (_, heard) => {
        const { bodies } = await runFirst(heard);
        expect(bodies.length).toBe(3);
        for (let i = 1; i < bodies.length; i++) {
            expect(startsWith(bodies[i]!.messages.map(plain), bodies[i - 1]!.messages.map(plain)), `request ${i}`).toBe(true);
        }
    });

    it('asks for the opener with the introduction quoted, then the phase', async () => {
        const { bodies, intro } = await runFirst();
        const first = bodies[0]!.messages.map(plain);
        expect(first[0]!.role).toBe('user');
        expect(first[0]!.text).toContain(`"${intro}"`);
        expect(first[0]!.text).toContain(FELT_SENSE_MODE.openerPrompt!);
        expect(first[1]!.text).toContain('stage 1 of');
    });

    it('shows one facilitator message first, the introduction and then the opener, as heard', async () => {
        const whole = await runFirst();
        expect(spokenExchanges(whole.log)[0]).toMatchObject({ role: 'assistant', content: `${whole.intro} ${OPENER}` });
        const cut = await runFirst((intro) => intro.split('. ')[0]! + '.');
        const firstSentence = whole.intro.split('. ')[0]! + '.';
        expect(spokenExchanges(cut.log)[0]).toMatchObject({ role: 'assistant', content: firstSentence });
        expect(spokenExchanges(cut.log)[1]).toMatchObject({ role: 'user', content: 'There is a tightness in my chest.' });
    });
});

/**
 * A trouble verdict that came after the reply was out (LateTroubleNote): its
 * note goes in behind that reply once it is spoken, before the meditator's
 * next turn, and the next request still extends the one before. Driven as
 * views/session.ts drives it.
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])('a late stepping-out note (%s)', (model) => {
    async function runLate(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: ['Welcome.', 'Notice what that disappearing is like.', 'I am here. Open your eyes.', 'Good.'],
            checkins: [],
        });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<Exchange> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(text);
            const exchanges = session.state!.exchanges;
            return exchanges[exchanges.length - 1]!;
        };
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        const late = new LateTroubleNote(session, () => {});
        // The yes comes while the reply is still being spoken...
        const reply = await turn();
        late.verdictIn({ verdict: 'yes', retried: false });
        // ...and goes in once it has been.
        late.replySettled(reply);
        session.addUserMessage('It is still happening.');
        await turn();
        session.addUserMessage('Okay, I can see the room.');
        await turn();
        return bodies;
    }

    it('every request extends the one before it', async () => {
        const bodies = await runLate();
        expect(bodies.length).toBe(4);
        for (let i = 1; i < bodies.length; i++) {
            expect(startsWith(bodies[i]!.messages.map(plain), bodies[i - 1]!.messages.map(plain)), `request ${i}`).toBe(true);
        }
    });

    it('sends the note as user text between the reply and the next turn', async () => {
        const last = (await runLate()).at(-1)!.messages.map(plain);
        const at = last.findIndex((m) => m.text === 'Notice what that disappearing is like.');
        expect(last.slice(at, at + 3)).toEqual([
            { role: 'assistant', text: 'Notice what that disappearing is like.' },
            { role: 'user', text: systemNoteAsUserText(STEPPING_OUT_LATE_NOTE) },
            { role: 'user', text: 'It is still happening.' },
        ]);
    });
});

/**
 * The low-balance heads-up (views/session.ts sayCreditsLowAfter) goes in as the
 * facilitator's own message right behind the line it follows, with no event or
 * note of its own, and every request after it still extends the one before.
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])('the low-balance heads-up (%s)', (model) => {
    async function runLow(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: ['Welcome.', 'Stay with the warmth.', 'Good.'],
            checkins: [],
        });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<void> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(text);
        };
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage('My hands feel warm.');
        await turn();
        session.addAssistantMessage(CREDITS_LOW_LINES[0]!);
        session.addUserMessage('Okay.');
        await turn();
        return bodies;
    }

    it('every request extends the one before it', async () => {
        const bodies = await runLow();
        expect(bodies.length).toBe(3);
        for (let i = 1; i < bodies.length; i++) {
            expect(startsWith(bodies[i]!.messages.map(plain), bodies[i - 1]!.messages.map(plain)), `request ${i}`).toBe(true);
        }
    });

    it('sends it as an assistant turn right behind the reply', async () => {
        const last = (await runLow()).at(-1)!.messages.map(plain);
        const at = last.findIndex((m) => m.text === 'Stay with the warmth.');
        expect(last.slice(at, at + 3)).toEqual([
            { role: 'assistant', text: 'Stay with the warmth.' },
            { role: 'assistant', text: CREDITS_LOW_LINES[0] },
            { role: 'user', text: 'Okay.' },
        ]);
    });
});

/**
 * A check-in that falls due while that late note is still the log's last entry
 * asks for an ordinary reply (checkInWithReply in views/session.ts). Its event
 * enters the log with the reply, as a spoken check-in's does, so the request
 * after it extends it.
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])('a check-in after a late note (%s)', (model) => {
    async function runQuietAfterLate(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: ['Welcome.', 'Notice what that disappearing is like.', 'Good.'],
            checkins: ['I want to pause here. Open your eyes and look around the room. Are you okay?'],
        });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<Exchange> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(text);
            const exchanges = session.state!.exchanges;
            return exchanges[exchanges.length - 1]!;
        };
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage("I feel like I'm disappearing and it's scaring me.");
        const late = new LateTroubleNote(session, () => {});
        late.verdictIn({ verdict: 'yes', retried: true });
        late.replySettled(await turn());
        expect(troubleNoteUnanswered(session.state!.exchanges)).toBe(true);
        const event = buildCheckinReplyEvent(300);
        const { reply } = await runCheckinReply(provider, [...session.getContextMessages(), { role: 'user', content: event }], {
            system,
        });
        session.addControlMessage('user', event, 'event');
        session.addAssistantMessage(reply.cleanText);
        session.addUserMessage('Okay, I can see the room.');
        await turn();
        return bodies;
    }

    it('every request extends the one before it', async () => {
        const bodies = await runQuietAfterLate();
        expect(bodies.length).toBe(4);
        for (let i = 1; i < bodies.length; i++) {
            expect(startsWith(bodies[i]!.messages.map(plain), bodies[i - 1]!.messages.map(plain)), `request ${i}`).toBe(true);
        }
    });

    it('asks right behind the note, and logs the reply after the event', async () => {
        const bodies = await runQuietAfterLate();
        const asked = bodies[2]!.messages.map(plain);
        const note = asked.findIndex((m) => m.text === systemNoteAsUserText(STEPPING_OUT_LATE_NOTE));
        expect(note).toBeGreaterThan(0);
        expect(asked.slice(note + 1).map((m) => m.text)).toEqual([buildCheckinReplyEvent(300)]);
        const last = bodies[3]!.messages.map(plain);
        expect(last.slice(note + 1).map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    });
});

/**
 * A frightened turn whose reply came back blank: the note is right behind the
 * meditator's words, and the reply is asked for again with the log as it
 * stands, no event (troubleNoteAfterTheirWords; checkInWithReply in
 * views/session.ts). The request is the turn's own again, well formed, and
 * the one after the reply extends it.
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])('a frightened turn asked again (%s)', (model) => {
    const frightened = "I feel like I'm disappearing and it's scaring me.";
    async function runAgain(): Promise<WireBody[]> {
        const { provider, bodies } = recordingFacilitator(model, {
            turns: ['Welcome.', '', 'I am here. Open your eyes and look around the room.', 'Good.'],
            checkins: [],
        });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        session.addControlMessage('user', 'Open the session.', 'opener');
        session.addAssistantMessage((await provider.complete(session.getContextMessages(), { system })).text);
        session.addUserMessage(frightened);
        session.appendSystemNote(STEPPING_OUT_NOTE, 'trouble');
        expect((await provider.complete(session.getContextMessages(), { system })).text).toBe('');
        expect(troubleNoteAfterTheirWords(session.state!.exchanges)).toBe(true);
        const { reply } = await runCheckinReply(provider, session.getContextMessages(), { system });
        session.addAssistantMessage(reply.cleanText);
        session.addUserMessage('Okay, I can see the room.');
        session.addAssistantMessage((await provider.complete(session.getContextMessages(), { system })).text);
        return bodies;
    }

    it('sends the turn again, ending in their words and the note, and the next request extends it', async () => {
        const bodies = (await runAgain()).map((b) => b.messages.map(plain));
        expect(bodies.length).toBe(4);
        expect(bodies[2]).toEqual(bodies[1]);
        const end = bodies[2]!.slice(-2);
        expect(end[0]).toEqual({ role: 'user', text: frightened });
        expect(end[1]!.text).toContain(STEPPING_OUT_NOTE);
        expect(end[1]!.role).toBe(supportsMidConversationSystem(model) ? 'system' : 'user');
        expect(startsWith(bodies[3]!, bodies[2]!)).toBe(true);
        expect(bodies[3]!.slice(bodies[2]!.length).map((m) => m.role)).toEqual(['assistant', 'user']);
    });
});

/**
 * The closing word (closing-word.ts): asked for as the end question starts,
 * with the log as it will stand after a yes plus the closing event, and
 * nothing logged then. A yes logs the event and the line; a no logs neither,
 * and the next turn's request drops the event, the one break allowed above.
 * Driven as views/session.ts drives it (prefetchClosingWord, endAfterYes).
 */
describe.each(['claude-opus-5-5', 'claude-haiku-4-5-20251001'])('the closing word (%s)', (model) => {
    function sitToTheEndQuestion() {
        const { provider, bodies } = recordingFacilitator(model, { turns: [], checkins: [] });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<void> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            session.addAssistantMessage(text);
        };
        const askEnd = async (): Promise<{ event: string; reply: string; logLength: number }> => {
            session.addUserMessage('I think I will end the session now.');
            session.addCommandAnswer('Would you like to end the session now?', COMMAND_ANSWER_NOTE, COMMAND_ANSWER_AGAIN);
            const event = buildClosingWordEvent();
            const logLength = session.state!.exchanges.length;
            const { text } = await provider.complete([...session.getContextMessages(), { role: 'user', content: event }], {
                system,
            });
            return { event, reply: text, logLength };
        };
        return { bodies, session, turn, askEnd, resend: () => provider.complete(session.getContextMessages(), { system }) };
    }

    it('asks without touching the log, and a yes logs what the request carried', async () => {
        const { bodies, session, turn, askEnd, resend } = sitToTheEndQuestion();
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage('That was good.');
        await turn();
        const { event, reply, logLength } = await askEnd();
        expect(session.state!.exchanges.length).toBe(logLength);
        // The yes.
        session.addControlMessage('user', event, 'event');
        session.addAssistantMessage(reply);
        // The log as it now stands, sent once more (as a resumed session's
        // history would be), extends the closing request.
        await resend();
        const asked = bodies[bodies.length - 2]!.messages.map(plain);
        const after = bodies[bodies.length - 1]!.messages.map(plain);
        expect(isSyntheticEventTurn(asked[asked.length - 1]!.text)).toBe(true);
        expect(after.length).toBeGreaterThan(asked.length);
        expect(startsWith(after, asked)).toBe(true);
    });

    it('a no leaves no trace, and the next turn extends everything before the event', async () => {
        const { bodies, session, turn, askEnd } = sitToTheEndQuestion();
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        await askEnd();
        session.addUserMessage('Not yet.');
        session.addCommandAnswer("Okay, we'll keep going.", COMMAND_ANSWER_NOTE, COMMAND_ANSWER_AGAIN);
        session.addUserMessage('The warmth is back.');
        await turn();
        expect(session.state!.exchanges.some((e) => e.content.startsWith('[Closing:'))).toBe(false);
        for (let i = 1; i < bodies.length; i++) {
            const prev = bodies[i - 1]!.messages.map(plain);
            const next = bodies[i]!.messages.map(plain);
            if (startsWith(next, prev)) continue;
            expect(isSyntheticEventTurn(prev[prev.length - 1]!.text), `request ${i} broke the prefix`).toBe(true);
            expect(startsWith(next, prev.slice(0, -1)), `request ${i} broke the prefix`).toBe(true);
        }
    });
});

/**
 * A reply's turn signals ride on its exchange for whoever reads the session
 * back (Exchange.signals), and never on a request.
 */
describe("a reply's logged signals (claude-opus-5-5)", () => {
    async function sitLogging(withSignals: boolean): Promise<string[]> {
        const { provider, bodies } = recordingFacilitator('claude-opus-5-5', {
            turns: ["[HOLD] I'll be quiet now.", '[NEXT] [WAIT:5m] Sense it as a whole.', 'Mm. Take your time.'],
            checkins: [],
        });
        const session = new SessionManager({ clock: createFakeClock(1_000_000).clock });
        session.startSession();
        const system = 'You are a meditation facilitator.';
        const turn = async (): Promise<void> => {
            const { text } = await provider.complete(session.getContextMessages(), { system });
            const parsed = parseTurnSignals(text);
            session.addAssistantMessage(parsed.cleanText, undefined, undefined, withSignals ? turnSignalNames(parsed) : undefined);
        };
        session.addControlMessage('user', 'Open the session.', 'opener');
        await turn();
        session.addUserMessage('Something heavy in my chest.');
        await turn();
        session.addUserMessage('It is grey.');
        await turn();
        if (withSignals) expect(session.state!.exchanges.filter((e) => e.signals).length).toBe(2);
        return bodies.map((b) => JSON.stringify(b));
    }

    it('sends the same requests as a log without them', async () => {
        expect(await sitLogging(true)).toEqual(await sitLogging(false));
    });
});
