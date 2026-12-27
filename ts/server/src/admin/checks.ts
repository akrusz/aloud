/**
 * The numbers that only matter when they are out of range. Each check states
 * its value and what is normal; the panel's Today view shows the ones that are
 * off and counts the rest, and Health lists them all. The ranges are judgement
 * calls, kept here so there is one place to argue with them.
 */

import type { Account } from '../credits/store.js';
import { clusterSessions, isSetupListening, isSetupScreen, type UsageEvent, type UsageReport } from '../credits/usage.js';
import type { JudgeReport } from '../credits/judge-counts.js';
import { CLUSTER_THRESHOLD } from './metrics.js';
import type { EstimateCheck } from './estimate-check.js';

export interface Check {
    id: string;
    label: string;
    ok: boolean;
    /** What was measured, and over what stretch of time. */
    value: string;
    normal: string;
    /** One sentence for the Today view, when not ok. */
    says?: string;
    /** The panel view that has more. */
    where: 'costs' | 'health' | 'controls' | 'people';
}

export interface CheckInput {
    now: number;
    accounts: Account[];
    usage: UsageEvent[];
    /** buildUsageReport over 30 days without the operator's own accounts. */
    month: UsageReport;
    estimates: EstimateCheck;
    /** Judge counts over 7 days. */
    judge: JudgeReport;
    aiReports: number;
    config: { meteredPaused: boolean; freeSignupCredits: number; freeGrantBudgetPerHour: number };
    /** Shown in place of a signup address (the read-only token). */
    hideIps?: boolean;
}

const DAY = 86_400;
/** Spend a day below this is never called a jump, whatever it was before. */
const SPEND_FLOOR_USD = 1;
const SPEND_JUMP = 2;
const ACCOUNT_DAY_USD = 3;
const SESSION_USD = 1.5;
const CACHE_HIT_MIN = 0.6;
/** Calls before a provider's cache rate or a judge's speed means anything. */
const ENOUGH_CALLS = 50;
const JUDGE_FAIL_MAX = 0.01;
const JUDGE_P90_MS = 500;
const STT_CALLS_PER_TURN = 2.5;

const usd = (n: number): string => `$${n.toFixed(2)}`;
const pct = (n: number): string => `${(n * 100).toFixed(n > 0 && n < 0.01 ? 1 : 0)}%`;
const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const sum = (rows: UsageEvent[]): number => rows.reduce((t, e) => t + e.providerCostUsd, 0);

export function buildChecks(input: CheckInput): Check[] {
    const { now, month, config } = input;
    const week = input.usage.filter((e) => e.ts >= now - 7 * DAY);
    const checks: Check[] = [];

    // ---- money ----
    const daily = sum(week) / 7;
    const dailyBefore = sum(input.usage.filter((e) => e.ts >= now - 35 * DAY && e.ts < now - 7 * DAY)) / 28;
    const spendLimit = Math.max(SPEND_FLOOR_USD, dailyBefore * SPEND_JUMP);
    checks.push({
        id: 'spend',
        label: 'Spend a day',
        ok: daily <= spendLimit,
        value: `${usd(daily)} this week, ${usd(dailyBefore)} the four weeks before`,
        normal: `under ${usd(spendLimit)}`,
        says: `Spend is up to ${usd(daily)} a day, from ${usd(dailyBefore)}`,
        where: 'costs',
    });

    const byAccount = new Map<string, number>();
    for (const e of week) {
        if (e.ts >= now - DAY) byAccount.set(e.accountId, (byAccount.get(e.accountId) ?? 0) + e.providerCostUsd);
    }
    const heaviest = Math.max(0, ...byAccount.values());
    checks.push({
        id: 'heaviest-account',
        label: 'Heaviest account, last 24 hours',
        ok: heaviest < ACCOUNT_DAY_USD,
        value: usd(heaviest),
        normal: `under ${usd(ACCOUNT_DAY_USD)}`,
        says: `One account cost ${usd(heaviest)} in the last 24 hours`,
        where: 'people',
    });

    const dearest = Math.max(0, ...clusterSessions(week.filter((e) => !isSetupScreen(e))).map(sum));
    checks.push({
        id: 'dearest-session',
        label: 'Dearest session this week',
        ok: dearest < SESSION_USD,
        value: usd(dearest),
        normal: `under ${usd(SESSION_USD)}`,
        says: `A session this week cost ${usd(dearest)}`,
        where: 'costs',
    });

    const judged = input.estimates.legs.filter((l) => l.verdict === 'holds' || l.verdict === 'over' || l.verdict === 'under');
    const over = judged.filter((l) => l.verdict === 'over');
    const worst = [...over].sort((a, b) => b.measured / b.shown!.high - a.measured / a.shown!.high)[0];
    checks.push({
        id: 'estimates',
        label: 'Hourly rates the app shows',
        ok: over.length === 0,
        value: judged.length ? `${over.length} of ${judged.length} run over, 30 days` : 'too few hours to say',
        normal: 'none more than 35% over',
        ...(worst
            ? {
                  says:
                      `${worst.name} costs people ${pct(worst.measured / worst.shown!.high - 1)} more an hour than the app shows, even in long sessions` +
                      (over.length > 2 ? `, and ${over.length - 1} others run over too` : over.length === 2 ? ', and one other runs over too' : ''),
              }
            : {}),
        where: 'costs',
    });

    // ---- the pipeline ----
    for (const p of month.llmCacheByProvider) {
        // Only these two are cached by us or for us at a rate worth holding.
        if (p.provider !== 'anthropic' && p.provider !== 'openai') continue;
        const name = p.provider === 'openai' ? 'OpenAI' : 'Anthropic';
        const enough = p.events >= ENOUGH_CALLS;
        checks.push({
            id: `cache-${p.provider}`,
            label: `${name} prompt cache`,
            ok: !enough || p.hitRatio >= CACHE_HIT_MIN,
            value: enough ? `${pct(p.hitRatio)} read from cache, 30 days` : 'too few calls to say',
            normal: `over ${pct(CACHE_HIT_MIN)}`,
            says: `Only ${pct(p.hitRatio)} of ${name} input comes from cache`,
            where: 'costs',
        });
    }

    const callsPerTurn = month.perHour.stt.callsPerTurn;
    checks.push({
        id: 'stt-resent',
        label: 'Transcriptions a turn',
        ok: callsPerTurn < STT_CALLS_PER_TURN,
        value: `${callsPerTurn.toFixed(1)}, 30 days`,
        normal: `under ${STT_CALLS_PER_TURN}`,
        says: `${callsPerTurn.toFixed(1)} transcriptions a turn: the same speech may be billed twice`,
        where: 'costs',
    });

    const setupCharged = week.filter((e) => isSetupListening(e) && e.credits > 0).length;
    checks.push({
        id: 'setup-charged',
        label: 'Setup screen listening that was charged',
        ok: setupCharged === 0,
        value: `${plural(setupCharged, 'call')} this week`,
        normal: 'none',
        says: `${plural(setupCharged, 'call')} on the setup screen went past the free allowance this week`,
        where: 'costs',
    });

    const { calls, failed } = input.judge;
    const failRate = calls ? failed / calls : 0;
    checks.push({
        id: 'judge-failures',
        label: 'Fast judge failures',
        ok: calls < ENOUGH_CALLS || failRate <= JUDGE_FAIL_MAX,
        value: `${failed.toLocaleString('en-US')} of ${plural(calls, 'call')} this week`,
        normal: `under ${pct(JUDGE_FAIL_MAX)}`,
        says: `The fast judge failed ${pct(failRate)} of its calls this week`,
        where: 'health',
    });
    const slowest = input.judge.classifiers
        .filter((c) => c.calls >= ENOUGH_CALLS && c.latencyP90)
        .map((c) => ({ name: c.classifier, ms: c.latencyP90!.toMs ?? c.latencyP90!.fromMs }))
        .sort((a, b) => b.ms - a.ms)[0];
    checks.push({
        id: 'judge-speed',
        label: 'Fast judge speed',
        ok: !slowest || slowest.ms <= JUDGE_P90_MS,
        value: slowest ? `9 in 10 within ${slowest.ms} ms this week` : 'too few calls to say',
        normal: `within ${JUDGE_P90_MS} ms`,
        says: `The fast judge is slow: ${slowest?.name} takes up to ${slowest?.ms} ms`,
        where: 'health',
    });

    // ---- people and policy ----
    checks.push({
        id: 'ai-reports',
        label: 'Lines people reported',
        ok: input.aiReports === 0,
        value: `${input.aiReports}, 30 days`,
        normal: 'none',
        says: `${plural(input.aiReports, 'facilitator line was', 'facilitator lines were')} reported`,
        where: 'health',
    });

    const byIp = new Map<string, number>();
    for (const a of input.accounts) {
        if (a.signupIp && a.createdAt >= now - 7 * DAY) byIp.set(a.signupIp, (byIp.get(a.signupIp) ?? 0) + 1);
    }
    const clusters = [...byIp].filter(([, n]) => n >= CLUSTER_THRESHOLD).sort((a, b) => b[1] - a[1]);
    const [topIp, topCount] = clusters[0] ?? ['', 0];
    checks.push({
        id: 'signup-clusters',
        label: 'Signups from one address',
        ok: clusters.length === 0,
        value: `at most ${Math.max(0, ...byIp.values())} this week`,
        normal: `under ${CLUSTER_THRESHOLD} in a week`,
        says:
            `${topCount} signups from ${input.hideIps ? 'one address' : topIp} this week` +
            (clusters.length > 1 ? `, and ${plural(clusters.length - 1, 'more address', 'more addresses')} like it` : ''),
        where: 'health',
    });

    const freeOff = config.freeSignupCredits === 0 || config.freeGrantBudgetPerHour === 0;
    checks.push({
        id: 'free-credits',
        label: 'Free credits for new people',
        ok: !freeOff,
        value: freeOff ? 'off' : `${config.freeSignupCredits} each`,
        normal: 'on',
        says: 'New people get no free credits',
        where: 'controls',
    });
    checks.push({
        id: 'paused',
        label: 'Spending pause',
        ok: !config.meteredPaused,
        value: config.meteredPaused ? 'on' : 'off',
        normal: 'off',
        says: 'Spending is paused: everyone but testers hears "come back later"',
        where: 'controls',
    });

    return checks.map(({ says, ...c }) => (c.ok || !says ? c : { ...c, says }));
}
