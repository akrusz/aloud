/**
 * The setup screen's preset cards (core setup-presets.ts): a table Alex edits
 * by hand, so it is checked for values the form can hold and for two cards
 * that would read as picked at once.
 */
import { describe, expect, it } from 'vitest';
import {
    FOCUS_PROMPTS,
    GUIDANCE_STOPS,
    QUALITY_PROMPTS,
    SETUP_PRESETS,
    matchSetupPreset,
    presetMatches,
    setupPresetChanges,
    type SetupPreset,
    type SetupPresetState,
} from '../src/facilitation/index.js';

const SETUP_FOCUSES = Object.keys(FOCUS_PROMPTS).filter((f) => f !== 'open_awareness');
const QUALITIES = Object.keys(QUALITY_PROMPTS);

/** The setup a preset leaves behind, from a form that held something else. */
function stateAfter(preset: SetupPreset): SetupPresetState {
    const before: SetupPresetState = { mode: 'noting', focuses: ['inner_parts'], qualities: ['loving'], guidance: 5 };
    const changes = setupPresetChanges(preset);
    return {
        mode: changes.mode,
        focuses: changes.focuses ?? before.focuses,
        qualities: changes.qualities ?? before.qualities,
        guidance: changes.guidance ?? before.guidance,
    };
}

describe('the preset table', () => {
    it('has unique ids and names, and copy with no em-dashes', () => {
        expect(new Set(SETUP_PRESETS.map((p) => p.id)).size).toBe(SETUP_PRESETS.length);
        expect(new Set(SETUP_PRESETS.map((p) => p.name)).size).toBe(SETUP_PRESETS.length);
        for (const p of SETUP_PRESETS) {
            expect(p.name.trim(), p.id).not.toBe('');
            expect(p.line.trim(), p.id).not.toBe('');
            expect(`${p.name} ${p.line}`, p.id).not.toMatch(/[—–]/);
        }
    });

    it('holds only values the setup form offers', () => {
        for (const p of SETUP_PRESETS) {
            if (p.mode !== 'exploration') continue;
            expect(new Set(p.focuses).size, p.id).toBe(p.focuses.length);
            expect(new Set(p.qualities).size, p.id).toBe(p.qualities.length);
            for (const f of p.focuses) expect(SETUP_FOCUSES, p.id).toContain(f);
            for (const q of p.qualities) expect(QUALITIES, p.id).toContain(q);
            expect(Number.isInteger(p.guidance), p.id).toBe(true);
            expect(p.guidance, p.id).toBeGreaterThanOrEqual(1);
            expect(p.guidance, p.id).toBeLessThanOrEqual(GUIDANCE_STOPS);
        }
    });

    it('starts on an exploration preset, which is what a fresh install is given', () => {
        expect(SETUP_PRESETS[0]?.mode).toBe('exploration');
    });

    it('never has two presets that match the same setup', () => {
        for (const p of SETUP_PRESETS) {
            const state = stateAfter(p);
            const matching = SETUP_PRESETS.filter((q) => presetMatches(q, state)).map((q) => q.id);
            expect(matching, p.id).toEqual([p.id]);
        }
    });
});

describe('matchSetupPreset', () => {
    const freeform = SETUP_PRESETS.find((p) => p.id === 'freeform')!;

    it('finds the preset a setup was left in by choosing it', () => {
        for (const p of SETUP_PRESETS) expect(matchSetupPreset(stateAfter(p))?.id).toBe(p.id);
    });

    it('reads focuses and vibes as sets, and ignores a stored open awareness', () => {
        const state: SetupPresetState = {
            mode: 'exploration',
            focuses: ['open_awareness', 'emotions', 'body_sensations'],
            qualities: [],
            guidance: 4,
        };
        expect(matchSetupPreset(state)?.id).toBe(freeform.id);
    });

    it('is no preset when one choice differs', () => {
        const base: SetupPresetState = { mode: 'exploration', focuses: ['body_sensations', 'emotions'], qualities: [], guidance: 4 };
        expect(matchSetupPreset(base)?.id).toBe(freeform.id);
        expect(matchSetupPreset({ ...base, guidance: 3 })).toBeNull();
        expect(matchSetupPreset({ ...base, qualities: ['playful'] })).toBeNull();
        expect(matchSetupPreset({ ...base, focuses: ['emotions'] })).toBeNull();
        expect(matchSetupPreset({ ...base, mode: 'noting' })).toBeNull();
    });

    it('matches a mode-only preset on the mode alone', () => {
        const state: SetupPresetState = { mode: 'felt_sense', focuses: [], qualities: ['playful'], guidance: 1 };
        expect(matchSetupPreset(state)?.id).toBe('on-my-mind');
    });
});

describe('setupPresetChanges', () => {
    it('gives an exploration preset whole, in copies the form may keep', () => {
        const parts = SETUP_PRESETS.find((p) => p.id === 'parts-work')!;
        const changes = setupPresetChanges(parts);
        expect(changes).toEqual({ mode: 'exploration', focuses: ['inner_parts'], qualities: ['compassionate'], guidance: 3 });
        changes.focuses?.push('emotions');
        expect(setupPresetChanges(parts).focuses).toEqual(['inner_parts']);
    });

    it('gives a mode-only preset as the mode and nothing else', () => {
        const mind = SETUP_PRESETS.find((p) => p.id === 'on-my-mind')!;
        expect(setupPresetChanges(mind)).toEqual({ mode: 'felt_sense' });
    });
});
