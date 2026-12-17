/** The preset a session begins on (ui/src/presets.ts), over the person's own choices. */
import { describe, expect, it } from 'vitest';
import { presetInUse, withPreset } from '../ui/src/presets.js';
import { defaultSetup, type SessionSetup } from '../ui/src/settings.js';

const own: SessionSetup = {
    ...defaultSetup,
    focuses: ['emotions'],
    qualities: ['spacious'],
    directiveness: 5,
    intention: 'rest',
    intentionByMode: { exploration: 'rest' },
    selectedPreset: 'pleasant',
};

describe('withPreset', () => {
    it("puts the preset's choices on the session, with no intention, and leaves the setup alone", () => {
        const setup = { ...own, presetInUse: true };
        const before = structuredClone(setup);
        expect(withPreset(setup)).toEqual({
            ...setup,
            focuses: ['body_sensations', 'emotions'],
            qualities: ['playful', 'feeling_good'],
            directiveness: 3,
            intention: '',
        });
        expect(setup).toEqual(before);
    });

    it("runs the person's own when a preset is only remembered, in another mode, or gone from the list", () => {
        for (const setup of [
            own,
            { ...own, presetInUse: true, meditationType: 'felt_sense' as const },
            { ...own, presetInUse: true, selectedPreset: 'retired' },
        ]) {
            expect(withPreset(setup)).toBe(setup);
            expect(presetInUse(setup)).toBeNull();
        }
    });
});
