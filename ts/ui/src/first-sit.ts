/**
 * A first session: the first one begun from the preset cards (setup-cards.ts),
 * in exploration. It runs on the setup as the person left it, guidance and
 * timer included, since the cards showed both, and is tuned for someone who
 * has never done this:
 *
 * - the facilitator opens by explaining the format (buildOpenerPrompt),
 * - silences get checked on sooner, since a quiet newcomer is more likely
 *   unsure than settled.
 *
 * A mode with its own opener (felt sense) takes no explainer, so it is not
 * one. The flag rides a copy handed to the session and never reaches the saved
 * setup.
 */

import type { SessionSetup } from './settings.js';

/** Default smart check-in wait. Sooner than the guidance levels the cards use
 *  would give (90s and up), above the 30s floor (CHECKIN_INTERVAL_MIN_SEC). */
export const FIRST_SIT_CHECKIN_WAIT_SEC = 45;

/** The setup a first session runs on: the setup as it stands, marked. */
export function firstSitFromCards(current: SessionSetup): SessionSetup {
    return { ...current, firstSit: true };
}
