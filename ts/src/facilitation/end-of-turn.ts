/**
 * End-of-turn heuristics: finished thought, or a dangling clause the speaker is
 * still completing? (meditation-pal-fxo1) The STT layer uses this to extend its
 * silence window rather than submit mid-sentence.
 *
 * Beyond ordinary slow speech: macOS's voice-processing noise gate can hard-zero
 * soft trailing speech, so the energy/VAD layer sees a perfect pause while the
 * user is still talking. The unfinished clause in the speculative transcript
 * survives that gate.
 *
 * Whisper punctuates, so missing terminal punctuation is a strong incompleteness
 * signal; the trailing-word list catches clauses Whisper closed anyway.
 *
 * A trailing ellipsis is NOT a terminator: it is how the transcriber writes a
 * trail-off ("It feels sort of..."). On a real sit's 116 passes it closed 18 of the
 * 76 pauses the speaker talked through and none of the 40 turn endings.
 *
 * A trailing hesitation filler ("So I was, um.") is unfinished whatever closes
 * it. Parakeet writes them; the text is read here before they are taken out
 * (sttWithoutFillers).
 */

import { endsOnFiller } from '../platform/stt.js';

/** Words that almost never end a finished statement, even with a period
 *  after them. A question mark outranks the list. */
const DANGLING_TAIL_WORDS = new Set([
    // Conjunctions / connectives.
    'and',
    'but',
    'or',
    'so',
    'because',
    'although',
    'though',
    'while',
    'whereas',
    'if',
    'when',
    'unless',
    'until',
    'than',
    // "if I really feel this, then" - measured cut at an 8s pause in the
    // tier-2 pause experiment (2026-09-05): Whisper closed it with a period
    // and nothing here caught it.
    'then',
    // Prepositions.
    'with',
    'without',
    'to',
    'of',
    'in',
    'on',
    'at',
    'by',
    'for',
    'from',
    'into',
    'onto',
    'about',
    'between',
    'through',
    'toward',
    'towards',
    // Articles / determiners / possessives.
    'the',
    'a',
    'an',
    'this',
    'that',
    'these',
    'those',
    'my',
    'your',
    'his',
    'her',
    'their',
    'our',
    'its',
    'some',
    'any',
    'each',
    'every',
    // Frequent mid-thought modifiers.
    'very',
    'really',
    'quite',
    'pretty',
    'just',
    'more',
    'most',
    'less',
    'kind',
    'sort',
]);

/** Non-speech markers closing a transcript (the spans isNonSpeechOnly strips).
 *  Whisper tags a laugh after a finished sentence, "So happy. [laughs]", and
 *  the tag is no clause: left in, it reads as a bare tail and holds the turn. */
const TRAILING_MARKERS = /(?:\s*(?:\[[^\]]*\]|\([^)]*\)|\*[^*]*\*))+\s*$/u;

/**
 * True when `text` reads as an unfinished thought. Empty input is NOT
 * incomplete (no clause to dangle). Conservative: a false "incomplete" waits a
 * few extra seconds, a false "complete" cuts the speaker off.
 */
export function transcriptLooksIncomplete(text: string): boolean {
    const trimmed = text.replace(TRAILING_MARKERS, '').trim();
    if (trimmed.length === 0) return false;
    if (endsOnFiller(trimmed)) return true;

    // Strip closing quotes/brackets so punctuation right before them counts.
    const unwrapped = trimmed.replace(/["'”’)\]]+$/u, '');
    if (/(?:…|\.{2,})$/u.test(unwrapped)) return true;
    // A question is put to the facilitator, and English strands its tail words
    // there ("Can you do that?", "What is this for?"). Across four recognizers
    // on a real sit, "?" closed 2 of 40 endings and none of 76 pauses.
    if (/[?？]$/u.test(unwrapped)) return false;
    // Full-width forms too: without them every 中文 turn read as unfinished.
    const endsTerminated = /[.!?。！？]$/u.test(unwrapped);

    if (endsOnDanglingWord(unwrapped)) return true;

    // Whisper punctuates what it considers finished, so a comma or bare tail
    // means mid-clause.
    return !endsTerminated;
}

/**
 * True when the last word of `text` is one a sentence almost never ends on,
 * whatever punctuation follows it: the word-level test of
 * transcriptLooksIncomplete, without its question and punctuation rules.
 * Also where incremental transcription's pieces join (stt-stitch.ts): a piece
 * closed on such a word was cut mid-clause.
 */
export function endsOnDanglingWord(text: string): boolean {
    const lastWord =
        text
            .trim()
            .replace(/[.!?…,;:]+$/u, '')
            .split(/\s+/)
            .pop()
            ?.toLowerCase()
            .replace(/[^a-z'’-]/gu, '') ?? '';
    if (DANGLING_TAIL_WORDS.has(lastWord)) return true;
    // English never strands a contracted auxiliary ("Yes, I am", not "Yes,
    // I'm"), so one before the period is a clause still open. A transcriber
    // closes a short clip with a period whatever its last word is. Not 's: it
    // is also the possessive, which can end a sentence.
    return /['’](?:ve|m|ll|re|d)$/u.test(lastWord);
}
