/**
 * store-review.ts: the store's rating prompt after a few sessions that went
 * well, in the phone apps only, in a lull, with a long gap between asks.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { emptyUsage, type Exchange, type SessionState } from '../src/facilitation/session.js';

const H = vi.hoisted(() => ({
    request: vi.fn(async (): Promise<{ launched?: boolean; detail?: string }> => ({ launched: true })),
    kv: new Map<string, string>(),
}));
vi.mock('@capacitor/core', () => ({
    registerPlugin: () => ({ request: H.request }),
}));
vi.mock('../ui/src/state.js', () => ({
    sharedKv: {
        get: async (key: string) => H.kv.get(key) ?? null,
        set: async (key: string, value: string) => void H.kv.set(key, value),
        delete: async (key: string) => void H.kv.delete(key),
    },
}));

import { REVIEW_LULL_MS, REVIEW_REASK_MS, offerStoreReview, reviewPoints, type FinishedSession } from '../ui/src/store-review.js';

const said = (content: string, kind?: Exchange['kind']): Exchange => ({
    role: kind ? 'system' : 'user',
    content,
    timestamp: 1000,
    ...(kind ? { kind } : {}),
});

const lines = (n: number): Exchange[] => Array.from({ length: n }, () => said('warmth in the chest'));

function session(minutes: number, exchanges: Exchange[] = lines(7)): SessionState {
    return { sessionId: 's', startTime: 1000, endTime: 1000 + minutes * 60, exchanges, notes: '', usage: emptyUsage() };
}

describe('reviewPoints', () => {
    it('takes a session of five minutes with something said, and counts nine double', () => {
        expect(reviewPoints({ state: session(9) })).toBe(2);
        expect(reviewPoints({ state: session(8.9) })).toBe(1);
        expect(reviewPoints({ state: session(5) })).toBe(1);
        expect(reviewPoints({ state: session(4.9) })).toBe(0);
    });

    it('wants four lines said in a short session, seven for a long one to count double', () => {
        expect(reviewPoints({ state: session(8, lines(3)) })).toBe(0);
        expect(reviewPoints({ state: session(8, lines(4)) })).toBe(1);
        expect(reviewPoints({ state: session(20, lines(7)) })).toBe(2);
        expect(reviewPoints({ state: session(20, lines(6)) })).toBe(1);
        expect(reviewPoints({ state: session(20, lines(3)) })).toBe(0);
    });

    it('leaves out the lines of the session it continues', () => {
        const before = lines(7).map((ex) => ({ ...ex, timestamp: 10 }));
        expect(reviewPoints({ state: session(8, [...before, ...lines(3)]) })).toBe(0);
        expect(reviewPoints({ state: session(20, before) })).toBe(0);
    });

    it('passes over a silent, unfinished or missing session', () => {
        expect(reviewPoints({ state: session(30, []) })).toBe(0);
        expect(reviewPoints({ state: { ...session(30), endTime: null } })).toBe(0);
        expect(reviewPoints({ state: null })).toBe(0);
    });

    it('passes over a hard session or one walked away from', () => {
        expect(reviewPoints({ state: session(30, [...lines(7), said('note', 'trouble')]) })).toBe(0);
        expect(reviewPoints({ state: session(30), crisisCard: true })).toBe(0);
        expect(reviewPoints({ state: session(30), walkedAway: true })).toBe(0);
    });
});

describe('offerStoreReview', () => {
    let platform = 'android';
    let doc: EventTarget & { body: { dataset: Record<string, string> }; visibilityState: string };

    beforeEach(() => {
        vi.useFakeTimers();
        platform = 'android';
        doc = Object.assign(new EventTarget(), { body: { dataset: {} }, visibilityState: 'visible' });
        H.kv.clear();
        H.request.mockClear();
        vi.stubGlobal('window', { Capacitor: { getPlatform: () => platform } });
        vi.stubGlobal('document', doc);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** A session's end, then the lull; `during` runs one second into it. */
    async function finish(minutes: number, during?: () => void, extra: Partial<FinishedSession> = {}): Promise<void> {
        const done = offerStoreReview({ state: session(minutes), ...extra }, Promise.resolve());
        await vi.advanceTimersByTimeAsync(1000);
        during?.();
        await vi.advanceTimersByTimeAsync(REVIEW_LULL_MS);
        await done;
    }
    const asks = () => H.request.mock.calls.length;

    it('asks after the second session of nine minutes, however long the first', async () => {
        await finish(40);
        expect(asks()).toBe(0);
        await finish(9);
        expect(asks()).toBe(1);
    });

    it('asks after the fourth short one, or two beside a long one', async () => {
        for (let i = 0; i < 3; i++) await finish(5);
        expect(asks()).toBe(0);
        await finish(5);
        expect(asks()).toBe(1);
        H.kv.clear();
        for (const minutes of [5, 20]) await finish(minutes);
        expect(asks()).toBe(1);
        await finish(5);
        expect(asks()).toBe(2);
    });

    it('neither counts nor asks after a session cut short or a hard one', async () => {
        await finish(20);
        await finish(4);
        await finish(20, undefined, { crisisCard: true });
        expect(asks()).toBe(0);
        await finish(9);
        expect(asks()).toBe(1);
    });

    it('starts the count again after an ask, and leaves a long gap', async () => {
        await finish(20);
        await finish(20);
        expect(asks()).toBe(1);
        H.kv.set('storeReviewAskedAt', String(Date.now() - REVIEW_REASK_MS - 1));
        await finish(20);
        expect(asks()).toBe(1);
        await finish(20);
        expect(asks()).toBe(2);
        await finish(20);
        await finish(20);
        expect(asks()).toBe(2);
    });

    it('asks again next time when the store could not run it', async () => {
        H.request.mockResolvedValueOnce({ launched: false, detail: 'not from Play' });
        await finish(20);
        await finish(20);
        await finish(20);
        expect(asks()).toBe(2);
    });

    it('asks on iOS too, and never off the phone apps', async () => {
        platform = 'web';
        await finish(20);
        await finish(20);
        expect(asks()).toBe(0);
        platform = 'ios';
        await finish(20);
        await finish(20);
        expect(asks()).toBe(1);
    });

    it('leaves it for the next session when the lull is broken', async () => {
        await finish(20);
        await finish(20, () => doc.dispatchEvent(new Event('pointerdown')));
        await finish(20, () => (doc.body.dataset['sessionActive'] = '1'));
        delete doc.body.dataset['sessionActive'];
        await finish(20, () => (doc.visibilityState = 'hidden'));
        expect(asks()).toBe(0);
        doc.visibilityState = 'visible';
        await finish(20);
        expect(asks()).toBe(1);
    });

    it('waits for the closing sound before the lull', async () => {
        await finish(20);
        let end!: () => void;
        const done = offerStoreReview({ state: session(20) }, new Promise<void>((r) => (end = r)));
        await vi.advanceTimersByTimeAsync(REVIEW_LULL_MS * 2);
        expect(asks()).toBe(0);
        end();
        await vi.advanceTimersByTimeAsync(REVIEW_LULL_MS - 1);
        expect(asks()).toBe(0);
        await vi.advanceTimersByTimeAsync(1);
        await done;
        expect(asks()).toBe(1);
    });
});
