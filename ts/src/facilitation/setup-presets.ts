/**
 * The presets on the setup screen's steps (ui/src/setup-steps.ts):
 * explorations named by what the person wants, each one a setup the steps or
 * the full form could also make (focuses, vibes and guidance). The order here
 * is the order on screen.
 *
 * Names and lines are English; the UI passes them through t(), so a reworded
 * one needs its entry in ui/src/i18n/zh.ts re-keyed (tests/i18n.test.ts says
 * which).
 */

import type { BeginMode } from './begin-command.js';
import type { Focus, Quality } from './prompts.js';
import type { SetupFocus } from './setup-command.js';

/**
 * What a card answers to when said aloud (setup-command-presets.ts): whole
 * phrases, lowercase, zh in simplified characters. The words around them
 * ("let's do", "the ... one", 吧) are that file's, and so is the rule that the
 * whole utterance has to be the request.
 */
export interface SetupTileWords {
    en: readonly string[];
    zh: readonly string[];
}

interface PresetCard {
    id: string;
    name: string;
    /** On its card on the first step, half a phone's width for all but the
     *  first: kept short, as the first step has to fit a phone whole. */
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

/** A preset of the table below, with what it answers to by voice. */
export type SetupCard = SetupPreset & {
    /** Its name and the parts of the name that are its own. A renamed card
     *  needs these re-worded. */
    voice: SetupTileWords;
};

export const SETUP_PRESETS: readonly SetupCard[] = [
    {
        id: 'freeform',
        name: 'Freeform',
        line: 'Say what you’re noticing, and we’ll explore.',
        voice: {
            // Not "exploration" by itself, or 探索: that is the mode
            // (setup-command.ts), which opens its own steps.
            en: ['freeform', 'free form', 'freeform exploration', 'free form exploration', 'free exploration'],
            zh: ['自由探索', '自由'],
        },
        mode: 'exploration',
        focuses: ['body_sensations', 'emotions'],
        qualities: [],
        guidance: 4,
    },
    {
        id: 'unwind',
        name: 'Unwind',
        line: 'Float along with your body’s sensations.',
        voice: {
            en: ['unwind', 'unwinding'],
            zh: ['放松下来', '放松', '放松一下'],
        },
        mode: 'exploration',
        focuses: ['body_sensations'],
        qualities: ['effortless', 'spacious'],
        // Its introduction says it guides more than usual (session-intros.ts).
        guidance: 4,
    },
    {
        id: 'pleasant',
        name: 'Playful and pleasant',
        line: 'See what feels nice. Helpful for jhanas.',
        voice: {
            // "Playful" by itself is the card here, the vibe on the form.
            en: ['playful and pleasant', 'playful pleasant', 'playful', 'something pleasant', 'find something pleasant', 'pleasant'],
            zh: ['玩心与愉悦', '玩心和愉悦', '玩心愉悦', '找一点愉悦', '找点愉悦', '愉悦'],
        },
        mode: 'exploration',
        focuses: ['body_sensations', 'emotions'],
        qualities: ['playful', 'feeling_good'],
        guidance: 3,
    },
    {
        id: 'kindness',
        name: 'Kindness and love',
        line: 'Warmth and goodwill, for you and others.',
        voice: {
            en: ['kindness and love', 'kindness love', 'kindness', 'loving kindness', 'love'],
            zh: ['慈心'],
        },
        mode: 'exploration',
        focuses: ['emotions'],
        qualities: ['loving', 'feeling_good'],
        guidance: 3,
    },
    {
        id: 'parts-work',
        name: 'Parts work',
        line: 'Meet the many sides of yourself with care.',
        voice: {
            // IFS too: the people this card is for often know it by that name.
            en: ['parts work', 'parts', 'inner parts', 'ifs', 'i f s', 'internal family systems'],
            zh: ['内在部分工作', '部分工作', '内在部分', '部分'],
        },
        mode: 'exploration',
        focuses: ['inner_parts'],
        qualities: ['compassionate'],
        guidance: 3,
    },
];

/** The first step's three cards, as SetupCard.voice, by the step each opens
 *  (`build` is Exploration's own). */
export const START_CARD_VOICE: Readonly<Record<'build' | 'presets' | 'types', SetupTileWords>> = {
    build: {
        en: [
            'custom', 'custom exploration', 'custom meditation', 'customize', 'customise', 'build your own', 'build my own', 'make your own',
            'make my own', 'my own',
        ],
        zh: ['自定义', '自定义探索', '自定义冥想', '自己搭配', '我自己搭配', '自己定制', '定制'],
    },
    presets: {
        en: ['presets', 'preset', 'preset explorations', 'recommended'],
        zh: ['预设', '推荐'],
    },
    types: {
        en: ['other types', 'other', 'others', 'other modes', 'other meditation types', 'other types of meditation', 'more types', 'other meditations'],
        zh: ['其他方式', '其他', '其他冥想方式', '其他冥想', '其他模式', '更多方式'],
    },
};

/** What to tell a recognizer to expect for the cards: each one's full name
 *  (setup-command.ts setupVocabulary, the phone recognizers' phrase lists). */
export function setupPresetPhrases(language: 'en' | 'zh'): string[] {
    return [...SETUP_PRESETS.map((preset) => preset.voice), ...Object.values(START_CARD_VOICE)].map((words) => words[language][0]!);
}

/** What a preset is matched against: the setup form as it stands. */
export interface SetupPresetState {
    /** A ModeSpec id, which may be one no preset or spoken command names. */
    mode: string;
    focuses: readonly Focus[];
    qualities: readonly Quality[];
    guidance: number;
}

function sameSet(have: readonly string[], want: readonly string[]): boolean {
    return have.length === want.length && want.every((v) => have.includes(v));
}

/** Whether the setup is this preset. Open awareness has no card on the setup
 *  screen, so a stored one doesn't count against a match. */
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
