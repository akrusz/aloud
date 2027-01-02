/**
 * Where a setup card sits on the orb's sweep (ui/src/sweep.ts): an even run,
 * one run across several groups in reading order, and the attributes that
 * carry a card's stop into the page.
 */
import { describe, expect, it } from 'vitest';
import { sweepAt, sweepAttrs, sweepRun } from '../ui/src/sweep.js';

describe('sweepAt', () => {
    it('spreads a run evenly from gold to pink', () => {
        expect([0, 1, 2].map((i) => sweepAt(i, 3))).toEqual([0, 0.5, 1]);
        expect([0, 1, 2, 3, 4, 5].map((i) => sweepAt(i, 6))).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    });

    it('puts a card on its own at gold', () => {
        expect(sweepAt(0, 1)).toBe(0);
    });
});

describe('sweepRun', () => {
    it("runs across the form's focus and vibe cards as one, gold to pink in even steps", () => {
        expect(sweepRun([3, 6])).toEqual([
            [0, 0.125, 0.25],
            [0.375, 0.5, 0.625, 0.75, 0.875, 1],
        ]);
    });

    it('keeps one run when a group grows or shrinks', () => {
        expect(sweepRun([2, 3])).toEqual([[0, 0.25], [0.5, 0.75, 1]]);
        expect(sweepRun([4, 1])).toEqual([[0, 0.25, 0.5, 0.75], [1]]);
    });
});

describe("Noting's participant slots", () => {
    it('keep the stop each has in a full circle, whatever the count, the last at the pink end', () => {
        const max = 4;
        const slots = [0, 1, 2, 3].map((i) => sweepAt(i, max));
        expect(slots).toEqual([0, 1 / 3, 2 / 3, 1]);
        expect(slots.map((at) => sweepAttrs(at).includes('data-sweep-end'))).toEqual([false, false, false, true]);
    });
});

describe('sweepAttrs', () => {
    it('marks only the card at the pink end', () => {
        expect(sweepAttrs(1)).toBe('style="--sweep-at: 1" data-sweep-end');
        expect(sweepAttrs(0.875)).toBe('style="--sweep-at: 0.875"');
        expect(sweepAttrs(0)).toBe('style="--sweep-at: 0"');
    });
});
