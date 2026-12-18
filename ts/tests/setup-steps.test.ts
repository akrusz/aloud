/**
 * The setup screen in steps (ui/src/setup-steps.ts): where each step leads,
 * what its footer holds, what it would begin, the words
 * that move the steps, and the timer rocker and voice chip. The wiring over
 * the form is DOM and is checked by hand and in the smoke run.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SessionSetup } from '../ui/src/settings.js';

// state.ts opens the shared store as it loads.
vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
});
const {
    backStep,
    beginStep,
    intentionStep,
    isUntouchedSetup,
    LENGTH_STOPS,
    lengthLabel,
    liveName,
    modeStep,
    nextStep,
    openingStep,
    stepCommand,
    stepFooter,
    stepForMode,
    stepLength,
    stepMode,
    timerLength,
    voiceChipText,
} = await import('../ui/src/setup-steps.js');
const { defaultSetup } = await import('../ui/src/settings.js');

const setupWith = (over: Partial<SessionSetup>): SessionSetup => ({ ...defaultSetup, ...over });

describe('the way through the steps', () => {
    it('takes Exploration through three, with Next', () => {
        expect(nextStep('focus')).toBe('vibe');
        expect(nextStep('vibe')).toBe('finish');
        expect(nextStep('finish')).toBeNull();
    });

    it('gives the other modes a step each, behind their cards, with no Next', () => {
        for (const step of ['felt_sense', 'noting', 'outcome_chain'] as const) {
            expect(nextStep(step)).toBeNull();
            expect(backStep(step, null)).toBe('types');
        }
    });

    it('has no Next from a step of cards, which go on', () => {
        for (const step of ['start', 'presets', 'types'] as const) expect(nextStep(step)).toBeNull();
    });

    it('goes back a step, and nowhere from the first', () => {
        expect(backStep('start', null)).toBeNull();
        for (const step of ['focus', 'presets', 'types'] as const) expect(backStep(step, null)).toBe('start');
        expect(backStep('vibe', null)).toBe('focus');
        expect(backStep('finish', null)).toBe('vibe');
    });

    it('puts each step in its mode, and a step of cards in none', () => {
        for (const step of ['start', 'presets', 'types'] as const) expect(stepMode(step)).toBeNull();
        expect(stepMode('focus')).toBe('exploration');
        expect(stepMode('finish')).toBe('exploration');
        expect(stepMode('felt_sense')).toBe('felt_sense');
        expect(stepMode('noting')).toBe('noting');
        expect(stepMode('outcome_chain')).toBe('outcome_chain');
    });

    it('opens on the first step, and on the held mode\'s last for a History "Continue"', () => {
        expect(openingStep(null)).toBe('start');
        expect(openingStep('exploration')).toBe('finish');
        expect(openingStep('felt_sense')).toBe('felt_sense');
        expect(openingStep('noting')).toBe('noting');
    });

    it('keeps Back inside the held mode', () => {
        expect(backStep('finish', 'exploration')).toBe('vibe');
        expect(backStep('vibe', 'exploration')).toBe('focus');
        expect(backStep('focus', 'exploration')).toBeNull();
        expect(backStep('felt_sense', 'felt_sense')).toBeNull();
        expect(backStep('noting', 'noting')).toBeNull();
        expect(backStep('outcome_chain', 'outcome_chain')).toBeNull();
    });
});

describe('a mode named aloud', () => {
    it('lands on its first step', () => {
        expect(modeStep('exploration')).toBe('focus');
        expect(stepForMode('start', 'exploration')).toBe('focus');
        expect(stepForMode('start', 'noting')).toBe('noting');
        expect(stepForMode('felt_sense', 'exploration')).toBe('focus');
        expect(stepForMode('focus', 'noting')).toBe('noting');
    });

    it('stays put on a step of its own', () => {
        expect(stepForMode('vibe', 'exploration')).toBe('vibe');
        expect(stepForMode('finish', 'exploration')).toBe('finish');
        expect(stepForMode('noting', 'noting')).toBe('noting');
    });

    it('has its last step hold Begin and the intention', () => {
        expect(beginStep('exploration')).toBe('finish');
        expect(intentionStep('exploration')).toBe('finish');
        expect(intentionStep('felt_sense')).toBe('felt_sense');
        expect(intentionStep('outcome_chain')).toBe('outcome_chain');
        expect(intentionStep('noting')).toBeNull();
    });
});

describe('stepFooter', () => {
    it('has no Next on the first step, whose cards go on, and "Begin now" there for someone who has begun a session before', () => {
        expect(stepFooter('start', true)).toEqual({ primary: 'none', beginNow: false, estimate: false });
        expect(stepFooter('start', false)).toEqual({ primary: 'none', beginNow: true, estimate: false });
        for (const step of ['presets', 'types'] as const) {
            expect(stepFooter(step, false)).toEqual({ primary: 'none', beginNow: false, estimate: false });
        }
    });

    it("has Next on Exploration's first two, with \"Begin now\" for someone who has begun a session before", () => {
        expect(stepFooter('focus', true)).toEqual({ primary: 'next', beginNow: false, estimate: false });
        expect(stepFooter('vibe', false)).toEqual({ primary: 'next', beginNow: true, estimate: false });
    });

    it('has Begin under the presets once one is picked', () => {
        expect(stepFooter('presets', true, true)).toEqual({ primary: 'begin', beginNow: false, estimate: true });
        expect(stepFooter('start', true, true).primary).toBe('none');
    });

    it('has Begin and the estimate where a mode is ready', () => {
        for (const step of ['finish', 'felt_sense', 'noting', 'outcome_chain'] as const) {
            expect(stepFooter(step, false)).toEqual({ primary: 'begin', beginNow: false, estimate: true });
        }
    });
});

describe('liveName', () => {
    it('names what "Begin" on the first step would begin', () => {
        const explore = { mode: 'exploration' as const, selected: 'unwind', preset: false, same: false };
        expect(liveName({ ...explore, preset: true })).toBe('Unwind');
        expect(liveName(explore)).toBe('Custom Exploration');
        expect(liveName({ ...explore, mode: 'felt_sense' })).toBe('Felt Sense');
        expect(liveName({ ...explore, mode: 'noting' })).toBe('Noting');
        expect(liveName({ ...explore, mode: 'outcome_chain' })).toBe("What's Underneath?");
    });
});

describe('stepCommand', () => {
    it('reads next and back as the tour does, in English and Chinese', () => {
        expect(stepCommand('Next.')).toBe('next');
        expect(stepCommand('go on')).toBe('next');
        expect(stepCommand('下一步')).toBe('next');
        expect(stepCommand('go back')).toBe('back');
        expect(stepCommand('返回')).toBe('back');
    });

    it('is nothing for the tour\'s other words, or a setup request', () => {
        expect(stepCommand('close')).toBeNull();
        expect(stepCommand('repeat that')).toBeNull();
        expect(stepCommand('playful')).toBeNull();
        expect(stepCommand('next time I want it slower')).toBeNull();
    });
});

describe('the timer rocker', () => {
    it('reads the timer, and off when none is set', () => {
        expect(lengthLabel(timerLength({ mode: 'timer', timerMin: 10 }))).toBe('Timer: 10 min');
        expect(lengthLabel(timerLength({ mode: 'elapsed', timerMin: 10 }))).toBe('Timer: Off');
        expect(lengthLabel(timerLength({ mode: 'wall', timerMin: 30 }))).toBe('Timer: Off');
    });

    it('steps through its stops', () => {
        expect(stepLength(10, 1)).toBe(15);
        expect(stepLength(10, -1)).toBe(5);
        expect(stepLength(30, 1)).toBe(45);
    });

    it('steps from a length that is no stop to the nearest one that way', () => {
        expect(stepLength(12, 1)).toBe(15);
        expect(stepLength(12, -1)).toBe(10);
        expect(stepLength(120, -1)).toBe(90);
    });

    it('wraps through off at either end', () => {
        const last = LENGTH_STOPS[LENGTH_STOPS.length - 1]!;
        expect(stepLength(5, -1)).toBeNull();
        expect(stepLength(null, -1)).toBe(last);
        expect(stepLength(last, 1)).toBeNull();
        expect(stepLength(null, 1)).toBe(LENGTH_STOPS[0]);
        expect(stepLength(120, 1)).toBeNull();
    });
});

describe('voiceChipText', () => {
    it("says the voice, or the form's own words before there is one", () => {
        expect(voiceChipText({ name: 'Harper', loaded: true })).toBe('Voice: Harper');
        expect(voiceChipText({ name: null, loaded: true })).toBe('Voice: Default');
        expect(voiceChipText({ name: null, loaded: false })).toBe('Voice');
    });
});

describe('isUntouchedSetup', () => {
    it('is the stock setup, in any order', () => {
        expect(isUntouchedSetup(defaultSetup)).toBe(true);
        expect(isUntouchedSetup(setupWith({ focuses: [...defaultSetup.focuses].reverse() }))).toBe(true);
    });

    it('is not a setup anyone has changed', () => {
        expect(isUntouchedSetup(setupWith({ meditationType: 'felt_sense' }))).toBe(false);
        expect(isUntouchedSetup(setupWith({ qualities: [] }))).toBe(false);
        expect(isUntouchedSetup(setupWith({ directiveness: 4 }))).toBe(false);
        expect(isUntouchedSetup(setupWith({ intentionByMode: { felt_sense: 'the job' } }))).toBe(false);
        expect(isUntouchedSetup(setupWith({ customInstructions: 'slow' }))).toBe(false);
    });
});
