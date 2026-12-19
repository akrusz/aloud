/**
 * The ☁ balance in the desktop top bar, with a + that buys more. Only where
 * this build sells ☁ through our own checkout (purchase-channel.ts): a phone
 * has no top bar, and its stores have their own rules.
 */

import { getKnownBalance, subscribeBalance } from './cloud-balance.js';
import { getRetreatCovered } from './cloud-coverage.js';
import { showBuyCreditsModal } from './buy-credits-modal.js';
import { purchaseChannel } from './purchase-channel.js';
import { balanceAmount } from './credit-rate.js';

export function navBalanceText(balance: number): string {
    return balanceAmount(Math.max(0, balance));
}

export function wireNavBalance(): void {
    const btn = document.getElementById('navBalance');
    const amount = btn?.querySelector('span');
    if (!btn || !amount || purchaseChannel() !== 'web') return;
    const paint = (balance: number | null): void => {
        btn.classList.toggle('hidden', balance === null || getRetreatCovered());
        if (balance !== null) amount.textContent = navBalanceText(balance);
    };
    paint(getKnownBalance());
    subscribeBalance(paint);
    btn.addEventListener('click', () => void showBuyCreditsModal());
}
