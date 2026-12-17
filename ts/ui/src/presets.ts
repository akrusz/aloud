/**
 * The preset a setup runs on (core SETUP_PRESETS). Picking one changes none of
 * the person's own choices: it is applied to the copy a session begins on.
 */

import { SETUP_PRESETS, setupPresetChanges, type SetupCard } from '../../src/facilitation/index.js';
import type { SessionSetup } from './settings.js';

export function selectedPreset(setup: Readonly<SessionSetup>): SetupCard | null {
    return SETUP_PRESETS.find((p) => p.id === setup.selectedPreset) ?? null;
}

/** The preset a session begun now would run on, or null for none. */
export function presetInUse(setup: Readonly<SessionSetup>): SetupCard | null {
    return setup.presetInUse && setup.meditationType === 'exploration' ? selectedPreset(setup) : null;
}

/** The setup to begin a session on: the preset's choices over the person's
 *  own, and no intention, since the presets ask for none. */
export function withPreset(setup: SessionSetup): SessionSetup {
    const preset = presetInUse(setup);
    if (!preset) return setup;
    const { focuses, qualities, guidance } = setupPresetChanges(preset);
    return {
        ...setup,
        focuses: focuses ?? setup.focuses,
        qualities: qualities ?? setup.qualities,
        directiveness: guidance ?? setup.directiveness,
        intention: '',
    };
}
