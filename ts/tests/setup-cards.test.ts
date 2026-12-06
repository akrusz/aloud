/**
 * What the setup screen's preset cards read off the form (ui/src/setup-cards.ts):
 * which face opens, which tile is picked, what "Yours" keeps, the reminder
 * rocker, and the lines around them. The face itself is DOM wiring over these.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SessionSetup } from '../ui/src/settings.js';
import type { YoursSnapshot } from '../ui/src/setup-cards.js';

// state.ts opens the shared store as it loads.
vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
});
const {
    OWN_TILE,
    YOURS_TILE,
    appliesLine,
    easySetupPulseDue,
    isUntouchedSetup,
    LENGTH_STOPS,
    lengthLabel,
    stepLength,
    timerLength,
    openingFace,
    ownSummary,
    parseYours,
    selectedTile,
    shownYours,
    voiceChipText,
    yoursToSave,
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

describe('openingFace', () => {
    it('is the face last used, whoever is here', () => {
        expect(openingFace('form', true)).toBe('form');
        expect(openingFace('cards', false)).toBe('cards');
    });

    it('with none stored, the cards before a first session and the form after', () => {
        expect(openingFace(null, true)).toBe('cards');
        expect(openingFace(null, false)).toBe('form');
        expect(openingFace('something else', false)).toBe('form');
    });
});

describe("Easy Setup's pulse", () => {
    const newcomer = { seen: null, storedFace: null, face: 'form', locked: false, touring: false } as const;

    it('is for someone on the form whom this device has never shown the cards', () => {
        expect(easySetupPulseDue(newcomer)).toBe(true);
    });

    it('comes once: not after it has played, or once the cards have shown', () => {
        expect(easySetupPulseDue({ ...newcomer, seen: '1' })).toBe(false);
    });

    it('is not for anyone who has switched faces by hand, which only the cards lead to', () => {
        expect(easySetupPulseDue({ ...newcomer, storedFace: 'form' })).toBe(false);
        expect(easySetupPulseDue({ ...newcomer, storedFace: 'cards' })).toBe(false);
    });

    it('waits while the cards show, a continuation holds the form, or the tour runs', () => {
        expect(easySetupPulseDue({ ...newcomer, face: 'cards' })).toBe(false);
        expect(easySetupPulseDue({ ...newcomer, locked: true })).toBe(false);
        expect(easySetupPulseDue({ ...newcomer, touring: true })).toBe(false);
    });
});

describe('"Yours"', () => {
    const custom = setupWith({ focuses: ['inner_parts', 'open_awareness'], qualities: ['playful'], directiveness: 5 });
    const snap = (over: Partial<YoursSnapshot> = {}): YoursSnapshot => ({
        mode: 'exploration',
        focuses: ['inner_parts'],
        qualities: ['playful'],
        guidance: 5,
        ...over,
    });
    const kept = snap();

    it('keeps a session begun on a combination no card makes, without open awareness', () => {
        expect(yoursToSave(custom)).toEqual(kept);
        expect(yoursToSave(setupWith({ meditationType: 'noting' }))).toMatchObject({ mode: 'noting' });
    });

    it('keeps nothing from a session begun on a card', () => {
        const unwind = setupWith({ focuses: ['body_sensations'], qualities: ['effortless', 'spacious'], directiveness: 2 });
        expect(yoursToSave(unwind)).toBeNull();
        expect(yoursToSave(setupWith({ meditationType: 'felt_sense', directiveness: 5 }))).toBeNull();
    });

    it('is the picked tile while the form holds it, and only then', () => {
        const yours = yoursToSave(custom);
        expect(selectedTile(custom, yours)).toBe(YOURS_TILE);
        expect(selectedTile(setupWith({ ...custom, directiveness: 4 }), yours)).toBe(OWN_TILE);
        expect(selectedTile(custom, null)).toBe(OWN_TILE);
    });

    it('outside exploration is the mode alone, as a card is', () => {
        const noting = yoursToSave(setupWith({ meditationType: 'noting', qualities: ['loving'] }));
        expect(selectedTile(setupWith({ meditationType: 'noting', qualities: [] }), noting)).toBe(YOURS_TILE);
    });

    it('gives way to a card that makes the same setup', () => {
        const freeform = snap({ focuses: ['body_sensations', 'emotions'], qualities: [], guidance: 4 });
        const asFreeform = setupWith({ focuses: ['emotions', 'body_sensations'], qualities: [], directiveness: 4 });
        expect(selectedTile(asFreeform, freeform)).toBe('freeform');
    });

    it('shows its tile only for a snapshot no card makes', () => {
        expect(shownYours(null)).toBeNull();
        expect(shownYours(kept)).toEqual(kept);
        expect(shownYours(snap({ focuses: ['body_sensations'], qualities: ['effortless', 'spacious'], guidance: 2 }))).toBeNull();
        expect(shownYours(snap({ mode: 'felt_sense' }))).toBeNull();
    });

    it('reads back what it wrote, and nothing malformed', () => {
        expect(parseYours(JSON.stringify(kept))).toEqual(kept);
        expect(parseYours(null)).toBeNull();
        expect(parseYours('not json')).toBeNull();
        expect(parseYours(JSON.stringify({ ...kept, mode: 'yoga' }))).toBeNull();
        expect(parseYours(JSON.stringify({ ...kept, focuses: ['open_awareness'] }))).toBeNull();
        expect(parseYours(JSON.stringify({ ...kept, qualities: ['grumpy'] }))).toBeNull();
        expect(parseYours(JSON.stringify({ ...kept, guidance: 9 }))).toBeNull();
    });
});

describe('the reminder rocker', () => {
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
