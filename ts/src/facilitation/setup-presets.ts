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

/**
 * What a tile answers to when said aloud on the cards face
 * (setup-command-cards.ts): whole phrases, lowercase, zh in simplified
 * characters. The words around them ("let's do", "the ... one", 吧) are that
 * file's, and so is the rule that the whole utterance has to be the request.
 */
export interface SetupTileWords {
    en: readonly string[];
    zh: readonly string[];
}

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

/** A preset of the table below, with what it answers to by voice. */
export type SetupCard = SetupPreset & {
    /** Its name and the parts of the name that are its own. A renamed card
     *  needs these re-worded, and its spoken answer too (`card-<id>` in
     *  setup-lines.ts). */
    voice: SetupTileWords;
};

export const SETUP_PRESETS: readonly SetupCard[] = [
    {
        id: 'freeform',
        name: 'Freeform exploration',
        line: 'Say what you’re noticing. I’ll follow your vibe.',
        voice: {
            // "Exploration" by itself too: no other card has it. "Exploration
            // mode" is still the mode (setup-command.ts).
            en: ['freeform exploration', 'free form exploration', 'freeform', 'free form', 'free exploration', 'exploration'],
            zh: ['自由探索', '自由', '探索'],
        },
        mode: 'exploration',
        focuses: ['body_sensations', 'emotions'],
        qualities: [],
        guidance: 4,
    },
    {
        id: 'unwind',
        name: 'Unwind',
        line: 'Float along with whatever sensations are happening in your body.',
        voice: {
            en: ['unwind', 'unwinding'],
            zh: ['放松下来', '放松', '放松一下'],
        },
        mode: 'exploration',
        focuses: ['body_sensations'],
        qualities: ['effortless', 'spacious'],
        guidance: 2,
    },
    {
        id: 'pleasant',
        name: 'Playful & pleasant',
        line: 'See what feels nice right now. Helpful for jhanas.',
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
        name: 'Kindness',
        line: 'Warmth, love, and goodwill toward yourself and others.',
        voice: {
            en: ['kindness', 'loving kindness'],
            zh: ['慈心'],
        },
        mode: 'exploration',
        focuses: ['emotions'],
        qualities: ['loving', 'feeling_good'],
        guidance: 3,
    },
    {
        id: 'on-my-mind',
        name: 'Something on my mind',
        line: 'Take one thing and listen to your own body’s wisdom.',
        voice: {
            en: [
                'something on my mind', "something's on my mind", "there's something on my mind", "i've got something on my mind",
                'on my mind',
            ],
            // 心理 sounds the same as 心里.
            zh: ['心里有件事', '我心里有件事', '心里有事', '我心里有事'],
        },
        mode: 'felt_sense',
    },
    {
        id: 'parts-work',
        name: 'Parts work',
        line: 'Meet the different perspectives inside you with compassion.',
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

/** The tiles on the cards face that are not presets, by the id the face
 *  picks them by (ui/src/setup-cards.ts): Yours, the last session's own
 *  combination, and Make your own, which opens the full form. */
export type SetupTile = 'yours' | 'own';

/** What those two answer to, as SetupCard.voice. */
export const SETUP_TILE_VOICE: Readonly<Record<SetupTile, SetupTileWords>> = {
    yours: {
        en: [
            'yours', 'mine', 'my settings', 'my last settings', 'my saved settings', 'saved settings', 'last settings',
            'previous settings', 'my previous settings', 'last session', 'my last session', 'last time',
            'same as last time', 'same as last session', 'like last time', 'the usual', 'my usual',
        ],
        zh: [
            '我的设置', '上次的设置', '上一次的设置', '上次的', '上次那样', '跟上次一样', '和上次一样', '照上次', '用上次的', '老样子',
        ],
    },
    own: {
        en: [
            'make your own', 'make my own', 'my own', 'customize', 'customise', 'custom', 'customize it', 'full setup',
            'more options', 'all the options', 'all options',
        ],
        zh: ['自己搭配', '我自己搭配', '自定义', '自己定制', '定制', '自己设置', '完整设置', '更多选项'],
    },
};

/** The full form's way back to the cards, the button named Easy Setup. */
export const EASY_SETUP_VOICE: SetupTileWords = {
    en: ['easy setup', 'easy set up', 'simple setup', 'presets', 'preset cards', 'cards'],
    zh: ['简易设置', '简单设置', '预设', '卡片'],
};

/** What to tell a recognizer to expect for the tiles: each one's full name
 *  (setup-command.ts setupVocabulary, the phone recognizers' phrase lists). */
export function setupTilePhrases(language: 'en' | 'zh'): string[] {
    return [
        ...SETUP_PRESETS.map((preset) => preset.voice[language][0]!),
        SETUP_TILE_VOICE.own[language][0]!,
        EASY_SETUP_VOICE[language][0]!,
    ];
}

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
