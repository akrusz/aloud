import { describe, expect, it } from 'vitest';
import { endsOnDanglingWord, transcriptLooksIncomplete } from '../src/facilitation/end-of-turn.js';

describe('transcriptLooksIncomplete', () => {
    it('treats terminated sentences as complete', () => {
        expect(transcriptLooksIncomplete('I feel a tingling in my feet.')).toBe(false);
        expect(transcriptLooksIncomplete('Is that what you mean?')).toBe(false);
        expect(transcriptLooksIncomplete("That's wonderful!")).toBe(false);
        expect(transcriptLooksIncomplete('He said "I am done."')).toBe(false);
    });

    it('flags missing terminal punctuation (Whisper punctuates finished thoughts)', () => {
        expect(transcriptLooksIncomplete("I've never had a really bad time doing")).toBe(true);
        expect(transcriptLooksIncomplete('And yet there is this')).toBe(true);
    });

    it('flags a trailing ellipsis as a trail-off, not an ending', () => {
        expect(transcriptLooksIncomplete('Right now it feels sort of warm...')).toBe(true);
        expect(transcriptLooksIncomplete('Just resting here…')).toBe(true);
        expect(transcriptLooksIncomplete('She said "let it be..."')).toBe(true);
        expect(transcriptLooksIncomplete('It was... fine, actually.')).toBe(false);
    });

    it('flags trailing commas and mid-clause connectives even with a period', () => {
        expect(transcriptLooksIncomplete('I noticed it again,')).toBe(true);
        expect(transcriptLooksIncomplete('It reminds me of the.')).toBe(true);
        expect(transcriptLooksIncomplete('It was kind of.')).toBe(true);
        expect(transcriptLooksIncomplete('I was thinking about.')).toBe(true);
        expect(transcriptLooksIncomplete('It happens when I breathe out and.')).toBe(true);
    });

    it('lets a question end on a tail word', () => {
        expect(transcriptLooksIncomplete('Can you actually do that?')).toBe(false);
        expect(transcriptLooksIncomplete('What should I pay attention to?')).toBe(false);
        expect(transcriptLooksIncomplete('这是为了什么？')).toBe(false);
    });

    it('is not fooled by quotes/brackets around the terminator', () => {
        expect(transcriptLooksIncomplete('She said "let it happen."')).toBe(false);
    });

    it('reads full-width terminators, so a finished 中文 turn is complete', () => {
        expect(transcriptLooksIncomplete('我感觉很平静。')).toBe(false);
        expect(transcriptLooksIncomplete('你能听到我吗？')).toBe(false);
        expect(transcriptLooksIncomplete('太好了！')).toBe(false);
        expect(transcriptLooksIncomplete('我觉得胸口有一点紧，')).toBe(true);
        expect(transcriptLooksIncomplete('我在想……')).toBe(true);
    });

    it('judges the words before a trailing non-speech marker', () => {
        expect(transcriptLooksIncomplete('Oh my goodness. So happy. [laughs]')).toBe(false);
        expect(transcriptLooksIncomplete('That is enough. (sighs) *sniffs*')).toBe(false);
        expect(transcriptLooksIncomplete('It was kind of [laughs]')).toBe(true);
        expect(transcriptLooksIncomplete('[BLANK_AUDIO]')).toBe(false);
    });

    it('treats empty or whitespace input as not incomplete', () => {
        expect(transcriptLooksIncomplete('')).toBe(false);
        expect(transcriptLooksIncomplete('   ')).toBe(false);
    });

    it('does not flag complete one-word turns', () => {
        expect(transcriptLooksIncomplete('Okay.')).toBe(false);
        expect(transcriptLooksIncomplete('Yes.')).toBe(false);
    });
});

it('flags "then" as a dangling tail (measured cut at an 8s pause)', async () => {
    const { transcriptLooksIncomplete } = await import('../src/facilitation/end-of-turn.js');
    expect(transcriptLooksIncomplete('I think part of me is afraid that if I really feel this, then.')).toBe(true);
});

it('flags a contracted auxiliary before the period, but not a possessive', async () => {
    const { transcriptLooksIncomplete } = await import('../src/facilitation/end-of-turn.js');
    expect(transcriptLooksIncomplete("It's happened a lot of times when I've.")).toBe(true);
    expect(transcriptLooksIncomplete('And I think that I’m.')).toBe(true);
    expect(transcriptLooksIncomplete("Maybe they'll.")).toBe(true);
    expect(transcriptLooksIncomplete("That feeling is my mother's.")).toBe(false);
    expect(transcriptLooksIncomplete("Is that what you'd?")).toBe(false);
});

it('holds on a trailing filler whatever closes it', () => {
    expect(transcriptLooksIncomplete('So I was, um.')).toBe(true);
    expect(transcriptLooksIncomplete('It reminds me of my, uh.')).toBe(true);
    expect(transcriptLooksIncomplete('And then I, uhm!')).toBe(true);
    expect(transcriptLooksIncomplete('So what do I, um?')).toBe(true);
    expect(transcriptLooksIncomplete('He said "I was, er."')).toBe(true);
    expect(transcriptLooksIncomplete('I was, um. [sighs]')).toBe(true);
    expect(transcriptLooksIncomplete('Um.')).toBe(true);
});

it('does not take a word or a yes for a trailing filler', () => {
    expect(transcriptLooksIncomplete('Uh-huh.')).toBe(false);
    expect(transcriptLooksIncomplete('Uh huh.')).toBe(false);
    expect(transcriptLooksIncomplete('Huh uh.')).toBe(false);
    expect(transcriptLooksIncomplete('Uh oh.')).toBe(false);
    expect(transcriptLooksIncomplete('They took me to the ER.')).toBe(false);
    expect(transcriptLooksIncomplete('I sat by the river.')).toBe(false);
    expect(transcriptLooksIncomplete('Um, I think that is all.')).toBe(false);
    expect(transcriptLooksIncomplete('Hmm.')).toBe(false);
});

describe('endsOnDanglingWord', () => {
    it('reads the last word only, whatever punctuation follows it', () => {
        expect(endsOnDanglingWord('I want to think about.')).toBe(true);
        expect(endsOnDanglingWord('Is it about?')).toBe(true);
        expect(endsOnDanglingWord("And I've.")).toBe(true);
        expect(endsOnDanglingWord('I feel warm')).toBe(false);
        expect(endsOnDanglingWord("That feeling is my mother's.")).toBe(false);
    });
});
