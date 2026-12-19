/**
 * store-review.ts: the store's rating prompt after a long session that went
 * well, in the phone apps only, with a long gap between asks.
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
    },
}));

import {
    REVIEW_MIN_SESSION_SEC,
    REVIEW_REASK_MS,
    earnsReviewAsk,
    offerStoreReview,
} from '../ui/src/store-review.js';

const said = (content: string, kind?: Exchange['kind']): Exchange => ({
    role: kind ? 'system' : 'user',
    content,
    timestamp: 0,
    ...(kind ? { kind } : {}),
});

function session(minutes: number, exchanges: Exchange[] = [said('warmth in the chest')]): SessionState {
    return { sessionId: 's', startTime: 1000, endTime: 1000 + minutes * 60, exchanges, notes: '', usage: emptyUsage() };
}

describe('earnsReviewAsk', () => {
    it('takes a session of fifteen minutes or more with something said', () => {
        expect(REVIEW_MIN_SESSION_SEC).toBe(15 * 60);
        expect(earnsReviewAsk({ state: session(15) })).toBe(true);
        expect(earnsReviewAsk({ state: session(14.9) })).toBe(false);
    });

    it('passes over a silent, unfinished or missing session', () => {
        expect(earnsReviewAsk({ state: session(30, []) })).toBe(false);
        expect(earnsReviewAsk({ state: { ...session(30), endTime: null } })).toBe(false);
        expect(earnsReviewAsk({ state: null })).toBe(false);
    });

    it('passes over a hard session or one walked away from', () => {
        expect(earnsReviewAsk({ state: session(30, [said('hi'), said('note', 'trouble')]) })).toBe(false);
        expect(earnsReviewAsk({ state: session(30), crisisCard: true })).toBe(false);
        expect(earnsReviewAsk({ state: session(30), walkedAway: true })).toBe(false);
    });
});

describe('offerStoreReview', () => {
    let platform = 'android';
    const body = { dataset: {} as Record<string, string> };
    let visibility = 'visible';

    beforeEach(() => {
        platform = 'android';
        visibility = 'visible';
        body.dataset = {};
        H.kv.clear();
        H.request.mockClear();
        vi.stubGlobal('window', { Capacitor: { getPlatform: () => platform } });
        vi.stubGlobal('document', {
            body,
            get visibilityState() {
                return visibility;
            },
        });
    });
    afterEach(() => vi.unstubAllGlobals());

    const offer = (state = session(20)) => offerStoreReview({ state }, Promise.resolve());

    it('asks once, then not again until the gap is over', async () => {
        await offer();
        expect(H.request).toHaveBeenCalledTimes(1);
        await offer();
        expect(H.request).toHaveBeenCalledTimes(1);
        H.kv.set('storeReviewAskedAt', String(Date.now() - REVIEW_REASK_MS - 1));
        await offer();
        expect(H.request).toHaveBeenCalledTimes(2);
    });

    it('asks again next time when the store could not run it', async () => {
        H.request.mockResolvedValueOnce({ launched: false, detail: 'not from Play' });
        await offer();
        await offer();
        expect(H.request).toHaveBeenCalledTimes(2);
    });

    it('asks on iOS too', async () => {
        platform = 'ios';
        await offer();
        expect(H.request).toHaveBeenCalledTimes(1);
    });

    it('never asks off the phone apps, after a short session, in a new session or with the phone put away', async () => {
        platform = 'web';
        await offer();
        platform = 'android';
        await offer(session(5));
        body.dataset['sessionActive'] = '1';
        await offer();
        delete body.dataset['sessionActive'];
        visibility = 'hidden';
        await offer();
        expect(H.request).not.toHaveBeenCalled();
    });

    it('waits for the closing sound', async () => {
        let finish!: () => void;
        const closed = new Promise<void>((r) => (finish = r));
        const done = offerStoreReview({ state: session(20) }, closed);
        await new Promise((r) => setTimeout(r, 0));
        expect(H.request).not.toHaveBeenCalled();
        finish();
        await done;
        expect(H.request).toHaveBeenCalledTimes(1);
    });
});
