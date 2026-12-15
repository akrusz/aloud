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
 *
 * Where what asked can't run without aloud cloud and the device has not yet
 * agreed to it, the card is aloud cloud's consent sheet (cloud-consent.ts)
 * instead, led by the phone's recognizer line when that is the speech path:
 * one card, not two asking nearly the same thing.
 */

import type { MeditationType } from './settings.js';
import { loadAppSettings } from './app-settings.js';
import { isHostedSttChoice, notingStillWorksLine, sttChoiceForMode } from './adapters/stt-picker.js';
import { isWebMode } from './app-mode.js';
import { choiceDialog } from './dialog.js';
import { askCloudConsent, cloudConsentGiven } from './cloud-consent.js';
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
 * describes. `needsCloud`: what asked can't run without aloud cloud
 * (cloud-gate.ts sessionNeedsCloud); hosted recognition always can't.
 */
export async function discloseMicUse(mode: MeditationType, needsCloud = false): Promise<boolean> {
    if (await sharedKv.get(SEEN_KEY)) return true;
    const choice = sttChoiceForMode(await loadAppSettings(), isWebMode(), mode);
    const path: SpeechPath = isHostedSttChoice(choice) ? 'cloud' : 'device';
    if ((needsCloud || path === 'cloud') && !(await cloudConsentGiven())) {
        // aloud cloud's sheet already says where audio goes on hosted recognition.
        if (!(await askCloudConsent({
                ...(path === 'device' && { lead: micDisclosureText('device') }),
                notNow: notingStillWorksLine(mode),
            }))) return false;
    } else {
        const picked = await choiceDialog(
            micDisclosureText(path),
            [{ label: t('Continue'), value: 'continue', action: true }],
            { closeX: true, centerButtons: true }
        );
        if (picked !== 'continue') return false;
    }
    await sharedKv.set(SEEN_KEY, '1');
    return true;
}
