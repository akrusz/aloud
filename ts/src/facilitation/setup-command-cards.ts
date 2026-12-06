/**
 * The preset cards said aloud (ui/src/setup-cards.ts, meditation-pal-qavo): a
 * vocabulary of their own beside the full form's grammar (setup-command.ts).
 * While the cards show it is tried first, and what it doesn't claim goes on to
 * that grammar, so "twenty minutes", "begin" and the voice picker work on the
 * cards as on the form. While the form shows only the way back is read here
 * ("easy setup"): card names are not commands there, and "parts" is still the
 * parts focus.
 *
 * The words live with the tiles (`voice` in setup-presets.ts, SETUP_TILE_VOICE,
 * EASY_SETUP_VOICE). The rule is the grammar's: the whole utterance has to be
 * the request, so a card's name inside a sentence of the room's ("I need to
 * work on my parts") picks nothing. Around a name only the words people pick
 * with (`AROUND`: "let's do", "the ... one", "please"), and one length
 * ("kindness for twenty minutes").
 *
 * A word that only sounds like a card's word (`nearestCardWord`, the grammar's
 * soundKey and edit distance) counts as that word, with no asking word needed
 * as the grammar needs one: the card words are not words a room says by
 * themselves, and a wrong card is said back. Begin and start are never here.
 */

import { skipHesitation } from './hesitation.js';
import { editDistance, setupWords, soundKey, splitLength, splitZhLength, type SetupAction } from './setup-command.js';
import { EASY_SETUP_VOICE, SETUP_PRESETS, SETUP_TILE_VOICE, type SetupTileWords } from './setup-presets.js';
import { toSimplified, trimHeardZh } from './zh-script.js';

/** Which face of the setup screen shows (ui/src/setup-cards.ts SetupFace). */
export type SetupCardFace = 'cards' | 'form';

/** Something that can be picked by voice: what it does, and its words. */
export interface SetupCardTile {
    action: SetupAction;
    words: SetupTileWords;
}
type Tile = SetupCardTile;

const CARD_TILES: readonly Tile[] = [
    ...SETUP_PRESETS.map((preset): Tile => ({ action: { kind: 'card', card: preset.id }, words: preset.voice })),
    { action: { kind: 'card', card: 'yours' }, words: SETUP_TILE_VOICE.yours },
    { action: { kind: 'card', card: 'own' }, words: SETUP_TILE_VOICE.own },
];
// Read on the cards too, where it is only an answer: they are showing.
const EASY_SETUP: Tile = { action: { kind: 'cards' }, words: EASY_SETUP_VOICE };

/** Everything a face answers to, the way back included. */
export function setupCardTiles(face: SetupCardFace): readonly SetupCardTile[] {
    return face === 'cards' ? [...CARD_TILES, EASY_SETUP] : [EASY_SETUP];
}

/** Past this many words it is a sentence, not a pick. */
const MAX_WORDS = 12;

/**
 * The words people pick with, said around a tile's name: "let's do kindness",
 * "the unwind one, please", "I'd like to unwind", "back to the presets".
 * Exact only, and nothing that denies: "not kindness" and "I can't unwind"
 * pick nothing.
 */
const AROUND = new Set([
    'a', 'an', 'the', 'ok', 'okay', 'please', 'hey', 'aloud', 'yes', 'yeah', 'sure', 'alright', 'now', 'thanks', 'thank',
    'you', "let's", 'lets', 'let', 'us', 'me', 'i', "i'd", 'id', "i'll", "i'm", 'we', 'can', 'could', 'would', 'do', 'go',
    'with', 'for', 'to', 'want', 'wanna', 'like', 'have', "i've", 'got', 'take', 'pick', 'choose', 'select', 'use', 'try',
    'give', 'switch', 'how', 'about', 'maybe', 'just', 'one', 'card', 'option', 'session', 'meditation', 'this', 'that',
    'help', 'back', 'show',
    // Whisper's "the" in "the unwind one".
    'be',
    // Beside a length ("ten minutes of parts work"), and where one was taken
    // out (splitLength).
    'of', 'and',
]);

const NEVER = new Set(['begin', 'began', 'begun', 'start']);

const EN_PHRASES = [...CARD_TILES, EASY_SETUP].flatMap((tile) => tile.words.en.map((phrase) => ({ tile, said: phrase.split(' ') })));

/** Every word a phrase or `AROUND` has; none of these is ever "near" another. */
const EXACT = new Set([...EN_PHRASES.flatMap((p) => p.said), ...AROUND, ...NEVER]);

/**
 * The words matched by sound: five letters or more, in one tile's phrases
 * only ("something" is in two cards' names, and is no clue to either).
 */
const LOOSE: ReadonlyArray<{ word: string; key: string }> = (() => {
    const tilesOf = new Map<string, Set<Tile>>();
    for (const { tile, said } of EN_PHRASES) {
        for (const word of said) {
            if (word.length < 5 || AROUND.has(word)) continue;
            tilesOf.set(word, (tilesOf.get(word) ?? new Set()).add(tile));
        }
    }
    return [...tilesOf].filter(([, tiles]) => tiles.size === 1).map(([word]) => ({ word, key: soundKey(word) }));
})();

/** The card word a misheard one most likely was, or null: the grammar's test
 *  (setup-command.ts nearestWord) against the cards' words. */
export function nearestCardWord(heard: string): string | null {
    if (heard.length < 4 || !/^[a-z']+$/.test(heard)) return null;
    const key = soundKey(heard);
    let best: { word: string; distance: number } | null = null;
    let tied = false;
    for (const candidate of LOOSE) {
        if (candidate.key !== key) continue;
        const length = candidate.word.length;
        const distance = editDistance(heard, candidate.word);
        if (distance > (length <= 4 ? 1 : Math.max(2, Math.floor(length / 3)))) continue;
        if (!best || distance < best.distance) {
            best = { word: candidate.word, distance };
            tied = false;
        } else if (distance === best.distance && candidate.word !== best.word) tied = true;
    }
    return best && !tied ? best.word : null;
}

/** The tile whose phrase the words are, with nothing else but `AROUND`. The
 *  longest phrase wins; two tiles as near is no answer. */
function readEn(words: readonly string[], tiles: readonly Tile[]): Tile | null {
    let best: { tile: Tile; span: number } | null = null;
    let tied = false;
    for (const { tile, said } of EN_PHRASES) {
        if (!tiles.includes(tile)) continue;
        for (let at = 0; at + said.length <= words.length; at++) {
            if (!said.every((word, i) => words[at + i] === word)) continue;
            if (![...words.slice(0, at), ...words.slice(at + said.length)].every((word) => AROUND.has(word))) continue;
            if (!best || said.length > best.span) {
                best = { tile, span: said.length };
                tied = false;
            } else if (said.length === best.span && best.tile !== tile) tied = true;
        }
    }
    return best && !tied ? best.tile : null;
}

// ---- zh ---------------------------------------------------------------------

/** Said ahead of a name: 好的, 请, 来个, 我想要, 换成, 回到 ... and 的 where a
 *  length stood before it (十分钟的慈心). */
const ZH_LEAD = /^(?:好的?|好吧|嗯|请|麻烦|那就?|就|我想要?|我要|帮我|给我|我们|咱们|来(?:一?个)?|选(?:择)?|用|换成|换到|切换到|切到|改成|回到|返回|去|做|试试|试一下|的)+/u;
/** Said after one: 吧, 了, 一下, 好吗, 那个 ... The particles alone too, so
 *  上次的吧 keeps the 的 of 上次的. */
const ZH_PARTICLES = /(?:吧|了|啦|呀|啊|呢|一下|好吗|可以吗|谢谢)+$/u;
const ZH_TAIL = /(?:吧|了|啦|呀|啊|呢|一下|好吗|可以吗|谢谢|那个|这个|选项|的)+$/u;
const ZH_PUNCT = /[\s。，！？、．.…,!?~；;:：]+/u;

/** One part of a zh utterance as the tile it names: as said, or with the
 *  words around a name taken off either end. Null when it names none, or
 *  two. */
function readZhPart(part: string, tiles: readonly Tile[]): Tile | null | 'filler' {
    const forms = new Set(
        [part, part.replace(ZH_LEAD, '')].flatMap((form) => [form, form.replace(ZH_PARTICLES, ''), form.replace(ZH_TAIL, '')])
    );
    const named = tiles.filter((tile) => tile.words.zh.some((phrase) => forms.has(phrase)));
    if (named.length === 1) return named[0]!;
    // Nothing but the words around a name: "好的，慈心", "慈心，吧".
    return named.length === 0 && forms.has('') ? 'filler' : null;
}

function readZh(utterance: string, tiles: readonly Tile[]): SetupAction[] | null {
    const said = toSimplified(trimHeardZh(utterance.replace(/\s+/g, '')));
    if (!said || said.length > 30 || /开始/.test(said)) return null;
    const length = splitZhLength(said);
    if (!length) return null;
    let tile: Tile | null = null;
    for (const part of length.rest.split(ZH_PUNCT)) {
        if (!part) continue;
        const read = readZhPart(part, tiles);
        if (read === 'filler') continue;
        if (!read || tile) return null;
        tile = read;
    }
    if (!tile) return null;
    return length.minutes === null ? [tile.action] : [tile.action, { kind: 'length', minutes: length.minutes }];
}

// ---- the parser -------------------------------------------------------------

/**
 * The tile an utterance picks on the face showing, and a length said with it,
 * or null when it is not (only) that: the full form's grammar reads it next.
 * Null always when no cards are on the screen (`face` null).
 */
export function parseSetupCard(heard: string, face: SetupCardFace | null): SetupAction[] | null {
    if (!face) return null;
    const tiles = setupCardTiles(face);
    const utterance = skipHesitation(heard);
    if (/[㐀-鿿]/.test(utterance)) return readZh(utterance, tiles);

    const exact = setupWords(utterance);
    if (exact.length === 0 || exact.length > MAX_WORDS || exact.some((word) => NEVER.has(word))) return null;
    const length = splitLength(exact);
    if (!length) return null;
    const words = length.rest.map((word) => (EXACT.has(word) || /^\d+$/.test(word) ? word : (nearestCardWord(word) ?? word)));
    const tile = readEn(words, tiles);
    if (!tile) return null;
    return length.minutes === null ? [tile.action] : [tile.action, { kind: 'length', minutes: length.minutes }];
}
