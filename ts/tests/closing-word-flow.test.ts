/**
 * What a yes to the end question does with the closing word asked for as the
 * question started (ui/src/closing-word.ts). The session view wires it to
 * the log, the voice and endSession; here they are stand-ins with a fake
 * clock, so each path can be walked: a reply in time, a pass, a late reply, a
 * failure, a no, and an End tap while waiting or mid-line.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClosingWordPrefetch, closeWithClosingWord, type ClosingWordOutcome } from '../ui/src/closing-word.js';
import type { ClosingWordReply } from '../src/facilitation/index.js';

const EVENT = '[Closing: test]';

/** A request the test answers by hand, recording whether it was aborted. */
function pendingRequest(): {
    request: (signal: AbortSignal) => Promise<ClosingWordReply>;
    answer: (reply: ClosingWordReply) => void;
    fail: () => void;
    aborted: () => boolean;
} {
    let answer!: (reply: ClosingWordReply) => void;
    let fail!: () => void;
    let signal: AbortSignal | null = null;
    return {
        request: (s) => {
            signal = s;
            return new Promise<ClosingWordReply>((resolve, reject) => {
                answer = resolve;
                fail = () => reject(new Error('provider down'));
                s.addEventListener('abort', () => reject(new Error('aborted')));
            });
        },
        answer: (r) => answer(r),
        fail: () => fail(),
        aborted: () => signal?.aborted ?? false,
    };
}

/** The session as closeWithClosingWord sees it. */
function session() {
    const s = {
        torn: false,
        log: [] as string[],
        spoken: [] as string[],
        closes: 0,
        outcome: null as ClosingWordOutcome | null,
        /** Resolves the line being spoken; until then it is "playing". */
        finishLine: null as (() => void) | null,
        holdLine: false,
        end(): void {
            if (s.torn) return;
            s.torn = true;
            s.closes++;
            // endSession cancels the voice, which ends the line early.
            s.finishLine?.();
        },
    };
    return s;
}

function run(s: ReturnType<typeof session>, prefetch: ClosingWordPrefetch, waitMs = 2500): Promise<ClosingWordOutcome> {
    return closeWithClosingWord({
        prefetch,
        waitMs,
        ended: () => s.torn,
        speak: async (event, line) => {
            s.log.push(event, line);
            s.spoken.push(line);
            if (s.holdLine) await new Promise<void>((resolve) => (s.finishLine = resolve));
        },
        close: async () => s.end(),
        onOutcome: (o) => (s.outcome = o),
    });
}

describe('closeWithClosingWord', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('speaks a reply that is in by the yes, logging the event before it, then closes', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        req.answer({ kind: 'speak', text: 'Rest well.' });
        const s = session();
        expect(await run(s, prefetch)).toBe('spoke');
        expect(s.log).toEqual([EVENT, 'Rest well.']);
        expect(s.closes).toBe(1);
        expect(s.outcome).toBe('spoke');
    });

    it('waits for a reply still on its way, up to the wait', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        const s = session();
        const done = run(s, prefetch);
        await vi.advanceTimersByTimeAsync(1800);
        expect(s.closes).toBe(0);
        req.answer({ kind: 'speak', text: 'Take care.' });
        expect(await done).toBe('spoke');
        expect(s.spoken).toEqual(['Take care.']);
        expect(s.closes).toBe(1);
    });

    it('closes as before on a pass, logging nothing', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        req.answer({ kind: 'pass' });
        const s = session();
        expect(await run(s, prefetch)).toBe('pass');
        expect(s.log).toEqual([]);
        expect(s.closes).toBe(1);
    });

    it('closes as before when the reply is late, and drops the request', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        const s = session();
        const done = run(s, prefetch);
        await vi.advanceTimersByTimeAsync(2499);
        expect(s.closes).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        expect(await done).toBe('late');
        expect(s.log).toEqual([]);
        expect(s.closes).toBe(1);
        expect(req.aborted()).toBe(true);
    });

    it('waits no longer than what is left of the wait', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        const s = session();
        // The judge took longer than the whole wait to read the yes.
        const done = run(s, prefetch, -300);
        await vi.advanceTimersByTimeAsync(0);
        expect(await done).toBe('late');
        expect(s.closes).toBe(1);
    });

    it('closes as before when the request failed', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        req.fail();
        const s = session();
        expect(await run(s, prefetch)).toBe('failed');
        expect(s.log).toEqual([]);
        expect(s.closes).toBe(1);
    });

    it('lets an End tap while waiting close at once, with nothing spoken after', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        const s = session();
        const done = run(s, prefetch);
        await vi.advanceTimersByTimeAsync(500);
        // The End button's tap: endSession, which drops the request.
        s.end();
        prefetch.drop();
        expect(await done).toBe('ended');
        expect(s.spoken).toEqual([]);
        expect(s.closes).toBe(1);
        expect(req.aborted()).toBe(true);
    });

    it('lets an End tap mid-line cut it and close once', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 7, req.request);
        req.answer({ kind: 'speak', text: 'Thank you for this session together.' });
        const s = session();
        s.holdLine = true;
        const done = run(s, prefetch);
        await vi.advanceTimersByTimeAsync(0);
        expect(s.spoken).toEqual(['Thank you for this session together.']);
        expect(s.closes).toBe(0);
        s.end();
        expect(await done).toBe('ended');
        expect(s.closes).toBe(1);
    });
});

describe('ClosingWordPrefetch', () => {
    it('is aborted by a drop (a no, another line), and then answers nothing', async () => {
        const req = pendingRequest();
        const prefetch = new ClosingWordPrefetch(EVENT, 3, req.request);
        prefetch.drop();
        expect(req.aborted()).toBe(true);
        expect(await prefetch.within(2500)).toEqual({ kind: 'failed' });
        prefetch.drop();
    });

    it('keeps the event it sent and the log length it was sent at', () => {
        const prefetch = new ClosingWordPrefetch(EVENT, 12, pendingRequest().request);
        expect(prefetch.event).toBe(EVENT);
        expect(prefetch.logLength).toBe(12);
        prefetch.drop();
    });
});
