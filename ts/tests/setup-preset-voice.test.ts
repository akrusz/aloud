/**
 * The presets said aloud (core setup-command-presets.ts): the words kept beside
 * each card (setup-presets.ts), read before the form's grammar. On a step
 * of cards every card word counts; elsewhere a preset's full name still chooses
 * it, and its short forms the grammar reads stay the grammar's.
 */
import { describe, expect, it } from 'vitest';
import {
    SETUP_PRESETS,
    START_CARD_VOICE,
    nearestPresetWord,
    parseBeginRequest,
    parseSetupCommand,
    parseSetupPreset,
    setupVocabulary,
    type SetupPresetPick,
} from '../src/facilitation/index.js';
import { toSimplified } from '../src/facilitation/zh-script.js';
import { ZH } from '../ui/src/i18n/zh.js';
import { NEGATIVES, PROSE } from '../scripts/setup-voice/phrases.js';

const preset = (id: string): SetupPresetPick => ({ kind: 'preset', id });
const build: SetupPresetPick = { kind: 'build' };
const onCards = (text: string): SetupPresetPick | null => parseSetupPreset(text, true);
const elsewhere = (text: string): SetupPresetPick | null => parseSetupPreset(text, false);

const tiles = [
    ...SETUP_PRESETS.map((p) => ({ pick: preset(p.id), words: p.voice })),
    ...(['build', 'presets', 'types'] as const).map((kind) => ({ pick: { kind }, words: START_CARD_VOICE[kind] })),
];

describe('the words beside the cards', () => {
    it('give every preset words in both languages, its name first', () => {
        for (const p of SETUP_PRESETS) {
            // A renamed card fails here until its words follow the name.
            expect(p.voice.en[0], p.id).toBe(p.name.toLowerCase());
            expect(p.voice.zh[0], p.id).toBe(ZH[p.name]);
            expect(ZH[p.line], p.id).toBeTruthy();
        }
        for (const [kind, name] of [['build', 'Custom Exploration'], ['presets', 'Recommended Explorations'], ['types', 'Other meditation types']] as const) {
            expect(START_CARD_VOICE[kind].en[0]).toBe(name.toLowerCase());
            expect(START_CARD_VOICE[kind].zh[0]).toBe(ZH[name]);
        }
    });

    it('are written the way the parser reads them', () => {
        for (const tile of tiles) {
            for (const phrase of tile.words.en) {
                expect(phrase, phrase).toBe(phrase.toLowerCase().trim());
                expect(phrase, phrase).toMatch(/^[a-z' ]+$/);
                expect(phrase, phrase).not.toMatch(/\b(?:begin|start)\b/);
            }
            for (const phrase of tile.words.zh) {
                expect(phrase, phrase).toMatch(/^[㐀-鿿]+$/u);
                expect(toSimplified(phrase), phrase).toBe(phrase);
                expect(phrase, phrase).not.toMatch(/开始/);
            }
        }
    });

    it('never let two cards claim the same phrase', () => {
        for (const lang of ['en', 'zh'] as const) {
            const owner = new Map<string, string>();
            for (const tile of tiles) {
                const who = JSON.stringify(tile.pick);
                for (const phrase of tile.words[lang]) {
                    expect(owner.get(phrase) ?? who, `${lang} "${phrase}"`).toBe(who);
                    owner.set(phrase, who);
                }
            }
        }
    });

    it('choose their own card on a step of cards, alone and inside the words people pick with', () => {
        for (const tile of tiles) {
            for (const phrase of tile.words.en) {
                expect(onCards(phrase), phrase).toEqual(tile.pick);
                expect(onCards(`${phrase[0]!.toUpperCase()}${phrase.slice(1)}.`), phrase).toEqual(tile.pick);
                expect(onCards(`okay, let's do ${phrase}, please`), phrase).toEqual(tile.pick);
                expect(onCards(`um, ${phrase}`), phrase).toEqual(tile.pick);
            }
            for (const phrase of tile.words.zh) {
                expect(onCards(phrase), phrase).toEqual(tile.pick);
                expect(onCards(`${phrase}。`), phrase).toEqual(tile.pick);
                expect(onCards(`好的，${phrase}吧`), phrase).toEqual(tile.pick);
            }
        }
    });

    it('go to the phone recognizers as phrases, and leave the measured prompt alone', () => {
        expect(setupVocabulary('en').phrases).toEqual(
            expect.arrayContaining(['freeform', 'unwind', 'playful and pleasant', 'kindness and love', 'parts work', 'custom exploration', 'other meditation types'])
        );
        expect(setupVocabulary('zh').phrases).toEqual(expect.arrayContaining(['自由探索', '放松下来', '慈心', '自定义探索']));
        expect(setupVocabulary('en').prompt).not.toMatch(/unwind|kindness|freeform/i);
        expect(setupVocabulary('zh').prompt).toBeNull();
    });
});

describe('a card by name, on a step of cards', () => {
    it('takes the full names and the parts of them that are their own', () => {
        const cases: Array<[string, SetupPresetPick]> = [
            ['Freeform exploration.', preset('freeform')],
            ['Freeform.', preset('freeform')],
            ['Free form.', preset('freeform')],
            ['Free-form exploration.', preset('freeform')],
            ['Unwind.', preset('unwind')],
            ["Let's unwind.", preset('unwind')],
            ['I want to unwind.', preset('unwind')],
            ['The unwind one, please.', preset('unwind')],
            ['Playful and pleasant.', preset('pleasant')],
            ['Playful.', preset('pleasant')],
            ['Find something pleasant.', preset('pleasant')],
            ['Pleasant.', preset('pleasant')],
            ['Kindness and love.', preset('kindness')],
            ['Love.', preset('kindness')],
            ['Loving kindness.', preset('kindness')],
            ['Parts work.', preset('parts-work')],
            ['Parts.', preset('parts-work')],
            ['Inner parts.', preset('parts-work')],
            ['IFS.', preset('parts-work')],
            ['Can we do parts work?', preset('parts-work')],
            ['Custom Exploration.', build],
            ['Custom meditation.', build],
            ['Build your own.', build],
            ['Recommended Explorations.', { kind: 'presets' }],
            ['Presets.', { kind: 'presets' }],
            ['Show me the presets.', { kind: 'presets' }],
            ['Other types.', { kind: 'types' }],
            ['Other meditation types, please.', { kind: 'types' }],
            ['Make my own.', build],
            ['Customize.', build],
        ];
        for (const [said, pick] of cases) expect(onCards(said), said).toEqual(pick);
    });

    it('takes what a recognizer writes for them', () => {
        expect(onCards('Unwound.')).toEqual(preset('unwind'));
        expect(onCards('Pleasent.')).toEqual(preset('pleasant'));
        expect(onCards('放鬆下來')).toEqual(preset('unwind'));
        expect(nearestPresetWord('kindnes')).toBe('kindness');
        expect(nearestPresetWord('spacious')).toBeNull();
    });

    it('takes the zh names and their own parts', () => {
        const cases: Array<[string, SetupPresetPick]> = [
            ['自由探索。', preset('freeform')],
            ['自由。', preset('freeform')],
            ['放松一下吧。', preset('unwind')],
            ['玩心与愉悦。', preset('pleasant')],
            ['愉悦。', preset('pleasant')],
            ['來個慈心吧。', preset('kindness')],
            ['内在部分工作。', preset('parts-work')],
            ['部分。', preset('parts-work')],
            ['自己搭配。', build],
            ['自定义。', build],
            ['预设。', { kind: 'presets' }],
            ['其他冥想方式。', { kind: 'types' }],
        ];
        for (const [said, pick] of cases) expect(onCards(said), said).toEqual(pick);
    });

    it('leaves the mode, said aloud, to the grammar', () => {
        for (const said of ['Exploration.', '探索。', 'Felt sense.', 'Noting.']) {
            expect(onCards(said), said).toBeNull();
            expect(parseSetupCommand(said), said).not.toBeNull();
        }
    });

    it('leaves alone what people say with these words in it', () => {
        const room = [
            'Body parts.', 'Spare parts.', 'The parts arrived yesterday.', 'I need to work on my parts.', 'Parts of me want to leave.',
            'Kind.', 'Be kind.', 'That was kind of pleasant.', 'Pleasant weather today.', 'Have a pleasant evening.',
            'Something.', 'I need to unwind after work.', "I can't unwind.", 'Not kindness.', 'No parts.',
            'Free.', 'Mine is bigger.', 'Make it your own.', 'On my own.',
            'Other.', 'The other one.', 'What type?', 'Meditation.',
            'Kindness and parts.', 'Unwind or kindness.', 'Remove parts.', 'Add kindness.', 'Kindness for twenty minutes.',
        ];
        for (const said of room) expect(onCards(said), said).toBeNull();
        for (const said of ['一部分人。', '自由自在。', '我的。']) expect(onCards(said), said).toBeNull();
    });

    it('leaves alone everything a room says in the synthetic-speech corpus', () => {
        for (const phrase of NEGATIVES) expect(onCards(phrase.text), phrase.text).toBeNull();
        for (const piece of PROSE) {
            for (const sentence of piece.text.split(/(?<=[.!?。！？])\s*/u)) {
                if (sentence) expect(onCards(sentence), sentence).toBeNull();
            }
        }
    });

    it('never begins, and leaves "begin" to its own strict match', () => {
        for (const said of ['Begin.', 'Begin unwind.', 'Start kindness.', 'Begin a parts work session.', '开始。', '开始放松下来']) {
            expect(onCards(said), said).toBeNull();
        }
        expect(parseBeginRequest('Unwind.')).toBeNull();
    });
});

describe('a card by name on the other steps', () => {
    it('still chooses a preset by its name', () => {
        expect(elsewhere('Unwind.')).toEqual(preset('unwind'));
        expect(elsewhere('Parts work.')).toEqual(preset('parts-work'));
        expect(elsewhere('Playful and pleasant.')).toEqual(preset('pleasant'));
        expect(elsewhere('Kindness and love.')).toEqual(preset('kindness'));
        expect(elsewhere('慈心。')).toEqual(preset('kindness'));
    });

    it("leaves the short forms the grammar reads to it, so they keep their meaning", () => {
        for (const said of ['Playful.', 'Parts.', 'Inner parts.', '部分。', 'Loving kindness.']) {
            expect(elsewhere(said), said).toBeNull();
            expect(parseSetupCommand(said), said).not.toBeNull();
        }
    });

    it('has none of the first step\'s cards', () => {
        for (const said of ['Build your own.', 'Presets.', 'Other types.']) expect(elsewhere(said), said).toBeNull();
    });
});
