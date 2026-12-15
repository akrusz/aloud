/**
 * Who gets the Jev judge (spoken commands + the silence classifiers' fast path).
 *
 * aloud cloud sessions always do: every word already goes through our server.
 * Any other provider (BYOK, local) is a session that promised not to, so there
 * it is an opt-in (AppSettings.voiceCommandsViaCloud) and needs an account for
 * /cloud/v1/judge to answer. The call is free, so no balance is involved.
 * On desktop a BYOK/local sit can instead bring its own TypeSafe key
 * (api-keys.ts ownJudgeKey), which never touches our server and wins over
 * the opt-in.
 */

import type { JudgeBefore } from '../../src/facilitation/index.js';
import { getCloudToken, isGoogleSignInConfigured } from './cloud-auth.js';
import { isDevBypass } from './app-mode.js';
import { alertDialog } from './dialog.js';
import { t } from './i18n.js';
import { VOICE_COMMANDS_NOTE, voiceCommandExamples } from './voice-command-hints.js';

export type VoiceCommandsAccess = 'hosted' | 'own-key' | 'opted-in' | 'off' | 'signed-out';

export function voiceCommandsAccess(args: {
    provider: string;
    ownKey: boolean;
    optedIn: boolean;
    signedIn: boolean;
}): VoiceCommandsAccess {
    if (args.provider === 'aloud') return 'hosted';
    if (args.ownKey) return 'own-key';
    if (!args.optedIn) return 'off';
    return args.signedIn ? 'opted-in' : 'signed-out';
}

/**
 * What the command check may be shown of the exchange before an utterance
 * (detectVoiceCommand's second look). The facilitator's line only goes along
 * on aloud cloud, where every word already passes through our server. An
 * opt-in or own-key session was told that only what the meditator says reaches
 * the judge, and that the facilitator's replies go nowhere new (the consent
 * line below, and the privacy policy's voice-commands paragraph).
 */
export function judgeContextFor(access: VoiceCommandsAccess, before: JudgeBefore): JudgeBefore {
    if (access === 'hosted') return before;
    return before.meditator ? { meditator: before.meditator } : {};
}

/** True when a judge call can get a token without a sign-in popup: one is
 *  stored, or this server mints dev sessions (ensureCloudToken). */
export async function canReachJudge(): Promise<boolean> {
    try {
        if ((await getCloudToken()) !== null) return true;
    } catch {
        return false;
    }
    return !isGoogleSignInConfigured() || isDevBypass();
}

// English source strings; callers pass them through t().
/** Trailed by privacyPolicyLink (legal-links.ts) wherever it is shown. */
export const VOICE_COMMANDS_CONSENT = "What you say is checked through aloud cloud; we don't store it.";
export const VOICE_COMMANDS_NEEDS_ACCOUNT = 'Needs a free account.';
export const VOICE_COMMANDS_SIGN_IN = 'Sign in to enable voice commands.';
export const VOICE_COMMANDS_ALWAYS_ON = 'Always on with aloud cloud.';
export const VOICE_COMMANDS_OWN_KEY = 'On with your TypeSafe key. Nothing goes through aloud cloud.';
export const TYPESAFE_KEY_HINT = 'Optional. Runs voice commands on your own key instead of aloud cloud.';

/** What voice commands are, above the aloud cloud consent sheet
 *  (cloud-consent.ts) where turning them on is what asked for it. */
export function voiceCommandsConsentLead(): string {
    return `<strong>${t('Voice commands')}</strong> ${t('Say things like "set a timer for ten minutes" or "talk slower".')}`;
}

/** The "what can I say?" list: the info panel's row and the Settings label. */
export function showVoiceCommandExamples(opts: { savesByDefault: boolean; smartCheckIns: boolean }): Promise<void> {
    return alertDialog(
        `<strong>${t('Voice commands')}</strong><ul class="voice-command-list">` +
            voiceCommandExamples(opts).map((line) => `<li>${t(line)}</li>`).join('') +
            `</ul><p class="voice-command-note">${t(VOICE_COMMANDS_NOTE)}</p>`,
        undefined,
        { html: true }
    );
}
