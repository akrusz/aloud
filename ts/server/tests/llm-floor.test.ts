/**
 * The LLM minimum as each account's running total (pricing/floor-tally.ts) on
 * the routes: a cheap model's call bills its floor whatever the purpose tag
 * says, a dearer model's surplus carries cheap calls at cost until it runs
 * out, keep-alive pings and retreat-pass turns stay out of the tally, and
 * usage rows keep what the provider billed.
 */

import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDeps, type Deps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { llmFloorUsd, priceLlmTurn, usdToCredits } from '../src/pricing/meter.js';
import type { Forwarder } from '../src/providers/forward.js';
import type { AuthResponse, CompleteResponse, KeepAliveResponse, ProviderId } from '../src/contract.js';
import type { CompletionResult } from '@aloud/core/llm';

interface Usage {
    tokensIn: number;
    tokensOut: number;
    cacheRead: number;
    cacheCreation: number;
}

/** A mid-session reply: mostly a cache read, short. Under the floor on Luna. */
const CHEAP: Usage = { tokensIn: 120, tokensOut: 80, cacheRead: 3_500, cacheCreation: 230 };
/** A fresh prompt on Sonnet 5.5: well over the floor ($0.0026 against $0.0007). */
const DEAR: Usage = { tokensIn: 800, tokensOut: 100, cacheRead: 0, cacheCreation: 0 };

function result(u: Usage): CompletionResult {
    return {
        text: 'Stay with that.',
        finishReason: 'stop',
        tokensUsed: u.tokensIn + u.tokensOut,
        inputTokens: u.tokensIn,
        outputTokens: u.tokensOut,
        cacheReadTokens: u.cacheRead,
        cacheCreationTokens: u.cacheCreation,
        cacheCreation1hTokens: 0,
    };
}

/** Answers each call with the next queued usage (the last one repeats). */
function forwarder(queue: Usage[]): Forwarder {
    const next = (): CompletionResult => result(queue.length > 1 ? queue.shift()! : queue[0]!);
    return {
        async complete() {
            return next();
        },
        async *stream() {
            yield { ...next(), done: true };
        },
        async keepAlive() {
            return { ...next(), text: '', outputTokens: 0, finishReason: 'max_tokens' };
        },
    } as unknown as Forwarder;
}

interface Harness {
    deps: Deps;
    app: ReturnType<typeof createApp>;
    token: string;
    accountId: string;
}

async function setup(queue: Usage[]): Promise<Harness> {
    const config = loadConfig({
        ALOUD_ENABLE_DEV_AUTH: '1',
        ANTHROPIC_API_KEY: 'sk-test',
        OPENAI_API_KEY: 'sk-test',
        ALOUD_FREE_SIGNUP_CREDITS: '20',
    });
    const deps = buildDeps(config, { store: new MemoryCreditsStore() });
    deps.forwarder = forwarder(queue);
    const app = createApp(deps);
    const res = await app.request('/cloud/v1/auth/dev', { method: 'POST' });
    const token = ((await res.json()) as AuthResponse).token;
    const accountId = (await deps.store.allAccounts())[0]!.id;
    return { deps, app, token, accountId };
}

function post(h: Harness, path: string, body: Record<string, unknown>) {
    return h.app.request(`/cloud/v1/llm/${path}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${h.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'I notice some warmth.' }], ...body }),
    });
}

/** One /complete call; returns what it debited and its usage row. */
async function call(h: Harness, provider: ProviderId, model: string, extra: Record<string, unknown> = {}) {
    const before = await h.deps.ledger.balance(h.accountId);
    const rowsBefore = (await h.deps.store.allUsage()).length;
    const res = await post(h, 'complete', { provider, model, ...extra });
    expect(res.status).toBe(200);
    // A stream's result rides on its last SSE event.
    const body = extra['stream']
        ? (JSON.parse((await res.text()).trim().split('\n').at(-1)!.replace(/^data: /, '')) as { result: CompleteResponse }).result
        : ((await res.json()) as CompleteResponse);
    const rows = (await h.deps.store.allUsage()).slice(rowsBefore);
    expect(rows).toHaveLength(1);
    return { body, row: rows[0]!, debited: before - (await h.deps.ledger.balance(h.accountId)) };
}

const lunaCost = priceLlmTurn('openai', 'gpt-6-luna', CHEAP);
const floor = usdToCredits(llmFloorUsd(CHEAP));

describe('the LLM minimum on /llm/complete', () => {
    it('bills a cheap model reply its floor; the usage row keeps the real provider cost', async () => {
        expect(floor).toBeGreaterThan(lunaCost.credits * 5);
        const h = await setup([CHEAP]);
        const { body, row, debited } = await call(h, 'openai', 'gpt-6-luna', { purpose: 'facilitation' });
        expect(debited).toBeCloseTo(floor, 12);
        expect(body.creditsCharged).toBeCloseTo(floor, 12);
        expect(row.purpose).toBe('facilitation');
        expect(row.credits).toBeCloseTo(floor, 12);
        expect(row.providerCostUsd).toBeCloseTo(lunaCost.providerCostUsd, 15);
    });

    it('bills a call tagged utility its floor too: the tag no longer exempts it', async () => {
        const h = await setup([CHEAP]);
        const { row, debited } = await call(h, 'openai', 'gpt-6-luna', { purpose: 'utility' });
        expect(debited).toBeCloseTo(floor, 12);
        expect(row.purpose).toBe('utility');
        expect(row.providerCostUsd).toBeCloseTo(lunaCost.providerCostUsd, 15);
    });

    it('carries cheap calls at cost on a dearer reply\'s surplus, then bills the floor once it is spent', async () => {
        const h = await setup([DEAR, CHEAP]);
        const sonnet = priceLlmTurn('anthropic', 'claude-sonnet-5-5', DEAR);
        const surplusUsd = sonnet.providerCostUsd - llmFloorUsd(DEAR);
        const drawUsd = llmFloorUsd(CHEAP) - lunaCost.providerCostUsd;
        // The premise: one cheap call's draw fits the surplus, two do not.
        expect(surplusUsd).toBeGreaterThan(drawUsd);
        expect(surplusUsd).toBeLessThan(2 * drawUsd);

        const first = await call(h, 'anthropic', 'claude-sonnet-5-5', { purpose: 'facilitation' });
        expect(first.debited).toBeCloseTo(sonnet.credits, 12);
        expect(h.deps.floorTally.surplusFor(h.accountId)).toBeCloseTo(surplusUsd, 15);

        const carried = await call(h, 'openai', 'gpt-6-luna', { purpose: 'utility' });
        expect(carried.debited).toBeCloseTo(lunaCost.credits, 12);

        // What is left covers part of the next draw.
        const partly = await call(h, 'openai', 'gpt-6-luna', { stream: true });
        expect(partly.debited).toBeCloseTo(floor - usdToCredits(surplusUsd - drawUsd), 12);
        expect(partly.body.creditsCharged).toBeCloseTo(partly.debited, 12);
        expect(h.deps.floorTally.surplusFor(h.accountId)).toBe(0);

        const floored = await call(h, 'openai', 'gpt-6-luna');
        expect(floored.debited).toBeCloseTo(floor, 12);
        for (const { row } of [carried, partly, floored]) {
            expect(row.providerCostUsd).toBeCloseTo(lunaCost.providerCostUsd, 15);
        }
    });

    it('leaves a Sonnet 5.5 or Opus 5.5 reply at cost', async () => {
        for (const [model, usage] of [
            ['claude-sonnet-5-5', DEAR],
            ['claude-opus-5-5', CHEAP],
        ] as const) {
            const h = await setup([usage]);
            const cost = priceLlmTurn('anthropic', model, usage);
            const { debited, row } = await call(h, 'anthropic', model);
            expect(debited, model).toBeCloseTo(cost.credits, 12);
            expect(row.credits, model).toBeCloseTo(cost.credits, 12);
        }
    });

    it('runs a declined attempt and its fallback through the tally in turn', async () => {
        const attempt = {
            model: 'claude-haiku-5-5',
            inputTokens: CHEAP.tokensIn,
            outputTokens: CHEAP.tokensOut,
            cacheReadTokens: CHEAP.cacheRead,
            cacheCreationTokens: CHEAP.cacheCreation,
            cacheCreation1hTokens: 0,
        };
        const h = await setup([CHEAP]);
        h.deps.forwarder = {
            async complete() {
                return { ...result(CHEAP), attempts: [{ ...attempt, fallback: false }, { ...attempt, fallback: true }] };
            },
        } as unknown as Forwarder;
        const res = await post(h, 'complete', { provider: 'anthropic', model: 'claude-haiku-5-5' });
        expect(res.status).toBe(200);
        const rows = await h.deps.store.allUsage();
        expect(rows.map((u) => u.purpose)).toEqual(['utility', null]);
        for (const row of rows) expect(row.credits).toBeCloseTo(floor, 12);
        expect(20 - (await h.deps.ledger.balance(h.accountId))).toBeCloseTo(2 * floor, 12);
    });
});

describe('what stays out of the tally', () => {
    it('a keep-alive ping: billed at cost, the surplus neither drawn nor added to', async () => {
        const h = await setup([DEAR, CHEAP]);
        await call(h, 'anthropic', 'claude-sonnet-5-5');
        const surplus = h.deps.floorTally.surplusFor(h.accountId);
        expect(surplus).toBeGreaterThan(0);

        const res = await post(h, 'keepalive', { provider: 'anthropic', model: 'claude-haiku-5-5' });
        expect(res.status).toBe(200);
        const body = (await res.json()) as KeepAliveResponse;
        const ping = { ...CHEAP, tokensOut: 0 };
        const cost = priceLlmTurn('anthropic', 'claude-haiku-5-5', ping);
        expect(usdToCredits(llmFloorUsd(ping))).toBeGreaterThan(cost.credits * 5);
        expect(body.creditsCharged).toBeCloseTo(cost.credits, 12);
        expect(h.deps.floorTally.surplusFor(h.accountId)).toBe(surplus);
        const rows = await h.deps.store.allUsage();
        expect(rows.at(-1)!.purpose).toBe('keepalive');
        expect(rows.at(-1)!.providerCostUsd).toBeCloseTo(cost.providerCostUsd, 15);
    });

    it('a turn a retreat pass covers: charged nothing, recorded at cost, no surplus built', async () => {
        const h = await setup([DEAR, CHEAP]);
        const now = Date.now() / 1000;
        await h.deps.store.createRetreatPass({
            id: 'pass-1',
            label: 'Retreat',
            startsAt: now - 100,
            endsAt: now + 3600,
            perAttendeeDailyCap: null,
            status: 'active',
            createdAt: now - 200,
        });
        await h.deps.store.addRetreatMember({ passId: 'pass-1', accountId: h.accountId, joinedAt: now - 50 });

        const dear = await call(h, 'anthropic', 'claude-sonnet-5-5');
        expect(dear.debited).toBe(0);
        expect(dear.body.creditsCharged).toBe(0);
        expect(h.deps.floorTally.surplusFor(h.accountId)).toBe(0);

        const cheap = await call(h, 'openai', 'gpt-6-luna');
        expect(cheap.debited).toBe(0);
        expect(cheap.row.passId).toBe('pass-1');
        expect(cheap.row.credits).toBeCloseTo(lunaCost.credits, 12);
        expect(h.deps.floorTally.surplusFor(h.accountId)).toBe(0);
    });
});
