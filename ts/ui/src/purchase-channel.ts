/**
 * How this build can take money for ☁. Every buy entry point asks here.
 *
 * 'web': our own checkout (card via Stripe, USDC) - the browser and the
 * desktop app.
 * 'store': the store's own billing (store-billing.ts) - the iOS app, once
 * aloud cloud says it sells store packs. No gifts, no custom amount, and
 * still no way to pay outside the store.
 * 'none': nothing is sold in the app; ☁ bought on the web are still credited to
 * the account. Android, and iOS until the server offers store packs. Both
 * stores bar an in-app button or link to another payment method (Play Payments
 * policy section 4, App Store guideline 3.1.1), and the regional exceptions
 * each need a program enrollment we don't hold.
 */

import { isCapacitor, capacitorPlatform } from './is-desktop.js';
import { storePacksOffered } from './store-billing.js';
import { t } from './i18n.js';

export type PurchaseChannel = 'web' | 'store' | 'none';

export function purchaseChannel(): PurchaseChannel {
    if (!isCapacitor()) return 'web';
    return capacitorPlatform() === 'ios' && storePacksOffered() ? 'store' : 'none';
}

/**
 * The line a build that sells nothing may show about where ☁ come from, or
 * null when it may say nothing. Plain text only, never a link: Play allows a
 * consumption-only app "purchasing options without direct links", and its own
 * example names a domain ("any movie you rent through our website.com ..."),
 * while the App Store's 3.1.3(f) allows no call to action for a purchase
 * outside the app at all. Render it as text; an <a> around it is the violation.
 */
export function topUpHint(): string | null {
    if (purchaseChannel() !== 'none' || capacitorPlatform() !== 'android') return null;
    return t('You can add more at aloud.rest/account');
}
