/**
 * Where a setup card sits on the orb's sweep (ui/src/sweep.ts): an even run,
 * one run across several groups in reading order, and the attributes that
 * carry a card's stop into the page.
 */
import { describe, expect, it } from 'vitest';
import { driftAt, fillsAll, rankStops, rankSwitch, sweepAt, sweepAttrs, sweepRun } from '../ui/src/sweep.js';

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

describe('the "All of the above" egg', () => {
    describe('rankStops', () => {
        it('spreads whatever is ticked, in reading order, from gold to pink', () => {
            const t = true;
            const f = false;
            expect(rankStops([f, t, f, f, f, f, f, f, f])).toEqual([null, 0, null, null, null, null, null, null, null]);
            expect(rankStops([f, f, t, f, f, f, f, f, t])).toEqual([null, null, 0, null, null, null, null, null, 1]);
            expect(rankStops([t, f, f, f, t, f, f, f, t])).toEqual([0, null, null, null, 0.5, null, null, null, 1]);
        });

        it('with all nine ticked, is the cards own run', () => {
            const all = Array<boolean>(9).fill(true);
            expect(rankStops(all)).toEqual(sweepRun([3, 6]).flat());
        });

        it('gives nothing when nothing is ticked', () => {
            expect(rankStops([false, false, false])).toEqual([null, null, null]);
        });
    });

    describe('driftAt', () => {
        const period = 8000;

        it('starts from the card own stop, so turning the drift on moves nothing', () => {
            for (const at of [0, 0.25, 0.5, 0.875, 1]) expect(driftAt(at, 0, period)).toBeCloseTo(at);
        });

        it('turns the run round halfway, and is back where it began after a whole period', () => {
            for (const at of [0, 0.25, 0.5, 1]) {
                expect(driftAt(at, period / 2, period)).toBeCloseTo(1 - at);
                expect(driftAt(at, period, period)).toBeCloseTo(at);
            }
        });

        it('never jumps: a frame later is never far from the last', () => {
            for (const at of [0, 0.3, 1]) {
                let prev = driftAt(at, 0, period);
                for (let ms = 16; ms <= period * 2; ms += 16) {
                    const now = driftAt(at, ms, period);
                    expect(Math.abs(now - prev)).toBeLessThan(0.01);
                    expect(now).toBeGreaterThanOrEqual(0);
                    expect(now).toBeLessThanOrEqual(1);
                    prev = now;
                }
            }
        });
    });

    describe('fillsAll', () => {
        it('is the tick that brings in the last card', () => {
            expect(fillsAll(true, 9, 9)).toBe(true);
        });

        it('is not an untick, a tick short of all, or an empty form', () => {
            expect(fillsAll(false, 9, 9)).toBe(false);
            expect(fillsAll(true, 8, 9)).toBe(false);
            expect(fillsAll(false, 8, 9)).toBe(false);
            expect(fillsAll(true, 0, 0)).toBe(false);
        });
    });

    describe('rankSwitch', () => {
        it('turns on with the ninth tick on the plain form', () => {
            expect(rankSwitch(false, true, 9, 9)).toBe('on');
        });

        it('turns off, with the hop, at the ninth tick while on', () => {
            expect(rankSwitch(true, true, 9, 9)).toBe('off');
        });

        it('turns off quietly when the last ticked card is unticked while on', () => {
            expect(rankSwitch(true, false, 0, 9)).toBe('settle');
        });

        it('leaves every other tick alone', () => {
            expect(rankSwitch(false, false, 0, 9)).toBeNull();
            expect(rankSwitch(true, false, 1, 9)).toBeNull();
            expect(rankSwitch(true, true, 4, 9)).toBeNull();
            expect(rankSwitch(false, true, 8, 9)).toBeNull();
        });

        it('fires afresh after either off switch', () => {
            for (const [checked, count] of [[true, 9], [false, 0]] as const) {
                let on = false;
                const tick = (checked: boolean, count: number): void => {
                    const change = rankSwitch(on, checked, count, 9);
                    if (change) on = change === 'on';
                };
                tick(true, 9);
                expect(on).toBe(true);
                tick(checked, count);
                expect(on).toBe(false);
                tick(true, 9);
                expect(on).toBe(true);
            }
        });
    });
});
