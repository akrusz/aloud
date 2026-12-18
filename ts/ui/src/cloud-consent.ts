/**
 * Consent before this device sends anything of a session to aloud cloud, and
 * through it to the AI companies that run each part (meditation-pal-pa59: App
 * Store 5.1.2(i) asks for it before sending, 5.1.1(ii) for a way to withdraw).
 *
 * One answer per device, asked on a sheet (askCloudConsent) at the moment
 * something would be sent: Begin on a session that uses aloud cloud
 * (cloud-gate.ts), the card before Android's mic prompt (mic-disclosure.ts),
 * the setup screen's mic on hosted recognition (views/setup.ts), turning on
 * voice commands through aloud cloud, a hosted voice picked mid-session.
 * Settings → Privacy and history withdraws it. What carries a session's content (LLM,
 * STT, TTS, the judge) takes its token from cloudContentToken, which refuses
 * without it: a path that skipped the sheet fails instead of sending.
 */

import { createKv } from './adapters/kv.js';
import { ensureCloudToken, getCloudToken } from './cloud-auth.js';
import { choiceDialog } from './dialog.js';
import { privacyPolicyLink } from './legal-links.js';
import { t } from './i18n.js';
import { capacitorPlatform } from './is-desktop.js';
import { showSuccessToast } from './toast.js';
import type { KvStorage } from '../../src/platform/storage.js';

export type CloudConsentAnswer = 'agreed' | 'declined';

const CONSENT_KEY = 'aloud-cloud-consent';
const SETTLED_KEY = 'aloud-cloud-consent-settled';

/** Where the sheet is asked: every platform that reaches aloud cloud. iPhone
 *  only would be `capacitorPlatform() === 'ios'` (is-desktop.ts); anywhere
 *  this is false, consent counts as given and the Settings row is hidden. */
export function consentAskedHere(): boolean {
    return true;
}

/** True: a device already signed in when this build first runs is asked like
 *  any other. False: that sign-in counts as agreement, once
 *  (settleSignedInDevice). */
const ASK_SIGNED_IN_DEVICES = true;

// Lazy for the reason cloud-auth.ts's is: a bare Node test has no storage.
let backendOverride: KvStorage | null = null;
let lazyBackend: KvStorage | null = null;
function kv(): KvStorage {
    if (backendOverride) return backendOverride;
    if (!lazyBackend) lazyBackend = createKv();
    return lazyBackend;
}

/** Swap the storage backend (tests). */
export function setCloudConsentBackend(kvStorage: KvStorage): void {
    backendOverride = kvStorage;
}

export async function cloudConsentAnswer(): Promise<CloudConsentAnswer | null> {
    const stored = await kv().get(CONSENT_KEY);
    return stored === 'agreed' || stored === 'declined' ? stored : null;
}

export async function cloudConsentGiven(): Promise<boolean> {
    return !consentAskedHere() || (await cloudConsentAnswer()) === 'agreed';
}

export async function setCloudConsent(answer: CloudConsentAnswer): Promise<void> {
    await kv().set(CONSENT_KEY, answer);
}

/** Boot, before anything can ask (app.ts bootApp). */
export async function settleSignedInDevice(): Promise<void> {
    if (ASK_SIGNED_IN_DEVICES) return;
    if (await kv().get(SETTLED_KEY)) return;
    await kv().set(SETTLED_KEY, '1');
    if ((await cloudConsentAnswer()) === null && (await getCloudToken())) await setCloudConsent('agreed');
}

export class CloudConsentRequiredError extends Error {
    constructor() {
        super('aloud cloud has not been agreed to on this device.');
        this.name = 'CloudConsentRequiredError';
    }
}

export async function requireCloudConsent(): Promise<void> {
    if (!(await cloudConsentGiven())) throw new CloudConsentRequiredError();
}

/** The session token for a request that carries what was said or replied. */
export async function cloudContentToken(): Promise<string> {
    await requireCloudConsent();
    return ensureCloudToken();
}

// English source strings; the sheet passes them through t().
const SHEET_TITLE = 'Before you use aloud cloud';
const SHEET_SENDS =
    'To run your session, aloud cloud sends your voice and the conversation to AI service providers. Our {policy} lists them, what each one does, and when it is used.';
// The iPhone app names the companies, since App Review looks for that in the
// app and not only in the policy. Keep it to who the iOS app can reach: an
// option un-hidden in hidden-options.ts adds its company here.
const SHEET_SENDS_IOS =
    'To run your session, aloud cloud sends your voice and the conversation to AI service providers: OpenAI and TypeSafe, plus Anthropic, Google, Microsoft or Prime Intellect (through OpenRouter), depending on your choices. Our {policy} lists what each one does, and when it is used.';
const SHEET_KEEPS = "aloud doesn't store your sessions, except what you report.";

/** The sheet's markup. `lead` is static app copy (markup allowed) for what
 *  asked, shown above the sheet's own words. */
export function consentSheetHtml(lead?: string, platform = capacitorPlatform()): string {
    const sends = platform === 'ios' ? SHEET_SENDS_IOS : SHEET_SENDS;
    return [
        lead ? `<span class="consent-sheet-lead">${lead}</span>` : '',
        `<strong>${t(SHEET_TITLE)}</strong>`,
        `<span class="consent-sheet-text">${t(sends, { policy: privacyPolicyLink(t('privacy policy')) })}</span>`,
        `<span class="consent-sheet-text">${t(SHEET_KEEPS)}</span>`,
    ].join('');
}

export interface ConsentAsk {
    /** What asked, above the sheet's own words (consentSheetHtml). */
    lead?: string;
    /** A way on without aloud cloud, beside Agree. Picking it calls `onPick`
     *  and answers false, storing nothing. */
    alternative?: { label: string; onPick: () => void };
    /** Said after a Not now: what still works without aloud cloud. */
    notNow?: string | null;
}

let showing: Promise<boolean> | null = null;

/**
 * True once aloud cloud is agreed to: at once where it already is, else after
 * the sheet's Agree. Not now (or a tap off the sheet) is stored as declined
 * and answers false; the next thing that needs aloud cloud asks again. Asked
 * again while the sheet is up, the same answer, not a second sheet.
 */
export async function askCloudConsent(ask: ConsentAsk = {}): Promise<boolean> {
    if (await cloudConsentGiven()) return true;
    showing ??= showSheet(ask).finally(() => (showing = null));
    return showing;
}

async function showSheet(ask: ConsentAsk): Promise<boolean> {
    const picked = await choiceDialog(
        consentSheetHtml(ask.lead),
        [
            ...(ask.alternative ? [{ label: ask.alternative.label, value: 'alternative' }] : []),
            { label: t('Agree'), value: 'agree', action: true },
        ],
        { cancelLabel: t('Not now'), html: true, deliberate: true }
    );
    if (picked === 'alternative' && ask.alternative) {
        ask.alternative.onPick();
        return false;
    }
    const agreed = picked === 'agree';
    await setCloudConsent(agreed ? 'agreed' : 'declined');
    if (!agreed && ask.notNow) showSuccessToast(ask.notNow);
    return agreed;
}

/** The same, for something that can go on without aloud cloud (a narrator
 *  voice, voice commands on another provider): asked only while the device
 *  has never answered, so a Not now there isn't asked again at every Begin. */
export async function askCloudConsentOnce(ask: ConsentAsk = {}): Promise<boolean> {
    if ((await cloudConsentAnswer()) !== null) return cloudConsentGiven();
    return askCloudConsent(ask);
}
