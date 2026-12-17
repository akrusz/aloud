/**
 * The setup screen in steps (ui/src/setup-steps.ts): where each step leads,
 * what its footer holds, when the provider and model pickers show, the words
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
    modeStep,
    nextStep,
    openingStep,
    progressAt,
    providerPickers,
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
    it('takes Exploration through three, with Next and a dot each', () => {
        expect(nextStep('focus')).toBe('vibe');
        expect(nextStep('vibe')).toBe('finish');
        expect(nextStep('finish')).toBeNull();
        expect(['focus', 'vibe', 'finish'].map((step) => progressAt(step as 'focus'))).toEqual([0, 1, 2]);
    });

    it('gives the other modes a step each, through "More meditation types", with no Next or dots', () => {
        for (const step of ['types', 'felt_sense', 'noting'] as const) {
            expect(nextStep(step)).toBeNull();
            expect(progressAt(step)).toBeNull();
        }
        expect(backStep('felt_sense', null)).toBe('types');
        expect(backStep('noting', null)).toBe('types');
        expect(backStep('types', null)).toBe('focus');
    });

    it('goes back a step, and nowhere from the first', () => {
        expect(backStep('focus', null)).toBeNull();
        expect(backStep('vibe', null)).toBe('focus');
        expect(backStep('finish', null)).toBe('vibe');
    });

    it('puts each step in its mode', () => {
        expect(stepMode('focus')).toBe('exploration');
        expect(stepMode('types')).toBe('exploration');
        expect(stepMode('finish')).toBe('exploration');
        expect(stepMode('felt_sense')).toBe('felt_sense');
        expect(stepMode('noting')).toBe('noting');
    });

    it('opens on the first step, and on the held mode\'s last for a History "Continue"', () => {
        expect(openingStep(null)).toBe('focus');
        expect(openingStep('exploration')).toBe('finish');
        expect(openingStep('felt_sense')).toBe('felt_sense');
        expect(openingStep('noting')).toBe('noting');
    });

    it('keeps Back inside the held mode, and off "More meditation types"', () => {
        expect(backStep('finish', 'exploration')).toBe('vibe');
        expect(backStep('vibe', 'exploration')).toBe('focus');
        expect(backStep('felt_sense', 'felt_sense')).toBeNull();
        expect(backStep('noting', 'noting')).toBeNull();
    });
});

describe('a mode named aloud', () => {
    it('lands on its first step', () => {
        expect(modeStep('exploration')).toBe('focus');
        expect(stepForMode('felt_sense', 'exploration')).toBe('focus');
        expect(stepForMode('focus', 'noting')).toBe('noting');
    });

    it('stays put on a step of its own', () => {
        expect(stepForMode('vibe', 'exploration')).toBe('vibe');
        expect(stepForMode('finish', 'exploration')).toBe('finish');
        expect(stepForMode('noting', 'noting')).toBe('noting');
    });

    it('leaves "More meditation types" for Exploration\'s first step', () => {
        expect(stepForMode('types', 'exploration')).toBe('focus');
    });

    it('has its last step hold Begin and the intention', () => {
        expect(beginStep('exploration')).toBe('finish');
        expect(intentionStep('exploration')).toBe('finish');
        expect(intentionStep('felt_sense')).toBe('felt_sense');
        expect(intentionStep('noting')).toBeNull();
    });
});

describe('stepFooter', () => {
    it('has Next on the first two, with "Begin now" for someone who has begun a session before', () => {
        expect(stepFooter('focus', true)).toEqual({ primary: 'next', beginNow: false, estimate: false });
        expect(stepFooter('vibe', false)).toEqual({ primary: 'next', beginNow: true, estimate: false });
    });

    it('has Begin and the estimate where a mode is ready', () => {
        for (const step of ['finish', 'felt_sense', 'noting'] as const) {
            expect(stepFooter(step, false)).toEqual({ primary: 'begin', beginNow: false, estimate: true });
        }
    });

    it('has neither on "More meditation types"', () => {
        expect(stepFooter('types', false)).toEqual({ primary: null, beginNow: false, estimate: false });
    });
});

describe('providerPickers', () => {
    const cloud = { value: 'aloud', usable: true };
    const claude = { value: 'claude_proxy', usable: true };
    const keyless = { value: 'openai', usable: false };

    it('on the full form, shows the provider only with a choice, and the model always', () => {
        expect(providerPickers({ stepped: false, options: [cloud], selected: 'aloud', needsLlm: true })).toEqual({
            provider: false,
            model: true,
        });
        expect(providerPickers({ stepped: false, options: [cloud, keyless], selected: 'aloud', needsLlm: false })).toEqual({
            provider: true,
            model: true,
        });
    });

    it('in steps, hides both with one provider that can run, selected', () => {
        expect(providerPickers({ stepped: true, options: [cloud, keyless], selected: 'aloud', needsLlm: true })).toEqual({
            provider: false,
            model: false,
        });
    });

    it('in steps, shows both with two that can run, or a selected one that can\'t', () => {
        expect(providerPickers({ stepped: true, options: [cloud, claude], selected: 'aloud', needsLlm: true })).toEqual({
            provider: true,
            model: true,
        });
        expect(providerPickers({ stepped: true, options: [cloud, keyless], selected: 'openai', needsLlm: true })).toEqual({
            provider: true,
            model: true,
        });
        expect(providerPickers({ stepped: true, options: [keyless], selected: 'openai', needsLlm: true })).toEqual({
            provider: true,
            model: true,
        });
    });

    it('in steps, hides both for a noting circle with no AI', () => {
        expect(providerPickers({ stepped: true, options: [cloud, claude], selected: 'aloud', needsLlm: false })).toEqual({
            provider: false,
            model: false,
        });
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
