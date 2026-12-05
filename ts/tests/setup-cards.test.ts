/**
 * What the setup screen's preset cards read off the form (ui/src/setup-cards.ts):
 * which tile is picked, the length chips, and the lines around them. The face
 * itself is DOM wiring over these.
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
    OWN_TILE,
    appliesLine,
    isUntouchedSetup,
    LENGTH_STOPS,
    lengthLabel,
    stepLength,
    timerLength,
    ownSummary,
    selectedTile,
    voiceChipText,
} = await import('../ui/src/setup-cards.js');
const { defaultSetup } = await import('../ui/src/settings.js');

const setupWith = (over: Partial<SessionSetup>): SessionSetup => ({ ...defaultSetup, ...over });

describe('selectedTile', () => {
    it('is the preset the form holds, whoever set it', () => {
        const freeform = setupWith({ focuses: ['emotions', 'body_sensations'], qualities: [], directiveness: 4 });
        expect(selectedTile(freeform)).toBe('freeform');
        expect(selectedTile(setupWith({ meditationType: 'felt_sense' }))).toBe('on-my-mind');
    });

    it('is "Make your own" for a combination no card makes, the stock setup included', () => {
        expect(selectedTile(defaultSetup)).toBe(OWN_TILE);
        expect(selectedTile(setupWith({ meditationType: 'noting' }))).toBe(OWN_TILE);
        expect(selectedTile(setupWith({ focuses: ['body_sensations', 'emotions'], qualities: [], directiveness: 3 }))).toBe(OWN_TILE);
    });
});

describe('the length rocker', () => {
    it('reads the timer, and no reminder when none is set', () => {
        expect(lengthLabel(timerLength({ mode: 'timer', timerMin: 10 }))).toBe('10 min');
        expect(lengthLabel(timerLength({ mode: 'elapsed', timerMin: 10 }))).toBe('No reminder');
        expect(lengthLabel(timerLength({ mode: 'wall', timerMin: 30 }))).toBe('No reminder');
    });

    it('steps through its stops, with no timer below the first', () => {
        expect(stepLength(10, 1)).toBe(15);
        expect(stepLength(10, -1)).toBe(5);
        expect(stepLength(5, -1)).toBeNull();
        expect(stepLength(null, 1)).toBe(LENGTH_STOPS[0]);
        expect(stepLength(30, 1)).toBe(45);
    });

    it('steps from a length that is no stop to the nearest one that way', () => {
        expect(stepLength(12, 1)).toBe(15);
        expect(stepLength(12, -1)).toBe(10);
        expect(stepLength(3, -1)).toBeNull();
        expect(stepLength(120, -1)).toBe(90);
    });

    it('has nowhere to go past either end', () => {
        expect(stepLength(null, -1)).toBeUndefined();
        expect(stepLength(90, 1)).toBeUndefined();
        expect(stepLength(120, 1)).toBeUndefined();
    });
});

describe('ownSummary', () => {
    it('is the combination in exploration, guidance included, and the mode name elsewhere', () => {
        expect(ownSummary(setupWith({ focuses: ['inner_parts'], qualities: ['playful'], directiveness: 4 }))).toEqual([
            'Focus: parts',
            'Vibe: playful',
            'Guidance: 4 of 5',
        ]);
        expect(ownSummary(setupWith({ focuses: [], qualities: [] }))).toEqual(['Focus: open', 'Guidance: 3 of 5']);
        expect(ownSummary(setupWith({ meditationType: 'noting' }))).toEqual(['Noting']);
    });
});

describe('appliesLine', () => {
    it('names what typed in the form still shapes the session', () => {
        expect(appliesLine(defaultSetup)).toBeNull();
        expect(appliesLine(setupWith({ intention: 'rest' }))).toBe('Your intention still applies.');
        expect(appliesLine(setupWith({ customInstructions: 'slow' }))).toBe('Your special requests still apply.');
        expect(appliesLine(setupWith({ intention: 'rest', customInstructions: 'slow' }))).toBe(
            'Your intention and special requests still apply.'
        );
    });

    it('leaves out what the mode does not use', () => {
        expect(appliesLine(setupWith({ meditationType: 'felt_sense', customInstructions: 'slow' }))).toBeNull();
        expect(appliesLine(setupWith({ meditationType: 'felt_sense', intention: 'the job', customInstructions: 'slow' }))).toBe(
            'Your intention still applies.'
        );
        expect(appliesLine(setupWith({ meditationType: 'noting', customInstructions: 'slow' }))).toBeNull();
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
