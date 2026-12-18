/**
 * How past sessions opened, read back from their saved logs (core
 * opening-history.ts), for the next opener to open another way.
 */
import { describe, it, expect } from 'vitest';

import { OPENING_SCAN_LIMIT, recentOpenings, sessionOpening } from '../src/facilitation/opening-history.js';
import { FIRST_SESSION_INTRO, PromptBuilder } from '../src/facilitation/prompts.js';
import { FELT_SENSE_MODE } from '../src/facilitation/felt-sense.js';
import { RESUME_COMPRESS_CHARS, buildResumeContext } from '../src/facilitation/resume.js';
import { SessionManager, type SessionState } from '../src/facilitation/session.js';
import { InMemoryKvStorage, SessionStore, type SessionStoreApi } from '../src/platform/index.js';

const RESUME_INSTRUCTION =
    'The meditator is returning to continue from a previous session. ' +
    "Offer a brief, warm welcome back and gently acknowledge they're picking up where they left off.";

interface SitOptions {
    id?: string;
    mode?: string | null;
    language?: string;
    /** The opener instruction; null for none (a noting circle). */
    instruction?: string | null;
    /** What the facilitator said first; null for nothing. */
    reply?: string | null;
}

/** A saved session the way the session view leaves one: the opener
 *  instruction, the facilitator's first message, then the meditator. */
function sit(opts: SitOptions = {}): SessionState {
    let n = 0;
    const session = new SessionManager({ generateSessionId: () => opts.id ?? `2026-12-01-120000-${n++}` });
    const mode = opts.mode === undefined ? 'exploration' : opts.mode;
    session.startSession(mode ?? undefined);
    const state = session.state!;
    if (opts.language !== undefined) state.language = opts.language;
    const instruction = opts.instruction === undefined ? new PromptBuilder().buildOpenerPrompt() : opts.instruction;
    if (instruction !== null) session.addControlMessage('user', instruction, 'opener');
    const reply = opts.reply === undefined ? 'Take your time, and see what is here.' : opts.reply;
    if (reply !== null) session.addAssistantMessage(reply);
    session.addUserMessage('My shoulders are tight.');
    session.addAssistantMessage('What is that tightness like?');
    return session.endSession()!;
}

/** A session continued from `prior`, as the session view begins one. */
function continued(prior: SessionState, useSummary = false): SessionState {
    const session = new SessionManager({ generateSessionId: () => '2026-12-02-120000-cont' });
    session.startSession(prior.meditationType);
    session.loadExchanges(buildResumeContext(prior, useSummary));
    session.addControlMessage('user', RESUME_INSTRUCTION, 'opener');
    session.addAssistantMessage('Welcome back. Where are you now?');
    session.addUserMessage('Still a bit tight.');
    return session.endSession()!;
}

describe('sessionOpening', () => {
    it("is the facilitator's first message", () => {
        expect(sessionOpening(sit())).toBe('Take your time, and see what is here.');
        expect(sessionOpening(sit({ reply: '  Rest here a moment.\n' }))).toBe('Rest here a moment.');
    });

    it('passes over the phase note between the instruction and the opening', () => {
        const session = new SessionManager();
        session.startSession('felt_sense');
        session.queueSystemNote('Phase: settling.', 'phase');
        session.addControlMessage('user', new PromptBuilder({ mode: FELT_SENSE_MODE }).buildOpenerPrompt(), 'opener');
        session.addAssistantMessage('Let your attention come inward.');
        const state = session.endSession()!;
        expect(state.exchanges[1]!.role).toBe('system');
        expect(sessionOpening(state)).toBe('Let your attention come inward.');
    });

    it('leaves out a spoken introduction', () => {
        const builder = new PromptBuilder();
        const intro = builder.openingIntro(true, 'unwind');
        const instruction = builder.buildOpenerPrompt('', { intro });
        expect(sessionOpening(sit({ instruction, reply: `${intro} What do you feel first?` }))).toBe(
            'What do you feel first?'
        );
    });

    it('leaves out an introduction worded otherwise than today, as its instruction quoted it', () => {
        const intro = 'Talk whenever you like. Quiet is fine too.';
        const instruction = new PromptBuilder().buildOpenerPrompt('', { intro });
        expect(sessionOpening(sit({ instruction, reply: `${intro} Where does your breath feel easy?` }))).toBe(
            'Where does your breath feel easy?'
        );
    });

    it('leaves out a 中文 introduction whose heard sentences were joined with spaces', () => {
        const builder = new PromptBuilder({ config: { language: 'zh-CN' } });
        const intro = builder.openingIntro(true);
        expect(intro).toBe(FIRST_SESSION_INTRO['zh-CN']);
        const heard = intro.replace(/。/g, '。 ').trim();
        expect(heard).not.toBe(intro);
        const instruction = builder.buildOpenerPrompt('', { intro });
        expect(sessionOpening(sit({ instruction, reply: `${heard} 慢慢来。`, language: 'zh' }))).toBe('慢慢来。');
    });

    it('is none when only the introduction, or part of it, was heard', () => {
        const intro = FIRST_SESSION_INTRO.en;
        const instruction = new PromptBuilder().buildOpenerPrompt('', { intro });
        expect(sessionOpening(sit({ instruction, reply: intro }))).toBeNull();
        expect(sessionOpening(sit({ instruction, reply: 'Feel free to talk at any time, or go quiet if you like.' }))).toBeNull();
    });

    it('takes neither the intention nor a past opening for an introduction', () => {
        const again = "Whenever you're ready.";
        const minimal = new PromptBuilder({ config: { directiveness: 1 } }).buildOpenerPrompt('', {
            heardOpenings: [again],
        });
        expect(sessionOpening(sit({ instruction: minimal, reply: again }))).toBe(again);
        const settle = new PromptBuilder().buildOpenerPrompt('Settle');
        expect(sessionOpening(sit({ instruction: settle, reply: 'Settle in however suits you.' }))).toBe(
            'Settle in however suits you.'
        );
        const feltSense = new PromptBuilder({ mode: FELT_SENSE_MODE }).buildOpenerPrompt('Settle');
        expect(sessionOpening(sit({ instruction: feltSense, reply: 'Settle in.' }))).toBe('Settle in.');
    });

    it('is none for a continued session, whether the earlier one came whole or as a recap', () => {
        const prior = sit();
        expect(sessionOpening(continued(prior))).toBeNull();
        const long = sit();
        long.exchanges.push({ role: 'user', content: 'Noticing. '.repeat(RESUME_COMPRESS_CHARS / 10), timestamp: 0 });
        for (let i = 0; i < 6; i++) {
            long.exchanges.push(
                { role: 'assistant', content: 'And what else is there?', timestamp: 0 },
                { role: 'user', content: 'Some warmth.', timestamp: 0 }
            );
        }
        long.notes = 'They noticed tight shoulders.';
        long.notesAreRecap = true;
        const recapped = continued(long, true);
        expect(recapped.exchanges[0]!.kind).toBe('context');
        expect(sessionOpening(recapped)).toBeNull();
    });

    it('is none with no opener instruction, or nothing heard after it', () => {
        expect(sessionOpening(sit({ instruction: null }))).toBeNull();
        expect(sessionOpening(sit({ reply: null }))).toBeNull();
        expect(sessionOpening(sit({ reply: '   ' }))).toBeNull();
    });
});

describe('recentOpenings', () => {
    const idAt = (day: number): string => `2026-12-${String(day).padStart(2, '0')}-120000-x${day}`;

    async function storeOf(states: SessionState[]): Promise<SessionStore> {
        const store = new SessionStore(new InMemoryKvStorage());
        for (const state of states) await store.save(state);
        return store;
    }

    function counting(store: SessionStoreApi): SessionStoreApi & { loads: string[] } {
        const loads: string[] = [];
        return {
            loads,
            list: () => store.list(),
            load: (id) => {
                loads.push(id);
                return store.load(id);
            },
            save: (s) => store.save(s),
            delete: (id) => store.delete(id),
        };
    }

    const opened = (day: number, extra: SitOptions = {}): SessionState =>
        sit({ id: idAt(day), reply: `Opening ${day}.`, ...extra });

    it('are the newest sessions of the mode, oldest first, whatever order the store lists them in', async () => {
        const store = await storeOf([opened(3), opened(5), opened(1), opened(4), opened(2)]);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en', count: 3 })).toEqual([
            'Opening 3.',
            'Opening 4.',
            'Opening 5.',
        ]);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en', count: 1 })).toEqual(['Opening 5.']);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en' })).toHaveLength(5);
    });

    it('keeps to the mode and the language', async () => {
        const store = await storeOf([
            opened(1),
            opened(2, { mode: 'felt_sense' }),
            opened(3, { language: 'zh' }),
            opened(4, { mode: null }),
            opened(5, { language: 'en' }),
            opened(6, { language: 'zh-CN', mode: 'felt_sense' }),
        ]);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en' })).toEqual(['Opening 1.', 'Opening 5.']);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'zh-CN' })).toEqual(['Opening 3.']);
        expect(await recentOpenings(store, { mode: 'felt_sense', language: 'en' })).toEqual(['Opening 2.']);
        expect(await recentOpenings(store, { mode: 'noting', language: 'en' })).toEqual([]);
    });

    it('passes over the session that is starting', async () => {
        const store = await storeOf([opened(1), opened(2)]);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en', except: idAt(2) })).toEqual([
            'Opening 1.',
        ]);
    });

    it('looks further back past sessions with no opening of their own', async () => {
        const resumed = { ...continued(opened(2)), sessionId: idAt(3) };
        const store = await storeOf([opened(1), opened(2), resumed, opened(4, { instruction: null })]);
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en', count: 2 })).toEqual([
            'Opening 1.',
            'Opening 2.',
        ]);
    });

    it('stops loading once it has enough, and after OPENING_SCAN_LIMIT sessions', async () => {
        const many = Array.from({ length: 30 }, (_, i) => opened(i + 1, i < 5 ? {} : { mode: 'felt_sense' }));
        const store = counting(await storeOf(many));
        expect(await recentOpenings(store, { mode: 'felt_sense', language: 'en' })).toEqual(
            [25, 26, 27, 28, 29, 30].map((day) => `Opening ${day}.`)
        );
        expect(store.loads).toEqual([30, 29, 28, 27, 26, 25].map(idAt));
        store.loads.length = 0;
        expect(await recentOpenings(store, { mode: 'exploration', language: 'en' })).toEqual([]);
        expect(store.loads).toHaveLength(OPENING_SCAN_LIMIT);
        expect(OPENING_SCAN_LIMIT).toBe(12);
    });

    it('gives none from a store that fails, and passes over a session it cannot read', async () => {
        const fine = await storeOf([opened(1), opened(2)]);
        const broken = (overrides: Partial<SessionStoreApi>): SessionStoreApi => ({
            list: () => fine.list(),
            load: (id) => fine.load(id),
            save: async () => {},
            delete: async () => {},
            ...overrides,
        });
        const opts = { mode: 'exploration', language: 'en' } as const;
        expect(await recentOpenings(broken({ list: () => Promise.reject(new Error('offline')) }), opts)).toEqual([]);
        expect(await recentOpenings(broken({ load: () => Promise.reject(new Error('offline')) }), opts)).toEqual([]);
        expect(
            await recentOpenings(
                broken({ load: (id) => (id === idAt(2) ? Promise.reject(new Error('corrupt')) : fine.load(id)) }),
                opts
            )
        ).toEqual(['Opening 1.']);
        const malformed = { ...opened(3), exchanges: undefined } as unknown as SessionState;
        expect(
            await recentOpenings(broken({ load: (id) => (id === idAt(2) ? Promise.resolve(malformed) : fine.load(id)) }), opts)
        ).toEqual(['Opening 1.']);
    });
});
