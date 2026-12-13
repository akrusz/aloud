import { describe, it, expect } from 'vitest';
import { FLOOR_SURPLUS_IDLE_MS, FloorTally, accountBillUsd } from '../src/pricing/floor-tally.js';
import { llmFloorUsd, priceLlmTurn } from '../src/pricing/meter.js';
import type { UsageEvent } from '../src/credits/usage.js';

function tally() {
    let now = 1_000_000;
    const t = new FloorTally(() => now);
    return { t, advance: (ms: number) => (now += ms) };
}

describe('FloorTally', () => {
    it('bills a call at or over its floor at cost and banks the difference', () => {
        const { t } = tally();
        expect(t.bill('a', 0.003, 0.001)).toBe(0.003);
        expect(t.surplusFor('a')).toBeCloseTo(0.002, 15);
        expect(t.bill('a', 0.001, 0.001)).toBe(0.001);
        expect(t.surplusFor('a')).toBeCloseTo(0.002, 15);
    });

    it('bills a call under its floor at cost while the surplus covers the gap', () => {
        const { t } = tally();
        t.bill('a', 0.003, 0.001);
        expect(t.bill('a', 0.0002, 0.001)).toBe(0.0002);
        expect(t.surplusFor('a')).toBeCloseTo(0.0012, 15);
    });

    it('bills the floor less what is left once the surplus runs short, then the whole floor', () => {
        const { t } = tally();
        t.bill('a', 0.0015, 0.001); // surplus 0.0005
        expect(t.bill('a', 0.0002, 0.001)).toBeCloseTo(0.0005, 15); // 0.0008 gap, 0.0005 covered
        expect(t.surplusFor('a')).toBe(0);
        expect(t.bill('a', 0.0002, 0.001)).toBe(0.001);
    });

    it('comes to max(running cost, running floor) when the surplus comes first', () => {
        const { t } = tally();
        const calls: Array<[number, number]> = [
            [0.004, 0.001],
            [0.0001, 0.0009],
            [0.0002, 0.0012],
            [0.0001, 0.0011],
        ];
        const billed = calls.reduce((sum, [c, f]) => sum + t.bill('a', c, f), 0);
        const cost = calls.reduce((s, [c]) => s + c, 0);
        const floor = calls.reduce((s, [, f]) => s + f, 0);
        expect(billed).toBeCloseTo(Math.max(cost, floor), 15);
    });

    it('starts the surplus over after an hour with no call', () => {
        const { t, advance } = tally();
        t.bill('a', 0.003, 0.001);
        advance(FLOOR_SURPLUS_IDLE_MS - 1);
        expect(t.surplusFor('a')).toBeCloseTo(0.002, 15);
        // A call inside the hour restarts the clock.
        t.bill('a', 0.001, 0.001);
        advance(FLOOR_SURPLUS_IDLE_MS - 1);
        expect(t.bill('a', 0.0002, 0.001)).toBe(0.0002);
        advance(FLOOR_SURPLUS_IDLE_MS);
        expect(t.surplusFor('a')).toBe(0);
        expect(t.bill('a', 0.0002, 0.001)).toBe(0.001);
    });

    it('keeps each account to its own surplus', () => {
        const { t } = tally();
        t.bill('a', 0.003, 0.001);
        expect(t.bill('b', 0.0002, 0.001)).toBe(0.001);
        expect(t.surplusFor('a')).toBeCloseTo(0.002, 15);
        expect(t.surplusFor('b')).toBe(0);
    });
});

describe('accountBillUsd', () => {
    const CHEAP = { tokensIn: 120, tokensOut: 80, cacheRead: 3_500, cacheCreation: 230, cacheCreation1h: 0 };
    const DEAR = { tokensIn: 1_000, tokensOut: 100, cacheRead: 0, cacheCreation: 0, cacheCreation1h: 0 };
    let seq = 0;
    function row(ts: number, provider: string, model: string, usage = CHEAP, extra: Partial<UsageEvent> = {}): UsageEvent {
        const cost = provider === 'typesafe' ? 0.00007 : priceLlmTurn(provider as 'openai', model, usage).providerCostUsd;
        return {
            id: `u${seq++}`,
            accountId: 'a',
            sessionId: null,
            passId: 'pass',
            purpose: null,
            ts,
            kind: 'llm',
            provider,
            model,
            seconds: 0,
            chars: 0,
            ...usage,
            providerCostUsd: cost,
            credits: 0,
            ...extra,
        };
    }
    const luna = priceLlmTurn('openai', 'gpt-6-luna', CHEAP).providerCostUsd;
    const sonnet = priceLlmTurn('anthropic', 'claude-sonnet-5-5', DEAR).providerCostUsd;

    it('bills cheap LLM rows their floor, and keep-alives, the judge, STT and TTS at cost', () => {
        const rows = [
            row(100, 'openai', 'gpt-6-luna'),
            row(110, 'anthropic', 'claude-haiku-5-5', CHEAP, { purpose: 'keepalive', tokensOut: 0, providerCostUsd: 0.0001 }),
            row(120, 'typesafe', 'jev'),
            row(130, 'openai', 'gpt-transcribe', CHEAP, { kind: 'stt', providerCostUsd: 0.002 }),
            row(140, 'google', 'en-US-Chirp3-HD-Leda', CHEAP, { kind: 'tts', providerCostUsd: 0.003 }),
        ];
        expect(accountBillUsd(rows)).toBeCloseTo(llmFloorUsd(CHEAP) + 0.0001 + 0.00007 + 0.002 + 0.003, 15);
    });

    it('lets a dearer call carry cheap ones in one session, in time order, but not across an idle hour', () => {
        const sameSession = [row(200, 'openai', 'gpt-6-luna'), row(100, 'anthropic', 'claude-sonnet-5-5', DEAR)];
        expect(accountBillUsd(sameSession)).toBeCloseTo(sonnet + luna, 15);
        const nextDay = [row(100, 'anthropic', 'claude-sonnet-5-5', DEAR), row(100 + 86_400, 'openai', 'gpt-6-luna')];
        expect(accountBillUsd(nextDay)).toBeCloseTo(sonnet + llmFloorUsd(CHEAP), 15);
    });
});
