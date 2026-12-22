/**
 * Settings → Advanced → Reset: put one area back to "never picked", the state
 * a fresh install is in, so the app's defaults apply to it again, today's and
 * any later ones. Unset means removed (a field dropped from the stored object,
 * a flag key deleted), never written with today's default. The one exception
 * is the list of introductions heard, emptied (first-sit.ts says why).
 *
 * None of the three touches: sign-in, own API keys and endpoints, history and
 * saved sessions, the age tier, credits, language, theme and display, the
 * consents (aloud cloud itself, voice commands through it, the setup screen's
 * mic), the microphone device, the Settings page's own preferences (pacing,
 * check-ins, sounds, session logs), developer switches, the review prompt's
 * tally and date (store-review.ts), or the notice that the setup screen
 * changed (setup-steps-notice.ts), shown once ever.
 */

import { unsetAppSettings, type AppSettings } from './app-settings.js';
import { unsetSetupFields, unsetSetupFieldsExcept, type SessionSetup } from './settings.js';
import { forgetModelPickerState } from './model-picker.js';
import { forgetGuideProgress } from './tour/index-guide.js';
import { forgetVoiceHints } from './voice-command-hints.js';
import { forgetNarratorNotice } from './cloud-gate.js';
import { forgetHeardIntros } from './first-sit.js';
import { WELCOMED_KEY } from './welcome.js';
import { BETA_NOTICE_KEYS } from './beta-notice.js';
import { sharedKv } from './state.js';

/** Which engine, provider, model or voice. Unset, each resolves at use:
 *  resolveSttChoice, defaultVoicePick, the model shortlist. */
const PICK_SETTINGS = [
    'defaultProvider',
    'defaultModel',
    'showAllModels',
    'keepModelOffShortlist',
    'ttsEngine',
    'defaultVoice',
    'defaultTtsRate',
    'houseVoice',
    'sttEngine',
    'sparseSttEngine',
    'sttWhisperModel',
] as const satisfies readonly (keyof AppSettings)[];

/** The copies of these an older stored setup holds, which loadSetup
 *  overwrites and the next save drops. */
const PICK_SETUP_FIELDS = ['provider', 'model', 'voice', 'ttsRate'] as const satisfies readonly (keyof SessionSetup)[];

/** The session clock: set from the setup screen, but kept in AppSettings. */
const SETUP_SETTINGS = [
    'sessionClockMode',
    'sessionTimerMin',
    'showSessionClock',
    'endSessionOnTimer',
] as const satisfies readonly (keyof AppSettings)[];

/** What a session setup reset keeps of the stored setup: the picks above, and
 *  language, which loadSetup takes from Settings anyway. Everything else in it
 *  is the setup screen's memory, including any field added later. */
const SETUP_FIELDS_KEPT = [...PICK_SETUP_FIELDS, 'language'] as const satisfies readonly (keyof SessionSetup)[];

/** VOICE_HINT_KEY in views/setup.ts: how many times the setup mic has said what
 *  it is for (tests/settings-reset.test.ts checks the two match). */
export const SETUP_VOICE_HINT_KEY = 'aloud-setup-voice-hints';

export async function resetModelAndVoicePicks(): Promise<void> {
    await unsetAppSettings(PICK_SETTINGS);
    await unsetSetupFields(PICK_SETUP_FIELDS);
    await forgetModelPickerState();
}

export async function resetSessionSetup(): Promise<void> {
    await unsetAppSettings(SETUP_SETTINGS);
    await unsetSetupFieldsExcept(SETUP_FIELDS_KEPT);
}

/** Back to a first run: the steps' first-session touches again (no "Begin
 *  now", the sound reminder, a first session), the tips and hints, each
 *  mode's and preset's introduction, and a beta mode's notice. */
export async function resetTourAndTips(): Promise<void> {
    await forgetGuideProgress();
    await forgetHeardIntros(sharedKv);
    await sharedKv.delete(WELCOMED_KEY);
    for (const key of BETA_NOTICE_KEYS) await sharedKv.delete(key);
    await forgetNarratorNotice();
    await sharedKv.delete(SETUP_VOICE_HINT_KEY);
    forgetVoiceHints();
}
