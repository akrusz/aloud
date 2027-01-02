/**
 * Spend monitoring: aggregate the ledger so the operator can watch cost in
 * near-real-time and tweak the free grant or pricing if abuse spikes. Pure
 * function over store reads, no I/O. Trial-scale: scans all entries, where a
 * SQL store would use indexed aggregates.
 *
 * The key number for "am I bleeding on free users" is free-grant burn isolated
 * to NON-CONVERTING accounts. Credits are fungible, so a single debit can't be
 * attributed to a specific grant, but an account that never purchased has spent
 * only free credits, so its spend IS free burn. Exact, not an estimate.
 *
 * Provider cost comes from the usage rows, never from debits x USD_PER_CREDIT:
 * a cheap model's calls debit more than they cost us (meter.ts llmFloorUsd).
 */

import type { Account, Gift, LedgerEntry } from '../credits/store.js';
import { isRegift } from '../credits/gifts.js';
import type { UsageEvent } from '../credits/usage.js';
import { USD_PER_CREDIT, PACK_MARKUP } from '../pricing/meter.js';
import { centsForCredits } from '../billing/stripe.js';
import { isSandboxPurchaseReason, storePackForReason } from '../billing/store-packs.js';

export interface MetricsReport {
    generatedAt: number;
    windowSinceTs: number;
    usdPerCredit: number;
    packMarkup: number;

    totals: {
        accounts: number;
        creditsGranted: number;
        creditsPurchased: number;
        creditsDebited: number;
        creditsOutstanding: number;
        /** Our free-grant spend exposure if every granted credit is spent: an
         *  upper bound, since a credit spent on the LLM minimum costs us less
         *  than USD_PER_CREDIT. */
        grantedCostUsd: number;
        /** What we've actually paid providers: every usage row's cost, the
         *  free judge and setup-screen calls and retreat passes included. */
        providerCostUsd: number;
        /** Provider cost of accounts that have NEVER purchased: money spent on
         *  free users who didn't convert. Retreat-pass usage is left out (the
         *  retreat pays for it). */
        freeBurnUsd: number;
        /** Rough gross revenue from purchases (Stripe is source of truth). */
        estGrossRevenueUsd: number;
    };

    window: {
        signups: number;
        creditsGranted: number;
        creditsPurchased: number;
        creditsDebited: number;
        providerCostUsd: number;
    };

    /** Velocity signals for mass-account detection. */
    abuse: {
        distinctSignupIps: number;
        /** Signup IPs with the most accounts, in the window. Top 10. */
        topSignupIps: Array<{ ip: string; signups: number }>;
        /** IPs with >= this many signups in the window (likely farming). */
        clusteredIpThreshold: number;
        ipsOverThreshold: number;
    };
}

export const CLUSTER_THRESHOLD = 3;

/** Gift accepts/claims are recorded as `purchase` entries (`gift_accepted:` /
 *  `gift_claimed:` reasons, credits/gifts.ts) so the recipient's balance and
 *  converter status are right — but the money was the BUYER's, paid at gift
 *  checkout with no ledger entry of its own. payments() books it from the gift. */
function isGiftGrant(e: LedgerEntry): boolean {
    return e.reason.startsWith('gift_');
}

/** A purchase entry backed by real money: not a store sandbox buy, which is
 *  free to its buyer (store-packs.ts). Those count as neither purchases nor
 *  paying accounts, so their spend lands in free burn. */
export function isPaidPurchase(e: LedgerEntry): boolean {
    return e.kind === 'purchase' && !isSandboxPurchaseReason(e.reason);
}

/** Gross cents behind a paid purchase entry: a store pack's store price, else
 *  the web curve's price for its credits. Gift grants and a store refund's
 *  reversal (its original purchase was counted) book nothing. */
function purchaseGrossCents(e: LedgerEntry): number {
    if (isGiftGrant(e) || e.reason.startsWith('refund_reversed:')) return 0;
    return storePackForReason(e.reason)?.priceUsdCents ?? centsForCredits(e.amount);
}

export interface Payment {
    accountId: string;
    ts: number;
    /** Gross: before fees, and not net of refunds. */
    cents: number;
}

/** Everything people paid us: purchases, and gifts under their buyer on the day
 *  they were bought. */
export function payments(entries: LedgerEntry[], gifts: Gift[]): Payment[] {
    return [
        ...entries.filter(isPaidPurchase).map((e) => ({ accountId: e.accountId, ts: e.createdAt, cents: purchaseGrossCents(e) })),
        ...gifts.filter((g) => !isRegift(g)).map((g) => ({ accountId: g.buyerAccountId, ts: g.createdAt, cents: centsForCredits(g.credits) })),
    ].filter((p) => p.cents > 0);
}

function debitMagnitude(e: LedgerEntry): number {
    return e.kind === 'debit' ? -e.amount : 0; // debits are negative
}

export function buildMetrics(
    accounts: Account[],
    entries: LedgerEntry[],
    usage: UsageEvent[],
    now: number,
    windowSinceTs: number,
    gifts: Gift[] = []
): MetricsReport {
    let creditsGranted = 0;
    let creditsPurchased = 0;
    let creditsDebited = 0;
    let creditsOutstanding = 0;
    // Gross revenue summed per payment: a web purchase priced its credits on
    // the volume curve, so centsForCredits(amount) recovers the dollars paid,
    // where a flat markup would over-state; a store pack books its store price
    // (purchaseGrossCents). Not net of refunds (a separate ledger kind).
    const grossRevenueCents = payments(entries, gifts).reduce((t, p) => t + p.cents, 0);

    const purchasedAccounts = new Set<string>();

    for (const e of entries) {
        creditsOutstanding += e.amount;
        if (e.kind === 'signup_grant') creditsGranted += e.amount;
        else if (isPaidPurchase(e)) {
            creditsPurchased += e.amount;
            purchasedAccounts.add(e.accountId);
        } else if (e.kind === 'debit') {
            creditsDebited += -e.amount;
        }
    }

    let providerCostUsd = 0;
    let freeBurnUsd = 0;
    let windowCostUsd = 0;
    for (const u of usage) {
        providerCostUsd += u.providerCostUsd;
        if (u.ts >= windowSinceTs) windowCostUsd += u.providerCostUsd;
        if (!u.passId && !purchasedAccounts.has(u.accountId)) freeBurnUsd += u.providerCostUsd;
    }

    const win = { signups: 0, creditsGranted: 0, creditsPurchased: 0, creditsDebited: 0 };
    for (const e of entries) {
        if (e.createdAt < windowSinceTs) continue;
        if (e.kind === 'signup_grant') win.creditsGranted += e.amount;
        else if (isPaidPurchase(e)) win.creditsPurchased += e.amount;
        else if (e.kind === 'debit') win.creditsDebited += debitMagnitude(e);
    }

    // Signup velocity by IP (windowed).
    const ipCounts = new Map<string, number>();
    for (const a of accounts) {
        if (a.createdAt >= windowSinceTs) win.signups += 1;
        if (a.signupIp && a.createdAt >= windowSinceTs) {
            ipCounts.set(a.signupIp, (ipCounts.get(a.signupIp) ?? 0) + 1);
        }
    }
    const topSignupIps = [...ipCounts.entries()]
        .map(([ip, signups]) => ({ ip, signups }))
        .sort((a, b) => b.signups - a.signups)
        .slice(0, 10);
    const ipsOverThreshold = [...ipCounts.values()].filter((n) => n >= CLUSTER_THRESHOLD).length;

    return {
        generatedAt: now,
        windowSinceTs,
        usdPerCredit: USD_PER_CREDIT,
        packMarkup: PACK_MARKUP,
        totals: {
            accounts: accounts.length,
            creditsGranted,
            creditsPurchased,
            creditsDebited,
            creditsOutstanding,
            grantedCostUsd: round2(creditsGranted * USD_PER_CREDIT),
            providerCostUsd: round2(providerCostUsd),
            freeBurnUsd: round2(freeBurnUsd),
            estGrossRevenueUsd: round2(grossRevenueCents / 100),
        },
        window: {
            signups: win.signups,
            creditsGranted: win.creditsGranted,
            creditsPurchased: win.creditsPurchased,
            creditsDebited: win.creditsDebited,
            providerCostUsd: round2(windowCostUsd),
        },
        abuse: {
            distinctSignupIps: ipCounts.size,
            topSignupIps,
            clusteredIpThreshold: CLUSTER_THRESHOLD,
            ipsOverThreshold,
        },
    };
}

function round2(n: number): number {
    return Math.round(n * 100) / 100;
}

/** Seconds in a UTC day; must match the usage-history bucket width. */
const DAY_SEC = 24 * 60 * 60;

/** Gross revenue (USD) per UTC day over the last `days` days: the same
 *  payments as totals.estGrossRevenueUsd, just bucketed. Keyed by UTC start-of-day to line
 *  up with buildUsageHistory's buckets; days without purchases have no key, the
 *  caller zero-fills. Pure. */
export function buildDailyRevenue(
    paid: Payment[],
    now: number,
    days: number
): Map<number, number> {
    const dayCount = Math.max(1, Math.floor(days));
    const todayStart = Math.floor(now / DAY_SEC) * DAY_SEC;
    const firstDay = todayStart - (dayCount - 1) * DAY_SEC;

    const revenue = new Map<number, number>();
    for (const p of paid) {
        if (p.ts < firstDay || p.ts >= todayStart + DAY_SEC) continue;
        const day = Math.floor(p.ts / DAY_SEC) * DAY_SEC;
        revenue.set(day, (revenue.get(day) ?? 0) + p.cents / 100);
    }
    return revenue;
}
