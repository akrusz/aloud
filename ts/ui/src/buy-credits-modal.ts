/**
 * Buy-credits modal. Lists the packs and, on pick, either starts a Stripe
 * Checkout (card) or pays USDC on Base via x402. Reuses the `.voice-modal-*`
 * classes and floats above whatever view is mounted, so it can fire
 * mid-session (out-of-credits) or from Settings.
 *
 * Card: on web the tab redirects to Stripe and the outcome comes back via
 * `?purchase=` (cloud-billing.consumePurchaseReturn). In the desktop webview a
 * redirect would take over the whole window and strand the user on the hosted
 * site, so goToCheckout opens the system browser and the modal waits, polling
 * /me until the webhook-fulfilled credits arrive (self-purchases auto-close).
 *
 * USDC: the wallet signs and the server settles in-place (no redirect), so the
 * modal shows a success line, updates the live balance, and closes itself.
 *
 * Store (the iOS app, purchaseChannel() 'store'): the App Store's packs at the
 * store's prices, bought through StoreKit and credited by aloud cloud
 * (store-billing.ts), settling in place like USDC.
 */

import {
    fetchPacks,
    startCheckout,
    type CreditPack,
    type CustomCredits,
    type X402Capability,
} from './cloud-billing.js';
import { payWithUsdc, WalletError } from './x402-pay.js';
import { getKnownBalance, setKnownBalance, subscribeBalance } from './cloud-balance.js';
import { fetchMe } from './cloud-auth.js';
import { balanceAmount, creditAmount, packHours, sessionRateEstimate } from './credit-rate.js';
import { manageModalFocus } from './modal-focus.js';
import { openExternal } from './external-links.js';
import { purchaseChannel } from './purchase-channel.js';
import { adoptStorePacks, buyStorePack, storeOffers, type StoreBuyResult, type StoreOffer } from './store-billing.js';
import { t } from './i18n.js';
import { escapeHtml } from './escape-html.js';
import type { ModalAlternative } from './sign-in-modal.js';
import { onBackdropClick } from './modal-backdrop.js';

const OVERLAY_ID = 'buy-credits-modal-overlay';

export interface BuyCreditsModalOptions {
    /** Headline. Defaults to a neutral buy prompt. */
    title?: string;
    /** Sub-line under the headline (e.g. an out-of-credits explanation). */
    subtitle?: string;
    /** Offered right under the sub-line: the packs below run past the fold. */
    alternative?: ModalAlternative;
}

const DEFAULT_TITLE = 'Buy ☁';
const DEFAULT_SUBTITLE = 'aloud cloud uses ☁ for high-quality speech, voice recognition, and facilitation AI.';

function dollars(cents: number): string {
    return `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
}

/**
 * Resolves false when dismissed (close, overlay click, Escape) and when a second
 * call finds one already open. A card pack navigates away to Stripe, so it never
 * "succeeds" in place; a USDC or store pack resolves true once credited.
 */
export function showBuyCreditsModal(options: BuyCreditsModalOptions = {}): Promise<boolean> {
    // The backstop for a caller that didn't check: a store build must never
    // reach our own checkout (purchase-channel.ts).
    const channel = purchaseChannel();
    if (channel === 'none') return Promise.resolve(false);
    if (document.getElementById(OVERLAY_ID)) return Promise.resolve(false);
    // The store's packs, paid through the store: no Card/USDC, no gifts, no
    // custom amount. Settles in place like USDC.
    const viaStore = channel === 'store';

    return new Promise<boolean>((resolve) => {
        const overlay = document.createElement('div');
        overlay.id = OVERLAY_ID;
        overlay.className = 'voice-modal-overlay';
        overlay.innerHTML = `
            <div class="voice-modal buy-credits-modal" role="dialog" aria-modal="true" aria-label="${t('Buy credits')}">
                <div class="voice-modal-header">
                    <span class="voice-modal-title">${escapeHtml(options.title ?? t(DEFAULT_TITLE))}</span>
                    <button type="button" class="voice-modal-close" id="buy-credits-close" aria-label="${t('Close')}">&times;</button>
                </div>
                <p class="provider-hint buy-credits-subtitle clouds-hint-row">
                    <span>${escapeHtml(options.subtitle ?? t(DEFAULT_SUBTITLE))}</span>
                    <button type="button" class="btn btn-secondary" id="buy-credits-whatare">${t('More about {clouds}', { clouds: '☁' })}</button>
                </p>
                ${
                    options.alternative
                        ? `<div class="buy-credits-alternative">
                    <button type="button" class="btn btn-secondary" id="buy-credits-alternative">${escapeHtml(options.alternative.label)}</button>
                </div>`
                        : ''
                }
                <p class="buy-credits-balance hidden" id="buy-credits-balance"></p>
                <div class="buy-credits-target buy-credits-method hidden" id="buy-credits-method" role="tablist">
                    <button type="button" class="buy-credits-target-btn active" data-method="card" role="tab" aria-selected="true">${t('Card')}</button>
                    <button type="button" class="buy-credits-target-btn" data-method="usdc" role="tab" aria-selected="false">USDC ⟠</button>
                </div>
                <div class="buy-credits-target" id="buy-credits-audience" role="tablist">
                    <button type="button" class="buy-credits-target-btn active" data-target="self" role="tab" aria-selected="true">${t('For myself')}</button>
                    <button type="button" class="buy-credits-target-btn" data-target="gift" role="tab" aria-selected="false">${t('Gift to someone')}</button>
                </div>
                <input type="email" id="buy-credits-gift-email" class="signin-input buy-credits-gift-email hidden"
                    placeholder="${t("Recipient's email")}" autocomplete="off" />
                <p class="provider-hint buy-credits-gift-note hidden" id="buy-credits-gift-note">
                    ${t("They'll be asked to accept the gift next time they sign in. If they decline or don't within 60 days, the clouds return to you.")}
                </p>
                <div class="buy-credits-packs" id="buy-credits-packs">
                    <p class="provider-hint">${t('Loading…')}</p>
                </div>
                <p class="buy-credits-time-note hidden" id="buy-credits-time-note">${t('≈ hours @ current settings')}</p>
                <div class="buy-credits-custom hidden" id="buy-credits-custom"></div>
                <div class="provider-hint buy-credits-usdc-note hidden" id="buy-credits-usdc-note">
                    ${t('Pay in USDC on Base from a connected wallet. Credited to your account on settlement.')}
                </div>
                <div class="buy-credits-waiting hidden" id="buy-credits-waiting">
                    <p class="provider-hint" id="buy-credits-waiting-note">${t('We opened Stripe in your browser. Finish your purchase there, then come back - your balance updates here automatically.')}</p>
                    <button type="button" class="btn btn-secondary" id="buy-credits-done">${t('Done')}</button>
                </div>
                <div class="provider-hint buy-credits-success hidden" id="buy-credits-success"></div>
                <div class="provider-hint buy-credits-error hidden" id="buy-credits-error"></div>
            </div>`;
        document.body.appendChild(overlay);
        // Focus into the dialog now, restore on close; Tab cycles inside.
        const releaseFocus = manageModalFocus(overlay);

        let settled = false;
        let unsubscribeBalance: (() => void) | null = null;
        let pollTimer: ReturnType<typeof setInterval> | null = null;
        const stopPolling = (): void => {
            if (pollTimer !== null) clearInterval(pollTimer);
            pollTimer = null;
        };
        const close = (result: boolean): void => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onKey);
            unsubscribeBalance?.();
            stopPolling();
            releaseFocus();
            overlay.remove();
            resolve(result);
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') close(false);
        };
        const showError = (msg: string): void => {
            const el = overlay.querySelector<HTMLElement>('#buy-credits-error');
            if (!el) return;
            el.textContent = msg;
            el.classList.toggle('hidden', msg === '');
        };
        const showSuccess = (msg: string): void => {
            const el = overlay.querySelector<HTMLElement>('#buy-credits-success');
            if (!el) return;
            el.textContent = msg;
            el.classList.remove('hidden');
        };

        overlay.querySelector('#buy-credits-close')?.addEventListener('click', () => close(false));
        overlay.querySelector('#buy-credits-alternative')?.addEventListener('click', () => {
            options.alternative?.onPick();
            close(false);
        });
        // Dynamic import: clouds-explainer imports this module for its Get ☁
        // action, so a static import here would be a cycle. The dialog stacks
        // above this modal (z-index 200 vs 80); its own Get ☁ no-ops while
        // we're open (the OVERLAY_ID guard).
        overlay.querySelector('#buy-credits-whatare')?.addEventListener('click', () => {
            void import('./clouds-explainer.js').then((m) => m.showCloudsExplainer());
        });
        onBackdropClick(overlay, () => close(false));
        document.addEventListener('keydown', onKey);

        // Live balance readout: show the last-known value instantly, then let
        // the subscription carry both the /me reconcile and an in-place USDC
        // top-up (both feed the shared store). Null (signed out) stays hidden.
        const balanceEl = overlay.querySelector<HTMLElement>('#buy-credits-balance')!;
        const renderBalance = (bal: number | null): void => {
            if (bal == null) {
                balanceEl.classList.add('hidden');
                return;
            }
            balanceEl.textContent = t('Balance: {amount}', { amount: balanceAmount(bal) });
            balanceEl.classList.remove('hidden');
        };
        renderBalance(getKnownBalance());
        unsubscribeBalance = subscribeBalance(renderBalance);
        void fetchMe().catch(() => null);

        const methodRow = overlay.querySelector<HTMLElement>('#buy-credits-method')!;
        const audienceRow = overlay.querySelector<HTMLElement>('#buy-credits-audience')!;
        audienceRow.classList.toggle('hidden', viaStore);
        const usdcNote = overlay.querySelector<HTMLElement>('#buy-credits-usdc-note')!;
        const emailEl = overlay.querySelector<HTMLInputElement>('#buy-credits-gift-email')!;
        const noteEl = overlay.querySelector<HTMLElement>('#buy-credits-gift-note')!;

        let method: 'card' | 'usdc' = 'card';
        let gifting = false;

        const selectTab = (b: Element, selected: boolean): void => {
            b.classList.toggle('active', selected);
            b.setAttribute('aria-selected', String(selected));
        };

        // USDC is self-only (the x402 route credits the payer's account; no gift
        // flow yet), so picking it hides the audience tabs and forces "myself".
        methodRow.querySelectorAll<HTMLButtonElement>('.buy-credits-target-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                method = btn.dataset['method'] === 'usdc' ? 'usdc' : 'card';
                methodRow
                    .querySelectorAll('.buy-credits-target-btn')
                    .forEach((b) => selectTab(b, b === btn));
                const usdc = method === 'usdc';
                if (usdc) {
                    gifting = false;
                    emailEl.classList.add('hidden');
                    noteEl.classList.add('hidden');
                    audienceRow.querySelectorAll('.buy-credits-target-btn').forEach((b, i) =>
                        selectTab(b, i === 0)
                    );
                }
                audienceRow.classList.toggle('hidden', usdc);
                usdcNote.classList.toggle('hidden', !usdc);
                showError('');
            });
        });

        audienceRow.querySelectorAll<HTMLButtonElement>('.buy-credits-target-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                gifting = btn.dataset['target'] === 'gift';
                audienceRow
                    .querySelectorAll('.buy-credits-target-btn')
                    .forEach((b) => selectTab(b, b === btn));
                emailEl.classList.toggle('hidden', !gifting);
                noteEl.classList.toggle('hidden', !gifting);
                showError('');
            });
        });

        // Gift recipient, resolved at pack-click time (card only).
        const recipient = (): { email?: string; error?: string } => {
            if (!gifting) return {};
            const email = emailEl.value.trim();
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return { error: t("Enter the recipient's email to send a gift.") };
            }
            return { email };
        };

        const setPacksDisabled = (disabled: boolean): void => {
            overlay.querySelectorAll<HTMLButtonElement>('.buy-credits-pack').forEach((b) => (b.disabled = disabled));
        };

        /**
         * Hand the Checkout URL to the user. On web, redirect the tab (Stripe
         * returns via `?purchase=`). On desktop that would take over the whole
         * window and strand the user on the hosted site, so open the system
         * browser and hold the modal in a waiting state: fulfilment is the
         * webhook, so poll /me and update the balance line (self-purchases
         * auto-close). Returns true when it entered that waiting state, so
         * callers don't also re-enable the packs.
         */
        const goToCheckout = async (url: string): Promise<boolean> => {
            const opened = await openExternal(url);
            if (!opened) {
                // Web (or no opener): full-page redirect to Stripe.
                window.location.assign(url);
                return false;
            }
            // Desktop: swap the buy controls for a "finish in your browser" note.
            for (const id of [
                'buy-credits-method',
                'buy-credits-audience',
                'buy-credits-gift-email',
                'buy-credits-gift-note',
                'buy-credits-packs',
                'buy-credits-time-note',
                'buy-credits-custom',
                'buy-credits-usdc-note',
            ]) {
                overlay.querySelector(`#${id}`)?.classList.add('hidden');
            }
            overlay.querySelector('#buy-credits-waiting')?.classList.remove('hidden');
            overlay.querySelector('#buy-credits-done')?.addEventListener('click', () => close(true));
            // Auto-detect a completed self-purchase: poll /me (which feeds the
            // shared balance store) and close once the balance climbs past its
            // start. A null start, or a gift (buyer balance unchanged), won't
            // trip it; the Done button covers those.
            const startBalance = getKnownBalance();
            const deadline = Date.now() + 3 * 60 * 1000;
            pollTimer = setInterval(() => {
                if (Date.now() > deadline) {
                    stopPolling();
                    return;
                }
                void fetchMe()
                    .then(() => {
                        const now = getKnownBalance();
                        if (typeof startBalance === 'number' && typeof now === 'number' && now > startBalance) {
                            stopPolling();
                            showSuccess(t('Payment received. Balance {balance}.', { balance: balanceAmount(now) }));
                            setTimeout(() => close(true), 1600);
                        }
                    })
                    .catch(() => null);
            }, 3000);
            return true;
        };

        const buy = async (pack: CreditPack): Promise<void> => {
            showError('');
            if (method === 'usdc') {
                setPacksDisabled(true);
                try {
                    const { credits, creditsRemaining } = await payWithUsdc(pack.id, pack.priceUsdCents);
                    setKnownBalance(creditsRemaining);
                    showSuccess(
                        t('Added {added}, balance {balance}.', {
                            added: creditAmount(credits),
                            balance: balanceAmount(creditsRemaining),
                        })
                    );
                    setTimeout(() => close(true), 1600);
                } catch (err) {
                    setPacksDisabled(false);
                    showError(
                        err instanceof WalletError || err instanceof Error ? err.message : String(err)
                    );
                }
                return;
            }
            cardCheckout({ packId: pack.id });
        };

        // Custom amounts are card-only (USDC stays pack-based).
        const buyCustom = (credits: number): void => {
            showError('');
            cardCheckout({ credits }, overlay.querySelector<HTMLButtonElement>('#buy-credits-custom-btn'));
        };

        /** Card: resolve the recipient, then head to Stripe. `extraBtn` is
         *  disabled along with the packs while the session is created. */
        function cardCheckout(
            item: Parameters<typeof startCheckout>[0],
            extraBtn: HTMLButtonElement | null = null
        ): void {
            const to = recipient();
            if (to.error) {
                showError(to.error);
                return;
            }
            setPacksDisabled(true);
            if (extraBtn) extraBtn.disabled = true;
            startCheckout(item, to.email)
                .then((url) => goToCheckout(url))
                .catch((err: unknown) => {
                    setPacksDisabled(false);
                    if (extraBtn) extraBtn.disabled = false;
                    showError(err instanceof Error ? err.message : String(err));
                });
        }

        /** Store: the account id rides in the purchase as its appAccountToken,
         *  which is whom aloud cloud credits, so this needs a signed-in account. */
        const buyFromStore = async (offer: StoreOffer): Promise<void> => {
            showError('');
            const account = await fetchMe().catch(() => null);
            if (!account) {
                showError(t('Sign in to buy credits.'));
                return;
            }
            setPacksDisabled(true);
            let result: StoreBuyResult;
            try {
                result = await buyStorePack(offer.productId, account.id, () =>
                    showSuccess(t('Payment received! Your ☁ will arrive shortly.'))
                );
            } catch {
                setPacksDisabled(false);
                showError(t('Purchasing is temporarily unavailable. Please try again later.'));
                return;
            }
            switch (result.status) {
                case 'credited': {
                    // 0 is a sandbox buy past its cap: nothing was added, so say the numbers.
                    const balance = result.creditsRemaining ?? getKnownBalance();
                    showSuccess(
                        result.credits > 0 || typeof balance !== 'number'
                            ? t('Thank you! Your ☁ have been added.')
                            : t('Added {added}, balance {balance}.', {
                                  added: creditAmount(result.credits),
                                  balance: balanceAmount(balance),
                              })
                    );
                    setTimeout(() => close(true), 1600);
                    return;
                }
                case 'paid':
                    // The line is already up (onPaid); the next foreground relays again.
                    return;
                case 'pending':
                    showSuccess(t('Waiting for approval.'));
                    return;
                case 'refused':
                    showError(t('Your ☁ could not be added. Please report a bug.'));
                    return;
                case 'cancelled':
                    setPacksDisabled(false);
            }
        };

        const packsHost = overlay.querySelector<HTMLElement>('#buy-credits-packs')!;
        const customHost = overlay.querySelector<HTMLElement>('#buy-credits-custom')!;
        const timeNote = overlay.querySelector<HTMLElement>('#buy-credits-time-note')!;
        /** The packs, each with the hours it lasts at the setup's estimate
         *  (none when the settings spend no ☁), and the note saying so. */
        const showPacks = (packs: PackButton[]): void => {
            const rate = sessionRateEstimate();
            const shown = renderPacks(packsHost, packs, rate);
            const hasRate = rate !== null && rate > 0;
            timeNote.classList.toggle('hidden', !shown || !hasRate);
        };
        void fetchPacks()
            .then(async ({ packs, x402, custom, store }) => {
                if (viaStore) {
                    adoptStorePacks(store?.apple);
                    const offers = await storeOffers().catch(() => null);
                    if (!offers) {
                        packsHost.innerHTML = '';
                        showError(t('Purchasing is temporarily unavailable. Please try again later.'));
                        return;
                    }
                    showPacks(
                        offers.map((o) => ({ credits: o.credits, price: o.displayPrice, pick: () => void buyFromStore(o) }))
                    );
                    return;
                }
                applyChannels(methodRow, x402);
                showPacks(
                    packs.map((p) => ({ credits: p.credits, price: dollars(p.priceUsdCents), pick: () => void buy(p) }))
                );
                if (custom) {
                    renderCustom(customHost, custom, buyCustom);
                    // Card-only, so hide it whenever USDC is the method.
                    const syncCustom = (): void => {
                        customHost.classList.toggle('hidden', method === 'usdc');
                    };
                    syncCustom();
                    methodRow
                        .querySelectorAll('.buy-credits-target-btn')
                        .forEach((b) => b.addEventListener('click', syncCustom));
                }
            })
            .catch((err: unknown) => {
                packsHost.innerHTML = '';
                showError(err instanceof Error ? err.message : String(err));
            });
    });
}

/** Price (cents) for a custom credit amount, replicating the server's
 *  centsForCredits volume curve so the preview matches the charge: the
 *  quadratic, then a straight line to the cap, then the flat rate.
 *  ts/server/src/billing/stripe.ts is the source of truth and re-prices. */
export function customPriceCents(credits: number, c: CustomCredits): number {
    const { a, b, c: cc, capSpendCents, capCreditsPerDollar } = c.curve;
    const lineFromCents = Math.min(c.curve.lineFromCents ?? capSpendCents, capSpendCents);
    const capCredits = capCreditsPerDollar * (capSpendCents / 100);
    // Beyond the cap: flat best rate.
    if (credits >= capCredits) return Math.round((credits / capCreditsPerDollar) * 100);
    // On the line from the quadratic's end to the cap.
    const lineFrom = lineFromCents / 100;
    const lineFromCredits = a * lineFrom * lineFrom + b * lineFrom + cc;
    if (lineFromCents < capSpendCents && credits >= lineFromCredits) {
        const perDollar = (capCredits - lineFromCredits) / ((capSpendCents - lineFromCents) / 100);
        return Math.round((lineFrom + (credits - lineFromCredits) / perDollar) * 100);
    }
    // On the quadratic: solve a·d² + b·d + (c − credits) = 0 for dollars d.
    const d = (-b + Math.sqrt(b * b - 4 * a * (cc - credits))) / (2 * a);
    return Math.round(d * 100);
}

/** A "type your own amount" row: previews the price and only enables Buy at or
 *  above the floor. The server re-prices authoritatively. */
function renderCustom(
    host: HTMLElement,
    custom: CustomCredits,
    onBuy: (credits: number) => void
): void {
    host.classList.remove('hidden');
    host.innerHTML = `
        <p class="provider-hint buy-credits-custom-label">${t('Or choose your own amount')}</p>
        <div class="buy-credits-custom-row">
            <input type="number" class="signin-input buy-credits-custom-amount" id="buy-credits-custom-amount"
                min="${custom.minCredits}" step="1" inputmode="numeric"
                placeholder="${t('Credits (min {n})', { n: custom.minCredits })}" autocomplete="off" />
            <button type="button" class="btn btn-secondary buy-credits-custom-btn" id="buy-credits-custom-btn" disabled>${t('Buy')}</button>
        </div>
        <p class="provider-hint buy-credits-custom-hint" id="buy-credits-custom-hint"></p>`;
    const input = host.querySelector<HTMLInputElement>('#buy-credits-custom-amount')!;
    const btn = host.querySelector<HTMLButtonElement>('#buy-credits-custom-btn')!;
    const hint = host.querySelector<HTMLElement>('#buy-credits-custom-hint')!;

    const parsed = (): number => Math.floor(Number(input.value));
    const update = (): void => {
        const n = parsed();
        const empty = input.value.trim() === '';
        const valid = Number.isInteger(n) && n >= custom.minCredits && n <= custom.maxCredits;
        btn.disabled = !valid;
        const price = valid ? customPriceCents(n, custom) : 0;
        btn.textContent = valid
            ? t('Buy {n} ☁ - {price}', { n, price: dollars(price) })
            : t('Buy');
        // Volume discount = how far the curve price beats the flat base rate.
        const baseCents = Math.ceil(n * custom.baseCentsPerCredit);
        const pct = valid && price < baseCents ? Math.round((1 - price / baseCents) * 100) : 0;
        if (empty) hint.textContent = '';
        else if (n < custom.minCredits) hint.textContent = t('Minimum {n} ☁.', { n: custom.minCredits });
        else if (n > custom.maxCredits) hint.textContent = t('Maximum {n} ☁.', { n: custom.maxCredits.toLocaleString() });
        else if (pct >= 1) hint.textContent = t('{pct}% volume discount applied.', { pct });
        else hint.textContent = '';
    };
    input.addEventListener('input', update);
    btn.addEventListener('click', () => {
        const n = parsed();
        if (Number.isInteger(n) && n >= custom.minCredits && n <= custom.maxCredits) onBuy(n);
    });
    update();
}

/** Reveal the Card/USDC toggle only when the x402 channel is live AND the
 *  browser has an injected EIP-1193 wallet. Without `window.ethereum` (most
 *  browsers, mobile webviews) the USDC flow can't sign anything, so the tab
 *  would dead-end at "No crypto wallet found". */
function applyChannels(methodRow: HTMLElement, x402: X402Capability): void {
    const hasWallet =
        typeof window !== 'undefined' &&
        !!(window as { ethereum?: unknown }).ethereum;
    methodRow.classList.toggle('hidden', !x402.enabled || !hasWallet);
}

/** One pack button: its credits, its price as shown, and what a click does. */
interface PackButton {
    credits: number;
    price: string;
    pick: () => void;
}

/** "≈ 12 hours", for a pack's second line. */
export function packHoursLabel(hours: number): string {
    return hours === 1 ? t('≈ 1 hour') : t('≈ {n} hours', { n: hours });
}

/** The pack buttons, two lines each: ☁ and price, then the hours the pack
 *  lasts at `creditsPerHour` when that is positive. False when there are no
 *  packs to show. */
function renderPacks(host: HTMLElement, packs: PackButton[], creditsPerHour: number | null): boolean {
    if (packs.length === 0) {
        host.innerHTML = `<p class="provider-hint">${t('No credit packs are available right now.')}</p>`;
        return false;
    }
    host.innerHTML = '';
    for (const pack of packs) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary buy-credits-pack';
        const hours = packHours(pack.credits, creditsPerHour);
        btn.innerHTML = `<span class="buy-credits-pack-top">
                <span class="buy-credits-pack-credits">${creditAmount(pack.credits)}</span>
                <span class="buy-credits-pack-price">${escapeHtml(pack.price)}</span>
            </span>${hours === null ? '' : `<span class="buy-credits-pack-hours">${escapeHtml(packHoursLabel(hours))}</span>`}`;
        btn.addEventListener('click', () => pack.pick());
        host.appendChild(btn);
    }
    return true;
}
