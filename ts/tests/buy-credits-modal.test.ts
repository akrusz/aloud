/**
 * The buy modal's pure parts: the custom amount's price preview, which mirrors
 * the server's curve (ts/server/src/billing/stripe.ts centsForCredits), and
 * the hours line's wording.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { customPriceCents, packHoursLabel } from '../ui/src/buy-credits-modal.js';
import type { CustomCredits } from '../ui/src/cloud-billing.js';
import { setUiLang } from '../ui/src/i18n.js';

afterEach(() => setUiLang('en'));

/** /me/packs `custom` as the server sends it. */
const CUSTOM: CustomCredits = {
    baseCentsPerCredit: 12.5,
    curve: { a: 1 / 2048, b: 10 - 25 / 2048, c: -10 + 100 / 2048, lineFromCents: 2000, capSpendCents: 4000, capCreditsPerDollar: 10.5 },
    minCredits: 40,
    maxCredits: 10_000,
};

describe('customPriceCents', () => {
    it('prices the packs at their own prices', () => {
        expect(customPriceCents(40, CUSTOM)).toBe(500);
        expect(customPriceCents(90, CUSTOM)).toBe(1000);
        expect(customPriceCents(190, CUSTOM)).toBe(2000);
        expect(customPriceCents(420, CUSTOM)).toBe(4000);
    });

    it('follows the line between $20 and $40 and the flat rate beyond', () => {
        expect(customPriceCents(305, CUSTOM)).toBe(3000); // 190 + 11.5 × 10
        expect(customPriceCents(248, CUSTOM)).toBe(2504);
        expect(customPriceCents(525, CUSTOM)).toBe(5000); // 10.5 a dollar
        expect(customPriceCents(1050, CUSTOM)).toBe(10_000);
    });

    it('runs the quadratic to the cap for a server that sends no line', () => {
        const old: CustomCredits = {
            ...CUSTOM,
            curve: { a: 0.04, b: 9, c: -6, capSpendCents: 2000, capCreditsPerDollar: 9.5 },
        };
        expect(customPriceCents(88, old)).toBe(1000);
        expect(customPriceCents(190, old)).toBe(2000);
        expect(customPriceCents(380, old)).toBe(4000);
    });
});

describe('packHoursLabel', () => {
    it('says hour for one and hours for more', () => {
        expect(packHoursLabel(1)).toBe('≈ 1 hour');
        expect(packHoursLabel(12)).toBe('≈ 12 hours');
    });

    it('has a zh form', () => {
        setUiLang('zh');
        expect(packHoursLabel(1)).toBe('≈ 1 小时');
        expect(packHoursLabel(57)).toBe('≈ 57 小时');
    });
});
