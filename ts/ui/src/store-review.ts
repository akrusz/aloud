/**
 * Play's in-app review sheet, offered in the Android app after a long session
 * that went well (StoreReviewPlugin.java). Play's own quota decides whether the
 * sheet shows, and never says whether it did; this adds a long gap between
 * asks. Play's policy forbids asking anything before or around the sheet.
 */

import { hasSpokenUserTurn, type SessionState } from '../../src/facilitation/session.js';
import { capacitorPlatform } from './is-desktop.js';
import { sharedKv } from './state.js';
import { diag } from './diag.js';

export const REVIEW_MIN_SESSION_SEC = 15 * 60;
export const REVIEW_REASK_MS = 120 * 24 * 60 * 60 * 1000;
// Epoch ms of the last ask that reached Play.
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
        if (capacitorPlatform() !== 'android' || !earnsReviewAsk(finished)) return;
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
