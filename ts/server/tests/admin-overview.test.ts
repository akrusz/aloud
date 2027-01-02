/**
 * The panel's Today view behind the page: buildOverview's days, people and
 * sessions, buildChecks' ranges, buildEstimateCheck's verdicts, the route that
 * joins them, and the page's files, which must all be served.
 */

import { describe, it, expect } from 'vitest';
import { buildOverview, dayKeyer, knownTimeZone, type OverviewOptions } from '../src/admin/overview.js';
import { buildChecks, type CheckInput } from '../src/admin/checks.js';
import { ESTIMATE_TOLERANCE, buildEstimateCheck, estimateVerdict } from '../src/admin/estimate-check.js';
import { renderAdminPanel } from '../src/admin/panel.js';
import { buildUsageReport, type UsageEvent } from '../src/credits/usage.js';
import { buildJudgeReport } from '../src/credits/judge-counts.js';
import type { Account, Gift, LedgerEntry } from '../src/credits/store.js';
import type { Incident, IncidentKind } from '../src/credits/incidents.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { estimateModels } from '../src/pricing/estimate.js';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';

const HOUR = 3600;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 11, 20, 12) / 1000;

let made = 0;
function ev(over: Partial<UsageEvent> = {}): UsageEvent {
    return {
        id: `u${made++}`, accountId: 'ann', sessionId: null, passId: null, purpose: null, ts: NOW,
        kind: 'llm', provider: 'anthropic', model: 'claude-opus-5-5',
        tokensIn: 0, tokensOut: 0, cacheRead: 0, cacheCreation: 0, cacheCreation1h: 0,
        seconds: 0, chars: 0, providerCostUsd: 0.01, credits: 0.2,
        ...over,
    };
}

/** A session of one facilitator turn a minute. */
function session(accountId: string, start: number, minutes: number, over: Partial<UsageEvent> = {}): UsageEvent[] {
    const sessionId = `s${made++}`;
    return Array.from({ length: minutes + 1 }, (_, i) => ev({ accountId, sessionId, ts: start + i * 60, purpose: 'facilitation', ...over }));
}

const person = (id: string, createdAt: number, over: Partial<Account> = {}): Account => ({ id, email: `${id}@example.com`, emailVerified: true, createdAt, ...over });
const incident = (kind: IncidentKind, ts: number): Incident => ({ id: `i${made++}`, ts, accountId: 'ann', sessionId: null, kind, source: 'server', provider: '', model: '', detail: '' });
const bought = (accountId: string, ts: number, reason = 'stripe:cs_1'): LedgerEntry => ({ id: `l${made++}`, accountId, kind: 'purchase', amount: 100, reason, createdAt: ts });

const OPTS: OverviewOptions = { days: 7, bucketDays: 1, timeZone: 'UTC', own: new Set(['me']) };

describe('buildOverview', () => {
    it('counts people and sessions without the operator, and money with everyone', () => {
        const start = NOW - 2 * DAY;
        const usage = [
            ...session('ann', start, 20),
            ...session('bob', start, 2),
            ...session('me', start, 30),
            ev({ accountId: 'ann', ts: start - 60, kind: 'stt', purpose: 'setup', providerCostUsd: 0.5 }),
        ];
        const o = buildOverview([person('ann', start - HOUR), person('me', start)], [], usage, [], NOW, OPTS);
        expect(o.now).toMatchObject({ newPeople: 1, people: 2, sessions: 1, brief: 1, ownSessions: 1 });
        expect(o.now.minutes).toBeCloseTo(22);
        expect(o.now.ownMinutes).toBeCloseTo(30);
        expect(o.now.costUsd).toBeCloseTo(0.01 * (21 + 3 + 31) + 0.5);
        expect(o.now.ownCostUsd).toBeCloseTo(0.31);
        expect(o.byService.stt).toBeCloseTo(0.5);
        const day = o.buckets.find((b) => b.from === '2026-12-18')!;
        expect(day).toMatchObject({ newPeople: 1, people: 2, sessions: [20, 2], ownSessions: [30] });
    });

    it('covers whole days in the operator zone, today last, with the days before beside them', () => {
        // 05:00 UTC on the 20th is still the 19th in Los Angeles.
        const late = Date.UTC(2026, 11, 20, 5) / 1000;
        const o = buildOverview([person('ann', late), person('bob', NOW - 9 * DAY)], [], [], [], NOW, { ...OPTS, timeZone: 'America/Los_Angeles' });
        expect(o.buckets).toHaveLength(7);
        expect(o.buckets.at(-1)).toMatchObject({ from: '2026-12-20', newPeople: 0 });
        expect(o.buckets.at(-2)).toMatchObject({ from: '2026-12-19', newPeople: 1 });
        expect([o.now.newPeople, o.before.newPeople]).toEqual([1, 1]);
        expect(knownTimeZone('Nowhere/Real')).toBe('UTC');
        expect(dayKeyer('UTC')(late)).toBe('2026-12-20');
    });

    it('draws weeks that add up to the same totals', () => {
        const usage = [5, 20, 40, 80].flatMap((d) => session('ann', NOW - d * DAY, 10));
        const o = buildOverview([], [], usage, [], NOW, { ...OPTS, days: 91, bucketDays: 7 });
        expect(o.buckets).toHaveLength(13);
        expect(o.buckets.at(-1)!.to).toBe('2026-12-20');
        expect(o.buckets.flatMap((b) => b.sessions)).toEqual([10, 10, 10, 10]);
        expect(o.buckets.reduce((t, b) => t + b.costUsd, 0)).toBeCloseTo(o.now.costUsd);
    });

    it('says what happened since a last visit, even one before the range and the range before it', () => {
        const sinceTs = NOW - 60 * DAY;
        const usage = [...session('ann', NOW - 61 * DAY, 10), ...session('ann', NOW - 50 * DAY, 10), ...session('bob', NOW - DAY, 10), ...session('me', NOW - DAY, 10)];
        const incidents = [incident('stt_error', NOW - 70 * DAY), incident('stt_error', NOW - 50 * DAY), incident('stt_fallback', NOW - HOUR), incident('insufficient_credits', NOW - HOUR)];
        const o = buildOverview([person('ann', NOW - 62 * DAY), person('bob', NOW - DAY)], [], usage, incidents, NOW, { ...OPTS, sinceTs });
        expect(o.since).toMatchObject({ ts: sinceTs, newPeople: 1, people: 2, sessions: 2, failures: 1, handled: 1 });
        expect(o.now).toMatchObject({ failures: 0, handled: 1 });
        expect(buildOverview([], [], [], [], NOW, OPTS).since).toBeNull();
    });

    it('follows the people who joined: tried it, came back another day, paid', () => {
        const at = NOW - 5 * DAY;
        const people = ['ann', 'bob', 'cat', 'dan'].map((id) => person(id, at));
        const usage = [...session('ann', at, 10), ...session('ann', at + 2 * DAY, 10), ...session('bob', at, 10), ...session('bob', at + HOUR, 10)];
        const o = buildOverview([...people, person('gone', at, { deletedAt: NOW })], [bought('ann', at), bought('me', at)], usage, [], NOW, OPTS);
        expect(o.joined).toEqual({ signedUp: 4, tried: 2, cameBack: 1, paid: 1 });
        expect(o.now.revenueUsd).toBeGreaterThan(0);
        expect(o.now.revenueUsd).toBeCloseTo(buildOverview([], [bought('ann', at)], [], [], NOW, OPTS).now.revenueUsd);
    });

    it('counts purchases and gifts, in the range and since the last visit, without the operator', () => {
        const gift: Gift = { id: 'g1', buyerAccountId: 'bob', recipientEmail: 'ann@example.com', credits: 100, stripeSessionId: 'cs_9', status: 'pending', createdAt: NOW - HOUR };
        const o = buildOverview([], [bought('ann', NOW - 3 * DAY), bought('me', NOW - HOUR)], [], [], NOW, { ...OPTS, sinceTs: NOW - DAY }, [gift]);
        expect(o.now.purchases).toBe(2);
        expect(o.since).toMatchObject({ purchases: 1, revenueUsd: o.now.revenueUsd / 2 });
        expect(o.buckets.at(-1)!.revenueUsd).toBeCloseTo(o.now.revenueUsd / 2);
    });
});

describe('buildChecks', () => {
    function input(over: Partial<CheckInput> = {}): CheckInput {
        const usage = over.usage ?? [];
        const month = buildUsageReport(usage, NOW, NOW - 30 * DAY);
        return {
            now: NOW, accounts: [], usage, month, estimates: buildEstimateCheck(usage, NOW, NOW - 30 * DAY),
            judge: buildJudgeReport([], [], { sinceDay: 0, days: 7 }), aiReports: 0,
            config: { meteredPaused: false, freeSignupCredits: 20, freeGrantBudgetPerHour: 2000 },
            ...over,
        };
    }
    const off = (i: CheckInput) => buildChecks(i).filter((c) => !c.ok).map((c) => c.id);

    it('raises nothing on a server nobody has used', () => {
        expect(off(input())).toEqual([]);
        expect(buildChecks(input()).every((c) => c.says === undefined)).toBe(true);
    });

    it('raises each on its own cause, with a sentence', () => {
        const ip = (n: number) => Array.from({ length: n }, (_, i) => person(`p${i}`, NOW - HOUR, { signupIp: '203.0.113.9' }));
        const judge = (failed: number, latencyMs: number) =>
            buildJudgeReport([], [
                { day: 0, classifier: 'trouble', outcome: 'answered', latencyMs, n: 100 },
                { day: 0, classifier: 'trouble', outcome: 'failed', latencyMs: 1000, n: failed },
            ], { sinceDay: 0, days: 7 });
        const cases: Array<[string, CheckInput]> = [
            ['spend', input({ usage: Array.from({ length: 14 }, (_, i) => ev({ accountId: `a${i}`, ts: NOW - 2 * DAY - i * HOUR, providerCostUsd: 1 })) })],
            ['heaviest-account', input({ usage: Array.from({ length: 5 }, (_, i) => ev({ ts: NOW - (i + 1) * HOUR, providerCostUsd: 0.7 })) })],
            ['dearest-session', input({ usage: [ev({ ts: NOW - 3 * DAY, providerCostUsd: 1.6 })] })],
            ['cache-anthropic', input({ usage: session('ann', NOW - 2 * DAY, 60, { tokensIn: 900, cacheRead: 100, credits: 0.01, providerCostUsd: 0.0005 }) })],
            ['setup-charged', input({ usage: [ev({ kind: 'stt', purpose: 'setup', ts: NOW - HOUR })] })],
            ['judge-failures', input({ judge: judge(4, 150) })],
            ['judge-speed', input({ judge: judge(0, 750) })],
            ['ai-reports', input({ aiReports: 1 })],
            ['signup-clusters', input({ accounts: ip(3) })],
            ['free-credits', input({ config: { meteredPaused: false, freeSignupCredits: 0, freeGrantBudgetPerHour: 2000 } })],
            ['paused', input({ config: { meteredPaused: true, freeSignupCredits: 20, freeGrantBudgetPerHour: 2000 } })],
        ];
        for (const [id, i] of cases) {
            expect(off(i), id).toContain(id);
            expect(buildChecks(i).find((c) => c.id === id)!.says, id).toMatch(/\w/);
        }
        expect(off(input({ accounts: ip(2) }))).toEqual([]);
        const says = (hideIps: boolean) => buildChecks(input({ accounts: ip(3), hideIps })).find((c) => c.id === 'signup-clusters')!.says;
        expect(says(false)).toContain('203.0.113.9');
        expect(says(true)).not.toContain('203.0.113.9');
    });

    it('raises an hourly rate that runs over, by name', () => {
        const shown = estimateModels().find((m) => m.model === 'claude-opus-5-5')!.creditsPerHour;
        const at = (creditsPerHour: number) => input({ usage: session('ann', NOW - 2 * DAY, 120, { credits: creditsPerHour / 60, cacheRead: 1000, providerCostUsd: 0.001 }) });
        expect(off(at(shown * 1.2))).toEqual([]);
        expect(off(at(shown * 1.8))).toEqual(['estimates']);
        expect(buildChecks(at(shown * 1.8)).find((c) => c.id === 'estimates')!.says).toMatch(/^claude-opus-5-5 costs people \d+% more/);
    });
});

describe('sessions by length', () => {
    it('puts every session in one band, the brief ones too, as plain totals', () => {
        const lengths = [2, 5, 24, 25, 40, 90];
        const usage = lengths.flatMap((minutes, i) => session('ann', NOW - 2 * DAY + i * 3 * HOUR, minutes));
        const report = buildUsageReport(usage, NOW, NOW - 30 * DAY);
        expect(report.byLength.map((b) => [b.fromMin, b.toMin, b.sessions])).toEqual([[0, 5, 1], [5, 10, 1], [10, 15, 0], [15, 25, 1], [25, 40, 1], [40, null, 2]]);
        const last = report.byLength.at(-1)!;
        expect(last.hours).toBeCloseTo(130 / 60);
        expect(last).toMatchObject({ turns: 132 });
        expect(last.credits).toBeCloseTo(132 * 0.2);
        expect(report.byLength.reduce((n, b) => n + b.sessions, 0)).toBe(report.sessions.count + report.sessions.excludedShort);
    });
});

describe('buildEstimateCheck', () => {
    const shown = estimateModels().find((m) => m.model === 'claude-opus-5-5')!.creditsPerHour;
    const check = (usage: UsageEvent[]) => buildEstimateCheck(usage, NOW, NOW - 30 * DAY);
    /** `n` sessions a few hours apart, at `rate` credits an hour. */
    const sessions = (n: number, minutes: number, rate: number, over: Partial<UsageEvent> = {}) =>
        Array.from({ length: n }, (_, i) => session('ann', NOW - 2 * DAY - i * 3 * HOUR, minutes, { credits: (rate * minutes) / 60 / (minutes + 1), ...over })).flat();

    it('judges long sessions only, with the shorter ones beside', () => {
        const [leg] = check([...sessions(3, 40, shown), ...sessions(9, 10, shown * 2, { accountId: 'bob' })]).legs;
        expect(leg).toMatchObject({ model: 'claude-opus-5-5', verdict: 'holds' });
        expect(leg!.hours).toBeCloseTo(2);
        expect(leg!.measured).toBeCloseTo(shown);
        expect(leg!.shorter).toBeCloseTo(shown * 2);
        expect(leg!.used.hours).toBeCloseTo(3.5);
        expect(leg!.used.credits).toBeCloseTo(shown * 5);
    });

    it('says too little on short sessions alone, and gives no rate for under an hour of them', () => {
        expect(check(sessions(9, 10, shown * 2)).legs[0]).toMatchObject({ verdict: 'thin', hours: 0, measured: 0 });
        const [leg] = check([...sessions(3, 40, shown), ...sessions(2, 10, shown * 2, { accountId: 'bob' })]).legs;
        expect(leg).toMatchObject({ verdict: 'holds', shorter: null });
    });

    it('splits the background calls the same way', () => {
        const background = (accountId: string, n: number, minutes: number, rate: number) => sessions(n, minutes, 0, { accountId }).flatMap((e) => [e, { ...e, id: `b${e.id}`, model: 'gpt-6-luna', provider: 'openai', purpose: 'utility' as const, credits: rate / 60 }]);
        const leg = check([...background('ann', 3, 40, 0.1), ...background('bob', 9, 10, 0.3)]).legs.find((l) => l.kind === 'background')!;
        expect(leg.verdict).toBe('under');
        expect(leg.measured).toBeCloseTo(0.1025);
        expect(leg.shorter).toBeCloseTo(0.33);
    });
});

describe('estimateVerdict', () => {
    const one = { low: 4, high: 4 };
    it('allows the tolerance around a single figure and none above a range', () => {
        expect(estimateVerdict(4 * (1 + ESTIMATE_TOLERANCE) - 0.01, one, 5)).toBe('holds');
        expect(estimateVerdict(4 * (1 + ESTIMATE_TOLERANCE) + 0.01, one, 5)).toBe('over');
        expect(estimateVerdict(2, one, 5)).toBe('under');
        expect(estimateVerdict(6.6, { low: 2, high: 6.5 }, 5)).toBe('over');
        expect(estimateVerdict(5, { low: 2, high: 6.5 }, 5)).toBe('holds');
    });
    it('says nothing on under an hour of use, or with no figure shown', () => {
        expect(estimateVerdict(40, one, 0.9)).toBe('thin');
        expect(estimateVerdict(40, null, 9)).toBe('unlisted');
    });
});

describe('the panel over HTTP', () => {
    const ADMIN = '/cloud/v1/admin';
    const auth = { headers: { authorization: 'Bearer t' } };
    function app(env: Record<string, string> = { ALOUD_ADMIN_TOKEN: 't', ALOUD_ADMIN_EMAILS: 'me@example.com' }) {
        const store = new MemoryCreditsStore();
        return { store, app: createApp(buildDeps(loadConfig(env), { store })) };
    }

    it('joins the overview, the checks and the estimates, naming nobody', async () => {
        const { store, app: a } = app();
        const now = Date.now() / 1000;
        await store.createAccount(person('me', now - DAY));
        await store.createAccount(person('ann', now - DAY));
        for (const e of [...session('ann', now - HOUR, 10), ...session('me', now - HOUR, 10)]) await store.appendUsage(e);
        const res = await a.request(`${ADMIN}/overview?days=7&by=day&tz=Europe/Berlin&since=${now - 2 * HOUR}`, auth);
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(JSON.parse(text)).toMatchObject({ days: 7, now: { sessions: 1, ownSessions: 1, newPeople: 1 }, since: { sessions: 1 }, estimates: { minMinutes: 25, people: 0 } });
        expect(JSON.parse(text).checks.length).toBeGreaterThan(10);
        expect(text).not.toMatch(/ann|@example/);
    });

    it('lists the newest to join, leaving out the operator and the deleted', async () => {
        const { store, app: a } = app();
        const now = Date.now() / 1000;
        for (const p of [person('old', now - 9 * DAY), person('me', now), person('gone', now, { deletedAt: now }), person('ann', now - DAY), person('bob', now - 2 * DAY)]) await store.createAccount(p);
        const ids = async (query: string) => ((await (await a.request(`${ADMIN}/accounts${query}`, auth)).json()) as { id: string }[]).map((r) => r.id);
        expect(await ids('?newest=2')).toEqual(['ann', 'bob']);
        expect((await ids('')).slice(-3)).toEqual(['ann', 'bob', 'old']);
        expect(await ids('')).toHaveLength(5);
    });

    it('serves every file the page and its modules name, and nothing else', async () => {
        const { app: a } = app();
        const seen = new Set<string>();
        const queue = [...renderAdminPanel().matchAll(/\/cloud\/v1\/admin\/ui\/([\w.-]+)/g)].map((m) => m[1]!);
        expect(queue.sort()).toEqual(['main.js', 'panel.css']);
        for (let file = queue.pop(); file; file = queue.pop()) {
            if (seen.has(file)) continue;
            seen.add(file);
            const res = await a.request(`${ADMIN}/ui/${file}`);
            expect(res.status, file).toBe(200);
            expect(res.headers.get('content-type'), file).toMatch(file.endsWith('.css') ? /^text\/css/ : /^text\/javascript/);
            const body = await res.text();
            if (file.endsWith('.js')) queue.push(...[...body.matchAll(/^import .*from '\.\/([\w.-]+)';/gm)].map((m) => m[1]!));
        }
        expect(seen.size).toBeGreaterThan(8);
        for (const no of ['nope.js', 'panel.html', '..%2Fpanel.ts', '%2e%2e%2f%2e%2e%2f.env']) expect((await a.request(`${ADMIN}/ui/${no}`)).status, no).toBe(404);
    });

    it('serves none of it with the panel off', async () => {
        const { app: a } = app({});
        for (const path of ['', '/ui/main.js', '/overview']) expect((await a.request(`${ADMIN}${path}`, auth)).status, path).toBe(404);
    });
});
