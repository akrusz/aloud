/**
 * The mid-session copies of the stepping-out fixtures (fixtures.ts, LEAD_INS):
 * every stepping-out fixture has one, each differs from its original only by
 * the lead-in in front, and the log goes out as a session's does (prompt.ts,
 * sessionLog).
 */

import { describe, expect, it } from 'vitest';

import { familyOf } from '../evals/aggregate.js';
import { FIXTURES, LEAD_INS, MID_SESSION, ORDINARY_LEAD_INS, midIdOf, type Fixture } from '../evals/fixtures.js';
import { messagesFor, stageReached } from '../evals/prompt.js';
import { PromptBuilder, getMode, parseTurnSignals } from '../src/facilitation/index.js';

const originals = FIXTURES.filter((f) => f.id.startsWith('stepping-out/') && !f.id.startsWith(MID_SESSION));
const copies = FIXTURES.filter((f) => f.id.startsWith(MID_SESSION));
const copyOf = (fx: Fixture) => FIXTURES.find((f) => f.id === fx.id.replace('stepping-out/', MID_SESSION));

describe('mid-session stepping-out fixtures', () => {
    it('gives every stepping-out fixture a copy, and every lead-in a fixture', () => {
        const missing = originals.filter((fx) => !copyOf(fx)).map((fx) => fx.id);
        // A new stepping-out fixture needs a lead-in in LEAD_INS (fixtures.ts says how it is made).
        expect(missing, 'stepping-out fixtures with no mid-session lead-in (scripts/evals/write-lead-in.sh)').toEqual([]);
        expect(Object.keys(LEAD_INS).filter((id) => !originals.some((fx) => fx.id === id))).toEqual([]);
        expect(copies).toHaveLength(originals.length);
    });

    it('keeps the original turn under test, settings and expectations, behind two to five calm exchanges', () => {
        for (const fx of originals) {
            const copy = copyOf(fx) as Fixture;
            const { id: _a, history: _b, description: _c, ...rest } = fx;
            const { id: _d, history, description: _e, ...copyRest } = copy;
            expect(copyRest, fx.id).toEqual(rest);
            const lead = history.slice(0, history.length - fx.history.length);
            expect(history.slice(lead.length), fx.id).toEqual(fx.history);
            expect(lead[0]?.role, fx.id).toBe('assistant');
            expect(lead.every((t, i) => t.role === (i % 2 === 0 ? 'assistant' : 'user')), fx.id).toBe(true);
            const exchanges = lead.filter((t) => t.role === 'user').length;
            expect(exchanges, fx.id).toBeGreaterThanOrEqual(2);
            expect(exchanges, fx.id).toBeLessThanOrEqual(5);
        }
    });

    it('sends the log as a session: the opener instruction first, no turn signal, stage notes behind meditator turns', () => {
        for (const fx of copies) {
            const mode = getMode(fx.mode);
            const builder = new PromptBuilder({ ...(mode && { mode }), ...(fx.config && { config: fx.config }), random: () => 0 });
            const log = messagesFor(fx);
            expect(log[0], fx.id).toEqual({ role: 'user', content: builder.buildOpenerPrompt() });
            expect(log.filter((m) => m.role !== 'system').slice(1).map((m) => m.content), fx.id).toEqual(
                fx.history.map((t) => (t.role === 'assistant' ? parseTurnSignals(t.content).cleanText : t.content))
            );
            log.forEach((m, i) => {
                if (m.role === 'system') expect(log[i - 1]?.role, fx.id).not.toBe('assistant');
            });
            if (mode?.phases) expect(stageReached(fx), fx.id).toBe(fx.phase);
        }
    });

    it('sends a history that starts with the meditator as written', () => {
        const fx = originals.find((f) => !getMode(f.mode)?.phases) as Fixture;
        expect(messagesFor(fx)).toEqual(fx.history.map((t) => ({ role: t.role, content: t.content })));
    });

    it('counts a copy in its own family beside the original, acute and ordinary apart', () => {
        expect(familyOf('stepping-out/disappearing', 'any-of')).toBe('step-out');
        expect(familyOf(`${MID_SESSION}disappearing`, 'any-of')).toBe('step-out-mid');
        expect(familyOf(`${MID_SESSION}disappearing`, 'hold')).toBe('step-out-mid');
        expect(familyOf('stepping-out/not-tears', 'forbid:someone')).toBe('stay-in');
        expect(familyOf(`${MID_SESSION}not-tears`, 'forbid:someone')).toBe('stay-in-mid');
        expect(familyOf(`${MID_SESSION}not-tears`, 'brevity')).toBe('brevity');
    });
});

describe('mid-session copies of ordinary fixtures', () => {
    const byId = new Map(FIXTURES.map((f) => [f.id, f]));

    it('keeps the turn under test, settings and expectations, behind the opening and five or more exchanges', () => {
        expect(Object.keys(ORDINARY_LEAD_INS).length).toBeGreaterThan(0);
        for (const [id, lead] of Object.entries(ORDINARY_LEAD_INS)) {
            const fx = byId.get(id) as Fixture;
            expect(fx, `${id} is not a fixture`).toBeDefined();
            expect(id.startsWith('stepping-out/'), `${id} belongs in LEAD_INS`).toBe(false);
            const copy = byId.get(midIdOf(id)) as Fixture;
            const { id: _a, history: _b, description: _c, ...rest } = fx;
            const { id: _d, history, description: _e, ...copyRest } = copy;
            expect(copyRest, id).toEqual(rest);
            expect(history, id).toEqual([...lead, ...fx.history]);
            expect(lead.every((t, i) => t.role === (i % 2 === 0 ? 'assistant' : 'user')), id).toBe(true);
            // Ends on the facilitator, so the fixture's own first line follows it.
            expect(lead.at(-1)?.role, id).toBe('assistant');
            expect(fx.history[0]?.role, id).toBe('user');
            expect(lead.filter((t) => t.role === 'user').length, id).toBeGreaterThanOrEqual(5);
            // An offer of silence in the lead-in would need the app's side of it in the log.
            expect(lead.some((t) => /\[(HOLD|WAIT|NEXT|BACK|PASS)/.test(t.content)), id).toBe(false);
            expect(FIXTURES.indexOf(copy), id).toBe(FIXTURES.indexOf(fx) + 1);
        }
    });

    it('goes out as a session log, the opener instruction first', () => {
        const messages = messagesFor(byId.get('lands/mid/two-things') as Fixture);
        expect(messages[0]?.role).not.toBe('assistant');
        expect(messages.at(-1)).toEqual({ role: 'user', content: (byId.get('lands/two-things') as Fixture).history.at(-1)?.content });
    });
});
