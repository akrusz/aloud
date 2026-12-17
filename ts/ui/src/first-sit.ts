/**
 * A first session: the first one begun from the setup screen's steps
 * (setup-steps.ts), in exploration or felt sense. It runs on the setup as the
 * person left it, and is tuned for someone who has never done this:
 *
 * - the session opens with a fixed introduction to how it works
 *   (FIRST_SESSION_INTRO, spoken in views/session.ts speakOpener), then the
 *   mode's usual opener, told what was just said (buildOpenerPrompt's `intro`),
 * - the rest of the introduction waits for the first reply, and leads it
 *   (FIRST_REPLY_LEAD),
 * - silences get checked on sooner, since a quiet newcomer is more likely
 *   unsure than settled.
 *
 * Not a noting circle: no facilitator converses there, and its own opener
 * already says what to do. The flag rides a copy handed to the session and
 * never reaches the saved setup.
 *
 * Apart from that, the first session of each mode or preset that has an
 * introduction of its own (core session-intros.ts) opens with it, after
 * FIRST_SESSION_INTRO when both are due: once per device, from either setup
 * screen, never on a resume (introToPlay, markIntroHeard).
 */

import { getMode, sessionIntroFor, type SessionIntroId } from '../../src/facilitation/index.js';
import type { KvStorage, SessionStoreApi } from '../../src/platform/index.js';
import type { SessionSetup } from './settings.js';

/** Default smart check-in wait. Sooner than any guidance level but the most
 *  directing would give (90s and up), above the 30s floor
 *  (CHECKIN_INTERVAL_MIN_SEC). */
export const FIRST_SIT_CHECKIN_WAIT_SEC = 45;

/** The setup a first session runs on: the setup as it stands, marked, in a
 *  mode with a facilitator to talk to. */
export function firstSitFromSteps(current: SessionSetup): SessionSetup {
    if (getMode(current.meditationType)?.sparseSpeech) return current;
    return { ...current, firstSit: true };
}

/**
 * The introductions this device has heard, a JSON list of SESSION_INTROS ids.
 * Absent until a session first has one to give, which seeds it from saved
 * history. The tips reset writes an empty list rather than removing it
 * (forgetHeardIntros): removed, the next seeding would mark the modes in
 * history as heard again, and they would never replay.
 */
export const INTROS_HEARD_KEY = 'aloud-intros-heard';

/** Saved sessions of these modes mean their introduction is not needed.
 *  Presets leave no such trace. */
const MODES_FROM_HISTORY: readonly SessionIntroId[] = ['felt_sense'];

export interface IntroStores {
    kv: KvStorage;
    sessions: SessionStoreApi;
}

function idList(stored: string | null): string[] {
    try {
        const list: unknown = JSON.parse(stored ?? '[]');
        return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
    } catch {
        return [];
    }
}

async function heardIntros({ kv, sessions }: IntroStores): Promise<string[]> {
    const stored = await kv.get(INTROS_HEARD_KEY);
    if (stored !== null) return idList(stored);
    // Every saved session, once per device.
    const states = await Promise.all((await sessions.list()).map((id) => sessions.load(id).catch(() => null)));
    const heard = MODES_FROM_HISTORY.filter((mode) => states.some((s) => s?.meditationType === mode));
    await kv.set(INTROS_HEARD_KEY, JSON.stringify(heard));
    return heard;
}

/** The introduction a session begun on this setup opens with, or null: none
 *  for its kind, or this device has heard it. Asked as the session begins,
 *  never for a continued one. */
export async function introToPlay(setup: SessionSetup, stores: IntroStores): Promise<SessionIntroId | null> {
    const kind = sessionIntroFor({
        mode: setup.meditationType,
        focuses: setup.focuses,
        qualities: setup.qualities,
        guidance: setup.directiveness,
    });
    if (!kind) return null;
    try {
        return (await heardIntros(stores)).includes(kind) ? null : kind;
    } catch {
        return null;
    }
}

/** Call as the introduction starts to be heard (or shown, with the voice off). */
export async function markIntroHeard(kind: SessionIntroId, kv: KvStorage): Promise<void> {
    const heard = idList(await kv.get(INTROS_HEARD_KEY));
    if (!heard.includes(kind)) await kv.set(INTROS_HEARD_KEY, JSON.stringify([...heard, kind]));
}

/** Every introduction plays again (settings-reset.ts). Nothing stored, nothing
 *  written: no session has given one yet. */
export async function forgetHeardIntros(kv: KvStorage): Promise<void> {
    if ((await kv.get(INTROS_HEARD_KEY)) !== null) await kv.set(INTROS_HEARD_KEY, '[]');
}
