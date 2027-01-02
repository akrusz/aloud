/**
 * The ☁ rate badge rounds ONCE, to nearest. The old rule floored the badge
 * while the server had already ceiled the model leg, so the same catalog was
 * rounded in both directions at once and a voice's badge disagreed with the
 * session pill that summed it.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import {
    balanceAmount,
    NOTING_NARRATOR_TTS_FRACTION,
    RATE_EMOJI,
    packHours,
    rateBadge,
    rateSuffix,
    rateUnits,
    quickRepliesCreditsPerHour,
    sessionCreditsPerHour,
    sessionRateEstimate,
    setSessionRateEstimate,
    type SessionRateLegs,
} from '../ui/src/credit-rate.js';

describe('rateUnits', () => {
    it('rounds to nearest, not down', () => {
        expect(rateUnits(2.76)).toBe(3);
        expect(rateUnits(3.8)).toBe(4);
        expect(rateUnits(9.21)).toBe(9);
        expect(rateUnits(1.5)).toBe(2); // .5 goes up
    });

    it('returns 0 for free options AND for a paid rate under half a credit', () => {
        // Same number, two meanings - which is why rateBadge, not rateUnits, is
        // what callers should render.
        expect(rateUnits(0)).toBe(0);
        expect(rateUnits(null)).toBe(0);
        expect(rateUnits(0.08)).toBe(0); // Flash Lite
    });
});

describe('rateBadge', () => {
    it('shows a whole-credit badge for ordinary rates', () => {
        expect(rateBadge(2.76)).toBe('3☁');
        expect(rateBadge(0.92)).toBe('1☁');
    });

    it('distinguishes too-cheap-to-round from free', () => {
        expect(rateBadge(0.08)).toBe('<1☁');
        expect(rateBadge(0)).toBe('');
        expect(rateBadge(undefined)).toBe('');
    });

    it('suffixes a dropdown label, or nothing when free', () => {
        expect(rateSuffix(4.61)).toBe(' (5☁)');
        expect(rateSuffix(0.08)).toBe(' (<1☁)');
        expect(rateSuffix(0)).toBe('');
    });
});

describe('badges compose', () => {
    it('sums unrounded legs then rounds once, so parts match the total', () => {
        // Sonnet 2.76 + Neural2 3.8 + STT 1: under the old floor-the-parts rule
        // the badges read 2 + 3 + 1 = 6 against a pill of 7.
        const legs = [2.76, 3.8, 1];
        const total = legs.reduce((a, b) => a + b, 0);
        expect(rateUnits(total)).toBe(8);
        expect(legs.map(rateUnits).reduce((a, b) => a + b, 0)).toBe(8);
    });
});

describe('sessionCreditsPerHour', () => {
    // The one sum the setup pill shows and both low-balance warnings measure
    // against (views/setup.ts updateSessionEstimate, views/session.ts
    // sessionCreditRate).
    const legs: SessionRateLegs = {
        mode: 'exploration',
        ai: true,
        hostedModel: true,
        modelRate: 2.76,
        sttRate: 1,
        voiceRate: 3.8,
        narratorBillable: true,
        utilityRate: 0.15,
    };

    it('sums the hosted legs and the background leg', () => {
        const { total, utility } = sessionCreditsPerHour(legs);
        expect(total).toBeCloseTo(2.76 + 1 + 3.8 + 0.15);
        expect(utility).toBe(0.15);
    });

    it('adds a share of each hosted leg for Quicker responses, and nothing in noting', () => {
        const base = sessionCreditsPerHour(legs).total;
        const quick = sessionCreditsPerHour({ ...legs, quickSttRate: 1 }).total;
        expect(quick).toBeGreaterThan(base);
        expect(quick - base).toBeCloseTo(quickRepliesCreditsPerHour({ ...legs, quickSttRate: 1 }));
        const ownKey = sessionCreditsPerHour({ ...legs, hostedModel: false, quickSttRate: 0 }).total;
        expect(ownKey - (1 + 3.8)).toBeCloseTo(quickRepliesCreditsPerHour({ ...legs, modelRate: 0, quickSttRate: 0 }));
        const noting = { ...legs, mode: 'noting' as const };
        expect(sessionCreditsPerHour({ ...noting, quickSttRate: 1 })).toEqual(sessionCreditsPerHour(noting));
    });

    it('drops the model and background legs off aloud cloud, keeping a hosted voice and STT', () => {
        const { total, utility } = sessionCreditsPerHour({ ...legs, hostedModel: false });
        expect(total).toBeCloseTo(1 + 3.8);
        expect(utility).toBe(0);
    });

    it('scales noting by its multiplier, but not the background leg', () => {
        const { total } = sessionCreditsPerHour({ ...legs, mode: 'noting' });
        expect(total).toBeCloseTo((2.76 + 1 + 3.8) * 0.4 + 0.15);
    });

    it('bills an AI-free circle only for its narrator, and nothing when the narrator is not billed', () => {
        const free = { ...legs, mode: 'noting' as const, ai: false };
        expect(sessionCreditsPerHour(free).total).toBeCloseTo((1 + 3.8 * NOTING_NARRATOR_TTS_FRACTION) * 0.4);
        expect(sessionCreditsPerHour(free).utility).toBe(0);
        expect(sessionCreditsPerHour({ ...free, narratorBillable: false }).total).toBeCloseTo(1 * 0.4);
    });

    it('is zero for an all-local session', () => {
        expect(
            sessionCreditsPerHour({ ...legs, hostedModel: false, sttRate: 0, voiceRate: 0 }).total
        ).toBe(0);
    });
});

describe('packHours', () => {
    it('rounds to the nearest whole hour', () => {
        expect(packHours(40, 7.4)).toBe(5); // 5.4
        expect(packHours(88, 7.4)).toBe(12); // 11.9
        expect(packHours(190, 7.4)).toBe(26); // 25.7
        expect(packHours(420, 7.4)).toBe(57); // 56.8
        expect(packHours(30, 4)).toBe(8); // 7.5 goes up
    });

    it('never says less than an hour', () => {
        expect(packHours(40, 100)).toBe(1); // 0.4
        expect(packHours(40, 60)).toBe(1); // 0.67
    });

    it('has no hours when the settings spend no ☁ or there is no estimate', () => {
        expect(packHours(40, 0)).toBeNull();
        expect(packHours(40, -1)).toBeNull();
        expect(packHours(40, null)).toBeNull();
        expect(packHours(40, undefined)).toBeNull();
        expect(packHours(40, NaN)).toBeNull();
    });
});

describe('sessionRateEstimate', () => {
    it('holds the setup pill\'s latest figure, 0 included', () => {
        setSessionRateEstimate(7.4);
        expect(sessionRateEstimate()).toBe(7.4);
        setSessionRateEstimate(0);
        expect(sessionRateEstimate()).toBe(0);
    });
});

describe('the ☁ glyph', () => {
    // ☁ + U+FE0F asks for the color emoji, and a browser may then skip the
    // aloud-cloud font and draw the platform emoji. The two look identical in
    // an editor, so a pasted ☁️ would slip back in unseen.
    it('is a bare U+2601 everywhere in the UI, never the emoji form', () => {
        expect(RATE_EMOJI).toBe('\u2601');
        const here = dirname(fileURLToPath(import.meta.url));
        const files: string[] = [join(here, '../ui/index.html')];
        const walk = (dir: string): void => {
            for (const name of readdirSync(dir)) {
                const p = join(dir, name);
                if (statSync(p).isDirectory()) walk(p);
                else if (/\.(ts|css|html)$/.test(name)) files.push(p);
            }
        };
        walk(join(here, '../ui/src'));
        const offenders = files.filter((f) => readFileSync(f, 'utf8').includes('\u2601\uFE0F'));
        expect(offenders).toEqual([]);
    });
});

describe('balanceAmount', () => {
    it('shows whole clouds from 10 up, never more than there is', () => {
        expect(balanceAmount(102.9)).toBe('102☁');
        expect(balanceAmount(10)).toBe('10☁');
    });

    it('shows a decimal below 10', () => {
        expect(balanceAmount(9.99)).toBe('9.9☁');
        expect(balanceAmount(7.46)).toBe('7.4☁');
        expect(balanceAmount(0.4)).toBe('0.4☁');
        expect(balanceAmount(0)).toBe('0☁');
    });

    it('keeps a debt, without rounding it up', () => {
        expect(balanceAmount(-0.25)).toBe('-0.2☁');
        expect(balanceAmount(-30.4)).toBe('-30☁');
    });
});
