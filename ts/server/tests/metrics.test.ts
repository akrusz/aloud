import { describe, it, expect } from 'vitest';
import { buildMetrics, buildDailyRevenue, payments } from '../src/admin/metrics.js';
import type { Account, Gift, LedgerEntry } from '../src/credits/store.js';
import type { UsageEvent } from '../src/credits/usage.js';
import { USD_PER_CREDIT } from '../src/pricing/meter.js';
import { centsForCredits } from '../src/billing/stripe.js';

let seq = 0;
function entry(accountId: string, kind: LedgerEntry['kind'], amount: number, at: number): LedgerEntry {
    return { id: `e${seq++}`, accountId, kind, amount, reason: kind, createdAt: at };
}
function account(id: string, at: number, ip?: string): Account {
    return { id, email: `${id}@x.com`, emailVerified: true, createdAt: at, ...(ip ? { signupIp: ip } : {}) };
}
function usage(accountId: string, providerCostUsd: number, credits: number, ts: number, passId: string | null = null): UsageEvent {
    return {
        id: `u${seq++}`,
        accountId,
        sessionId: null,
        passId,
        purpose: 'facilitation',
        ts,
        kind: 'llm',
        provider: 'openai',
        model: 'gpt-6-luna',
        tokensIn: 0,
        tokensOut: 0,
        cacheRead: 0,
        cacheCreation: 0,
        cacheCreation1h: 0,
        seconds: 0,
        chars: 0,
        providerCostUsd,
        credits,
    };
}

describe('buildMetrics', () => {
    const now = 1_000_000;
    const since = now - 3600; // last hour
    const inWin = now - 100; // inside the window

    it('isolates free burn to accounts that never purchased', () => {
        const accounts = [account('free', inWin, '1.1.1.1'), account('payer', inWin, '2.2.2.2')];
        const entries: LedgerEntry[] = [
            entry('free', 'signup_grant', 20, inWin),
            entry('free', 'debit', -8, inWin), // free user spent 8 (pure free burn)
            entry('payer', 'signup_grant', 20, inWin),
            entry('payer', 'purchase', 110, inWin),
            entry('payer', 'debit', -30, inWin), // payer spent 30 — NOT free burn
        ];
        const rows = [usage('free', 8 * USD_PER_CREDIT, 8, inWin), usage('payer', 30 * USD_PER_CREDIT, 30, inWin)];
        const m = buildMetrics(accounts, entries, rows, now, since);

        expect(m.totals.creditsGranted).toBe(40);
        expect(m.totals.creditsPurchased).toBe(110);
        expect(m.totals.creditsDebited).toBe(38);
        // Provider cost = every usage row's cost; free burn = only the non-purchaser's.
        expect(m.totals.providerCostUsd).toBeCloseTo(38 * USD_PER_CREDIT, 6);
        expect(m.totals.freeBurnUsd).toBeCloseTo(8 * USD_PER_CREDIT, 6);
    });

    it('reads provider cost from usage rows, not debits, so the LLM minimum does not inflate it', () => {
        const accounts = [account('free', inWin)];
        // Cheap-model replies that cost $0.12 and debited their minimum, 10 credits.
        const entries = [entry('free', 'signup_grant', 20, inWin), entry('free', 'debit', -10, inWin)];
        const m = buildMetrics(accounts, entries, [usage('free', 0.12, 10, inWin)], now, since);
        expect(m.totals.creditsDebited).toBe(10);
        expect(m.totals.providerCostUsd).toBe(0.12);
        expect(m.totals.freeBurnUsd).toBe(0.12);
        expect(m.window.providerCostUsd).toBe(0.12);
        expect(m.totals.providerCostUsd).toBeLessThan(m.totals.creditsDebited * USD_PER_CREDIT);
    });

    it('leaves retreat-pass usage out of free burn but in provider cost', () => {
        const accounts = [account('attendee', inWin)];
        const m = buildMetrics(accounts, [], [usage('attendee', 0.6, 12, inWin, 'pass1')], now, since);
        expect(m.totals.providerCostUsd).toBe(0.6);
        expect(m.totals.freeBurnUsd).toBe(0);
    });

    it('counts a gift accept as purchased credits + converter, but not revenue', () => {
        const accounts = [account('buyer', inWin), account('recip', inWin)];
        const entries: LedgerEntry[] = [
            entry('buyer', 'purchase', 110, inWin),
            { ...entry('recip', 'purchase', 88, inWin), reason: 'gift_accepted:g1' },
            entry('recip', 'debit', -10, inWin), // funded by the gift → not free burn
        ];
        const m = buildMetrics(accounts, entries, [], now, since);
        expect(m.totals.creditsPurchased).toBe(198);
        expect(m.totals.estGrossRevenueUsd).toBeCloseTo(centsForCredits(110) / 100, 6);
        expect(m.totals.freeBurnUsd).toBe(0);
    });

    it('flags IP clusters (mass-account velocity)', () => {
        const accounts = [
            account('a', inWin, '9.9.9.9'),
            account('b', inWin, '9.9.9.9'),
            account('c', inWin, '9.9.9.9'), // 3 from one IP -> over threshold
            account('d', inWin, '4.4.4.4'),
        ];
        const m = buildMetrics(accounts, [], [], now, since);
        expect(m.window.signups).toBe(4);
        expect(m.abuse.distinctSignupIps).toBe(2);
        expect(m.abuse.ipsOverThreshold).toBe(1); // 9.9.9.9 has 3 (>= threshold)
        expect(m.abuse.topSignupIps[0]).toEqual({ ip: '9.9.9.9', signups: 3 });
    });

    it('windows the slice by createdAt', () => {
        const accounts = [account('old', now - 7200), account('new', inWin)];
        const entries = [
            entry('old', 'debit', -10, now - 7200), // before window (2h ago)
            entry('new', 'debit', -5, inWin), // in window
        ];
        const rows = [usage('old', 0.5, 10, now - 7200), usage('new', 0.25, 5, inWin)];
        const m = buildMetrics(accounts, entries, rows, now, since);
        expect(m.totals.creditsDebited).toBe(15); // all-time
        expect(m.window.creditsDebited).toBe(5); // windowed
        expect(m.totals.providerCostUsd).toBe(0.75);
        expect(m.window.providerCostUsd).toBe(0.25); // windowed by the usage row's ts
        expect(m.window.signups).toBe(1); // only 'new'
    });
});

describe('buildDailyRevenue', () => {
    const DAY = 24 * 60 * 60;
    const NOW = 100 * DAY + 3600; // mid-day on day 100

    it('sums purchase revenue per UTC day and ignores other kinds', () => {
        const entries = [
            entry('a', 'purchase', 550, 99 * DAY + 100),
            entry('b', 'purchase', 550, 99 * DAY + 200),
            entry('a', 'purchase', 550, 100 * DAY + 60),
            entry('a', 'signup_grant', 20, 99 * DAY + 300), // not revenue
            entry('a', 'debit', -5, 99 * DAY + 400), // not revenue
            entry('a', 'purchase', 550, 50 * DAY), // outside the window
        ];
        const rev = buildDailyRevenue(payments(entries, []), NOW, 7);
        const perPack = centsForCredits(550) / 100;
        expect(rev.get(99 * DAY)).toBeCloseTo(perPack * 2, 9);
        expect(rev.get(100 * DAY)).toBeCloseTo(perPack, 9);
        expect(rev.has(50 * DAY)).toBe(false);
        expect(rev.has(98 * DAY)).toBe(false); // no purchases → no key
    });

    it('books a gift once, under its buyer on the day it was paid for', () => {
        const gift = (id: string, stripeSessionId: string, at: number): Gift => ({
            id, buyerAccountId: 'buyer', recipientEmail: 'r@x.com', credits: 88, stripeSessionId, status: 'accepted', createdAt: at,
        });
        const gifts = [gift('g1', 'cs_1', 97 * DAY), gift('g2', 'regift:g1', 98 * DAY)];
        const accepted: LedgerEntry = { ...entry('r', 'purchase', 88, 99 * DAY + 500), reason: 'gift_accepted:g2' };
        const paid = payments([accepted], gifts);
        expect(paid).toEqual([{ accountId: 'buyer', ts: 97 * DAY, cents: centsForCredits(88) }]);
        expect([...buildDailyRevenue(paid, NOW, 7).keys()]).toEqual([97 * DAY]);
        expect(buildMetrics([], [accepted], [], NOW, 0, gifts).totals.estGrossRevenueUsd).toBeCloseTo(centsForCredits(88) / 100, 6);
    });
});
