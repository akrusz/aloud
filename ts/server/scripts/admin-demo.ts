/**
 * The admin panel over made-up people, for working on it: a server in memory
 * with 45 days of invented signups, sessions, incidents and judge answers. It
 * reads no .env, holds no keys and calls no provider.
 *
 *   scripts/dev/admin-demo.sh [--port 8799] [--empty | --calm]
 *
 * --empty: a server nobody has used. --calm: nothing out of range.
 */

import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import { serve } from '@hono/node-server';
import { JUDGE_SPECS } from '@aloud/core/facilitation';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { judgeDay } from '../src/credits/judge-counts.js';
import { recordUsage, type UsageInput } from '../src/credits/usage.js';
import type { IncidentKind } from '../src/credits/incidents.js';
import type { ClientPlatform } from '../src/contract.js';
import { USD_PER_CREDIT } from '../src/pricing/meter.js';

const { values: args } = parseArgs({
    options: { port: { type: 'string', default: '8799' }, empty: { type: 'boolean' }, calm: { type: 'boolean' } },
});
const TOKEN = 'demo';
const READ_TOKEN = 'demo-read-only-token-demo-read-only-token';
const DAYS = 45;
const DAY = 86_400;
const now = Date.now() / 1000;

/** The same people every run (mulberry32). */
let seed = 20261222;
function random(): number {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
}
const between = (low: number, high: number): number => low + random() * (high - low);
const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;

const config = loadConfig({
    ALOUD_ADMIN_TOKEN: TOKEN,
    ALOUD_ADMIN_READ_TOKEN: READ_TOKEN,
    ALOUD_ADMIN_EMAILS: 'you@example.com',
    ALOUD_TESTER_EMAILS: 'friend@example.com',
});
const store = new MemoryCreditsStore();
const deps = buildDeps(config, { store });

/** Cost and token shape per facilitator turn, about what the real ones come to. */
const MODELS = [
    { provider: 'anthropic', model: 'claude-opus-5-5', usd: args.calm ? 0.0034 : 0.0052, cached: 0.93 },
    { provider: 'anthropic', model: 'claude-opus-5-5', usd: args.calm ? 0.0034 : 0.0052, cached: 0.93 },
    { provider: 'anthropic', model: 'claude-fable-5-2', usd: args.calm ? 0.0058 : 0.0085, cached: 0.92 },
    { provider: 'openai', model: 'gpt-6.1-terra', usd: 0.0008, cached: 0.86 },
    { provider: 'openai', model: 'gpt-6-sol', usd: 0.0013, cached: 0.88 },
];
const VOICES = [
    { provider: 'azure', model: 'en-US-Harper:MAI-Voice-2.1-Flash', perChar: 0.000015 },
    { provider: 'azure', model: 'en-US-Harper:MAI-Voice-2.1-Flash', perChar: 0.000015 },
    { provider: 'google', model: 'en-US-Neural2-F', perChar: 0.000016 },
];
const STT = [
    { provider: 'openai', model: 'gpt-transcribe', perSecond: 0.000075 },
    { provider: 'openrouter', model: 'moondream/parakeet-ultra', perSecond: 0.0000176 },
];
const FIRST = ['maya', 'tomas', 'priya', 'jonah', 'elif', 'sam', 'noor', 'kenji', 'ada', 'luis', 'wren', 'ingrid', 'theo', 'amara', 'pavel', 'rosa', 'dev', 'hana', 'cleo', 'marcus'];
const LAST = ['okafor', 'lind', 'reyes', 'park', 'novak', 'haddad', 'quinn', 'sato', 'moreau', 'bright'];
const HOSTS = ['example.com', 'example.org', 'example.net', 'mail.example.com'];

/** Bill one call, and say what it cost in credits. */
async function use(accountId: string, input: Omit<UsageInput, 'accountId' | 'credits'>): Promise<number> {
    const credits = input.purpose === 'setup' || input.provider === 'typesafe' ? 0 : input.providerCostUsd / USD_PER_CREDIT;
    await recordUsage(store, { ...input, accountId, credits });
    if (!credits) return 0;
    await store.appendEntry({ id: randomUUID(), accountId, kind: 'debit', amount: -credits, reason: `${input.kind}:${input.provider}:${input.model}`, createdAt: input.ts! });
    return credits;
}

/** One session, ending early when `credits` run out. Returns what it used. */
async function session(accountId: string, start: number, minutes: number, credits = Infinity): Promise<number> {
    const sessionId = randomUUID();
    const llm = pick(MODELS);
    const tts = pick(VOICES);
    const stt = pick(STT);
    const end = Math.min(now, start + minutes * 60);
    await use(accountId, { ...only(stt), kind: 'stt', purpose: 'setup', sessionId, ts: start - 40, seconds: 6, providerCostUsd: 6 * stt.perSecond });
    let context = 3000;
    let used = 0;
    const pace = minutes < 25 ? 0.6 : 1;
    for (let ts = start; ts < end && used < credits; ts += between(35, 95) * pace) {
        const seconds = between(3, 22);
        const chars = Math.round(between(60, 240));
        used += await use(accountId, { ...only(stt), kind: 'stt', sessionId, ts, seconds, providerCostUsd: seconds * stt.perSecond });
        await use(accountId, { provider: 'typesafe', model: 'jev-1.14.0', kind: 'llm', purpose: 'utility', sessionId, ts: ts + 1, tokensIn: 900, tokensOut: 3, providerCostUsd: 0.00007 });
        if (random() < 0.1) await use(accountId, { provider: 'openai', model: 'gpt-6-luna', kind: 'llm', purpose: 'utility', sessionId, ts: ts + 1, tokensIn: 700, tokensOut: 60, providerCostUsd: 0.0011 });
        used += await use(accountId, {
            provider: llm.provider,
            model: llm.model,
            kind: 'llm',
            purpose: 'facilitation',
            sessionId,
            ts: ts + 2,
            tokensIn: Math.round(context * (1 - llm.cached)),
            tokensOut: Math.round(chars / 4 + 40),
            cacheRead: Math.round(context * llm.cached),
            providerCostUsd: llm.usd * between(0.7, 1.4),
        });
        used += await use(accountId, { ...only(tts), kind: 'tts', sessionId, ts: ts + 4, chars, providerCostUsd: chars * tts.perChar });
        context += 180;
    }
    return used;
}

const only = ({ provider, model }: { provider: string; model: string }): { provider: string; model: string } => ({ provider, model });

async function incident(kind: IncidentKind, ts: number, accountId: string, sessionId: string | null, provider = '', model = '', detail = ''): Promise<void> {
    await store.appendIncident({ id: randomUUID(), ts, accountId, sessionId, kind, source: kind.startsWith('client_') ? 'client' : 'server', provider, model, detail });
}

async function account(email: string, createdAt: number, ip: string, platform: ClientPlatform): Promise<string> {
    const id = randomUUID();
    await store.createAccount({ id, email, emailVerified: random() > 0.1, createdAt, signupIp: ip, lastClient: { version: pick(['3.0.2', '3.1.0', '3.2.0']), platform, seenAt: createdAt } });
    await store.createIdentity({ provider: pick(['google', 'google', 'apple', 'email'] as const), sub: id, accountId: id, emailVerified: true, grantedCredits: true, createdAt });
    await store.appendEntry({ id: randomUUID(), accountId: id, kind: 'signup_grant', amount: 10, reason: 'signup', createdAt });
    return id;
}

async function judgeAnswers(): Promise<void> {
    for (let d = 0; d < 30; d++) {
        const day = judgeDay((now - d * DAY) * 1000);
        for (const [classifier, spec] of Object.entries(JUDGE_SPECS)) {
            const n = Math.round(between(8, 40));
            await store.addJudgeCounts(
                Object.keys(spec.asks).flatMap((ask) => [
                    { day, classifier, ask, score: Math.round(between(0, 12)), n },
                    { day, classifier, ask, score: Math.round(between(20, 100)), n: 1 },
                ]),
                [
                    { day, classifier, outcome: 'answered', latencyMs: 150, n },
                    { day, classifier, outcome: 'answered', latencyMs: 250, n: 3 },
                    ...(!args.calm && d % 11 === 4 ? [{ day, classifier, outcome: 'failed' as const, latencyMs: 1000, n: 1 }] : []),
                ]
            );
        }
    }
}

async function fill(): Promise<void> {
    const you = await account('you@example.com', now - 200 * DAY, '203.0.113.1', 'desktop');
    await store.appendEntry({ id: randomUUID(), accountId: you, kind: 'signup_grant', amount: 200, reason: 'admin_grant', createdAt: now - 60 * DAY });
    for (let d = DAYS; d >= 0; d--) if (random() < 0.45) await session(you, now - d * DAY - between(0, 0.4) * DAY - 1800, between(4, 40));

    const people: string[] = [];
    for (let d = DAYS; d >= 0; d--) {
        const arrivals = d === 9 ? 5 : random() < 0.45 ? 1 : random() < 0.3 ? 2 : 0;
        for (let i = 0; i < arrivals; i++) {
            const n = people.length;
            const email = `${FIRST[n % FIRST.length]}.${LAST[(n * 7) % LAST.length]}${n < FIRST.length ? '' : n}@${HOSTS[n % HOSTS.length]}`;
            const created = now - d * DAY - between(0.02, 0.6) * DAY;
            const ip = d === 9 && !args.calm ? '203.0.113.40' : `203.0.113.${50 + (n % 200)}`;
            const id = await account(email, created, ip, pick(['web', 'desktop', 'android', 'ios'] as const));
            people.push(id);
            if (random() < 0.25) continue;
            let left = 10 - (await session(id, created + 300, random() < 0.5 ? between(1, 4) : between(6, 30), 10));
            const keen = random() < 0.35;
            for (let t = created + between(0.8, 3) * DAY; keen && t < now - 3600 && left > 0; t += between(1, 6) * DAY) {
                left -= await session(id, t, between(6, 45), left);
                if (left > 2 || random() < 0.5) continue;
                await store.appendEntry({ id: randomUUID(), accountId: id, kind: 'purchase', amount: 100, reason: `stripe:demo-${n}`, createdAt: t + 3600 });
                left += 100;
            }
        }
    }
    await judgeAnswers();
    if (args.calm) return;

    const [a, b, c] = [people.at(-3)!, people.at(-8)!, people.at(-12)!];
    const throttled = randomUUID();
    for (let i = 0; i < 7; i++) {
        await incident('stt_fallback', now - 2.2 * DAY + i * 70, a, throttled, 'openrouter', 'moondream/parakeet-ultra', `${(4 + i * 2.6).toFixed(1)}s: served=gpt-transcribe at=2053ms; moondream/parakeet-ultra failed at 943ms: Error: STT openrouter 429`);
    }
    for (let i = 0; i < 5; i++) await incident('insufficient_credits', now - 6 * DAY + i * 40, b, randomUUID(), 'anthropic', 'claude-opus-5-5', 'balance 0.02, needed 0.31');
    await incident('stt_error', now - 5 * 3600, c, randomUUID(), 'openai', 'gpt-transcribe', 'STT openai 500: internal error');
    await incident('model_retired', now - 11 * DAY, '', null, 'openrouter', 'moonshotai/kimi-k2', 'gone from the catalog');
    await incident('client_playback_blocked', now - 20 * DAY, you, randomUUID());
    await store.appendAiReport({ id: randomUUID(), ts: now - 4 * DAY, text: 'And as the warmth spreads, what would it be like to let it do that by itself?', provider: 'aloud', model: 'claude-opus-5-5', mode: 'exploration', language: 'en', version: '3.2.0', platform: 'ios' });

    const pass = randomUUID();
    await store.createRetreatPass({ id: pass, label: 'Winter week', startsAt: now - 2 * DAY, endsAt: now + 5 * DAY, perAttendeeDailyCap: 40, status: 'active', createdAt: now - 9 * DAY });
    await store.addRetreatMember({ passId: pass, accountId: a, joinedAt: now - 8 * DAY });
    await store.addRetreatInvite({ passId: pass, email: 'not.here.yet@example.com', invitedAt: now - 8 * DAY });
}

if (!args.empty) await fill();
serve({ fetch: createApp(deps).fetch, port: Number(args.port), hostname: '127.0.0.1' }, ({ port }) => {
    console.log(`The panel, over made-up people: http://127.0.0.1:${port}/cloud/v1/admin`);
    console.log(`Admin token: ${TOKEN}, or read only: ${READ_TOKEN}`);
});
