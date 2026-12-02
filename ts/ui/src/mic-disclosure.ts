/**
 * The card before Android's first mic prompt, saying where speech goes
 * (meditation-pal-sjvu). Google's health-app guidance wants a prominent
 * disclosure ahead of RECORD_AUDIO, and a person told first denies less.
 *
 * Shown once, by mic-permission.ts ensureMicPermission, only while the system
 * can still ask. Its button leads straight to the system prompt; a tap off it
 * or the back button is not consent, so the start is called off instead and
 * nothing is stored. What it says follows the speech recognition the session
 * would use, as docs/privacy "Where your data goes" describes each.
 */

import type { MeditationType } from './settings.js';
import { loadAppSettings } from './app-settings.js';
import { isHostedSttChoice, sttChoiceForMode } from './adapters/stt-picker.js';
import { isWebMode } from './app-mode.js';
import { choiceDialog } from './dialog.js';
import { sharedKv } from './state.js';
import { t } from './i18n.js';

const SEEN_KEY = 'aloud-mic-disclosed';

/** Which way a session's speech goes to become text. */
export type SpeechPath = 'device' | 'cloud';

export function micDisclosureText(path: SpeechPath): string {
    return path === 'cloud'
        ? t('aloud cloud passes what you say to a speech provider to turn into text, and doesn\'t retain it.')
        : t("Your phone's speech recognizer turns what you say into text. It may use Google's servers, never aloud's.");
}

/**
 * Before the system asks for the mic on Android: the card, the first time.
 * True to go on to the system prompt, false when the card was dismissed.
 * `mode` is the session being begun, whose speech recognition pick the card
 * describes.
 */
export async function discloseMicUse(mode: MeditationType): Promise<boolean> {
    if (await sharedKv.get(SEEN_KEY)) return true;
    const choice = sttChoiceForMode(await loadAppSettings(), isWebMode(), mode);
    const picked = await choiceDialog(
        micDisclosureText(isHostedSttChoice(choice) ? 'cloud' : 'device'),
        [{ label: t('Continue'), value: 'continue', action: true }],
        { closeX: true, centerButtons: true }
    );
    if (picked !== 'continue') return false;
    await sharedKv.set(SEEN_KEY, '1');
    return true;
}
