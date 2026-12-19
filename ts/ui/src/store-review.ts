/**
 * The store's rating prompt, offered in the phone apps after a long session
 * that went well (StoreReviewPlugin.java / .swift). The store's own quota
 * decides whether it shows, and never says whether it did; this adds a long
 * gap between asks. Both stores forbid asking anything before or around it.
 */

import { hasSpokenUserTurn, type SessionState } from '../../src/facilitation/session.js';
import { capacitorPlatform } from './is-desktop.js';
import { sharedKv } from './state.js';
import { diag } from './diag.js';

export const REVIEW_MIN_SESSION_SEC = 15 * 60;
// Apple shows it at most 3 times in 365 days; 3 × 123 clears that with margin.
export const REVIEW_REASK_MS = 123 * 24 * 60 * 60 * 1000;
// Epoch ms of the last ask that reached the store.
const ASKED_AT_KEY = 'storeReviewAskedAt';

export interface FinishedSession {
    state: SessionState | null;
    /** The crisis card came up during it. */
    crisisCard?: boolean;
    /** Ended by the idle auto-quit: nobody there to ask. */
    walkedAway?: boolean;
}

/** Long enough, something said, and nothing hard in it. */
export function earnsReviewAsk({ state, crisisCard, walkedAway }: FinishedSession): boolean {
    if (!state || state.endTime === null || crisisCard || walkedAway) return false;
    if (state.endTime - state.startTime < REVIEW_MIN_SESSION_SEC) return false;
    return hasSpokenUserTurn(state.exchanges) && !state.exchanges.some((ex) => ex.kind === 'trouble');
}

interface StoreReviewPlugin {
    request(): Promise<{ launched?: boolean; detail?: string }>;
}

// Never `await` or resolve a promise with this: a Capacitor plugin proxy
// answers every property read, `then` included (screen-dim.ts).
let plugin: StoreReviewPlugin | null = null;

/** Call once the session's view is gone; asks after `closed` (the closing
 *  sound). Never throws. */
export async function offerStoreReview(finished: FinishedSession, closed: Promise<unknown>): Promise<void> {
    try {
        if (capacitorPlatform() === 'web' || !earnsReviewAsk(finished)) return;
        const last = Number(await sharedKv.get(ASKED_AT_KEY));
        if (last > 0 && Date.now() - last < REVIEW_REASK_MS) return;
        await closed;
        // Another session begun meanwhile, or the phone put away.
        if (document.body.dataset['sessionActive'] !== undefined || document.visibilityState !== 'visible') return;
        plugin ??= (await import('@capacitor/core')).registerPlugin<StoreReviewPlugin>('StoreReview');
        const { launched, detail } = await plugin.request();
        diag(`[store-review] ${launched ? 'launched' : `not launched: ${detail ?? '?'}`}`);
        if (launched) await sharedKv.set(ASKED_AT_KEY, String(Date.now()));
    } catch {
        /* never in the way */
    }
}
