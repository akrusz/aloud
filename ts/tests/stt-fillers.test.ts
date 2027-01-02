import { afterEach, describe, expect, it, vi } from 'vitest';

import { withoutFillers, type SttEngine, type SttEvent } from '../src/platform/stt.js';
import { isNonSpeechOnly } from '../src/platform/index.js';
import { isEndCommand } from '../src/facilitation/end-command.js';
import { isMuteCommand } from '../src/facilitation/mute-command.js';
import { transcriptLooksIncomplete } from '../src/facilitation/end-of-turn.js';
import { createSttForChoice, sttWithoutFillers } from '../ui/src/adapters/stt-picker.js';
import { WhisperPcmSttEngine } from '../ui/src/adapters/whisper-pcm-stt.js';

describe('withoutFillers', () => {
    it('reads as a recognizer that leaves them out would have written it (Parakeet, a real session)', () => {
        const cases: Array<[string, string]> = [
            [
                'Yeah, I was um in the middle of talking and I uh an agent that I had set...',
                'Yeah, I was in the middle of talking and I an agent that I had set...',
            ],
            [
                'Um yeah, when when you recognized the what I guess the sensations',
                'Yeah, when when you recognized the what I guess the sensations',
            ],
            ['like imprinted. um, fears around thoughts', 'like imprinted. Fears around thoughts'],
            ['Uh, but what a gift.', 'But what a gift.'],
            [
                'so many times in uh, you know, therapy or meditation or uh where there was a release',
                'so many times in, you know, therapy or meditation or where there was a release',
            ],
            [
                "It has the okayness, like it can be here. Um, it's a little complicated.",
                "It has the okayness, like it can be here. It's a little complicated.",
            ],
            ['a little bit more contented uh sensation', 'a little bit more contented sensation'],
        ];
        for (const [heard, kept] of cases) expect(withoutFillers(heard)).toBe(kept);
    });

    it('takes every spelling, in any case, as a whole token only', () => {
        expect(withoutFillers('Umm, uhh, uhm, erm, er, fine.')).toBe('Fine.');
        expect(withoutFillers('Ummm I UH think')).toBe('I UH think');
        expect(withoutFillers('the umbrella, the uhlan, the error, the erms')).toBe(
            'the umbrella, the uhlan, the error, the erms'
        );
    });

    it('leaves a word joined to it by a hyphen whole: uh-huh is a yes', () => {
        for (const said of ['uh-huh', 'Uh-huh.', 'uh-oh', 'Uh-oh, that hurts.', 'mm-hmm', 'Mm-hmm.', 'huh-uh', "um's"]) {
            expect(withoutFillers(said)).toBe(said);
        }
    });

    it('leaves them whole written with a space, too', () => {
        for (const said of ['Uh huh.', 'uh huh, yes', 'Uh oh.', 'Huh uh.', 'Uhh huh.']) {
            expect(withoutFillers(said)).toBe(said);
        }
        // A filler set apart from a "huh" by a comma is a filler.
        expect(withoutFillers('Uh, huh?')).toBe('Huh?');
    });

    it('leaves the reactions a facilitator can answer', () => {
        for (const said of ['Hmm.', 'Mm.', 'Mhm.', 'Oh.', 'Ah, there it is.', 'Oof.', 'Huh.', 'Hmm, yes.']) {
            expect(withoutFillers(said)).toBe(said);
        }
    });

    it('leaves an abbreviation written in capitals', () => {
        expect(withoutFillers('I spent the night in the ER.')).toBe('I spent the night in the ER.');
    });

    it('empties a transcript of fillers alone, which then reads as no speech', () => {
        for (const said of ['Um.', 'Uh', 'um', 'Um, um.', 'Uh?', 'Um...', ' Erm. ']) {
            expect(withoutFillers(said).trim()).toBe('');
            expect(isNonSpeechOnly(withoutFillers(said))).toBe(true);
        }
    });

    it('capitalizes what opens the text or follows a sentence end, nothing else', () => {
        expect(withoutFillers('um i think so')).toBe('I think so');
        expect(withoutFillers('Here. uh it is')).toBe('Here. It is');
        expect(withoutFillers('and um so it goes')).toBe('and so it goes');
        expect(withoutFillers('So, um, I think')).toBe('So, I think');
        expect(withoutFillers('I think... um so')).toBe('I think... so');
    });

    it('keeps one sentence end where it was followed by one', () => {
        expect(withoutFillers('I was thinking uh.')).toBe('I was thinking.');
        expect(withoutFillers('I was thinking, uh.')).toBe('I was thinking.');
        expect(withoutFillers('Is it? Um.')).toBe('Is it?');
        expect(withoutFillers('Here. Uh. it is')).toBe('Here. It is');
        expect(withoutFillers('Um. I think so.')).toBe('I think so.');
    });

    it('keeps an ellipsis that followed one', () => {
        expect(withoutFillers('So um... I think')).toBe('So... I think');
        expect(withoutFillers('So, um... I think')).toBe('So... I think');
        expect(withoutFillers('um... I think')).toBe('... I think');
        expect(withoutFillers('I think… um… so')).toBe('I think… so');
    });

    it('changes nothing else', () => {
        expect(withoutFillers('my my body um')).toBe('my my body');
        expect(withoutFillers('it Feels warm um here')).toBe('it Feels warm here');
    });

    it('returns a text with no filler as it came', () => {
        for (const said of ['I feel a tingling in my feet.', '', '   ', '[BLANK_AUDIO]', 'Over, under, and around.']) {
            expect(withoutFillers(said)).toBe(said);
        }
    });

    it('passes 中文 through byte for byte', () => {
        for (const said of ['我觉得很放松。', '嗯，我在这里。', '呃……肩膀有点紧', '结束这次冥想吧']) {
            expect(withoutFillers(said)).toBe(said);
        }
    });
});

describe('the commands, as a session receives them', () => {
    it('matches end and mute behind a filler', () => {
        expect(isEndCommand(withoutFillers('Um, can we end the session?'))).toBe(true);
        expect(isMuteCommand(withoutFillers('Uh, mute.'))).toBe(true);
    });
});

describe('the raw text stays inside the engine', () => {
    // whisper-pcm-stt.ts runs transcriptLooksIncomplete on each speculative
    // pass's own text, before sttWithoutFillers: a trailing filler there says
    // the speaker is mid-thought, and the pause is extended.
    it('reads a speculative text ending on a filler as unfinished', () => {
        expect(transcriptLooksIncomplete('And I noticed that, um')).toBe(true);
        expect(transcriptLooksIncomplete('It reminds me of, uh,')).toBe(true);
        expect(transcriptLooksIncomplete('So I was um')).toBe(true);
        expect(transcriptLooksIncomplete('So I was, um.')).toBe(true);
    });

    it('which the cleaned text would not say', () => {
        expect(transcriptLooksIncomplete(withoutFillers('So I was, um.'))).toBe(false);
    });
});

/** An engine with a getter, optional methods and state of its own. */
class FakeEngine implements SttEngine {
    speaking = false;
    pause: [number, number] | null = null;
    stopped = 0;
    constructor(private readonly events: SttEvent[]) {}
    get userSpeechActive(): boolean {
        return this.speaking;
    }
    async *start(): AsyncIterable<SttEvent> {
        for (const e of this.events) yield e;
    }
    async stop(): Promise<void> {
        this.stopped++;
    }
    setPauseWindow(baseMs: number, maxMs: number): void {
        this.pause = [baseMs, maxMs];
    }
    ownMethod(): string {
        return 'mine';
    }
}

async function heard(engine: SttEngine): Promise<SttEvent[]> {
    const out: SttEvent[] = [];
    for await (const e of engine.start()) out.push(e);
    return out;
}

describe('sttWithoutFillers', () => {
    afterEach(() => vi.restoreAllMocks());

    it('cleans partial and final text and keeps every other field', async () => {
        const timing = { speechMs: 1, pauseMs: 2, holdMs: 0, waitMs: 3, passes: [] };
        const error = { type: 'error' as const, error: new Error('x') };
        const engine = sttWithoutFillers(
            new FakeEngine([
                { type: 'partial', text: 'Um, I', startedDuringTts: true },
                { type: 'final', text: 'Um, I think so.', seconds: 4, startedDuringTts: false, timing },
                error,
            ])
        );
        const events = await heard(engine);
        expect(events).toEqual([
            { type: 'partial', text: 'I', startedDuringTts: true },
            { type: 'final', text: 'I think so.', seconds: 4, startedDuringTts: false, timing },
            error,
        ]);
        expect(events[2]).toBe(error);
    });

    it('passes on that the speaker resumed, which has no text to clean', async () => {
        expect(await heard(sttWithoutFillers(new FakeEngine([{ type: 'resumed' }])))).toEqual([{ type: 'resumed' }]);
    });

    it('passes an event with no filler on as it came', async () => {
        const final: SttEvent = { type: 'final', text: 'I think so.', seconds: 2 };
        const [only] = await heard(sttWithoutFillers(new FakeEngine([final])));
        expect(only).toBe(final);
    });

    it('drops a partial left empty, and keeps an empty final', async () => {
        const events = await heard(
            sttWithoutFillers(
                new FakeEngine([
                    { type: 'partial', text: 'Um.' },
                    { type: 'final', text: 'Um.', seconds: 1 },
                ])
            )
        );
        expect(events).toEqual([{ type: 'final', text: '', seconds: 1 }]);
    });

    it('is the engine itself: its class, getters, methods and state', async () => {
        const raw = new FakeEngine([]);
        const engine = sttWithoutFillers(raw);
        expect(engine).toBe(raw);
        expect(engine).toBeInstanceOf(FakeEngine);
        expect(engine.userSpeechActive).toBe(false);
        raw.speaking = true;
        expect(engine.userSpeechActive).toBe(true);
        engine.setPauseWindow?.(3000, 5000);
        expect(raw.pause).toEqual([3000, 5000]);
        await engine.stop();
        expect(raw.stopped).toBe(1);
        expect((engine as FakeEngine).ownMethod()).toBe('mine');
    });

    it("closes the engine's own iterator when the listener stops reading", async () => {
        let closed = false;
        const raw = new FakeEngine([]);
        raw.start = async function* () {
            try {
                yield { type: 'final', text: 'Um, yes.' } as SttEvent;
                yield { type: 'final', text: 'never read' } as SttEvent;
            } finally {
                closed = true;
            }
        };
        for await (const e of sttWithoutFillers(raw).start()) {
            expect(e).toEqual({ type: 'final', text: 'Yes.' });
            break;
        }
        expect(closed).toBe(true);
    });

    it('is what createSttForChoice hands out, still the engine class the views test for', async () => {
        vi.spyOn(WhisperPcmSttEngine, 'isAvailable').mockReturnValue(true);
        const engine = await createSttForChoice('aloud-hybrid');
        expect(engine).toBeInstanceOf(WhisperPcmSttEngine);
        expect(Object.hasOwn(engine!, 'start')).toBe(true);
        expect(engine!.start).not.toBe(WhisperPcmSttEngine.prototype.start);
        expect(engine!.userSpeechActive).toBe(false);
        expect(typeof engine!.setPauseWindow).toBe('function');
    });
});
