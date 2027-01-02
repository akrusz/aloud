/**
 * The panel's Today view (GET /cloud/v1/admin/overview): the window and the one
 * before it, a strip of days (or weeks), and what happened since the operator
 * last looked. Pure over store reads.
 *
 * "People" and "sessions" leave the operator's own accounts out, with their
 * share beside them (own*), because the testing would otherwise drown the real
 * use. Spend counts everyone, since the providers bill everyone; money in leaves
 * the operator out.
 *
 * Days are the operator's calendar days, not UTC ones: "today" should not end
 * at four in the afternoon.
 */

import type { Account, Gift, LedgerEntry } from '../credits/store.js';
import { clusterSessions, durationMin, isRealSit, isSetupScreen, type UsageEvent, type UsageKind } from '../credits/usage.js';
import type { Incident } from '../credits/incidents.js';
import { INCIDENT_MEANINGS } from './incident-kinds.js';
import { payments } from './metrics.js';

export interface PeriodTotals {
    /** Accounts made in the period and still there. */
    newPeople: number;
    /** Distinct people with a session. */
    people: number;
    /** Sessions clearing the real-sit bar, and the ones that did not. */
    sessions: number;
    brief: number;
    minutes: number;
    ownSessions: number;
    ownMinutes: number;
    costUsd: number;
    ownCostUsd: number;
    /** Gross, gifts included, the operator's own purchases left out. */
    revenueUsd: number;
    purchases: number;
    failures: number;
    handled: number;
}

export interface OverviewBucket {
    /** First and last day, YYYY-MM-DD; the same for a one-day bucket. */
    from: string;
    to: string;
    newPeople: number;
    people: number;
    /** Whole minutes of each session, longest first: lengths only, with no
     *  account, time or model, so a real user's session is never itemized. */
    sessions: number[];
    ownSessions: number[];
    costUsd: number;
    ownCostUsd: number;
    revenueUsd: number;
    failures: number;
    handled: number;
}

export interface Overview {
    generatedAt: number;
    days: number;
    bucketDays: number;
    now: PeriodTotals;
    before: PeriodTotals;
    buckets: OverviewBucket[];
    /** What became of the people who joined in the window. */
    joined: { signedUp: number; tried: number; cameBack: number; paid: number };
    /** The window's cost by service; setup-screen listening is under stt. */
    byService: Record<UsageKind, number>;
    /** Since the operator's last visit, when the panel said when that was. */
    since: (Pick<PeriodTotals, 'newPeople' | 'people' | 'sessions' | 'brief' | 'minutes' | 'revenueUsd' | 'purchases' | 'failures' | 'handled'> & { ts: number }) | null;
}

export interface OverviewOptions {
    days: number;
    /** 7 draws weeks. */
    bucketDays: number;
    timeZone: string;
    /** The operator's own account ids. */
    own: ReadonlySet<string>;
    sinceTs?: number | undefined;
}

/** `name` if this runtime knows it, else UTC. */
export function knownTimeZone(name: string | undefined): string {
    try {
        return new Intl.DateTimeFormat('en', { timeZone: name ?? 'UTC' }).resolvedOptions().timeZone;
    } catch {
        return 'UTC';
    }
}

/** ts → its calendar day in `timeZone`, YYYY-MM-DD. */
export function dayKeyer(timeZone: string): (ts: number) => string {
    const format = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    // Every zone's offset is a multiple of 15 minutes, so a slot has one day.
    const bySlot = new Map<number, string>();
    return (ts) => {
        const slot = Math.floor(ts / 900);
        let key = bySlot.get(slot);
        if (key === undefined) {
            const part: Record<string, string> = {};
            for (const p of format.formatToParts(new Date(slot * 900_000))) part[p.type] = p.value;
            key = `${part['year']}-${part['month']}-${part['day']}`;
            bySlot.set(slot, key);
        }
        return key;
    };
}

function dayNumber(key: string): number {
    return Date.parse(`${key}T00:00:00Z`) / 86_400_000;
}

function dayAt(n: number): string {
    return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

function emptyTotals(): PeriodTotals {
    return {
        newPeople: 0, people: 0, sessions: 0, brief: 0, minutes: 0, ownSessions: 0, ownMinutes: 0,
        costUsd: 0, ownCostUsd: 0, revenueUsd: 0, purchases: 0, failures: 0, handled: 0,
    };
}

export function buildOverview(
    accounts: Account[],
    entries: LedgerEntry[],
    usage: UsageEvent[],
    incidents: Incident[],
    now: number,
    opts: OverviewOptions,
    gifts: Gift[] = []
): Overview {
    const days = Math.max(1, Math.floor(opts.days));
    const bucketDays = Math.max(1, Math.floor(opts.bucketDays));
    const { own, sinceTs } = opts;
    const keyOf = dayKeyer(opts.timeZone);
    const today = dayNumber(keyOf(now));
    const first = today - days + 1;

    const buckets: OverviewBucket[] = [];
    for (let d = first; d <= today; d += bucketDays) {
        buckets.push({
            from: dayAt(d),
            to: dayAt(Math.min(today, d + bucketDays - 1)),
            newPeople: 0, people: 0, sessions: [], ownSessions: [],
            costUsd: 0, ownCostUsd: 0, revenueUsd: 0, failures: 0, handled: 0,
        });
    }
    const totals = { now: emptyTotals(), before: emptyTotals() };
    const since = sinceTs === undefined ? null : { ...emptyTotals(), ts: sinceTs };

    /** Where a moment falls: its period, and its bucket when in the window. */
    const place = (ts: number): { period: PeriodTotals; bucket: OverviewBucket | undefined } | null => {
        const d = dayNumber(keyOf(ts));
        if (d > today || d < first - days) return null;
        if (d < first) return { period: totals.before, bucket: undefined };
        return { period: totals.now, bucket: buckets[Math.floor((d - first) / bucketDays)] };
    };

    const joinedIds = new Set<string>();
    for (const a of accounts) {
        if (a.deletedAt != null || own.has(a.id)) continue;
        if (since && a.createdAt > since.ts) since.newPeople += 1;
        const at = place(a.createdAt);
        if (!at) continue;
        at.period.newPeople += 1;
        if (at.bucket) {
            at.bucket.newPeople += 1;
            joinedIds.add(a.id);
        }
    }

    const byService: Record<UsageKind, number> = { llm: 0, stt: 0, tts: 0 };
    const recent: UsageEvent[] = [];
    // Two days of slack, so a session under way at the edge is not cut in two.
    const oldest = Math.min((first - days - 2) * 86_400, (sinceTs ?? Infinity) - 86_400);
    for (const e of usage) {
        if (e.ts < oldest) continue;
        if (!isSetupScreen(e)) recent.push(e);
        const at = place(e.ts);
        if (!at) continue;
        for (const t of [at.period, at.bucket]) {
            if (!t) continue;
            t.costUsd += e.providerCostUsd;
            if (own.has(e.accountId)) t.ownCostUsd += e.providerCostUsd;
        }
        if (at.bucket) byService[e.kind] += e.providerCostUsd;
    }

    // Keyed by the totals or bucket object they are counted into.
    const peopleIn = new Map<object, Set<string>>();
    const person = (into: object, id: string): void => {
        const set = peopleIn.get(into);
        if (set) set.add(id);
        else peopleIn.set(into, new Set([id]));
    };
    const sessionDays = new Map<string, Set<string>>();
    for (const s of clusterSessions(recent)) {
        const { ts, accountId } = s[0]!;
        const minutes = durationMin(s);
        const mine = own.has(accountId);
        const real = isRealSit(s);
        if (joinedIds.has(accountId)) {
            const seen = sessionDays.get(accountId) ?? new Set<string>();
            seen.add(keyOf(ts));
            sessionDays.set(accountId, seen);
        }
        const at = place(ts);
        for (const t of [at?.period, since && ts > since.ts ? since : undefined]) {
            if (!t) continue;
            if (mine) {
                t.ownSessions += 1;
                t.ownMinutes += minutes;
                continue;
            }
            t[real ? 'sessions' : 'brief'] += 1;
            t.minutes += minutes;
            person(t, accountId);
        }
        if (at?.bucket) {
            (mine ? at.bucket.ownSessions : at.bucket.sessions).push(Math.round(minutes));
            if (!mine) person(at.bucket, accountId);
        }
    }
    for (const t of [totals.now, totals.before, ...(since ? [since] : []), ...buckets]) {
        t.people = peopleIn.get(t)?.size ?? 0;
    }
    for (const b of buckets) {
        b.sessions.sort((x, y) => y - x);
        b.ownSessions.sort((x, y) => y - x);
    }

    const paid = new Set<string>();
    for (const p of payments(entries, gifts)) {
        if (own.has(p.accountId)) continue;
        paid.add(p.accountId);
        const at = place(p.ts);
        const usd = p.cents / 100;
        for (const t of [at?.period, since && p.ts > since.ts ? since : undefined]) {
            if (!t) continue;
            t.revenueUsd += usd;
            t.purchases += 1;
        }
        if (at?.bucket) at.bucket.revenueUsd += usd;
    }

    for (const i of incidents) {
        const weight = INCIDENT_MEANINGS[i.kind]?.weight;
        if (weight !== 'failure' && weight !== 'handled') continue;
        const field = weight === 'failure' ? 'failures' : 'handled';
        if (since && i.ts > since.ts) since[field] += 1;
        const at = place(i.ts);
        if (!at) continue;
        at.period[field] += 1;
        if (at.bucket) at.bucket[field] += 1;
    }

    return {
        generatedAt: now,
        days,
        bucketDays,
        ...totals,
        buckets,
        joined: {
            signedUp: joinedIds.size,
            tried: sessionDays.size,
            cameBack: [...sessionDays.values()].filter((d) => d.size > 1).length,
            paid: [...joinedIds].filter((id) => paid.has(id)).length,
        },
        byService,
        since: since && {
            ts: since.ts,
            newPeople: since.newPeople,
            people: since.people,
            sessions: since.sessions,
            brief: since.brief,
            minutes: since.minutes,
            revenueUsd: since.revenueUsd,
            purchases: since.purchases,
            failures: since.failures,
            handled: since.handled,
        },
    };
}
