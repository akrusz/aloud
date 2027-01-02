/**
 * Gift-clouds logic (meditation-pal-bd5). Funded by a CLEARED Stripe payment, so
 * the clouds are granted exactly ONCE. Lifecycle:
 *
 *   pending ──accept──▶ accepted        (clouds → recipient)
 *      │
 *      ├─decline──────▶ returned        (held for the buyer)
 *      └─30d unclaimed▶ returned
 *                         │
 *                         ├─re-gift────▶ regifted  (+ a fresh pending gift to a new email)
 *                         └─claim──────▶ claimed   (clouds → buyer's own balance)
 *
 * A bounce does NOT auto-credit the buyer: it sits as 'returned' for them to
 * re-send (no new charge) or claim to their balance, so value stays in the credit
 * system. Returned gifts don't re-expire. Any state goes to 'reversed' when the
 * payment itself is refunded or disputed (reverseGift).
 *
 * Exactly-once comes from atomic compare-and-set on status (store.resolveGift for
 * pending→X, store.transitionGift for returned→X): only the winner of the
 * transition grants or re-gifts, so an accept racing the expiry sweep, or two
 * clicks on Claim, can't double-spend.
 */

import { randomUUID } from 'node:crypto';
import type { Deps } from '../deps.js';
import type { Account, Gift } from './store.js';
import { EMAIL_RE } from '../auth/email-key.js';

/** Unaccepted gifts bounce back to the buyer (as 'returned') after this long. */
export const GIFT_EXPIRY_SECONDS = 60 * 24 * 3600; // 60 days, as the gift dialog tells the buyer (ui buy-credits-modal.ts)

function norm(email: string): string {
    return email.trim().toLowerCase();
}

/**
 * May this account act on gifts addressed to its email? Only once the address
 * is proven (auth/identity.ts adoptVerifiedEmail). A gift is paid for and
 * addressed to a mailbox; an email/password signup can name any mailbox, so
 * without this, signing up with the recipient's address before they did
 * listed the gift (with the sender's email) and accepted it.
 */
function ownsMailbox(account: Account): boolean {
    return account.emailVerified;
}

/** Pending, non-expired gifts for this account's email. Expired ones bounce to
 *  'returned' in passing, so a recipient never sees them. None for an account
 *  whose address is unverified (ownsMailbox); giftsAwaitingVerification counts
 *  those instead. */
export async function pendingGiftsForAccount(deps: Deps, account: Account, now: number): Promise<Gift[]> {
    if (!ownsMailbox(account)) return [];
    const gifts = await deps.store.getPendingGiftsForEmail(norm(account.email));
    const cutoff = now - GIFT_EXPIRY_SECONDS;
    const live: Gift[] = [];
    for (const g of gifts) {
        if (g.createdAt <= cutoff) {
            await markReturned(deps, g, now);
        } else {
            live.push(g);
        }
    }
    return live;
}

/** How many live gifts are waiting on this account proving its address: the
 *  count only, so the app can say what to do, with nothing of who sent what.
 *  0 for a verified account, which sees its gifts directly. */
export async function giftsAwaitingVerification(deps: Deps, account: Account, now: number): Promise<number> {
    if (ownsMailbox(account)) return 0;
    const gifts = await deps.store.getPendingGiftsForEmail(norm(account.email));
    return gifts.filter((g) => g.createdAt > now - GIFT_EXPIRY_SECONDS).length;
}

export type GiftResolution =
    | { ok: true; credits: number }
    | { ok: false; reason: 'not_found' | 'not_pending' | 'wrong_recipient' };

export type ReturnedGiftResolution =
    | { ok: true; credits: number }
    | { ok: false; reason: 'not_found' | 'not_returned' | 'not_owner' | 'bad_email' };

/** Accept a gift: grant its clouds to `account`. Guards pending + addressed to
 *  this account's email; the atomic resolve grants at most once. */
export async function acceptGift(
    deps: Deps,
    account: Account,
    giftId: string,
    now: number
): Promise<GiftResolution> {
    const gift = await deps.store.getGiftById(giftId);
    if (!gift) return { ok: false, reason: 'not_found' };
    if (gift.status !== 'pending') return { ok: false, reason: 'not_pending' };
    if (!ownsMailbox(account) || gift.recipientEmail !== norm(account.email)) {
        return { ok: false, reason: 'wrong_recipient' };
    }

    const won = await deps.store.resolveGift(gift.id, 'accepted', now);
    if (!won) return { ok: false, reason: 'not_pending' }; // lost the race
    await deps.ledger.purchase(account.id, gift.credits, `gift_accepted:${gift.id}`);
    return { ok: true, credits: gift.credits };
}

/** Decline: bounces to 'returned', held for the BUYER to re-gift or claim (no
 *  credit yet, no refund). Same recipient + pending guards as accept. */
export async function declineGift(
    deps: Deps,
    account: Account,
    giftId: string,
    now: number
): Promise<GiftResolution> {
    const gift = await deps.store.getGiftById(giftId);
    if (!gift) return { ok: false, reason: 'not_found' };
    if (gift.status !== 'pending') return { ok: false, reason: 'not_pending' };
    if (!ownsMailbox(account) || gift.recipientEmail !== norm(account.email)) {
        return { ok: false, reason: 'wrong_recipient' };
    }

    const returned = await markReturned(deps, gift, now);
    return returned ? { ok: true, credits: gift.credits } : { ok: false, reason: 'not_pending' };
}

/** Move a pending gift to 'returned' (decline or expiry). Atomic: only the
 *  winner of the resolve flips it. Credits NOBODY; the clouds wait for the buyer
 *  to re-gift or claim them. */
async function markReturned(deps: Deps, gift: Gift, now: number): Promise<boolean> {
    return deps.store.resolveGift(gift.id, 'returned', now);
}

/** Re-gift a returned gift to a new recipient (meditation-pal-bd5). Buyer only.
 *  The original payment already cleared, so no new charge: spawn a fresh pending
 *  gift (same clouds, new email, expiry clock reset) and mark the old one
 *  'regifted'. Atomic, so two clicks can't fork it into two live gifts. */
export async function regiftReturned(
    deps: Deps,
    account: Account,
    giftId: string,
    newEmail: string,
    now: number
): Promise<ReturnedGiftResolution> {
    const recipient = norm(newEmail);
    if (!EMAIL_RE.test(recipient)) return { ok: false, reason: 'bad_email' };
    const gift = await deps.store.getGiftById(giftId);
    if (!gift) return { ok: false, reason: 'not_found' };
    if (gift.buyerAccountId !== account.id) return { ok: false, reason: 'not_owner' };
    if (gift.status !== 'returned') return { ok: false, reason: 'not_returned' };

    const won = await deps.store.transitionGift(gift.id, 'returned', 'regifted', now);
    if (!won) return { ok: false, reason: 'not_returned' }; // lost the race
    const fresh: Gift = {
        id: randomUUID(),
        buyerAccountId: gift.buyerAccountId,
        recipientEmail: recipient,
        credits: gift.credits,
        // Not a new payment; synthesize a unique ref so the idempotency key holds.
        stripeSessionId: regiftKey(gift),
        status: 'pending',
        createdAt: now, // the new recipient gets the whole window
    };
    await deps.store.createGift(fresh);
    return { ok: true, credits: gift.credits };
}

/** Claim a returned gift to the buyer's own balance (meditation-pal-bd5). Buyer
 *  only; atomic, so a click race can't double-credit. */
export async function claimReturned(
    deps: Deps,
    account: Account,
    giftId: string,
    now: number
): Promise<ReturnedGiftResolution> {
    const gift = await deps.store.getGiftById(giftId);
    if (!gift) return { ok: false, reason: 'not_found' };
    if (gift.buyerAccountId !== account.id) return { ok: false, reason: 'not_owner' };
    if (gift.status !== 'returned') return { ok: false, reason: 'not_returned' };

    const won = await deps.store.transitionGift(gift.id, 'returned', 'claimed', now);
    if (!won) return { ok: false, reason: 'not_returned' }; // lost the race
    await deps.ledger.purchase(account.id, gift.credits, `gift_claimed:${gift.id}`);
    return { ok: true, credits: gift.credits };
}

export interface GiftReversal {
    /** 'voided': nobody had the credits yet. 'taken_back': someone did, and
     *  `credits` is what was left to take. 'done': an earlier event did it.
     *  'manual': a legacy state this can't undo. */
    outcome: 'voided' | 'taken_back' | 'done' | 'manual';
    credits: number;
}

/**
 * Undo a gift whose payment was refunded in full or disputed. Follows re-gifts
 * to wherever the credits are now. Throws while the gift, or its grant, is not
 * written yet, so the webhook fails and Stripe delivers the event again.
 *
 * Someone who accepted a gift is taken no lower than zero: the debt would be
 * the buyer's, and it would eat the recipient's own next purchase. A buyer who
 * claimed it back owes all of it, as on an ordinary purchase.
 */
export async function reverseGift(
    deps: Deps,
    stripeSessionId: string,
    ref: string,
    now: number
): Promise<GiftReversal> {
    let key = stripeSessionId;
    for (;;) {
        const gift = await deps.store.getGiftByStripeSession(key);
        if (!gift) throw new Error(`no gift recorded for ${key}`);
        const { status, credits } = gift;
        switch (status) {
            case 'regifted':
                key = regiftKey(gift);
                continue;
            case 'pending':
            case 'returned':
                if (await deps.store.transitionGift(gift.id, status, 'reversed', now)) return { outcome: 'voided', credits };
                continue; // it moved on meanwhile: look again
            case 'accepted':
            case 'claimed': {
                const grant = await deps.store.findLedgerEntry('purchase', `gift_${status}:${gift.id}`);
                if (!grant) throw new Error(`gift ${gift.id} is ${status} but not granted`);
                const holder = grant.accountId;
                const taken = await deps.ledger.exclusive(holder, async () => {
                    const balance = await deps.ledger.balance(holder);
                    const take = status === 'claimed' ? credits : Math.min(credits, Math.max(0, balance));
                    if (take > 0) await deps.ledger.refund(holder, take, ref);
                    return take;
                });
                // Last, so a crash above is finished by the redelivery; the
                // refund is idempotent on ref.
                await deps.store.transitionGift(gift.id, status, 'reversed', now);
                return { outcome: 'taken_back', credits: taken };
            }
            case 'reversed':
                return { outcome: 'done', credits: 0 };
            default:
                return { outcome: 'manual', credits: 0 };
        }
    }
}

/** What a re-gifted gift's successor carries in place of a checkout session. */
function regiftKey(gift: Gift): string {
    return `regift:${gift.id}`;
}

/** A gift passed on from a returned one, with no payment of its own. */
export function isRegift(gift: Gift): boolean {
    return gift.stripeSessionId.startsWith('regift:');
}

/** Sweep every gift left pending past expiry to 'returned'. Runs on a timer in
 *  index.ts; idempotent and safe to call anytime. */
export async function reconcileExpiredGifts(deps: Deps, now: number): Promise<number> {
    const cutoff = now - GIFT_EXPIRY_SECONDS;
    const stale = await deps.store.pendingGiftsCreatedBefore(cutoff);
    let returned = 0;
    for (const g of stale) {
        if (await markReturned(deps, g, now)) returned++;
    }
    return returned;
}
