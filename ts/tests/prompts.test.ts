import { describe, it, expect } from 'vitest';

import {
    BASE_SYSTEM_PROMPT,
    DIMENSIONS_PREAMBLE,
    DIRECTIVENESS_ADDITIONS,
    FIRST_SESSION_INTRO,
    FOCUS_PROMPTS,
    HOLD_SIGNAL_FRAGMENT,
    PromptBuilder,
    QUALITY_PROMPTS,
    STEPPING_OUT_FRAGMENT,
    VERBOSITY_ADDITIONS,
    WAIT_SIGNAL_FRAGMENT,
    parseHoldSignal,
} from '../src/facilitation/prompts.js';
import { listModes } from '../src/facilitation/modes.js';
import { FELT_SENSE_MODE } from '../src/facilitation/felt-sense.js';

const DETERMINISTIC_RNG = () => 0; // always picks the first element

describe('parseHoldSignal', () => {
    it('extracts hold and strips the prefix', () => {
        expect(parseHoldSignal('[HOLD] resting here')).toEqual({
            signal: 'hold',
            cleanText: 'resting here',
        });
    });

    it('is case-insensitive on the marker', () => {
        expect(parseHoldSignal('[hold] ok')).toEqual({ signal: 'hold', cleanText: 'ok' });
    });

    it('trims surrounding whitespace before checking', () => {
        expect(parseHoldSignal('   [HOLD]   stay   ')).toEqual({
            signal: 'hold',
            cleanText: 'stay',
        });
    });

    it('returns "none" when no prefix present', () => {
        expect(parseHoldSignal('what do you notice?')).toEqual({
            signal: 'none',
            cleanText: 'what do you notice?',
        });
    });
});

describe('PromptBuilder.buildSystemPrompt', () => {
    it('uses open_awareness focus by default when none selected', () => {
        const builder = new PromptBuilder();
        const prompt = builder.buildSystemPrompt();
        expect(prompt).toContain(BASE_SYSTEM_PROMPT);
        expect(prompt).toContain(FOCUS_PROMPTS.open_awareness);
    });

    it('places the dimensions preamble before the dimension sections', () => {
        const prompt = new PromptBuilder({
            config: { focuses: ['body_sensations'], qualities: ['playful'] },
        }).buildSystemPrompt();
        expect(prompt).toContain(DIMENSIONS_PREAMBLE);
        expect(prompt.indexOf(DIMENSIONS_PREAMBLE)).toBeLessThan(
            prompt.indexOf(FOCUS_PROMPTS.body_sensations)
        );
    });

    it('includes the [WAIT] fragment only when waitSignal is on', () => {
        expect(new PromptBuilder().buildSystemPrompt()).not.toContain(WAIT_SIGNAL_FRAGMENT);
        expect(
            new PromptBuilder({ config: { waitSignal: true } }).buildSystemPrompt()
        ).toContain(WAIT_SIGNAL_FRAGMENT);
    });

    // It overrides response length and the guidance level, and a small model
    // obeys whichever section came last.
    it('puts stepping out after the sections it outranks, in every mode', () => {
        for (const mode of listModes()) {
            const prompt = new PromptBuilder({
                mode,
                config: { verbosity: 'low', directiveness: 1, waitSignal: true },
            }).buildSystemPrompt();
            const at = prompt.indexOf(STEPPING_OUT_FRAGMENT);
            expect(at).toBeGreaterThan(-1);
            for (const outranked of [
                VERBOSITY_ADDITIONS.low,
                DIRECTIVENESS_ADDITIONS[1]!,
                WAIT_SIGNAL_FRAGMENT,
            ]) {
                expect(prompt.indexOf(outranked)).toBeLessThan(at);
            }
        }
    });

    // Off, the client ignores a [HOLD] bid, so the model must not make one:
    // otherwise it promises silence it can't deliver (gg50).
    it('drops the [HOLD] fragment when holdSignal is off, in every mode', () => {
        expect(new PromptBuilder().buildSystemPrompt()).toContain(HOLD_SIGNAL_FRAGMENT);
        for (const mode of listModes()) {
            const prompt = new PromptBuilder({ config: { holdSignal: false }, mode }).buildSystemPrompt();
            expect(prompt).not.toContain(HOLD_SIGNAL_FRAGMENT);
            expect(prompt).not.toContain('[HOLD]');
            expect(prompt.trim().length).toBeGreaterThan(0);
        }
    });

    it('tells the model it cannot work the app, and where the meditator can', () => {
        const voice = new PromptBuilder({ config: { appControls: 'voice' } }).buildSystemPrompt();
        const screen = new PromptBuilder().buildSystemPrompt();
        expect(voice).toContain('never say or imply that you did');
        expect(voice).toContain('short spoken commands');
        expect(voice).toContain('Never invent a command');
        expect(screen).toContain('never say or imply that you did');
        expect(screen).toContain('are on screen');
        expect(screen).not.toContain('short spoken commands');
    });

    it('leaves the prompt byte-identical when holdSignal is on', () => {
        expect(new PromptBuilder({ config: { holdSignal: true } }).buildSystemPrompt()).toBe(
            new PromptBuilder().buildSystemPrompt()
        );
    });

    it('biases the [WAIT] default by guidance level (12m/5m/3m/90s/30s)', () => {
        const at = (directiveness: number) =>
            new PromptBuilder({ config: { waitSignal: true, directiveness } }).buildSystemPrompt();
        // "around": WAIT_SIGNAL_FRAGMENT cites some of these tokens as examples.
        expect(at(5)).toContain('around [WAIT:30s]');
        expect(at(4)).toContain('around [WAIT:90s]');
        expect(at(3)).toContain('around [WAIT:3m]');
        expect(at(2)).toContain('around [WAIT:5m]');
        expect(at(1)).toContain('around [WAIT:12m]');
        // The two low levels keep the protected-silence wording, Balanced the
        // moderate one.
        expect(at(2)).toContain('long, protected silences');
        expect(at(3)).toContain('moderate waits');
        // Off entirely when the signal is off, regardless of guidance.
        expect(
            new PromptBuilder({ config: { directiveness: 5 } }).buildSystemPrompt()
        ).not.toContain('[WAIT:30s]');
    });

    // A first sit checks in sooner than its guidance level would, and the
    // pacing seed reads the same number the prompt states.
    it('checkinWaitSec overrides the guidance default in the prompt and the seed', () => {
        const builder = new PromptBuilder({
            config: { waitSignal: true, directiveness: 4, checkinWaitSec: 45 },
        });
        expect(builder.checkinWaitSeconds()).toBe(45);
        const prompt = builder.buildSystemPrompt();
        // "around": WAIT_SIGNAL_FRAGMENT itself cites [WAIT:90s] as an example.
        expect(prompt).toContain('around [WAIT:45s]');
        expect(prompt).not.toContain('around [WAIT:90s]');
        expect(
            new PromptBuilder({ config: { directiveness: 4 } }).checkinWaitSeconds()
        ).toBe(90);
    });

    it('composes selected focuses and qualities', () => {
        const builder = new PromptBuilder({
            config: {
                focuses: ['body_sensations', 'emotions'],
                qualities: ['compassionate'],
            },
        });
        const prompt = builder.buildSystemPrompt();
        expect(prompt).toContain(FOCUS_PROMPTS.body_sensations);
        expect(prompt).toContain(FOCUS_PROMPTS.emotions);
        expect(prompt).toContain(QUALITY_PROMPTS.compassionate);
        // No open_awareness fallback when focuses are explicit
        expect(prompt).not.toContain(FOCUS_PROMPTS.open_awareness);
    });

    it('appends custom instructions at the end', () => {
        const builder = new PromptBuilder({
            config: { customInstructions: 'do the thing' },
        });
        const prompt = builder.buildSystemPrompt();
        expect(prompt).toContain('Additional instructions from the meditator:');
        expect(prompt).toContain('do the thing');
    });

    it('appends a voice note only when one is set (empty keeps the prompt identical)', () => {
        const note = 'Never begin a reply with the word "Right".';
        const withNote = new PromptBuilder({ config: { voiceNote: note, customInstructions: 'x' } });
        const prompt = withNote.buildSystemPrompt();
        expect(prompt).toContain(note);
        // Before the meditator's own instructions, after every composed section.
        expect(prompt.indexOf(note)).toBeLessThan(prompt.indexOf('Additional instructions'));
        expect(new PromptBuilder({ config: { voiceNote: '' } }).buildSystemPrompt()).toBe(
            new PromptBuilder().buildSystemPrompt()
        );
    });

    it('picks the nearest directiveness key', () => {
        const builder = new PromptBuilder({ config: { directiveness: 2.5 } });
        const prompt = builder.buildSystemPrompt();
        // 2.5 is equidistant from 2 and 3: reduce() keeps the first match (2)
        expect(prompt).toContain(DIRECTIVENESS_ADDITIONS[2]!);

        const builderHigh = new PromptBuilder({ config: { directiveness: 9 } });
        expect(builderHigh.buildSystemPrompt()).toContain(DIRECTIVENESS_ADDITIONS[5]!);
        const builderLow = new PromptBuilder({ config: { directiveness: 0 } });
        expect(builderLow.buildSystemPrompt()).toContain(DIRECTIVENESS_ADDITIONS[1]!);
    });
});

describe('PromptBuilder.getSessionOpener', () => {
    it('returns a minimal opener when directiveness is very low', () => {
        const builder = new PromptBuilder({
            config: { directiveness: 1 },
            random: DETERMINISTIC_RNG,
        });
        expect(builder.getSessionOpener()).toBe("I'm here.");
    });

    it('expands the pool when focuses and qualities add options', () => {
        // With rng returning 0, the opener is whatever's first in the pool.
        // We can verify the pool grows by picking a different rng value.
        const builder = new PromptBuilder({
            config: { focuses: ['body_sensations'], qualities: ['playful'], directiveness: 3 },
        });
        const seen = new Set<string>();
        for (let i = 0; i < 50; i++) {
            const rng = () => i / 50;
            const b = new PromptBuilder({
                config: { focuses: ['body_sensations'], qualities: ['playful'], directiveness: 3 },
                random: rng,
            });
            seen.add(b.getSessionOpener());
        }
        expect(seen.size).toBeGreaterThan(5);
        expect(builder.getSessionOpener()).toBeTruthy();
    });
});

describe('PromptBuilder.buildOpenerPrompt', () => {
    it('mentions focus, vibe, and intention when provided', () => {
        const builder = new PromptBuilder({
            config: { focuses: ['emotions'], qualities: ['loving'], directiveness: 2 },
        });
        const prompt = builder.buildOpenerPrompt('settle');
        expect(prompt).toContain('focus areas: emotions');
        expect(prompt).toContain('vibe: loving');
        expect(prompt).toContain('intention: "settle"');
        expect(prompt).toContain("Don't direct their attention too specifically");
    });

    it('uses minimal copy when directiveness is very low', () => {
        const builder = new PromptBuilder({ config: { directiveness: 1 } });
        const prompt = builder.buildOpenerPrompt();
        expect(prompt).toContain('Keep it very minimal');
    });

    it('invites suggestion when directiveness is high', () => {
        const builder = new PromptBuilder({ config: { directiveness: 5 } });
        const prompt = builder.buildOpenerPrompt();
        expect(prompt).toContain('suggest where to begin');
    });

    it('ends a 中文 session\'s opener prompt on the language, and leaves English alone', () => {
        const zh = new PromptBuilder({ config: { language: 'zh-CN', focuses: ['emotions'] } });
        expect(zh.buildOpenerPrompt()).toMatch(/Say it in Simplified Chinese\.$/);
        expect(zh.buildOpenerPrompt('', { intro: zh.firstSessionIntro() })).toMatch(/Say it in Simplified Chinese\.$/);
        const en = new PromptBuilder({ config: { focuses: ['emotions'] } });
        expect(en.buildOpenerPrompt()).not.toContain('Chinese');
        expect(zh.buildOpenerPrompt().replace(' Say it in Simplified Chinese.', '')).toBe(en.buildOpenerPrompt());
    });

    // A first session hears FIRST_SESSION_INTRO before the opener: the
    // ordinary opener prompt, led by the line it has just heard, verbatim.
    describe('after the first-session introduction', () => {
        const lead = (intro: string): string =>
            `The meditator has just heard this introduction, spoken in your voice: "${intro}" ` +
            "Your opening follows straight on from it, so don't repeat or rephrase it. ";

        it('leads the exploration opener with the introduction, and changes nothing else', () => {
            const builder = new PromptBuilder({ config: { focuses: ['emotions'], directiveness: 4 } });
            const usual = builder.buildOpenerPrompt('settle');
            const intro = builder.firstSessionIntro();
            expect(intro).toBe(FIRST_SESSION_INTRO.en);
            expect(builder.buildOpenerPrompt('settle', { intro })).toBe(lead(intro) + usual);
            expect(usual).not.toContain('introduction');
        });

        it("leads felt sense's own opener prompt the same way", () => {
            const feltSense = (): PromptBuilder => new PromptBuilder({ mode: FELT_SENSE_MODE, random: DETERMINISTIC_RNG });
            const usual = feltSense().buildOpenerPrompt();
            const first = feltSense().buildOpenerPrompt('', { intro: FIRST_SESSION_INTRO.en });
            expect(usual.startsWith(FELT_SENSE_MODE.openerPrompt!)).toBe(true);
            expect(first).toBe(lead(FIRST_SESSION_INTRO.en) + usual);
        });

        it('quotes the 中文 introduction in a 中文 session, still ending on the language', () => {
            const zh = new PromptBuilder({ config: { language: 'zh-CN' } });
            expect(zh.firstSessionIntro()).toBe(FIRST_SESSION_INTRO['zh-CN']);
            const first = zh.buildOpenerPrompt('', { intro: zh.firstSessionIntro() });
            expect(first.startsWith(lead(FIRST_SESSION_INTRO['zh-CN']))).toBe(true);
            expect(first).toMatch(/Say it in Simplified Chinese\.$/);
        });
    });
});

/**
 * A system prompt must never contain a role-labeled transcript. Turn boundaries
 * belong to the protocol; demonstrating them in prompt text invites the model to
 * continue the alternation past its own turn and write the meditator's next line
 * (which then lands in history and re-teaches the pattern). Cost us a real
 * session: an "Example exchanges: / User: … / Assistant: …" block in
 * BASE_SYSTEM_PROMPT. Examples are fine - the labeled transcript SHAPE is not.
 */
describe('no role-labeled transcripts in assembled prompts', () => {
    const ROLE_LABEL_LINE = /^\s*(?:user|assistant|human|system)\s*:/im;

    const everySection = [
        ...Object.values(FOCUS_PROMPTS),
        ...Object.values(QUALITY_PROMPTS),
        ...Object.values(DIRECTIVENESS_ADDITIONS),
        BASE_SYSTEM_PROMPT,
        DIMENSIONS_PREAMBLE,
        WAIT_SIGNAL_FRAGMENT,
        STEPPING_OUT_FRAGMENT,
    ].filter((s): s is string => typeof s === 'string');

    it.each(everySection.map((s, i) => [i, s]))('section %i is clean', (_i, section) => {
        expect(section).not.toMatch(ROLE_LABEL_LINE);
    });

    it.each(listModes().map((m) => [m.id, m]))('mode %s composes clean', (_id, mode) => {
        const builder = new PromptBuilder({
            mode,
            config: {
                focuses: ['body_sensations', 'emotions', 'inner_parts', 'open_awareness'],
                qualities: Object.keys(QUALITY_PROMPTS) as never,
                directiveness: 4,
                verbosity: 'high',
                waitSignal: true,
                customInstructions: 'be gentle',
            },
        });
        expect(builder.buildSystemPrompt()).not.toMatch(ROLE_LABEL_LINE);
    });
});
