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
 * Settings → Privacy withdraws it. What carries a session's content (LLM,
 * STT, TTS, the judge) takes its token from cloudContentToken, which refuses
 * without it: a path that skipped the sheet fails instead of sending.
 */

import { createKv } from './adapters/kv.js';
import { ensureCloudToken, getCloudToken } from './cloud-auth.js';
import { choiceDialog } from './dialog.js';
import { privacyPolicyLink } from './legal-links.js';
import { optionalRecipients, type OfferPlatform } from './hidden-options.js';
import { t, uiLang } from './i18n.js';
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
const SHEET_LEAD = 'aloud cloud runs on AI services from other companies. It sends them:';
const SHEET_PARTS = [
    'Your voice, to turn it into text',
    'Your words and the conversation, to reply, catch spoken commands, notice if you need help, and write summaries',
    "The facilitator's replies, to speak them",
];
// The companies are the privacy page's ("Who runs each aloud cloud model").
// The ones a platform may leave out come from hidden-options.ts: a provider
// added to aloud cloud is added there.
const SHEET_COMPANIES =
    'OpenAI and TypeSafe are used for every facilitator. Depending on the models and voice you choose, so are {names}.';
const SHEET_KEEPS = "aloud doesn't store your sessions, except if you report something.";
const SHEET_NOTE = 'You can change this in Settings.';

/** "A, B and C", in the UI language. */
function joinAnd(items: readonly string[]): string {
    if (items.length < 2) return items[0] ?? '';
    const zh = uiLang() === 'zh';
    return `${items.slice(0, -1).join(zh ? '、' : ', ')}${zh ? ' 和 ' : ' and '}${items.at(-1)}`;
}

/** "A, B, and C": the comma before the last keeps a group that has its own
 *  "and" in one piece. */
function joinSeries(items: readonly string[]): string {
    if (items.length < 2) return items[0] ?? '';
    if (uiLang() === 'zh') return `${items.slice(0, -1).join('、')}，以及${items.at(-1)}`;
    if (items.length === 2) return `${items[0]} and ${items[1]}`;
    return `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

/** The companies the sheet names beyond the two every facilitator uses. */
export function recipientNames(platform?: OfferPlatform): string {
    const { direct, viaOpenRouter } = optionalRecipients(platform);
    const groups = [...direct];
    if (viaOpenRouter.length) groups.push(t('{names} through OpenRouter', { names: joinAnd(viaOpenRouter) }));
    return joinSeries(groups);
}

/** The sheet's markup. `lead` is static app copy (markup allowed) for what
 *  asked, shown above the sheet's own words. */
export function consentSheetHtml(lead?: string, platform?: OfferPlatform): string {
    return [
        lead ? `<span class="consent-sheet-lead">${lead}</span>` : '',
        `<strong>${t(SHEET_TITLE)}</strong>`,
        `<span class="consent-sheet-text">${t(SHEET_LEAD)}</span>`,
        `<ul class="consent-sheet-list">${SHEET_PARTS.map((part) => `<li>${t(part)}</li>`).join('')}</ul>`,
        `<span class="consent-sheet-text">${t(SHEET_COMPANIES, { names: recipientNames(platform) })}</span>`,
        `<span class="consent-sheet-text">${t(SHEET_KEEPS)}</span>`,
        `<span class="consent-sheet-note">${t(SHEET_NOTE)} ${privacyPolicyLink()}</span>`,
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
