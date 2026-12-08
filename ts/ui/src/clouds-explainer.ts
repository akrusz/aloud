/**
 * "What are ☁?" - the one shared explainer for the credit currency, opened
 * from the setup page's ☁ legend and the account page (meditation-pal-msig:
 * users couldn't tell what drives cloud usage). Keep the story aligned with
 * the buy-credits modal subtitle and the pricing assumptions in
 * server/src/pricing/meter.ts.
 */

import { alertDialog, confirmDialog } from './dialog.js';
import { getCloudToken, fetchMe } from './cloud-auth.js';
import { getKnownBalance } from './cloud-balance.js';
import { escapeHtml } from './escape-html.js';
import { showBuyCreditsModal } from './buy-credits-modal.js';
import { purchaseChannel, topUpHint } from './purchase-channel.js';
import { showSignInModal } from './sign-in-modal.js';
import { signInAccount } from './sign-in-providers.js';
import { withTimeout } from './net-timeout.js';
import { t } from './i18n.js';
import cloudArtUrl from './assets/aloud-cloud.svg?url';

// The cloud drawn large over the copy. A picture, not a big ☁: the glyph
// font's largest bitmap is 96px and would scale up soft.
const ART = `<img class="clouds-explainer-art" src="${cloudArtUrl}" alt="">`;

const EXPLAINER =
    '<strong>☁ are aloud cloud credits.</strong>\n\n' +
    "aloud cloud uses selected providers for the facilitator's AI, high-quality voices, speech recognition, summaries, and in-session decisions. \n\n" +
    'The ☁ badge on an option shows roughly how many credits it uses per hour. Actual usage will vary depending on talking speed, response length, and session length. The button at the bottom-right is the all-in hourly estimate.\n\n' +
    '☁ are deducted only as you use them. If you use device recognition or your own API keys these do not use any ☁, but quality will vary.\n\n';

const FREE_CLOUDS_LINE =
    '<strong>Connecting {account} gets you free ☁ to start.</strong>';

/** Whether to pitch the free-clouds grant: signed out, or signed in without a
 *  Google/Apple connection. False when already connected - or when we can't
 *  confirm in time, so we never promise clouds the server won't grant. */
async function needsFreeCloudsHint(): Promise<boolean> {
    try {
        if (!(await getCloudToken())) return true;
        const me = await withTimeout(fetchMe(), 1500, 'me timed out');
        if (!me) return true;
        return !me.providers.some((p) => p === 'google' || p === 'apple');
    } catch {
        return false;
    }
}

export interface CloudsExplainerOptions {
    /** The low-balance line for the balance shown, null when it isn't low:
     *  set under the figure (the setup pill's "!", low-balance.ts). */
    lowLine?: (balance: number) => string | null;
}

/** Signed in, the cloud is the unit of the balance: "You have 102.3 ☁", to
 *  the decimal the account page shows. On the art's own row, so the dialog,
 *  which fills a phone screen, grows no taller. */
function artWithBalance(balance: number | null, lowLine?: CloudsExplainerOptions['lowLine']): string {
    if (balance === null) return ART;
    const figure = `<strong>${escapeHtml(t('You have {amount}', { amount: balance.toFixed(1) }))}</strong>`;
    const low = lowLine?.(balance);
    const head = low
        ? `<span class="clouds-explainer-figure">${figure}<span class="clouds-explainer-low">${escapeHtml(low)}</span></span>`
        : figure;
    return `<div class="clouds-explainer-head">${head}${ART.replace('alt=""', 'alt="☁"')}</div>`;
}

export async function showCloudsExplainer(opts: CloudsExplainerOptions = {}): Promise<void> {
    const free = (await needsFreeCloudsHint()) ? `${t(FREE_CLOUDS_LINE, { account: signInAccount() })}\n\n` : '';
    // Where ☁ are sold, in a build that sells none and may say so (Android):
    // plain text, never a link (purchase-channel.ts).
    const hint = free + escapeHtml(topUpHint() ?? '');
    // After the hint's /me, which refreshes the figure when it answers in time.
    const art = artWithBalance((await getCloudToken()) ? getKnownBalance() : null, opts.lowLine);
    // html mode for the copy's own <strong>/<em> (EXPLAINER is our own static
    // copy, safe to inject).
    // A build that sells nothing has only the sign-in grant to offer, so once
    // signed in there is no "Get ☁" to press.
    if (purchaseChannel() === 'none' && (await getCloudToken())) {
        await alertDialog(art + t(EXPLAINER) + hint, t('Got it'), { html: true });
        return;
    }
    const getClouds = await confirmDialog(art + t(EXPLAINER) + hint, {
        okLabel: t('Get ☁'),
        cancelLabel: t('Got it'),
        // Got it is the focused primary - an explainer shouldn't upsell by default.
        primary: 'cancel',
        html: true,
    });
    if (!getClouds) return;
    // Signed out: sign in first (the modal's default copy sells the free
    // Google/Apple credits); the buy modal follows for card top-ups.
    if (!(await getCloudToken())) {
        if (!(await showSignInModal())) return;
    }
    await showBuyCreditsModal();
}

/** Wire a "what are ☁?" link if `id` is present under `root`. */
export function wireCloudsExplainer(root: ParentNode, id: string, opts?: CloudsExplainerOptions): void {
    root.querySelector(`#${id}`)?.addEventListener('click', () => void showCloudsExplainer(opts));
}
