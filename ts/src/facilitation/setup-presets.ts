/**
 * The preset cards on the setup screen (ui/src/setup-cards.ts): sessions named
 * by what the person wants, each one a setup the full form could also make.
 * The order here is the order on screen, and the first is the one a fresh
 * install starts on.
 *
 * An exploration preset is a whole combination: focuses, vibes and guidance.
 * A preset in any other mode is the mode alone, since felt sense keeps its own
 * arc and composes none of those (FELT_SENSE_MODE.composes).
 *
 * Names and lines are English; the UI passes them through t(), so a reworded
 * one needs its entry in ui/src/i18n/zh.ts re-keyed (tests/i18n.test.ts says
 * which).
 */

import type { BeginMode } from './begin-command.js';
import type { Focus, Quality } from './prompts.js';
import type { SetupFocus } from './setup-command.js';

interface PresetCard {
    id: string;
    name: string;
    line: string;
}

export type SetupPreset =
    | (PresetCard & {
          mode: 'exploration';
          focuses: readonly SetupFocus[];
          qualities: readonly Quality[];
          /** 1 (following) to GUIDANCE_STOPS (directing). */
          guidance: number;
      })
    | (PresetCard & { mode: Exclude<BeginMode, 'exploration'> });

export const SETUP_PRESETS: readonly SetupPreset[] = [
    {
        id: 'freeform',
        name: 'Freeform exploration',
        line: 'Say what you’re noticing, and the facilitator follows your vibes.',
        mode: 'exploration',
        focuses: ['body_sensations', 'emotions'],
        qualities: [],
        guidance: 4,
    },
    {
        id: 'unwind',
        name: 'Unwind',
        line: 'Float along with whatever sensations are happening in your body.',
        mode: 'exploration',
        focuses: ['body_sensations'],
        qualities: ['effortless', 'spacious'],
        guidance: 2,
    },
    {
        id: 'pleasant',
        name: 'Find something pleasant',
        line: 'Playfully see what feels nice right now. Helpful for jhanas.',
        mode: 'exploration',
        focuses: ['body_sensations', 'emotions'],
        qualities: ['playful', 'feeling_good'],
        guidance: 3,
    },
    {
        id: 'kindness',
        name: 'Kindness',
        line: 'Warmth, love, and goodwill toward yourself and others.',
        mode: 'exploration',
        focuses: ['emotions'],
        qualities: ['loving', 'feeling_good'],
        guidance: 3,
    },
    {
        id: 'on-my-mind',
        name: 'Something on my mind',
        line: 'Take one thing and listen to your own body’s wisdom on it.',
        mode: 'felt_sense',
    },
    {
        id: 'parts-work',
        name: 'Parts work',
        line: 'Meet the different perspectives inside you with compassion.',
        mode: 'exploration',
        focuses: ['inner_parts'],
        qualities: ['compassionate'],
        guidance: 3,
    },
];

/** What a preset is matched against: the setup form as it stands. */
export interface SetupPresetState {
    mode: BeginMode;
    focuses: readonly Focus[];
    qualities: readonly Quality[];
    guidance: number;
}

function sameSet(have: readonly string[], want: readonly string[]): boolean {
    return have.length === want.length && want.every((v) => have.includes(v));
}

/** Whether the setup is this preset. Open awareness has no card on the setup
 *  screen, so a stored one doesn't count against a match (views/setup.ts
 *  paintPresets reads the explainer's combinations the same way). */
export function presetMatches(preset: SetupPreset, state: SetupPresetState): boolean {
    if (state.mode !== preset.mode) return false;
    if (preset.mode !== 'exploration') return true;
    return (
        sameSet(
            state.focuses.filter((f) => f !== 'open_awareness'),
            preset.focuses
        ) &&
        sameSet(state.qualities, preset.qualities) &&
        state.guidance === preset.guidance
    );
}

/** The preset the setup is, or null when it is a combination of its own. */
export function matchSetupPreset(
    state: SetupPresetState,
    presets: readonly SetupPreset[] = SETUP_PRESETS
): SetupPreset | null {
    return presets.find((preset) => presetMatches(preset, state)) ?? null;
}

/** What choosing a preset changes. A mode-only preset leaves the exploration
 *  choices as they were, for whenever the person goes back to them. */
export interface SetupPresetChanges {
    mode: BeginMode;
    focuses?: SetupFocus[];
    qualities?: Quality[];
    guidance?: number;
}

export function setupPresetChanges(preset: SetupPreset): SetupPresetChanges {
    if (preset.mode !== 'exploration') return { mode: preset.mode };
    return {
        mode: preset.mode,
        focuses: [...preset.focuses],
        qualities: [...preset.qualities],
        guidance: preset.guidance,
    };
}
