/**
 * The store's rating prompt, offered in the phone apps after a session that
 * went well, once there have been a few (StoreReviewPlugin.java / .swift). The
 * store's own quota decides whether it shows, and never says whether it did;
 * this adds a long gap between asks. Google forbids asking anything before or
 * around it, and Apple advises against asking at launch.
 */

import { spokenExchanges, type SessionState } from '../../src/facilitation/session.js';
import { capacitorPlatform } from './is-desktop.js';
import { sharedKv } from './state.js';
import { diag } from './diag.js';

/** A session shorter than this neither counts nor is asked after. */
export const REVIEW_MIN_SESSION_SEC = 5 * 60;
/** What the meditator says at least this often in one that short. */
export const REVIEW_SHORT_SESSION_LINES = 5;
/** One this long counts double: 2 of these earn an ask, or 4 shorter ones. */
export const REVIEW_LONG_SESSION_SEC = 9 * 60;
export const REVIEW_MIN_POINTS = 4;
/** How long the screen after the session stays untouched before the ask. */
export const REVIEW_LULL_MS = 5000;
// Apple shows it at most 3 times in 365 days; 3 × 123 clears that with margin.
export const REVIEW_REASK_MS = 123 * 24 * 60 * 60 * 1000;
// Epoch ms of the last ask that reached the store.
const ASKED_AT_KEY = 'storeReviewAskedAt';
// Points since then. Kept apart from history, which can be switched off or
// deleted.
const POINTS_KEY = 'storeReviewPoints';

export interface FinishedSession {
    state: SessionState | null;
    /** The crisis card came up during it. */
    crisisCard?: boolean;
    /** Ended by the idle auto-quit: nobody there to ask. */
    walkedAway?: boolean;
}

/** What a session counts toward an ask: 0 unless it was long enough, with
 *  enough said and nothing hard in it. */
export function reviewPoints({ state, crisisCard, walkedAway }: FinishedSession): 0 | 1 | 2 {
    if (!state || state.endTime === null || crisisCard || walkedAway) return 0;
    const { startTime, exchanges } = state;
    const sec = state.endTime - startTime;
    if (sec < REVIEW_MIN_SESSION_SEC || exchanges.some((ex) => ex.kind === 'trouble')) return 0;
    // A continued session also holds lines from the one before it.
    const lines = spokenExchanges(exchanges).filter((ex) => ex.role === 'user' && ex.timestamp >= startTime).length;
    if (sec >= REVIEW_LONG_SESSION_SEC) return lines > 0 ? 2 : 0;
    return lines >= REVIEW_SHORT_SESSION_LINES ? 1 : 0;
}

interface StoreReviewPlugin {
    request(): Promise<{ launched?: boolean; detail?: string }>;
}

// Never `await` or resolve a promise with this: a Capacitor plugin proxy
// answers every property read, `then` included (screen-dim.ts).
let plugin: StoreReviewPlugin | null = null;

/** Another session begun meanwhile, or the phone put away. */
const gone = (): boolean =>
    document.body.dataset['sessionActive'] !== undefined || document.visibilityState !== 'visible';

/** True once the screen has gone REVIEW_LULL_MS untouched; false at the first
 *  touch, or if they left. */
function lull(): Promise<boolean> {
    if (gone()) return Promise.resolve(false);
    return new Promise((resolve) => {
        const events = ['pointerdown', 'keydown', 'visibilitychange'] as const;
        const done = (quiet: boolean): void => {
            clearTimeout(timer);
            for (const e of events) document.removeEventListener(e, touched, true);
            resolve(quiet);
        };
        const touched = (): void => done(false);
        const timer = setTimeout(() => done(!gone()), REVIEW_LULL_MS);
        for (const e of events) document.addEventListener(e, touched, true);
    });
}

/** Call once the session's view is gone; asks in a lull after `closed` (the
 *  closing sound). An ask that finds no lull waits for the next good session.
 *  Never throws. */
export async function offerStoreReview(finished: FinishedSession, closed: Promise<unknown>): Promise<void> {
    try {
        const earned = capacitorPlatform() === 'web' ? 0 : reviewPoints(finished);
        if (!earned) return;
        const points = Number(await sharedKv.get(POINTS_KEY)) + earned;
        await sharedKv.set(POINTS_KEY, String(points));
        if (points < REVIEW_MIN_POINTS) return;
        const last = Number(await sharedKv.get(ASKED_AT_KEY));
        if (last > 0 && Date.now() - last < REVIEW_REASK_MS) return;
        await closed;
        if (!(await lull())) return;
        plugin ??= (await import('@capacitor/core')).registerPlugin<StoreReviewPlugin>('StoreReview');
        const { launched, detail } = await plugin.request();
        diag(`[store-review] ${launched ? 'launched' : `not launched: ${detail ?? '?'}`}`);
        if (launched) {
            await sharedKv.set(ASKED_AT_KEY, String(Date.now()));
            await sharedKv.delete(POINTS_KEY);
        }
    } catch {
        /* never in the way */
    }
}
