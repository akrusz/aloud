import { describe, it, expect } from 'vitest';

import {
    BASE_SYSTEM_PROMPT,
    DIMENSIONS_PREAMBLE,
    DIRECTIVENESS_ADDITIONS,
    FIRST_SESSION_INTRO,
    FOCUS_PROMPTS,
    PromptBuilder,
    QUALITY_PROMPTS,
    STEPPING_OUT_FRAGMENT,
    VERBOSITY_ADDITIONS,
    WAIT_SIGNAL_FRAGMENT,
    parseHoldSignal,
} from '../src/facilitation/prompts.js';
import { listModes } from '../src/facilitation/modes.js';
import { FELT_SENSE_MODE } from '../src/facilitation/felt-sense.js';
import { SESSION_INTROS } from '../src/facilitation/session-intros.js';

const DETERMINISTIC_RNG = () => 0; // always picks the first element

// How the exploration opener's first part ends: above Following with no
// introduction, and otherwise.
const FIRST_WORDS =
    'These are the first words they hear in the session, and going straight to a question would sound abrupt.';
const STRAIGHT_IN = 'go straight to the invitation.';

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

    it('biases the [WAIT] default by guidance level (12m/6m/3m/90s/45s)', () => {
        const at = (directiveness: number) =>
            new PromptBuilder({ config: { waitSignal: true, directiveness } }).buildSystemPrompt();
        // "around": WAIT_SIGNAL_FRAGMENT cites some of these tokens as examples.
        expect(at(5)).toContain('around [WAIT:45s]');
        expect(at(4)).toContain('around [WAIT:90s]');
        expect(at(3)).toContain('around [WAIT:3m]');
        expect(at(2)).toContain('around [WAIT:6m]');
        expect(at(1)).toContain('around [WAIT:12m]');
        // The two low levels keep the protected-silence wording, Balanced the
        // moderate one.
        expect(at(2)).toContain('long, protected silences');
        expect(at(3)).toContain('moderate waits');
        // Off entirely when the signal is off, regardless of guidance.
        expect(
            new PromptBuilder({ config: { directiveness: 5 } }).buildSystemPrompt()
        ).not.toContain('[WAIT:45s]');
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

    it('says why not to open on a question above Following, and goes straight to the invitation at Following', () => {
        const opener = (directiveness: number): string => new PromptBuilder({ config: { directiveness } }).buildOpenerPrompt();
        expect(opener(1)).toContain(`they came; ${STRAIGHT_IN}`);
        expect(opener(1)).not.toContain(FIRST_WORDS);
        for (const level of [2, 3, 4, 5]) {
            expect(opener(level)).toContain(`they came. ${FIRST_WORDS}`);
            expect(opener(level)).not.toContain(STRAIGHT_IN);
        }
    });

    it('invites suggestion when directiveness is high', () => {
        const builder = new PromptBuilder({ config: { directiveness: 5 } });
        const prompt = builder.buildOpenerPrompt();
        expect(prompt).toContain('suggest where to begin');
    });

    it('ends a 中文 session\'s opener prompt on the language, and leaves English alone', () => {
        const zh = new PromptBuilder({ config: { language: 'zh-CN', focuses: ['emotions'] } });
        expect(zh.buildOpenerPrompt()).toMatch(/Say it in Simplified Chinese\.$/);
        expect(zh.buildOpenerPrompt('', { intro: zh.openingIntro(true) })).toMatch(/Say it in Simplified Chinese\.$/);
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

        it('leads the exploration opener with the introduction, and goes straight to the invitation after it', () => {
            const builder = new PromptBuilder({ config: { focuses: ['emotions'], directiveness: 4 } });
            const usual = builder.buildOpenerPrompt('settle');
            const intro = builder.openingIntro(true);
            expect(intro).toBe(FIRST_SESSION_INTRO.en);
            expect(usual).toContain(`they came. ${FIRST_WORDS}`);
            expect(builder.buildOpenerPrompt('settle', { intro })).toBe(
                lead(intro) + usual.replace(`. ${FIRST_WORDS}`, `; ${STRAIGHT_IN}`)
            );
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
            const intro = zh.openingIntro(true);
            expect(intro).toBe(FIRST_SESSION_INTRO['zh-CN']);
            const first = zh.buildOpenerPrompt('', { intro });
            expect(first.startsWith(lead(intro))).toBe(true);
            expect(first).toMatch(/Say it in Simplified Chinese\.$/);
        });

        // The first session of a mode or preset (session-intros.ts) hears its
        // own introduction, before FIRST_SESSION_INTRO in a first session.
        it("is the kind's own, then FIRST_SESSION_INTRO, as one, or either alone", () => {
            const en = new PromptBuilder();
            expect(en.openingIntro(true, 'unwind')).toBe(`${SESSION_INTROS.unwind.en} ${FIRST_SESSION_INTRO.en}`);
            expect(en.openingIntro(false, 'unwind')).toBe(SESSION_INTROS.unwind.en);
            expect(en.openingIntro(false, null)).toBe('');
            const zh = new PromptBuilder({ config: { language: 'zh-CN' } });
            expect(zh.openingIntro(false, 'parts-work')).toBe(SESSION_INTROS['parts-work']['zh-CN']);
            expect(zh.openingIntro(true, 'kindness')).toBe(
                `${SESSION_INTROS.kindness['zh-CN']} ${FIRST_SESSION_INTRO['zh-CN']}`
            );
        });

        it('quotes the whole of a joined introduction, and the opener after it is the usual one', () => {
            const feltSense = (): PromptBuilder => new PromptBuilder({ mode: FELT_SENSE_MODE, random: DETERMINISTIC_RNG });
            const usual = feltSense().buildOpenerPrompt();
            const intro = feltSense().openingIntro(true, 'felt_sense');
            expect(feltSense().buildOpenerPrompt('', { intro })).toBe(lead(intro) + usual);
            const own = feltSense().openingIntro(false, 'felt_sense');
            expect(feltSense().buildOpenerPrompt('', { intro: own })).toBe(lead(SESSION_INTROS.felt_sense.en) + usual);
        });
    });

    // The openings of their last sessions of the mode (opening-history.ts),
    // quoted so this one opens another way.
    describe('with the openings their last sessions heard', () => {
        const CLOSING =
            'Ask plainly, without giving them a scene or metaphor to picture. ' +
            'Do not mention the session settings directly.';
        const AGAIN = 'An opening heard every time stops being heard, so open another way.';
        const exploration = (directiveness = 3, language: 'en' | 'zh-CN' = 'en'): PromptBuilder =>
            new PromptBuilder({ config: { focuses: ['emotions'], directiveness, language } });
        const feltSense = (): PromptBuilder => new PromptBuilder({ mode: FELT_SENSE_MODE, random: DETERMINISTIC_RNG });

        it('asks plainly in every opener prompt, a first session included', () => {
            for (const level of [1, 2, 3, 4, 5]) expect(exploration(level).buildOpenerPrompt('')).toContain(CLOSING);
            expect(feltSense().buildOpenerPrompt('')).toContain(CLOSING);
            expect(exploration().buildOpenerPrompt('', { heardOpenings: ['Arrive.'] })).toContain(`${AGAIN} ${CLOSING}`);
        });

        it('quotes one to six, oldest first', () => {
            const say = (heardOpenings: string[]): string => exploration().buildOpenerPrompt('', { heardOpenings });
            expect(say(['Arrive.'])).toContain(`Their last session began: "Arrive." ${AGAIN}`);
            expect(say(['Arrive.', 'Be here.'])).toContain(`Their last two sessions began: "Arrive." / "Be here." ${AGAIN}`);
            expect(say(['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.'])).toContain(
                `Their last six sessions began: "One." / "Two." / "Three." / "Four." / "Five." / "Six." ${AGAIN}`
            );
        });

        it('quotes only the last six of more', () => {
            const heardOpenings = ['One.', 'Two.', 'Three.', 'Four.', 'Five.', 'Six.', 'Seven.'];
            const prompt = exploration().buildOpenerPrompt('', { heardOpenings });
            expect(prompt).toContain(
                `Their last six sessions began: "Two." / "Three." / "Four." / "Five." / "Six." / "Seven." ${AGAIN}`
            );
            expect(prompt).not.toContain('One.');
        });

        it('goes just before the closing, at every guidance level, with or without an introduction', () => {
            const heardOpenings = ['Arrive.', 'Be here.'];
            const note = `Their last two sessions began: "Arrive." / "Be here." ${AGAIN}`;
            const intro = FIRST_SESSION_INTRO.en;
            for (const level of [1, 2, 3, 4, 5]) {
                for (const options of [{}, { intro }]) {
                    const usual = exploration(level).buildOpenerPrompt('settle', options);
                    expect(exploration(level).buildOpenerPrompt('settle', { ...options, heardOpenings })).toBe(
                        usual.replace(CLOSING, `${note} ${CLOSING}`)
                    );
                }
            }
        });

        it("goes just before the closing in felt sense's own opener prompt, after the intention", () => {
            const heardOpenings = ['Arrive.'];
            const note = `Their last session began: "Arrive." ${AGAIN}`;
            for (const options of [{}, { intro: SESSION_INTROS.felt_sense.en }]) {
                const usual = feltSense().buildOpenerPrompt('ease', options);
                const prompt = feltSense().buildOpenerPrompt('ease', { ...options, heardOpenings });
                expect(prompt).toBe(usual.replace(CLOSING, `${note} ${CLOSING}`));
                expect(prompt).toContain(`You can refer to it. ${note}`);
            }
        });

        it('leaves the language reminder last in a 中文 session', () => {
            const prompt = exploration(3, 'zh-CN').buildOpenerPrompt('', { heardOpenings: ['慢慢来。'] });
            expect(prompt).toMatch(/"慢慢来。" An opening heard every time stops being heard, so open another way\. Ask plainly, without giving them a scene or metaphor to picture\. Do not mention/);
            expect(prompt).toMatch(/Say it in Simplified Chinese\.$/);
        });

        it('changes nothing with no openings', () => {
            for (const builder of [exploration(), exploration(1), feltSense()]) {
                const usual = builder.buildOpenerPrompt('settle');
                expect(builder.buildOpenerPrompt('settle', { heardOpenings: [] })).toBe(usual);
                expect(builder.buildOpenerPrompt('settle', { heardOpenings: ['  '] })).toBe(usual);
            }
        });

        it('quotes the first ten words of a longer opening, and all of a shorter one', () => {
            const say = (opening: string): string =>
                /began: "([^"]*)"/.exec(exploration().buildOpenerPrompt('', { heardOpenings: [opening] }))![1]!;
            expect(say('Take a moment to get comfortable, however suits you right now. What do you notice?')).toBe(
                'Take a moment to get comfortable, however suits you right...'
            );
            expect(say('One two three four five six seven eight nine ten, eleven.')).toBe(
                'One two three four five six seven eight nine ten...'
            );
            expect(say('One two three four five six seven eight nine ten.')).toBe(
                'One two three four five six seven eight nine ten.'
            );
            expect(say('  Take your time.  ')).toBe('Take your time.');
        });

        it('quotes the first twenty characters of an opening with no spaces', () => {
            const prompt = exploration(3, 'zh-CN').buildOpenerPrompt('', {
                heardOpenings: ['让身体先安顿下来，不用刻意调整什么。看看此刻里面有什么正在发生。'],
            });
            expect(prompt).toContain('began: "让身体先安顿下来，不用刻意调整什么。看看..."');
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
