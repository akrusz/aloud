/**
 * The preset cards said aloud (core setup-command-cards.ts): the words kept
 * beside each card (setup-presets.ts), read only while the cards show and
 * before the full form's grammar, which keeps everything they don't claim.
 */
import { describe, expect, it } from 'vitest';
import {
    EASY_SETUP_VOICE,
    SETUP_LINES,
    SETUP_PRESETS,
    SETUP_TILE_VOICE,
    nearestCardWord,
    parseBeginRequest,
    parseSetupCard,
    parseSetupCommand,
    setupCardTiles,
    setupOutcomeLines,
    setupVocabulary,
    type SetupAction,
    type SetupCardFace,
} from '../src/facilitation/index.js';
import { toSimplified } from '../src/facilitation/zh-script.js';
import { ZH } from '../ui/src/i18n/zh.js';
import { NEGATIVES, PROSE } from '../scripts/setup-voice/phrases.js';

const card = (id: string): SetupAction[] => [{ kind: 'card', card: id }];
const back: SetupAction[] = [{ kind: 'cards' }];
const onCards = (text: string): SetupAction[] | null => parseSetupCard(text, 'cards');
const onForm = (text: string): SetupAction[] | null => parseSetupCard(text, 'form');

describe('the words beside the cards', () => {
    it('give every preset words in both languages, its name first', () => {
        for (const preset of SETUP_PRESETS) {
            expect(preset.voice.en.length, preset.id).toBeGreaterThan(0);
            expect(preset.voice.zh.length, preset.id).toBeGreaterThan(0);
            // A renamed card fails here until its words follow the name.
            expect(preset.voice.en[0], preset.id).toBe(preset.name.toLowerCase().replace('&', 'and'));
            expect(preset.voice.zh[0], preset.id).toBe(ZH[preset.name]);
        }
        expect(SETUP_TILE_VOICE.own.zh[0]).toBe(ZH['Make your own']);
        expect(SETUP_TILE_VOICE.yours.en[0]).toBe('yours');
        expect(SETUP_TILE_VOICE.yours.zh[0]).toBe(ZH['Yours']);
        expect(EASY_SETUP_VOICE.zh[0]).toBe(ZH['Easy Setup']);
        expect(EASY_SETUP_VOICE.en[0]).toBe('easy setup');
    });

    it('are written the way the parser reads them', () => {
        for (const tile of setupCardTiles('cards')) {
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

    it('never let two tiles claim the same phrase', () => {
        for (const lang of ['en', 'zh'] as const) {
            const owner = new Map<string, string>();
            for (const tile of setupCardTiles('cards')) {
                const who = JSON.stringify(tile.action);
                for (const phrase of tile.words[lang]) {
                    expect(owner.get(phrase) ?? who, `${lang} "${phrase}"`).toBe(who);
                    owner.set(phrase, who);
                }
            }
        }
    });

    it('pick their own tile, each one, alone and inside the words people pick with', () => {
        for (const tile of setupCardTiles('cards')) {
            for (const phrase of tile.words.en) {
                expect(onCards(phrase), phrase).toEqual([tile.action]);
                expect(onCards(`${phrase[0]!.toUpperCase()}${phrase.slice(1)}.`), phrase).toEqual([tile.action]);
                expect(onCards(`okay, let's do ${phrase}, please`), phrase).toEqual([tile.action]);
                expect(onCards(`um, ${phrase}`), phrase).toEqual([tile.action]);
            }
            for (const phrase of tile.words.zh) {
                expect(onCards(phrase), phrase).toEqual([tile.action]);
                expect(onCards(`${phrase}。`), phrase).toEqual([tile.action]);
                expect(onCards(`好的，${phrase}吧`), phrase).toEqual([tile.action]);
            }
        }
    });

    it('have a spoken answer for every tile, in both languages', () => {
        for (const id of [...SETUP_PRESETS.map((p) => p.id), 'yours', 'own']) {
            const lines = (lang: string) => setupOutcomeLines([{ kind: 'card', card: id }], lang);
            expect(lines('en'), id).toEqual([{ id: `card-${id}`, text: SETUP_LINES[`card-${id}` as keyof typeof SETUP_LINES].en }]);
            expect(lines('zh')[0]!.text, id).toBe(SETUP_LINES[`card-${id}` as keyof typeof SETUP_LINES].zh);
        }
        expect(setupOutcomeLines([{ kind: 'cards' }], 'en')).toEqual([{ id: 'easy-setup', text: 'Okay, easy setup.' }]);
        expect(setupOutcomeLines([{ kind: 'cards' }], 'zh')[0]!.text).toBe('好的，简易设置。');
        // A card added later without a line still gets an answer.
        expect(setupOutcomeLines([{ kind: 'card', card: 'not-a-card' }], 'en')[0]!.id).toBe('all-set');
    });

    it('go to the phone recognizers as phrases, and leave the measured prompt alone', () => {
        expect(setupVocabulary('en').phrases).toEqual(
            expect.arrayContaining(['freeform exploration', 'unwind', 'playful and pleasant', 'kindness', 'parts work', 'easy setup'])
        );
        expect(setupVocabulary('zh').phrases).toEqual(expect.arrayContaining(['自由探索', '放松下来', '慈心', '简易设置']));
        expect(setupVocabulary('en').prompt).not.toMatch(/unwind|kindness|freeform/i);
        expect(setupVocabulary('zh').prompt).toBeNull();
    });
});

describe('a card by name, on the cards', () => {
    it('takes the full titles and the parts of them that are their own', () => {
        const cases: Array<[string, string]> = [
            ['Freeform exploration.', 'freeform'],
            ['Freeform.', 'freeform'],
            ['Free form.', 'freeform'],
            ['Free-form exploration.', 'freeform'],
            ['Exploration.', 'freeform'],
            ['Unwind.', 'unwind'],
            ["Let's unwind.", 'unwind'],
            ['I want to unwind.', 'unwind'],
            ['The unwind one, please.', 'unwind'],
            ['Playful and pleasant.', 'pleasant'],
            ['Playful & pleasant', 'pleasant'],
            ['Playful.', 'pleasant'],
            ['Find something pleasant.', 'pleasant'],
            ['Something pleasant.', 'pleasant'],
            ['Pleasant.', 'pleasant'],
            ['Kindness.', 'kindness'],
            ["Let's do kindness.", 'kindness'],
            ['Loving kindness.', 'kindness'],
            ['Something on my mind.', 'on-my-mind'],
            ["I've got something on my mind.", 'on-my-mind'],
            ['On my mind.', 'on-my-mind'],
            ['Parts work.', 'parts-work'],
            ['Parts.', 'parts-work'],
            ['Inner parts.', 'parts-work'],
            ['IFS.', 'parts-work'],
            ['I.F.S.', 'parts-work'],
            ['Can we do parts work?', 'parts-work'],
            ['Yours.', 'yours'],
            ['My settings.', 'yours'],
            ['Same as last time.', 'yours'],
            ['Last session.', 'yours'],
            ['Make my own.', 'own'],
            ['Make your own.', 'own'],
            ['Customize.', 'own'],
        ];
        for (const [said, id] of cases) expect(onCards(said), said).toEqual(card(id));
    });

    it('takes what a recognizer writes for them', () => {
        expect(onCards('Free form.')).toEqual(card('freeform'));
        expect(onCards('Easy set up.')).toEqual(back);
        expect(onCards('放鬆下來10分鐘')).toEqual([...card('unwind'), { kind: 'length', minutes: 10 }]);
        // Near by sound.
        expect(onCards('Unwound.')).toEqual(card('unwind'));
        expect(onCards('Pleasent.')).toEqual(card('pleasant'));
        expect(nearestCardWord('kindnes')).toBe('kindness');
        // Two cards' word ("something") is no clue to either.
        expect(nearestCardWord('somethin')).toBeNull();
        expect(nearestCardWord('spacious')).toBeNull();
    });

    it('takes a length said with a card, and says the card first', () => {
        expect(onCards('Kindness for twenty minutes.')).toEqual([...card('kindness'), { kind: 'length', minutes: 20 }]);
        expect(onCards('Ten minutes of parts work.')).toEqual([...card('parts-work'), { kind: 'length', minutes: 10 }]);
        expect(onCards('Unwind, ten minutes.')).toEqual([...card('unwind'), { kind: 'length', minutes: 10 }]);
        expect(onCards('Half an hour of freeform.')).toEqual([...card('freeform'), { kind: 'length', minutes: 30 }]);
        // A minute is something to wait, as in the grammar; two lengths are no request.
        expect(onCards('A minute of kindness.')).toBeNull();
        expect(onCards('Kindness for ten minutes, twenty minutes.')).toBeNull();
    });

    it('takes the zh names and their own parts', () => {
        const cases: Array<[string, string]> = [
            ['自由探索。', 'freeform'],
            ['自由。', 'freeform'],
            ['探索。', 'freeform'],
            ['放松下来。', 'unwind'],
            ['放松一下吧。', 'unwind'],
            ['玩心与愉悦。', 'pleasant'],
            ['找一点愉悦。', 'pleasant'],
            ['愉悦。', 'pleasant'],
            ['慈心。', 'kindness'],
            ['來個慈心吧。', 'kindness'],
            ['心里有件事。', 'on-my-mind'],
            ['我心里有件事。', 'on-my-mind'],
            ['内在部分工作。', 'parts-work'],
            ['部分工作。', 'parts-work'],
            ['部分。', 'parts-work'],
            ['我的设置。', 'yours'],
            ['上次的。', 'yours'],
            ['老样子。', 'yours'],
            ['自己搭配。', 'own'],
            ['自定义。', 'own'],
        ];
        for (const [said, id] of cases) expect(onCards(said), said).toEqual(card(id));
        expect(onCards('放松下来，十分钟。')).toEqual([...card('unwind'), { kind: 'length', minutes: 10 }]);
        expect(onCards('十分钟的慈心')).toEqual([...card('kindness'), { kind: 'length', minutes: 10 }]);
    });

    it('leaves alone what people say with these words in it', () => {
        const room = [
            // parts
            'Body parts.', 'Spare parts.', 'Car parts.', 'The parts arrived yesterday.', 'I need to work on my parts.',
            'Parts and labor.', 'Some parts of it.', 'In parts.', 'Parts of me want to leave.',
            // mind
            'Never mind.', "I don't mind.", 'Mind your step.', 'Mind.', 'My mind.', "What's on your mind?", 'Out of my mind.',
            'Keep an open mind.', 'I changed my mind.', 'It slipped my mind.', 'Something on your mind?',
            // open
            'Open.', 'Open the window.', 'Open it.', 'Open the form.', 'Open the door, please.',
            // the rest
            'Kind.', 'Be kind.', 'That was kind of pleasant.', 'Pleasant weather today.', 'Have a pleasant evening.',
            'Something.', 'Find something.', 'I need to unwind after work.', "I can't unwind.", 'Not kindness.', 'No parts.',
            'Free.', 'Mine is bigger.', 'Is this yours?', 'Your settings.', 'Settings.', 'Open settings.', 'Last time I checked.',
            'Make it your own.', 'On my own.', 'Easy.', 'Set up.',
            // two cards, or a card and something else
            'Kindness and parts.', 'Unwind or kindness.', 'Kindness and playful.', 'Remove parts.', 'Add kindness.',
        ];
        for (const said of room) expect(onCards(said), said).toBeNull();
        for (const said of ['有件事。', '心事。', '开心。', '一部分人。', '自由自在。', '我的。', '上次我说过。']) {
            expect(onCards(said), said).toBeNull();
        }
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
        for (const said of ['Begin.', 'Begin unwind.', 'Start kindness.', 'Begin a parts work session.', "Let's start, unwind.", '开始。', '开始放松下来']) {
            expect(onCards(said), said).toBeNull();
        }
        expect(parseBeginRequest('Begin.')).toEqual({});
        expect(parseBeginRequest('Unwind.')).toBeNull();
        expect(parseBeginRequest('Kindness.')).toBeNull();
    });
});

describe('which face hears what', () => {
    it('reads nothing with no cards on the screen', () => {
        for (const said of ['Kindness.', 'Easy setup.', 'Parts.', '慈心。']) expect(parseSetupCard(said, null), said).toBeNull();
    });

    it('on the form, takes only the way back, and the card names are the grammar\'s again', () => {
        for (const said of ['Easy setup.', 'Easy set-up.', 'Back to the presets.', 'Show me the cards.', '简易设置。', '回到预设。']) {
            expect(onForm(said), said).toEqual(back);
        }
        for (const said of ['Kindness.', 'Unwind.', 'Parts.', 'Parts work.', 'Make my own.', 'Yours.', 'Exploration.', '慈心。', '部分。']) {
            expect(onForm(said), said).toBeNull();
        }
        // So on the form these mean what they always did.
        expect(parseSetupCommand('Parts.')).toEqual([{ kind: 'focus', focus: 'inner_parts', on: 'toggle' }]);
        expect(parseSetupCommand('Exploration.')).toEqual([{ kind: 'mode', mode: 'exploration' }]);
        expect(parseSetupCommand('部分。')).toEqual([{ kind: 'focus', focus: 'inner_parts', on: 'toggle' }]);
    });

    it('on the cards, leaves to the grammar whatever no card claims', () => {
        const fallsThrough = ['Twenty minutes.', 'Spacious.', 'No timer.', 'More guidance.', 'Felt sense.', 'Exploration mode.', 'Help.', 'Stop listening.', '二十分钟。', '探索模式。'];
        for (const said of fallsThrough) {
            expect(onCards(said), said).toBeNull();
            expect(parseSetupCommand(said), said).not.toBeNull();
        }
    });

    it('answers the way back on the cards too, where it changes nothing', () => {
        const faces: SetupCardFace[] = ['cards', 'form'];
        for (const face of faces) expect(parseSetupCard('Easy setup.', face), face).toEqual(back);
    });
});
