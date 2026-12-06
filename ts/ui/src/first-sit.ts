/**
 * A first session: the first one begun from the preset cards (setup-cards.ts),
 * in exploration or felt sense. It runs on the setup as the person left it,
 * guidance and timer included, since the cards showed both, and is tuned for
 * someone who has never done this:
 *
 * - the session opens with a fixed introduction to how it works
 *   (FIRST_SESSION_INTRO, spoken in views/session.ts speakOpener), then the
 *   mode's usual opener, told what was just said (buildOpenerPrompt's `intro`),
 * - silences get checked on sooner, since a quiet newcomer is more likely
 *   unsure than settled.
 *
 * Not a noting circle: no facilitator converses there, and its own opener
 * already says what to do. The flag rides a copy handed to the session and
 * never reaches the saved setup.
 */

import { getMode } from '../../src/facilitation/index.js';
import type { SessionSetup } from './settings.js';

/** Default smart check-in wait. Sooner than the guidance levels the cards use
 *  would give (90s and up), above the 30s floor (CHECKIN_INTERVAL_MIN_SEC). */
export const FIRST_SIT_CHECKIN_WAIT_SEC = 45;

/** The setup a first session runs on: the setup as it stands, marked, in a
 *  mode with a facilitator to talk to. */
export function firstSitFromCards(current: SessionSetup): SessionSetup {
    if (getMode(current.meditationType)?.sparseSpeech) return current;
    return { ...current, firstSit: true };
}
