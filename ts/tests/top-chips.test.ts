import { describe, expect, it } from 'vitest';
import { placeTopChips } from '../ui/src/top-chips.js';

describe('the top bar chips between the wordmark and the orb', () => {
    it('leaves the same gap before, between and after them', () => {
        const placed = placeTopChips(100, 300, 110, 30)!;
        const gap = placed.back - 100;
        expect(gap).toBe(20);
        expect(placed.help - (placed.back + 110)).toBe(gap);
        expect(300 - (placed.help + 30)).toBe(gap);
    });

    it('gives up where they would touch', () => {
        expect(placeTopChips(100, 250, 110, 30)).toBeNull();
    });
});
