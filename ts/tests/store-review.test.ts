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

import { REVIEW_LULL_MS, REVIEW_REASK_MS, offerStoreReview, wentWell, type FinishedSession } from '../ui/src/store-review.js';

const said = (content: string, kind?: Exchange['kind']): Exchange => ({
    role: kind ? 'system' : 'user',
    content,
    timestamp: 0,
    ...(kind ? { kind } : {}),
});

function session(minutes: number, exchanges: Exchange[] = [said('warmth in the chest')]): SessionState {
    return { sessionId: 's', startTime: 1000, endTime: 1000 + minutes * 60, exchanges, notes: '', usage: emptyUsage() };
}

describe('wentWell', () => {
    it('takes a session of five minutes or more with something said', () => {
        expect(wentWell({ state: session(5) })).toBe(true);
        expect(wentWell({ state: session(4.9) })).toBe(false);
    });

    it('passes over a silent, unfinished or missing session', () => {
        expect(wentWell({ state: session(30, []) })).toBe(false);
        expect(wentWell({ state: { ...session(30), endTime: null } })).toBe(false);
        expect(wentWell({ state: null })).toBe(false);
    });

    it('passes over a hard session or one walked away from', () => {
        expect(wentWell({ state: session(30, [said('hi'), said('note', 'trouble')]) })).toBe(false);
        expect(wentWell({ state: session(30), crisisCard: true })).toBe(false);
        expect(wentWell({ state: session(30), walkedAway: true })).toBe(false);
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

    it('asks after the second session once they add up to fifteen minutes', async () => {
        await finish(40);
        expect(asks()).toBe(0);
        await finish(5);
        expect(asks()).toBe(1);
    });

    it('waits for a third when two are short', async () => {
        await finish(5);
        await finish(5);
        expect(asks()).toBe(0);
        await finish(5);
        expect(asks()).toBe(1);
    });

    it('neither counts nor asks after a session cut short or a hard one', async () => {
        await finish(20);
        await finish(2);
        await finish(20, undefined, { crisisCard: true });
        expect(asks()).toBe(0);
        await finish(5);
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
