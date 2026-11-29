import { describe, it, expect } from 'vitest';

import {
    SessionManager,
    hasSpokenUserTurn,
    isControlExchange,
    spokenExchanges,
} from '../src/facilitation/session.js';
import { parseTurnSignals, turnSignalNames } from '../src/facilitation/modes.js';
import { createFakeClock } from '../src/clock.js';

function makeManager(opts?: ConstructorParameters<typeof SessionManager>[0]) {
    const fake = createFakeClock(1_000_000);
    const manager = new SessionManager({ clock: fake.clock, ...opts });
    return { manager, fake };
}

describe('SessionManager — lifecycle', () => {
    it('starts a session and is active until ended', () => {
        const { manager } = makeManager();
        const state = manager.startSession();
        expect(state.sessionId).toBeTruthy();
        expect(manager.isActive).toBe(true);

        manager.endSession();
        expect(manager.isActive).toBe(false);
        expect(manager.state?.endTime).not.toBe(null);
    });

    it('default session IDs do not collide within the same second', () => {
        const { manager } = makeManager();
        const first = manager.startSession().sessionId;
        manager.endSession();
        const second = manager.startSession().sessionId;
        // Same fake-clock second; the random suffix keeps them distinct.
        expect(second).not.toBe(first);
        expect(first).toMatch(/^\d{4}-\d{2}-\d{2}-\d{6}-[a-z0-9]{4}$/);
    });

    it('reports duration based on the injected clock', () => {
        const { manager, fake } = makeManager();
        manager.startSession();
        fake.tick(42);
        expect(manager.duration).toBe(42);
    });
});

describe('SessionManager — exchanges', () => {
    it('records user and assistant messages with timestamps', () => {
        const { manager, fake } = makeManager();
        manager.startSession();
        fake.tick(1);
        manager.addUserMessage('hello');
        fake.tick(2);
        manager.addAssistantMessage('welcome');

        const exchanges = manager.state?.exchanges ?? [];
        expect(exchanges).toHaveLength(2);
        expect(exchanges[0]).toMatchObject({ role: 'user', content: 'hello' });
        expect(exchanges[1]).toMatchObject({ role: 'assistant', content: 'welcome' });
        expect(exchanges[1]!.timestamp - exchanges[0]!.timestamp).toBe(2);
    });

    it('throws when adding messages without a session', () => {
        const { manager } = makeManager();
        expect(() => manager.addUserMessage('x')).toThrow();
    });

    it('loads saved exchanges for continuation', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.loadExchanges([
            { role: 'user', content: 'previously...', timestamp: 999 },
            { role: 'assistant', content: '...responded', timestamp: 1000 },
        ]);
        expect(manager.state?.exchanges).toHaveLength(2);
    });
});

describe('SessionManager — context strategies', () => {
    it('returns full history when strategy is "full"', () => {
        const { manager } = makeManager({ contextStrategy: 'full' });
        manager.startSession();
        for (let i = 0; i < 5; i++) {
            manager.addUserMessage(`msg ${i}`);
        }
        expect(manager.getContextMessages()).toHaveLength(5);
    });

    it('truncates to window size when strategy is "rolling"', () => {
        const { manager } = makeManager({
            contextStrategy: 'rolling',
            windowSize: 3,
        });
        manager.startSession();
        for (let i = 0; i < 5; i++) {
            manager.addUserMessage(`msg ${i}`);
        }
        const messages = manager.getContextMessages();
        expect(messages).toHaveLength(3);
        expect(messages.map((m) => m.content)).toEqual(['msg 2', 'msg 3', 'msg 4']);
    });

    it('rolling window trims forward to a user-message boundary', () => {
        const { manager } = makeManager({
            contextStrategy: 'rolling',
            windowSize: 3,
        });
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('a0');
        manager.addUserMessage('u1');
        manager.addAssistantMessage('a1');
        // Naive slice(-3) would be [a0, u1, a1] — opening with an assistant
        // turn, which breaks providers requiring user-first alternation.
        const messages = manager.getContextMessages();
        expect(messages.map((m) => m.content)).toEqual(['u1', 'a1']);
        expect(messages[0]?.role).toBe('user');
    });

    it('rolling window with no user message in range returns the slice as-is', () => {
        const { manager } = makeManager({
            contextStrategy: 'rolling',
            windowSize: 2,
        });
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('a0');
        manager.addAssistantMessage('a1');
        const messages = manager.getContextMessages();
        expect(messages.map((m) => m.content)).toEqual(['a0', 'a1']);
    });

    it('returns role/content shapes only — no internal fields', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('hi', 'You');
        const [msg] = manager.getContextMessages();
        expect(Object.keys(msg ?? {}).sort()).toEqual(['content', 'role']);
    });
});

describe('SessionManager — usage tracking', () => {
    it('records per-exchange tokens and folds them into the tally', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addAssistantMessage('hi there', undefined, {
            tokensIn: 100,
            tokensOut: 20,
            cacheRead: 80,
            cacheCreation: 0,
        });

        const ex = manager.state!.exchanges[0]!;
        expect(ex).toMatchObject({ tokensIn: 100, tokensOut: 20, cacheRead: 80 });
        // cacheCreation was 0 → omitted from the exchange.
        expect('cacheCreation' in ex).toBe(false);

        expect(manager.state?.usage).toMatchObject({
            llmCalls: 1,
            llmTokensIn: 100,
            llmTokensOut: 20,
            llmCacheRead: 80,
            llmCacheCreation: 0,
        });
    });

    it('keeps input and output separate, never summed', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addAssistantMessage('a', undefined, { tokensIn: 500, tokensOut: 30 });
        const u = manager.state!.usage;
        expect(u.llmTokensIn).toBe(500);
        expect(u.llmTokensOut).toBe(30);
    });

    it('does not record usage for static/fallback messages', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addAssistantMessage('static check-in line');
        const ex = manager.state!.exchanges[0]!;
        expect(ex.tokensIn).toBeUndefined();
        expect(ex.tokensOut).toBeUndefined();
        expect(manager.state?.usage.llmCalls).toBe(0);
    });

    it('counts off-transcript LLM calls without adding an exchange', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addAssistantMessage('reply', undefined, { tokensIn: 10, tokensOut: 5 });
        // e.g. a summary completion after the session
        manager.recordLlmUsage({ tokensIn: 200, tokensOut: 8 });

        expect(manager.state?.exchanges).toHaveLength(1);
        expect(manager.state?.usage).toMatchObject({
            llmCalls: 2,
            llmTokensIn: 210,
            llmTokensOut: 13,
        });
    });

    it('accumulates STT seconds and TTS chars', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.recordStt(3.5);
        manager.recordStt(1.25);
        manager.recordTts(42);
        manager.recordTts(8);
        expect(manager.state?.usage.sttSeconds).toBeCloseTo(4.75, 5);
        expect(manager.state?.usage.ttsChars).toBe(50);
    });

    it('ignores zero/empty STT and TTS records', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.recordStt(0);
        manager.recordTts(0);
        expect(manager.state?.usage.sttSeconds).toBe(0);
        expect(manager.state?.usage.ttsChars).toBe(0);
    });

    it('no-ops recording when no session is active', () => {
        const { manager } = makeManager();
        expect(() => {
            manager.recordLlmUsage({ tokensIn: 1, tokensOut: 1 });
            manager.recordStt(1);
            manager.recordTts(1);
        }).not.toThrow();
    });
});

describe('SessionManager — meditation type and mode phase', () => {
    it('records the meditation type at start', () => {
        const { manager } = makeManager();
        const state = manager.startSession('felt_sense');
        expect(state.meditationType).toBe('felt_sense');
    });

    it('omits the field entirely when no type is given', () => {
        const { manager } = makeManager();
        const state = manager.startSession();
        expect('meditationType' in state).toBe(false);
    });

    it('sets and clears the staged-mode phase', () => {
        const { manager } = makeManager();
        manager.startSession('felt_sense');
        manager.setModePhase('sensing');
        expect(manager.state?.modePhase).toBe('sensing');
        manager.setModePhase('asking');
        expect(manager.state?.modePhase).toBe('asking');
        manager.setModePhase(null);
        expect(manager.state && 'modePhase' in manager.state).toBe(false);
    });

    it('setModePhase is a no-op with no session', () => {
        const { manager } = makeManager();
        expect(() => manager.setModePhase('sensing')).not.toThrow();
    });
});

describe('SessionManager — control entries and system notes', () => {
    it('logs control entries for the model and hides them from spoken views', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addControlMessage('user', 'Greet the meditator.', 'opener');
        manager.addAssistantMessage('Welcome.');
        manager.addControlMessage('user', '[Check-in: quiet for 2m]', 'event');
        manager.addAssistantMessage('Still here.');
        const exchanges = manager.state!.exchanges;
        expect(manager.getContextMessages().map((m) => m.content)).toEqual([
            'Greet the meditator.',
            'Welcome.',
            '[Check-in: quiet for 2m]',
            'Still here.',
        ]);
        expect(spokenExchanges(exchanges).map((e) => e.content)).toEqual(['Welcome.', 'Still here.']);
        expect(hasSpokenUserTurn(exchanges)).toBe(false);
        manager.addUserMessage('hello');
        expect(hasSpokenUserTurn(manager.state!.exchanges)).toBe(true);
    });

    it('still recognizes event turns saved before entries had a kind', () => {
        expect(isControlExchange({ role: 'user', content: '[Timer: 5 minutes remain]' })).toBe(true);
        expect(isControlExchange({ role: 'user', content: 'a timer went off' })).toBe(false);
    });

    it('lands a queued system note right after the next user entry', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.queueSystemNote('phase one', 'phase');
        manager.addControlMessage('user', 'Greet.', 'opener');
        manager.addAssistantMessage('[NEXT] Welcome.');
        manager.queueSystemNote('phase two', 'phase');
        // A newer note of the same kind replaces a pending one.
        manager.queueSystemNote('phase three', 'phase');
        manager.addAssistantMessage('A check-in line.');
        manager.addUserMessage('hi');
        expect(manager.getContextMessages()).toEqual([
            { role: 'user', content: 'Greet.' },
            { role: 'system', content: 'phase one' },
            { role: 'assistant', content: '[NEXT] Welcome.' },
            { role: 'assistant', content: 'A check-in line.' },
            { role: 'user', content: 'hi' },
            { role: 'system', content: 'phase three' },
        ]);
        expect(manager.state!.exchanges[5]!.kind).toBe('phase');
    });

    it("follows the app's answer to a command with a note saying it was the app's", () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.queueSystemNote('voice commands are on', 'setting');
        manager.addUserMessage('Could you leave a longer gap?');
        manager.addCommandAnswer("Okay, I'll wait a bit longer.", 'full note', 'short note');
        manager.addUserMessage('Thanks. My hands feel warm.');
        expect(manager.getContextMessages()).toEqual([
            { role: 'user', content: 'Could you leave a longer gap?' },
            { role: 'system', content: 'voice commands are on' },
            { role: 'assistant', content: "Okay, I'll wait a bit longer." },
            { role: 'system', content: 'full note' },
            { role: 'user', content: 'Thanks. My hands feel warm.' },
        ]);
        const exchanges = manager.state!.exchanges;
        expect(exchanges[3]!.kind).toBe('command');
        expect(spokenExchanges(exchanges).map((e) => e.content)).toEqual([
            'Could you leave a longer gap?',
            "Okay, I'll wait a bit longer.",
            'Thanks. My hands feel warm.',
        ]);
    });

    it('gives the full note once per log and the short one after it', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('Slower, please.');
        manager.addCommandAnswer('Okay, slower.', 'full note', 'short note');
        manager.addUserMessage('Hide the clock.');
        manager.addCommandAnswer('Clock hidden.', 'full note', 'short note');
        manager.addUserMessage('Embers on.');
        manager.addCommandAnswer('Embers on.', 'full note', 'short note');
        const notes = manager.state!.exchanges.filter((e) => e.kind === 'command').map((e) => e.content);
        expect(notes).toEqual(['full note', 'short note', 'short note']);
    });

    it('gives the full note again to a resumed log that no longer holds it', () => {
        const { manager } = makeManager();
        manager.startSession();
        // A summary resume keeps a short note and drops the full one before it.
        manager.loadExchanges([
            { role: 'user', kind: 'context', content: '[Continuing from a previous session. Recap: ...]' },
            { role: 'assistant', content: 'Clock hidden.' },
            { role: 'system', kind: 'command', content: 'short note' },
        ]);
        manager.addUserMessage('Slower, please.');
        manager.addCommandAnswer('Okay, slower.', 'full note', 'short note');
        manager.addUserMessage('Embers on.');
        manager.addCommandAnswer('Embers on.', 'full note', 'short note');
        const notes = manager.state!.exchanges.filter((e) => e.kind === 'command').map((e) => e.content);
        expect(notes).toEqual(['short note', 'full note', 'short note']);
    });
});

describe("SessionManager — a reply's turn signals", () => {
    // As views/session.ts logs a reply.
    function logReply(manager: SessionManager, raw: string): void {
        const parsed = parseTurnSignals(raw);
        manager.addAssistantMessage(parsed.cleanText, undefined, { tokensIn: 10, tokensOut: 5 }, turnSignalNames(parsed));
    }

    it('logs the signals a reply carried beside its clean text', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('Could I have some quiet?');
        logReply(manager, "[HOLD] I'll be quiet now.");
        expect(manager.state!.exchanges[1]).toEqual({
            role: 'assistant',
            content: "I'll be quiet now.",
            timestamp: 1_000_000,
            signals: ['HOLD'],
            tokensIn: 10,
            tokensOut: 5,
        });
    });

    it('leaves the key out for a reply that carried none', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('hello');
        logReply(manager, 'What do you notice?');
        manager.addAssistantMessage('A canned line.');
        manager.addAssistantMessage('Another.', undefined, undefined, []);
        for (const ex of manager.state!.exchanges) expect('signals' in ex).toBe(false);
    });

    it('keeps them on a reply cut down to what was heard', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('u0');
        logReply(manager, '[NEXT] One. Two.');
        expect(manager.cutUnspokenReply('One. Two.', 'One.')).toBe(true);
        expect(manager.state!.exchanges[1]).toMatchObject({ content: 'One.', signals: ['NEXT'] });
    });

    it('never sends them: the context messages match a log without them', () => {
        const run = (withSignals: boolean) => {
            const { manager } = makeManager();
            manager.startSession();
            manager.addUserMessage('u0');
            manager.addAssistantMessage('Rest here.', undefined, undefined, withSignals ? ['HOLD', 'WAIT:480s'] : undefined);
            manager.addUserMessage('u1');
            return manager.getContextMessages();
        };
        expect(run(true)).toEqual(run(false));
        expect(JSON.stringify(run(true))).not.toContain('signals');
    });
});

describe('SessionManager — a reply cut off by a barge-in', () => {
    const contents = (m: SessionManager) => m.state!.exchanges.map((e) => e.content);

    it('keeps what was heard, and the usage of the whole reply', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('One. Two. Three.', undefined, { tokensIn: 100, tokensOut: 12 });
        expect(manager.cutUnspokenReply('One. Two. Three.', 'One.')).toBe(true);
        expect(contents(manager)).toEqual(['u0', 'One.']);
        expect(manager.state!.usage.llmTokensOut).toBe(12);
    });

    it('removes a reply none of which was heard', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('One. Two.');
        expect(manager.cutUnspokenReply('One. Two.', '')).toBe(true);
        expect(contents(manager)).toEqual(['u0']);
    });

    // The cache prefix: once anything follows the reply, a request may have
    // carried it, and it is never edited again.
    it('leaves a reply that is no longer the last entry', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('One. Two.');
        manager.addUserMessage('u1');
        expect(manager.cutUnspokenReply('One. Two.', 'One.')).toBe(false);
        expect(contents(manager)).toEqual(['u0', 'One. Two.', 'u1']);
    });

    it('leaves a last entry that is some other reply', () => {
        const { manager } = makeManager();
        manager.startSession();
        manager.addUserMessage('u0');
        manager.addAssistantMessage('A check-in line.');
        expect(manager.cutUnspokenReply('One. Two.', 'One.')).toBe(false);
        expect(contents(manager)).toEqual(['u0', 'A check-in line.']);
    });
});
