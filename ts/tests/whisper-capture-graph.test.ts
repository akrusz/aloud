import { describe, it, expect, vi, beforeEach } from 'vitest';

// The model is an app-lifetime download; `broken` puts the engine on its
// energy fallback, which is all a capture-graph test needs.
vi.mock('../ui/src/adapters/silero-vad.js', () => ({
    loadSileroVad: async () => ({ broken: true }),
}));

let opened: Array<{ stopped: boolean }>;
// How long getUserMedia and AudioContext.resume() take, or a gate the test
// opens. iOS holds both while the app is inactive (notification shade down),
// which is the window a foreground rebuild's stop() lands in.
let micDelay: number | Promise<void>;
let resumeDelay: number | Promise<void>;
// getUserMedia refuses, once its delay is over.
let micRefused: boolean;
let contextsMade: number;
// Where an open has got to, for `until`.
let micAsks: number;
let resumesBegun: number;
let graphsWired: number;
// getUserMedia calls not yet answered, now and at most.
let asksPending: number;
let asksPendingMost: number;

const elapse = (delay: number | Promise<void>): Promise<unknown> =>
    typeof delay === 'number' ? new Promise((r) => setTimeout(r, delay)) : delay;

/** A step held until the test opens it: for acting while it is under way. */
function gate(): { wait: Promise<void>; open: () => void } {
    let open!: () => void;
    const wait = new Promise<void>((r) => (open = r));
    return { wait, open };
}

/** Until the open has got somewhere. Never a fixed sleep: before the mic is
 *  even asked for there is a dynamic import, which a loaded machine stretches
 *  past any margin, and a stop() that lands mid-open keeps nothing. */
const until = (reached: () => boolean): Promise<unknown> =>
    vi.waitUntil(reached, { interval: 1, timeout: 2000 });

/** A turn on `engine`, read to its end. */
const listen = (engine: { start(): AsyncIterable<unknown> }): Promise<void> =>
    (async () => {
        for await (const _ of engine.start()) void _;
    })();

/** A turn on `engine` once it has its mic: its capture graph is wired. */
async function listening(engine: { start(): AsyncIterable<unknown> }): Promise<{ turn: Promise<void> }> {
    const before = graphsWired;
    const turn = listen(engine);
    await until(() => graphsWired > before);
    return { turn };
}

class FakeContext {
    state = resumeDelay === 0 ? 'running' : 'suspended';
    sampleRate = 48000;
    destination = {};
    constructor() {
        contextsMade++;
    }
    addEventListener(): void {}
    async resume(): Promise<void> {
        resumesBegun++;
        await elapse(resumeDelay);
        this.state = 'running';
    }
    close(): Promise<void> {
        return Promise.resolve();
    }
    createMediaStreamSource() {
        return { connect(): void {}, disconnect(): void {} };
    }
    createScriptProcessor() {
        graphsWired++;
        const processor = { connect(): void {}, disconnect(): void {}, onaudioprocess: null };
        lastProcessor = processor;
        return processor;
    }
}
let lastProcessor: { onaudioprocess: ((e: unknown) => void) | null } | null = null;
/** One frame through the capture graph, as the audio thread delivers it:
 *  digital silence unless given a level. */
function deliverFrame(level = 0): void {
    lastProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(4096).fill(level) },
    });
}

beforeEach(() => {
    opened = [];
    micDelay = 20;
    resumeDelay = 0;
    micRefused = false;
    contextsMade = 0;
    micAsks = 0;
    resumesBegun = 0;
    graphsWired = 0;
    asksPending = 0;
    asksPendingMost = 0;
    vi.stubGlobal('AudioContext', FakeContext);
    vi.stubGlobal('navigator', {
        mediaDevices: {
            getUserMedia: async () => {
                micAsks++;
                asksPendingMost = Math.max(asksPendingMost, ++asksPending);
                // A real device takes a moment, which is the window the
                // concurrent callers used to race in.
                await elapse(micDelay).finally(() => asksPending--);
                if (micRefused) throw Object.assign(new Error('refused'), { name: 'NotAllowedError' });
                const state = { stopped: false };
                opened.push(state);
                const track = {
                    muted: false,
                    readyState: 'live',
                    stop: () => (state.stopped = true),
                    getSettings: () => ({}),
                    addEventListener(): void {},
                };
                return { active: true, getTracks: () => [track], getAudioTracks: () => [track] };
            },
        },
    });
});

describe('the capture graph', () => {
    it('opens the mic once when prime() and the first start() arrive together', async () => {
        const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
        const engine = new WhisperPcmSttEngine();
        const listening = engine.start()[Symbol.asyncIterator]();
        const firstEvent = listening.next();
        await Promise.all([engine.prime(), engine.prime()]);
        await new Promise((r) => setTimeout(r, 60));
        expect(opened).toHaveLength(1);

        // And that one stream is the one a stop releases: nothing is left open.
        await engine.stop();
        await firstEvent.catch(() => {});
        expect(opened.every((s) => s.stopped)).toBe(true);
    });

    it("vouches for the mic to Begin while open and just after, so Begin's gate opens no probe", async () => {
        vi.resetModules();
        const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
        const { micForBegin } = await import('../ui/src/mic-check.js');
        const engine = new WhisperPcmSttEngine();
        await engine.prime();
        expect(await micForBegin()).toBe('ok');
        // The setup screen's listener, closed by the Begin click.
        await engine.stop();
        expect(await micForBegin()).toBe('ok');
        expect(opened).toHaveLength(1);
    });

    it('keeps the mic open for a sound the session ends on, and lets go when it is over', async () => {
        const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
        const engine = new WhisperPcmSttEngine();
        await engine.prime();
        let soundOver = (): void => {};
        await engine.stop({ keepMicUntil: new Promise<void>((r) => (soundOver = r)) });
        await new Promise((r) => setTimeout(r, 30));
        expect(opened).toHaveLength(1);
        expect(opened[0]!.stopped).toBe(false);
        soundOver();
        await new Promise((r) => setTimeout(r, 0));
        expect(opened[0]!.stopped).toBe(true);
    });

    describe('a kept mic, started again', () => {
        // The setup screen stops between turns and under each line it speaks,
        // keeping the stream (voice-start.ts). Let go and opened again, the
        // mic made macOS rebuild its output a second or two into the line.
        async function listenThenStop(keep: Promise<unknown>) {
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            const engine = new WhisperPcmSttEngine();
            const { turn } = await listening(engine);
            await engine.stop({ keepMicUntil: keep });
            await turn;
            return engine;
        }

        it('takes the same stream back instead of opening another', async () => {
            const engine = await listenThenStop(new Promise(() => undefined));
            const { turn } = await listening(engine);
            expect(opened).toHaveLength(1);
            expect(opened[0]!.stopped).toBe(false);
            await engine.stop();
            await turn;
            expect(opened[0]!.stopped).toBe(true);
        });

        it('is not let go by the promise it was kept for once it is back in use', async () => {
            let over = (): void => {};
            const engine = await listenThenStop(new Promise<void>((r) => (over = r)));
            const { turn } = await listening(engine);
            over();
            await new Promise((r) => setTimeout(r, 0));
            expect(opened[0]!.stopped).toBe(false);
            await engine.stop();
            await turn;
        });

        it('stays kept through a second stop until both have settled', async () => {
            let first = (): void => {};
            let second = (): void => {};
            const engine = await listenThenStop(new Promise<void>((r) => (first = r)));
            await engine.stop({ keepMicUntil: new Promise<void>((r) => (second = r)) });
            first();
            await new Promise((r) => setTimeout(r, 0));
            expect(opened[0]!.stopped).toBe(false);
            second();
            await new Promise((r) => setTimeout(r, 0));
            expect(opened[0]!.stopped).toBe(true);
        });

        it('says when its capture is live: the first frame it delivers', async () => {
            // The setup screen lets a replaced listener's mic go on this
            // (views/setup.ts runVoiceSync), so the OS never sees the last
            // echo-cancelled capture close.
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            const engine = new WhisperPcmSttEngine();
            let live = false;
            void engine.whenLive().then(() => (live = true));
            const { turn } = await listening(engine);
            expect(live).toBe(false);
            deliverFrame();
            await Promise.resolve();
            expect(live).toBe(true);
            await engine.stop();
            await turn;
        });

        it('says when it hears: the first frame that is not digital silence', async () => {
            // A capture opened afresh on macOS sends silence while the OS sets
            // its echo canceller up. The session says the mic is opening until
            // this settles, or the first word goes unheard (setMuted).
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            const engine = new WhisperPcmSttEngine();
            let live = false;
            let hearing = false;
            void engine.whenLive().then(() => (live = true));
            void engine.whenHearing().then(() => (hearing = true));
            const { turn } = await listening(engine);
            deliverFrame();
            await Promise.resolve();
            expect(live).toBe(true);
            expect(hearing).toBe(false);
            // Room tone, about the quietest a MacBook mic measured.
            deliverFrame(1e-4);
            await Promise.resolve();
            expect(hearing).toBe(true);
            await engine.stop();
            await turn;
        });

        it('tells a session whether unmuting takes a kept stream back', async () => {
            let over = (): void => {};
            const engine = await listenThenStop(new Promise<void>((r) => (over = r)));
            expect(engine.micKept).toBe(true);
            const { turn } = await listening(engine);
            expect(opened).toHaveLength(1);
            expect(engine.micKept).toBe(false);
            await engine.stop();
            await turn;

            // Let go once what it was kept for is over: the next start opens the mic.
            const again = await listenThenStop(new Promise<void>((r) => (over = r)));
            over();
            await new Promise((r) => setTimeout(r, 0));
            expect(again.micKept).toBe(false);
        });

        it('opens a new stream where the kept one has died', async () => {
            const engine = await listenThenStop(new Promise(() => undefined));
            // A device pulled while it was kept: the track has ended.
            const stream = (engine as unknown as { kept: { stream: MediaStream } }).kept.stream;
            (stream.getAudioTracks()[0] as unknown as { readyState: string }).readyState = 'ended';
            const { turn } = await listening(engine);
            expect(opened).toHaveLength(2);
            expect(opened[0]!.stopped).toBe(true);
            await engine.stop();
            await turn;
        });
    });

    describe('stopped while it is still opening', () => {
        // A foreground rebuild (restartSttAfterForeground) stops the old engine
        // wherever its start() is. The turn is over, not failed: a "Mic error"
        // here is what iOS testers saw after pulling down the notification shade.
        /** Stopped once the open has `reached` the step `held` holds, then let through. */
        async function stopMidOpen(reached: () => boolean, held: { open: () => void }): Promise<unknown[]> {
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            const engine = new WhisperPcmSttEngine();
            const events: unknown[] = [];
            const done = (async () => {
                for await (const event of engine.start()) events.push(event);
            })();
            await until(reached);
            await engine.stop();
            held.open();
            await done;
            return events;
        }

        it('while the mic is being granted, with no keep: ends quietly and lets go of the late stream', async () => {
            // Nothing asked for the mic to stay: a stream nobody owns.
            const grant = gate();
            micDelay = grant.wait;
            expect(await stopMidOpen(() => micAsks === 1, grant)).toEqual([]);
            expect(opened).toHaveLength(1);
            expect(opened[0]!.stopped).toBe(true);
            expect(contextsMade).toBe(0);
        });

        it('while the audio context resumes: ends quietly', async () => {
            micDelay = 0;
            const resume = gate();
            resumeDelay = resume.wait;
            expect(await stopMidOpen(() => resumesBegun === 1, resume)).toEqual([]);
            expect(opened).toHaveLength(1);
            expect(opened[0]!.stopped).toBe(true);
        });

        it('while the model loads: opens no mic at all', async () => {
            // The setup screen stops a turn that has only just started for a
            // line (voice-start.ts hold). Opened after that stop, the capture
            // came up under the line, read by no turn.
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            const engine = new WhisperPcmSttEngine();
            const events: unknown[] = [];
            const done = (async () => {
                for await (const event of engine.start()) events.push(event);
            })();
            await engine.stop();
            await done;
            await new Promise((r) => setTimeout(r, 60));
            expect(events).toEqual([]);
            expect(opened).toHaveLength(0);
        });
    });

    /** An engine with the mic registry fresh (other tests leave kept streams
     *  in it), whose turns end on a word and a moment's quiet. */
    async function newEngine() {
        vi.resetModules();
        const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
        const mic = await import('../ui/src/mic-check.js');
        const engine = new WhisperPcmSttEngine({
            silenceBaseMs: 1,
            silenceMaxMs: 1,
            minSpeechDurationMs: 0,
            speculation: false,
            fetchImpl: (async () => new Response(JSON.stringify({ text: 'hello' }), { status: 200 })) as typeof fetch,
        });
        return { engine, mic };
    }

    /** A turn on `engine` whose mic has been asked for and is held there. */
    async function askedForMic(engine: { start(): AsyncIterable<unknown> }) {
        const grant = gate();
        micDelay = grant.wait;
        const before = micAsks;
        const events: unknown[] = [];
        const turn = (async () => {
            for await (const event of engine.start()) events.push(event);
        })();
        await until(() => micAsks > before);
        return { grant, turn, events };
    }

    /** A promise to settle by hand, as a keepMicUntil. */
    function held(): { until: Promise<void>; over: () => Promise<void> } {
        let settle!: () => void;
        const until = new Promise<void>((r) => (settle = r));
        // After `until`'s own reactions, the engine's among them.
        const over = async (): Promise<void> => {
            settle();
            await until;
        };
        return { until, over };
    }

    /** A new turn on `engine`, once it has asked for its capture graph (the
     *  open already under way is still held, so it meets that open). */
    async function startedAgain(engine: { start(): AsyncIterable<unknown> }) {
        const ensure = vi.spyOn(engine as unknown as { ensureCaptureGraph: () => Promise<void> }, 'ensureCaptureGraph');
        const events: unknown[] = [];
        const turn = (async () => {
            for await (const event of engine.start()) events.push(event);
        })();
        await until(() => ensure.mock.calls.length > 0);
        return { turn, events };
    }

    /** The turn running on `engine` hears a word: a final arrives. */
    async function hearsAWord(engine: object, events: unknown[]): Promise<void> {
        await until(() => (engine as { capturing?: boolean }).capturing === true);
        deliverFrame(0.2);
        deliverFrame(0.2);
        await until(() => {
            deliverFrame(1e-4);
            return events.some((e) => (e as { type: string }).type === 'final');
        });
    }

    describe('stopped with a keep while the mic is being granted', () => {
        // A stop that keeps the mic (keepMicUntil) leaves a slow phone where a
        // fast one is: the stream open, read by nothing, let go once what it
        // was kept for is over. Let go on arrival instead, the mic closed and
        // opened again around the line or the close it was kept for; on
        // Android that is two call-mode switches under the sound.
        it('keeps the late stream, open and reported as a capture of ours, with no graph', async () => {
            const { engine, mic } = await newEngine();
            const { grant, turn, events } = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            grant.open();
            await turn;
            expect(events).toEqual([]);
            expect(opened).toHaveLength(1);
            expect(opened[0]!.stopped).toBe(false);
            expect(contextsMade).toBe(0);
            expect(mic.captureLive()).toBe(true);
            expect(engine.micKept).toBe(true);
            await keep.over();
        });

        it('lets it go once what it was kept for is over', async () => {
            const { engine, mic } = await newEngine();
            const { grant, turn } = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            grant.open();
            await turn;
            await keep.over();
            expect(opened[0]!.stopped).toBe(true);
            expect(mic.captureLive()).toBe(false);
            expect(engine.micKept).toBe(false);
        });

        it('lets it go on arrival when what it was kept for is already over', async () => {
            const { engine, mic } = await newEngine();
            const { grant, turn } = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            await keep.over();
            grant.open();
            await turn;
            expect(opened[0]!.stopped).toBe(true);
            expect(mic.captureLive()).toBe(false);
        });

        it('is still kept after a plain stop that follows, as a stream in hand is', async () => {
            const { engine } = await newEngine();
            const { grant, turn } = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            await engine.stop();
            grant.open();
            await turn;
            expect(opened[0]!.stopped).toBe(false);
            await keep.over();
            expect(opened[0]!.stopped).toBe(true);
        });

        it('is not kept by a keep that follows a plain stop, as a stream in hand is not', async () => {
            const { engine } = await newEngine();
            const { grant, turn } = await askedForMic(engine);
            const keep = held();
            await engine.stop();
            await engine.stop({ keepMicUntil: keep.until });
            grant.open();
            await turn;
            expect(opened[0]!.stopped).toBe(true);
            await keep.over();
        });

        it('stays kept through a second keep until both are over', async () => {
            const { engine } = await newEngine();
            const { grant, turn } = await askedForMic(engine);
            const first = held();
            const second = held();
            await engine.stop({ keepMicUntil: first.until });
            await engine.stop({ keepMicUntil: second.until });
            grant.open();
            await turn;
            await first.over();
            expect(opened[0]!.stopped).toBe(false);
            await second.over();
            expect(opened[0]!.stopped).toBe(true);
        });

        it('keeps nothing, and ends quietly, when the mic is refused', async () => {
            const { engine, mic } = await newEngine();
            micRefused = true;
            const { grant, turn, events } = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            grant.open();
            await turn;
            expect(events).toEqual([]);
            expect(opened).toHaveLength(0);
            expect(engine.micKept).toBe(false);
            expect(mic.captureLive()).toBe(false);
            await keep.over();
        });

        it('keeps a stream already granted while the audio context resumes', async () => {
            const { engine, mic } = await newEngine();
            micDelay = 0;
            const resume = gate();
            resumeDelay = resume.wait;
            const events: unknown[] = [];
            const turn = (async () => {
                for await (const event of engine.start()) events.push(event);
            })();
            await until(() => resumesBegun === 1);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            resume.open();
            await turn;
            expect(events).toEqual([]);
            expect(opened[0]!.stopped).toBe(false);
            expect(mic.captureLive()).toBe(true);
            await keep.over();
            expect(opened[0]!.stopped).toBe(true);
        });
    });

    describe('started again after a stop while the mic was still opening', () => {
        // The new turn used to join the open the stop had abandoned, and ended
        // at once with no events, no error and no mic.
        it('waits that open out, then opens the mic afresh, one ask at a time', async () => {
            const { engine } = await newEngine();
            const first = await askedForMic(engine);
            await engine.stop();
            micDelay = 0;
            const { turn, events } = await startedAgain(engine);
            first.grant.open();
            await until(() => graphsWired === 1);
            // Asked again only once the first was answered.
            expect(micAsks).toBe(2);
            expect(asksPendingMost).toBe(1);
            expect(opened).toHaveLength(2);
            expect(opened[0]!.stopped).toBe(true);
            expect(opened[1]!.stopped).toBe(false);
            await hearsAWord(engine, events);
            await engine.stop();
            await turn;
            expect(opened[1]!.stopped).toBe(true);
        });

        it('takes back the stream a keep held, with no second ask', async () => {
            const { engine } = await newEngine();
            const first = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            const { turn, events } = await startedAgain(engine);
            first.grant.open();
            await until(() => graphsWired === 1);
            expect(micAsks).toBe(1);
            expect(opened).toHaveLength(1);
            expect(engine.micKept).toBe(false);
            // In use again: what it was kept for being over does not let it go.
            await keep.over();
            expect(opened[0]!.stopped).toBe(false);
            await hearsAWord(engine, events);
            await engine.stop();
            await turn;
            expect(opened[0]!.stopped).toBe(true);
        });

        it('opens afresh when the keep was over before the stream arrived', async () => {
            const { engine } = await newEngine();
            const first = await askedForMic(engine);
            const keep = held();
            await engine.stop({ keepMicUntil: keep.until });
            const { turn, events } = await startedAgain(engine);
            await keep.over();
            micDelay = 0;
            first.grant.open();
            await until(() => graphsWired === 1);
            expect(micAsks).toBe(2);
            expect(asksPendingMost).toBe(1);
            expect(opened[0]!.stopped).toBe(true);
            await hearsAWord(engine, events);
            await engine.stop();
            await turn;
        });

        it('primed after such a stop, opens the mic too', async () => {
            // prime() asks for the graph at once, with no model load first.
            const { engine } = await newEngine();
            const first = await askedForMic(engine);
            await engine.stop();
            micDelay = 0;
            const primed = engine.prime();
            first.grant.open();
            await primed;
            expect(graphsWired).toBe(1);
            expect(micAsks).toBe(2);
            expect(asksPendingMost).toBe(1);
            await engine.stop();
            expect(opened.every((s) => s.stopped)).toBe(true);
        });

        it('opens nothing more when it is stopped again while it waits', async () => {
            const { engine } = await newEngine();
            const first = await askedForMic(engine);
            await engine.stop();
            const second = await startedAgain(engine);
            await engine.stop();
            first.grant.open();
            await Promise.all([first.turn, second.turn]);
            expect(second.events).toEqual([]);
            expect(micAsks).toBe(1);
            expect(opened.every((s) => s.stopped)).toBe(true);
            expect(contextsMade).toBe(0);
        });
    });

    describe('a capture opened cold', () => {
        // With no other capture of ours open, the open starts macOS voice
        // processing (and a Bluetooth headset's call audio), and a line
        // started under it began late and quiet. The setup screen holds its
        // lines until this settles (voice-start.ts hold).
        async function freshEngine() {
            // Other tests leave kept streams in the registry: start from none.
            vi.resetModules();
            const { WhisperPcmSttEngine } = await import('../ui/src/adapters/whisper-pcm-stt.js');
            return { WhisperPcmSttEngine, engine: new WhisperPcmSttEngine() };
        }
        const settledFlag = (promise: Promise<unknown> | null) => {
            const state = { settled: false };
            void promise?.then(() => (state.settled = true));
            return state;
        };

        it('is coming up from the ask until its first frame with sound', async () => {
            const grant = gate();
            micDelay = grant.wait;
            const { engine } = await freshEngine();
            expect(engine.coldOpening()).toBeNull();
            const turn = listen(engine);
            await until(() => micAsks === 1);
            // Asked for, not yet granted: already coming up.
            const opening = engine.coldOpening();
            expect(opening).toBeInstanceOf(Promise);
            const state = settledFlag(opening);
            grant.open();
            await until(() => graphsWired === 1);
            deliverFrame();
            await Promise.resolve();
            expect(state.settled).toBe(false);
            deliverFrame(1e-4);
            await Promise.resolve();
            expect(state.settled).toBe(true);
            expect(engine.coldOpening()).toBeNull();
            await engine.stop();
            await turn;
        });

        it('counts as settled a few seconds in on a mic that sends only silence', async () => {
            vi.useFakeTimers();
            try {
                const { engine } = await freshEngine();
                const turn = listen(engine);
                await until(() => micAsks === 1);
                await vi.advanceTimersByTimeAsync(100);
                const state = settledFlag(engine.coldOpening());
                deliverFrame();
                await vi.advanceTimersByTimeAsync(2_000);
                expect(state.settled).toBe(false);
                await vi.advanceTimersByTimeAsync(2_000);
                expect(state.settled).toBe(true);
                // Once: the next line does not wait it out again.
                expect(engine.coldOpening()).toBeNull();
                await engine.stop();
                await vi.advanceTimersByTimeAsync(1_000);
                await turn;
            } finally {
                vi.useRealTimers();
            }
        });

        it('is not cold beside a capture of ours that is still open, a kept one included', async () => {
            const { WhisperPcmSttEngine, engine: old } = await freshEngine();
            const { turn: oldTurn } = await listening(old);
            deliverFrame(1e-4);
            // A listener replaced for another recognizer keeps its mic until
            // the new one can hear (createMicHandover).
            await old.stop({ keepMicUntil: new Promise(() => undefined) });
            await oldTurn;
            const next = new WhisperPcmSttEngine();
            const turn = listen(next);
            // Cold or not is settled as the mic is asked for.
            await until(() => micAsks === 2);
            expect(next.coldOpening()).toBeNull();
            await until(() => graphsWired === 2);
            expect(opened).toHaveLength(2);
            expect(next.coldOpening()).toBeNull();
            await next.stop();
            await turn;
        });

        it('is over when the capture is let go, or never arrives', async () => {
            const { engine } = await freshEngine();
            let { turn } = await listening(engine);
            let state = settledFlag(engine.coldOpening());
            expect(engine.coldOpening()).toBeInstanceOf(Promise);
            await engine.stop();
            await turn;
            await Promise.resolve();
            expect(state.settled).toBe(true);
            expect(engine.coldOpening()).toBeNull();

            // Stopped while the mic was still being granted.
            const grant = gate();
            micDelay = grant.wait;
            turn = listen(engine);
            await until(() => micAsks === 2);
            state = settledFlag(engine.coldOpening());
            expect(engine.coldOpening()).toBeInstanceOf(Promise);
            await engine.stop();
            grant.open();
            await turn;
            await Promise.resolve();
            expect(state.settled).toBe(true);
            expect(engine.coldOpening()).toBeNull();
        });
    });
});
