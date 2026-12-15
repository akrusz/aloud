/**
 * What the setup screen's preset cards read off the form (ui/src/setup-cards.ts):
 * which face opens, which card is picked, what each face keeps of its own, the
 * reminder rocker, and the lines around them. The face itself is DOM wiring
 * over these.
 */
import { describe, expect, it, vi } from 'vitest';
import type { SessionSetup } from '../ui/src/settings.js';
import type { FaceStash, FormSetup, Painted } from '../ui/src/setup-cards.js';
import { SETUP_PRESETS, setupPresetChanges, type SetupPreset } from '../src/facilitation/index.js';

// state.ts opens the shared store as it loads.
vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => undefined,
    removeItem: () => undefined,
});
const {
    CARD_PINS,
    cardsTake,
    cardToShow,
    easySetupPulseDue,
    formSetupOf,
    hasTyped,
    isUntouchedSetup,
    keepAsForm,
    LENGTH_STOPS,
    lengthLabel,
    stepLength,
    timerLength,
    openingFace,
    orbHop,
    parseFormSetup,
    presetSweepAt,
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

    it('is none for a combination no card makes, the stock setup included', () => {
        expect(selectedTile(defaultSetup)).toBeNull();
        expect(selectedTile(setupWith({ meditationType: 'noting' }))).toBeNull();
        expect(selectedTile(setupWith({ focuses: ['body_sensations', 'emotions'], qualities: [], directiveness: 3 }))).toBeNull();
    });
});

describe('presetSweepAt', () => {
    it('gives the six preset cards their own stops, and any other count an even run', () => {
        expect(SETUP_PRESETS.map((_, i, all) => presetSweepAt(i, all.length))).toEqual([0, 0.15, 0.325, 0.5, 0.75, 1]);
        expect([0, 1, 2, 3, 4].map((i) => presetSweepAt(i, 5))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    });
});

describe('orbHop', () => {
    /** A preset put on `setup` as a tap puts it (applyPreset): the mode, then
     *  the focuses, the vibes and the guidance, each setter repainting the
     *  cards, and a paint at the end. The tile each of those paints reads. */
    function tapPaints(setup: SessionSetup, preset: SetupPreset): { after: SessionSetup; tiles: (string | null)[] } {
        const changes = setupPresetChanges(preset);
        const steps: Partial<SessionSetup>[] = [
            { meditationType: changes.mode },
            ...(changes.focuses ? [{ focuses: changes.focuses as SessionSetup['focuses'] }] : []),
            ...(changes.qualities ? [{ qualities: changes.qualities }] : []),
            ...(changes.guidance !== undefined ? [{ directiveness: changes.guidance }] : []),
            {},
        ];
        let after = setup;
        const tiles = steps.map((step) => {
            after = { ...after, ...step };
            return selectedTile(after);
        });
        return { after, tiles };
    }

    const exploration = SETUP_PRESETS.filter((p) => p.mode === 'exploration');

    it('takes the orb from the card left to the card picked, for every pair of cards', () => {
        for (const a of SETUP_PRESETS) {
            for (const b of SETUP_PRESETS) {
                if (a === b) continue;
                // A mode-only card keeps the exploration choices made before
                // it: a third card's, so they are not already b's.
                const third = exploration.find((p) => p !== a && p !== b)!;
                const onA = tapPaints(tapPaints(defaultSetup, third).after, a).after;
                expect(selectedTile(onA)).toBe(a.id);
                let painted: Painted = { tile: a.id, shown: true };
                const hops: { from: string; to: string | null }[] = [];
                for (const tile of tapPaints(onA, b).tiles) {
                    const hop = orbHop(painted, tile, true);
                    if (hop.from !== null) hops.push({ from: hop.from, to: tile });
                    painted = hop.painted;
                }
                // Each hop after the first sets out from where the orb is in
                // flight (orb-flight.ts flyOrb), so the trip runs a to b.
                expect(hops[0]?.from, `${a.id} -> ${b.id}`).toBe(a.id);
                expect(hops.at(-1)?.to, `${a.id} -> ${b.id}`).toBe(b.id);
                expect(painted.tile).toBe(b.id);
            }
        }
    });

    it('keeps the card the orb is on through a setup that matches none', () => {
        const kindness: Painted = { tile: 'kindness', shown: true };
        expect(orbHop(kindness, null, true)).toEqual({ from: null, painted: kindness });
        expect(orbHop(kindness, 'pleasant', true).from).toBe('kindness');
    });

    it('does not hop while the cards are hidden, nor as they come or go', () => {
        expect(orbHop({ tile: 'kindness', shown: false }, 'unwind', true).from).toBeNull();
        expect(orbHop({ tile: 'kindness', shown: true }, 'unwind', false).from).toBeNull();
        expect(orbHop(null, 'unwind', true).from).toBeNull();
        expect(orbHop({ tile: 'unwind', shown: true }, 'unwind', true).from).toBeNull();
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
    const newcomer = { seen: null, face: 'form', locked: false, touring: false } as const;

    it('is for the first time the form shows on this device', () => {
        expect(easySetupPulseDue(newcomer)).toBe(true);
    });

    it('comes once', () => {
        expect(easySetupPulseDue({ ...newcomer, seen: '1' })).toBe(false);
    });

    it('waits while the cards show, a continuation holds the form, or the tour runs', () => {
        expect(easySetupPulseDue({ ...newcomer, face: 'cards' })).toBe(false);
        expect(easySetupPulseDue({ ...newcomer, locked: true })).toBe(false);
        expect(easySetupPulseDue({ ...newcomer, touring: true })).toBe(false);
    });
});

describe('the two faces\' own setups', () => {
    const none: FaceStash = { card: null, form: null };
    const unwind = setupWith({ focuses: ['body_sensations'], qualities: ['effortless', 'spacious'], directiveness: 2 });
    const custom = setupWith({
        focuses: ['inner_parts', 'open_awareness'],
        qualities: ['playful'],
        directiveness: 5,
        verbosity: 'low',
        feltSenseCheckins: false,
        feltSensePace: 4,
    });
    const kept: FormSetup = {
        meditationType: 'exploration',
        focuses: ['inner_parts', 'open_awareness'],
        qualities: ['playful'],
        directiveness: 5,
        verbosity: 'low',
        feltSenseCheckins: false,
        feltSensePace: 4,
        intentionByMode: { felt_sense: 'the job' },
        customInstructions: 'slow',
    };
    const formsOwn = { verbosity: 'low', feltSenseCheckins: false, feltSensePace: 4 } as const;
    // As an older build stored it, before the form kept CARD_PINS' fields.
    const older = Object.fromEntries(Object.entries(kept).filter(([key]) => !(key in CARD_PINS)));

    it('the form keeps all of its setup, open awareness and what was typed included', () => {
        expect(formSetupOf(setupWith({ ...custom, intentionByMode: { felt_sense: 'the job' }, customInstructions: 'slow' }))).toEqual(kept);
    });

    it('reads back what it wrote, and nothing malformed', () => {
        expect(parseFormSetup(JSON.stringify(kept), defaultSetup)).toEqual(kept);
        expect(parseFormSetup(null, defaultSetup)).toBeNull();
        expect(parseFormSetup('not json', defaultSetup)).toBeNull();
        for (const bad of [
            { meditationType: 'yoga' },
            { focuses: ['elbows'] },
            { qualities: ['grumpy'] },
            { directiveness: 9 },
            { verbosity: 'endless' },
            { feltSenseCheckins: 'yes' },
            { feltSensePace: 0 },
            { intentionByMode: { exploration: 3 } },
            { customInstructions: undefined },
        ]) {
            expect(parseFormSetup(JSON.stringify({ ...kept, ...bad }), defaultSetup), JSON.stringify(bad)).toBeNull();
        }
    });

    it('reads one stored before it kept response length and check-ins, taking those from the setup as the screen loads', () => {
        expect(parseFormSetup(JSON.stringify(older), custom)).toEqual(kept);
        // What it kept wins over the live setup, pinned by the cards or not.
        expect(parseFormSetup(JSON.stringify(kept), defaultSetup)).toMatchObject(formsOwn);
    });

    describe('response length and felt sense\'s check-ins on the cards', () => {
        const formLive = setupWith({ ...custom, intentionByMode: { felt_sense: 'the job' }, customInstructions: 'slow' });

        it('a card session runs on the defaults when the form had others', () => {
            const taken = cardsTake(formLive);
            expect(taken).toMatchObject({ ...CARD_PINS, intentionByMode: {}, customInstructions: '' });
            expect(CARD_PINS).toEqual({
                verbosity: defaultSetup.verbosity,
                feltSenseCheckins: defaultSetup.feltSenseCheckins,
                feltSensePace: defaultSetup.feltSensePace,
            });
            // The rest is the card's to set, as before.
            expect(taken).toMatchObject({ focuses: formLive.focuses, qualities: formLive.qualities, directiveness: 5 });
        });

        it('leaves a setup that is the cards\' already alone', () => {
            expect(cardsTake(unwind)).toBeNull();
            expect(cardsTake(setupWith({ ...unwind, verbosity: 'high' }))).toMatchObject(CARD_PINS);
            expect(cardsTake(setupWith({ ...unwind, feltSensePace: 5 }))).toMatchObject(CARD_PINS);
            expect(cardsTake(setupWith({ ...unwind, intention: 'rest' }))).toMatchObject({ intentionByMode: {} });
        });

        it('switching back to the form puts the form\'s own back', () => {
            // Leaving the form keeps it (show, keepForm); the cards then pin.
            const stored = JSON.stringify(formSetupOf(formLive));
            const onCards = setupWith({ ...formLive, ...cardsTake(formLive) });
            expect(onCards).toMatchObject(CARD_PINS);
            // The form takes back what it kept, even read again after a reload.
            expect(parseFormSetup(stored, onCards)).toMatchObject(formsOwn);
        });

        it('opening straight on the cards keeps the form\'s before pinning them', () => {
            // A form setup from an older build: the three come from the setup
            // as it loads, and are stored again before the cards pin it.
            const stash = parseFormSetup(JSON.stringify(older), formLive);
            expect(stash).toMatchObject(formsOwn);
            const pinned = setupWith({ ...formLive, ...cardsTake(formLive) });
            expect(parseFormSetup(JSON.stringify(stash), pinned)).toMatchObject(formsOwn);
            // None stored, and the live setup the form's (keepAsForm): kept whole.
            expect(keepAsForm(formLive, none)).toBe(true);
            expect(formSetupOf(formLive)).toMatchObject(formsOwn);
        });
    });

    it('the cards show the card picked last, else the one the setup makes, else the first', () => {
        expect(cardToShow({ card: 'kindness', form: null }, unwind)?.id).toBe('kindness');
        expect(cardToShow(none, unwind)?.id).toBe('unwind');
        expect(cardToShow(none, custom)?.id).toBe('freeform');
        expect(cardToShow({ card: 'gone', form: null }, custom)?.id).toBe('freeform');
    });

    it('notices an intention or special requests', () => {
        expect(hasTyped(defaultSetup)).toBe(false);
        expect(hasTyped(setupWith({ intention: 'rest' }))).toBe(true);
        expect(hasTyped(setupWith({ intentionByMode: { felt_sense: 'the job' } }))).toBe(true);
        expect(hasTyped(setupWith({ customInstructions: 'slow' }))).toBe(true);
        expect(hasTyped(setupWith({ customInstructions: '  ' }))).toBe(false);
    });

    describe('opening on the cards with no form setup kept', () => {
        it('keeps the live setup as the form\'s when the form made it', () => {
            expect(keepAsForm(custom, none)).toBe(true);
            expect(keepAsForm(setupWith({ ...unwind, intention: 'rest' }), none)).toBe(true);
        });

        it('not when a card makes it with nothing typed, or nobody has touched it', () => {
            expect(keepAsForm(unwind, none)).toBe(false);
            expect(keepAsForm(defaultSetup, none)).toBe(false);
            // A card's or a fresh install's, but with something the cards pin moved.
            expect(keepAsForm(setupWith({ ...unwind, verbosity: 'low' }), none)).toBe(true);
            expect(keepAsForm({ ...defaultSetup, feltSenseCheckins: false }, none)).toBe(true);
        });

        it('not when the form has kept its own already', () => {
            expect(keepAsForm(custom, { card: null, form: kept })).toBe(false);
        });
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
