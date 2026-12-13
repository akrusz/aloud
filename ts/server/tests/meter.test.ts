import { describe, it, expect } from 'vitest';
import {
    FLOOR_USD_PER_OUTPUT_TOKEN,
    FLOOR_USD_PER_PROMPT_TOKEN,
    MAX_OUTPUT_TOKENS,
    USD_PER_CREDIT,
    assertSolvent,
    estimatePingCredits,
    estimateTokens,
    estimateTurnCredits,
    llmCostUsd,
    llmFloorUsd,
    llmFloorUsdFor,
    priceLlmTurn,
    priceSession,
    priceTtsChars,
    usdToCredits,
    type PackLike,
} from '../src/pricing/meter.js';
import { TYPICAL_SESSION, TYPICAL_SESSION_MINUTES } from '../src/pricing/estimate.js';
import { resolveVoice } from '../src/providers/voice-catalog.js';
import { CAP_CREDITS_PER_DOLLAR, CREDIT_PACKS, customPack, MAX_CUSTOM_CREDITS } from '../src/billing/stripe.js';
import { STORE_PACKS } from '../src/billing/store-packs.js';

describe('llmCostUsd', () => {
    it('prices input, output, and cache-read separately (never summed)', () => {
        // sonnet 5.5: 2/M in, 10/M out, 0.1/M cache-read
        const cost = llmCostUsd('anthropic', 'claude-sonnet-5-5', {
            tokensIn: 1_000_000,
            tokensOut: 1_000_000,
            cacheRead: 1_000_000,
        });
        expect(cost).toBeCloseTo(2 + 10 + 0.1, 6);
    });

    it('prices the 1h cache anchor at 2x and the rest of cache-creation at 5m (1.25x)', () => {
        // opus: 5/M in, 0.5/M read, 6.25/M (5m write), 10/M (1h write).
        // 1000 creation tokens, 400 of them at the 1h TTL.
        const cost = llmCostUsd('anthropic', 'claude-opus-5', {
            cacheCreation: 1000,
            cacheCreation1h: 400,
        });
        const expected = (600 * 6.25 + 400 * 10) / 1_000_000;
        expect(cost).toBeCloseTo(expected, 9);
    });

    it('clamps a bogus 1h count to the cache-creation total (never over-bills)', () => {
        // 1h reported higher than the total → cap at the total, all at 1h rate.
        const cost = llmCostUsd('anthropic', 'claude-opus-5', {
            cacheCreation: 500,
            cacheCreation1h: 9999,
        });
        expect(cost).toBeCloseTo((500 * 10) / 1_000_000, 9);
    });

    it('treats absent 1h split as all-5m (back-compat with non-anchor turns)', () => {
        const cost = llmCostUsd('anthropic', 'claude-opus-5', { cacheCreation: 1000 });
        expect(cost).toBeCloseTo((1000 * 6.25) / 1_000_000, 9);
    });

    it('returns 0 for an unknown model rather than throwing', () => {
        expect(llmCostUsd('anthropic', 'no-such-model', { tokensIn: 1000 })).toBe(0);
    });

    it('treats null/absent usage fields as zero', () => {
        expect(llmCostUsd('anthropic', 'claude-sonnet-5-5', {})).toBe(0);
        expect(
            llmCostUsd('anthropic', 'claude-sonnet-5-5', { tokensIn: null, tokensOut: 1000 })
        ).toBeCloseTo(1000 * (10 / 1_000_000), 9);
    });
});

describe('priceLlmTurn', () => {
    it('debits at COST (no markup), fractional — never rounds a turn up', () => {
        const turn = priceLlmTurn('anthropic', 'claude-sonnet-5-5', {
            tokensIn: 1000,
            tokensOut: 500,
        });
        const expectedUsd = (1000 * 2 + 500 * 10) / 1_000_000; // raw provider cost
        expect(turn.providerCostUsd).toBeCloseTo(expectedUsd, 9);
        // Credits are cost / USD_PER_CREDIT — margin is NOT applied here, and the
        // exact fraction is debited (rounding a turn up would over-charge cheap
        // turns by orders of magnitude).
        expect(turn.credits).toBeCloseTo(expectedUsd / USD_PER_CREDIT, 9);
    });

    it('does not round a tiny cached turn up to a whole credit', () => {
        // A near-free turn (mostly cache reads) must debit a tiny fraction, not 1.
        const turn = priceLlmTurn('google', 'gemini-3.5-flash-lite', {
            tokensIn: 50,
            tokensOut: 20,
            cacheRead: 4000,
        });
        expect(turn.credits).toBeLessThan(0.05);
        expect(turn.credits).toBeGreaterThan(0);
    });
});

describe('LLM minimum', () => {
    const M = 1_000_000;
    /** A mid-session turn: mostly a cache read, a short reply. */
    const turn = { tokensIn: 120, tokensOut: 80, cacheRead: 3_500, cacheCreation: 230 };

    it('comes to a little under 1 credit an hour on the typical session', () => {
        const usd = llmFloorUsd({
            tokensIn: TYPICAL_SESSION.llmTokensIn,
            tokensOut: TYPICAL_SESSION.llmTokensOut,
            cacheRead: TYPICAL_SESSION.llmCacheRead,
            cacheCreation: TYPICAL_SESSION.llmCacheCreation,
        });
        // 126,500 prompt tokens at $0.18/M + 2,700 output at $6/M.
        expect(usd).toBeCloseTo((126_500 * 0.18 + 2_700 * 6) / M, 12);
        expect((usdToCredits(usd) * 60) / TYPICAL_SESSION_MINUTES).toBeCloseTo(0.93528, 9);
    });

    it('prices every prompt token alike, cached or not, and the 1h part of a write once', () => {
        const fresh = llmFloorUsd({ tokensIn: 1_000 });
        expect(llmFloorUsd({ cacheRead: 1_000 })).toBe(fresh);
        expect(llmFloorUsd({ cacheCreation: 1_000, cacheCreation1h: 400 })).toBe(fresh);
        expect(fresh).toBeCloseTo(1_000 * FLOOR_USD_PER_PROMPT_TOKEN, 15);
        expect(llmFloorUsd({ tokensOut: 1_000 })).toBeCloseTo(1_000 * FLOOR_USD_PER_OUTPUT_TOKEN, 15);
    });

    it('is zero for a model outside the price table, which bills nothing', () => {
        expect(llmFloorUsdFor('anthropic', 'no-such-model', turn)).toBe(0);
        expect(llmFloorUsdFor('openai', 'gpt-6-luna', turn)).toBe(llmFloorUsd(turn));
    });

    it('leaves priceLlmTurn at cost: the minimum is the account tally\'s to apply', () => {
        const luna = priceLlmTurn('openai', 'gpt-6-luna', turn);
        expect(luna.credits).toBeCloseTo(luna.providerCostUsd / USD_PER_CREDIT, 12);
        expect(luna.providerCostUsd).toBeLessThan(llmFloorUsd(turn));
    });

    it("prices a session's LLM tokens at least at their summed minimum, its voice legs at cost", () => {
        const usage = { llmCalls: 33, llmTokensIn: 4_000, llmTokensOut: 2_700, llmCacheRead: 115_000, llmCacheCreation: 7_500, sttSeconds: 60, ttsChars: 500 };
        const voiceOnly = { ...usage, llmTokensIn: 0, llmTokensOut: 0, llmCacheRead: 0, llmCacheCreation: 0 };
        const voice = priceSession('openai', 'gpt-6-luna', voiceOnly);
        expect(voice.credits).toBeCloseTo(voice.providerCostUsd / USD_PER_CREDIT, 12);
        const luna = priceSession('openai', 'gpt-6-luna', usage);
        expect(luna.credits).toBeCloseTo(usdToCredits((126_500 * 0.18 + 2_700 * 6) / M) + voice.credits, 12);
        expect(luna.credits).toBeGreaterThan(usdToCredits(luna.providerCostUsd));
        // Sonnet 5.5 costs more than the minimum over the session: at cost.
        const sonnet = priceSession('anthropic', 'claude-sonnet-5-5', usage);
        expect(sonnet.credits).toBeCloseTo(sonnet.providerCostUsd / USD_PER_CREDIT, 12);
    });
});

describe('estimateTurnCredits and the LLM minimum', () => {
    const M = 1_000_000;
    const prompt = ['x'.repeat(12_000), 'y'.repeat(2_400)];
    const tokens = prompt.reduce((n, t) => n + estimateTokens(t), 0);

    it("holds a cheap model's call at the minimum on the same token counts, cushioned alike", () => {
        const estimate = estimateTurnCredits('openai', 'gpt-6-luna', prompt, MAX_OUTPUT_TOKENS);
        const floor = usdToCredits(llmFloorUsd({ tokensIn: tokens, tokensOut: MAX_OUTPUT_TOKENS }));
        expect(estimate).toBeCloseTo(floor * 1.25, 12);
    });

    it('covers the most a call can bill, which is its floor when there is no surplus, however it was cached', () => {
        const estimate = estimateTurnCredits('openai', 'gpt-6-luna', prompt, MAX_OUTPUT_TOKENS);
        for (const split of [{ tokensIn: tokens }, { cacheRead: tokens - 50, tokensIn: 50 }, { cacheCreation: tokens }]) {
            const usage = { ...split, tokensOut: MAX_OUTPUT_TOKENS };
            const most = Math.max(priceLlmTurn('openai', 'gpt-6-luna', usage).providerCostUsd, llmFloorUsd(usage));
            expect(usdToCredits(most)).toBeLessThanOrEqual(estimate);
        }
    });

    it('leaves a model priced above the minimum at its own estimate', () => {
        const opus = estimateTurnCredits('anthropic', 'claude-opus-5-5', prompt, 1024);
        expect(opus).toBeCloseTo(usdToCredits(tokens * (4 / M) + 1024 * (20 / M)) * 1.25, 12);
    });

    it('gates a keep-alive ping at cost: its prompt at the input rate, no minimum', () => {
        const ping = estimatePingCredits('anthropic', 'claude-haiku-5-5', prompt);
        expect(ping).toBeCloseTo(usdToCredits(tokens * (0.1 / M)) * 1.25, 12);
        expect(ping).toBeLessThan(estimateTurnCredits('anthropic', 'claude-haiku-5-5', prompt, 0));
    });
});

describe('long-prompt rate card (Haiku 5.5, over 100K prompt tokens)', () => {
    const M = 1_000_000;

    it('bills a request at or under the threshold on the base card', () => {
        const usd = llmCostUsd('anthropic', 'claude-haiku-5-5', { tokensIn: 100_000, tokensOut: 1_000 });
        expect(usd).toBeCloseTo((100_000 * 0.1 + 1_000 * 0.5) / M, 12);
    });

    it('bills the WHOLE request on the long card once the prompt passes it, cached tokens counted', () => {
        // 1K fresh + 90K read + 10K written = 101K prompt tokens.
        const usd = llmCostUsd('anthropic', 'claude-haiku-5-5', {
            tokensIn: 1_000,
            tokensOut: 1_000,
            cacheRead: 90_000,
            cacheCreation: 10_000,
            cacheCreation1h: 4_000,
        });
        expect(usd).toBeCloseTo((1_000 * 0.5 + 1_000 * 2.5 + 90_000 * 0.05 + 6_000 * 0.625 + 4_000 * 1) / M, 12);
    });

    it('judges session-summed usage by its mean prompt, not the total', () => {
        // 40 turns of ~5K tokens sum to 200K, yet no single request left the base card.
        const usage = { llmCalls: 40, llmTokensIn: 20_000, llmTokensOut: 0, llmCacheRead: 180_000, llmCacheCreation: 0, sttSeconds: 0, ttsChars: 0 };
        const session = priceSession('anthropic', 'claude-haiku-5-5', usage);
        expect(session.providerCostUsd).toBeCloseTo((20_000 * 0.1 + 180_000 * 0.01) / M, 12);
    });

    it('leaves a model with no long card alone at any size', () => {
        const usd = llmCostUsd('anthropic', 'claude-sonnet-5-5', { tokensIn: 500_000 });
        expect(usd).toBeCloseTo((500_000 * 2) / M, 12);
    });
});

describe('priceSession', () => {
    it('sums all three metered legs (llm + stt + tts)', () => {
        const none = { llmCalls: 0, llmTokensIn: 0, llmTokensOut: 0, llmCacheRead: 0, llmCacheCreation: 0, sttSeconds: 0, ttsChars: 0 };
        const usd = (usage: Partial<typeof none>): number =>
            priceSession('anthropic', 'claude-haiku-5-5', { ...none, ...usage }).providerCostUsd;
        const llm = { llmCalls: 1, llmTokensIn: 1000, llmTokensOut: 1000 };
        const stt = { sttSeconds: 60 };
        const tts = { ttsChars: 500 };
        // Every leg costs something, so losing one from the total would show.
        expect(Math.min(usd(llm), usd(stt), usd(tts))).toBeGreaterThan(0);
        expect(usd({ ...llm, ...stt, ...tts })).toBeCloseTo(usd(llm) + usd(stt) + usd(tts), 12);
    });
});

describe('priceTtsChars', () => {
    const N = 100_000; // chars

    it('prices a Chirp3-HD voice at $30/1M', () => {
        const cost = priceTtsChars(N, { voiceId: 'en-US-Chirp3-HD-Leda' });
        expect(cost.providerCostUsd).toBeCloseTo(N * (30 / 1_000_000), 9);
    });

    it('prices cheaper Google tiers correctly — Neural2 $16/1M, Standard $4/1M', () => {
        expect(priceTtsChars(N, { voiceId: 'en-US-Neural2-C' }).providerCostUsd).toBeCloseTo(N * (16 / 1_000_000), 9);
        expect(priceTtsChars(N, { voiceId: 'en-US-Standard-B' }).providerCostUsd).toBeCloseTo(N * (4 / 1_000_000), 9);
    });

    it('prices XR-7, a pitched Standard voice, at the Standard rate', () => {
        const xr7 = resolveVoice('XR-7');
        expect(xr7.voiceId).toBe('en-US-Standard-E');
        expect(priceTtsChars(N, xr7).providerCostUsd).toBeCloseTo(N * (4 / 1_000_000), 9);
    });

    it('falls back to the Chirp3-HD default when no voice is given', () => {
        const explicit = priceTtsChars(N, { voiceId: 'en-US-Chirp3-HD-Leda' }).providerCostUsd;
        expect(priceTtsChars(N).providerCostUsd).toBeCloseTo(explicit, 9);
    });

    it('reads the Azure tier off the voice id, MAI and its Flash models included', () => {
        const azure = (voiceId: string) => priceTtsChars(N, { provider: 'azure', voiceId }).providerCostUsd;
        expect(azure('en-GB-AdaMultilingualNeural')).toBeCloseTo(N * (16 / 1_000_000), 9);
        expect(azure('en-US-Serena:DragonHDLatestNeural')).toBeCloseTo(N * (22 / 1_000_000), 9);
        expect(azure('en-US-Harper:MAI-Voice-2.1-Flash')).toBeCloseTo(N * (15 / 1_000_000), 9);
        expect(azure('en-US-Harper:MAI-Voice-2-Flash')).toBeCloseTo(N * (15 / 1_000_000), 9);
        // The raw-id passthrough serves the dearer non-Flash model too.
        expect(azure('en-US-Harper:MAI-Voice-2.1')).toBeCloseTo(N * (22 / 1_000_000), 9);
    });

    it('prices Inworld by the model named in the voice id', () => {
        const inworld = (voiceId: string) => priceTtsChars(N, { provider: 'inworld', voiceId }).providerCostUsd;
        expect(inworld('Luna:inworld-tts-2')).toBeCloseTo(N * (25 / 1_000_000), 9);
        expect(inworld('ws__design-voice-1:inworld-tts-2-flash')).toBeCloseTo(N * (15 / 1_000_000), 9);
    });

    it('debits fractional credits at cost (not ceiled)', () => {
        const cost = priceTtsChars(N, { voiceId: 'en-US-Chirp3-HD-Leda' });
        expect(cost.credits).toBeCloseTo(cost.providerCostUsd / USD_PER_CREDIT, 9);
    });
});

describe('assertSolvent', () => {
    const required = 1 / (1 - 0.18); // worst-case EU commission floor

    it('passes packs whose markup clears the worst channel', () => {
        // 100 credits fund 100*USD_PER_CREDIT of cost; price it well above.
        const ok: PackLike[] = [
            { id: 'p1', credits: 100, priceUsdCents: Math.ceil(100 * USD_PER_CREDIT * 2.5 * 100) },
        ];
        const reports = assertSolvent(ok);
        expect(reports[0]!.clears).toBe(true);
        expect(reports[0]!.effectiveMarkup).toBeGreaterThanOrEqual(required);
    });

    it('throws if a pack is priced below the worst-channel markup floor', () => {
        // Priced at exactly cost (1x markup) — must fail.
        const bad: PackLike[] = [
            { id: 'loss', credits: 100, priceUsdCents: Math.ceil(100 * USD_PER_CREDIT * 100) },
        ];
        expect(() => assertSolvent(bad)).toThrow(/insolvent/);
    });

    it('clears 15% and 30% commission on every web pack, store pack and custom amount', () => {
        const packs: PackLike[] = [
            ...CREDIT_PACKS,
            ...STORE_PACKS.map((p) => ({ id: p.productId, credits: p.credits, priceUsdCents: p.priceUsdCents })),
            customPack(MAX_CUSTOM_CREDITS),
        ];
        const markup = (p: PackLike): number => p.priceUsdCents / 100 / (p.credits * USD_PER_CREDIT);
        for (const pack of packs) {
            expect(markup(pack)).toBeGreaterThanOrEqual(1 / (1 - 0.15));
            expect(markup(pack)).toBeGreaterThanOrEqual(1 / (1 - 0.3));
        }
        // The flat best rate the curve holds beyond its cap: ~1.9x.
        expect(1 / (CAP_CREDITS_PER_DOLLAR * USD_PER_CREDIT)).toBeGreaterThanOrEqual(1 / (1 - 0.3));
        expect(() => assertSolvent(packs)).not.toThrow();
    });
});
