/** Stirred water (ui/src/water-stir.ts): what a sweep leaves, and that it ends. */
import { describe, expect, it } from 'vitest';
import type { WaterStir } from '../ui/src/water-stir.js';
import { createWaterStir } from '../ui/src/water-stir.js';

const COLS = 80;
const ROWS = 80;
const MIDDLE = 40;

function pool(): WaterStir {
    let n = 0;
    return createWaterStir(COLS, ROWS, 10, () => (n = (n * 16807 + 11) % 2147483647) / 2147483647);
}
function pass(w: WaterStir, from: number, to: number): void {
    for (let i = 0; i < 20; i++) {
        w.sweep(from + ((to - from) * i) / 20, MIDDLE, from + ((to - from) * (i + 1)) / 20, MIDDLE, 1, 1);
        w.step(1 / 60);
    }
}
const run = (w: WaterStir, seconds: number): void => {
    for (let i = 0; i < seconds * 60; i++) w.step(1 / 60);
};
const at = (w: WaterStir, x: number, y: number, channel: number): number => w.pixels[(y * COLS + x) * 4 + channel]!;
/** The furthest any cell of a row is from level, or from where it belongs. */
const most = (w: WaterStir, y: number, channel: number): number =>
    Math.max(...Array.from({ length: COLS }, (_, x) => Math.abs(at(w, x, y, channel) - 128)));

describe('stirred water', () => {
    it('is still until it is swept', () => {
        const w = pool();
        expect(w.step(1 / 60)).toBe(false);
        expect([0, 1, 2, 3].map((c) => at(w, MIDDLE, MIDDLE, c))).toEqual([128, 0, 128, 128]);
    });

    it('lights up where it is swept, and more the more it is', () => {
        const once = pool();
        pass(once, 20, 60);
        const often = pool();
        for (let i = 0; i < 5; i++) pass(often, i % 2 ? 60 : 20, i % 2 ? 20 : 60);
        expect(at(once, MIDDLE, MIDDLE, 1)).toBeGreaterThan(40);
        expect(at(once, MIDDLE, 10, 1)).toBe(0);
        expect(at(often, MIDDLE, MIDDLE, 1)).toBeGreaterThan(at(once, MIDDLE, MIDDLE, 1) * 1.3);
    });

    it('is carried along, and has not sprung back once the ripples have run out', () => {
        const w = pool();
        pass(w, 20, 60);
        const soon = at(w, MIDDLE, MIDDLE, 2);
        run(w, 1);
        expect(soon).toBeGreaterThan(128);
        expect(at(w, MIDDLE, MIDDLE, 2)).toBeGreaterThanOrEqual(soon);
    });

    it('sends ripples out to water the sweep never touched', () => {
        const w = pool();
        pass(w, 20, 60);
        expect(most(w, MIDDLE - 18, 0)).toBe(0);
        run(w, 1.5);
        expect(most(w, MIDDLE - 18, 0)).toBeGreaterThan(1);
    });

    it('comes to rest, all of it', () => {
        const w = pool();
        pass(w, 20, 60);
        let steps = 0;
        while (w.step(1 / 60) && steps < 2000) steps++;
        expect(steps).toBeLessThan(20 * 60);
        expect(w.changed).toEqual([0, ROWS]);
        expect(w.pixels.every((v, i) => v === (i % 4 === 1 ? 0 : 128))).toBe(true);
    });
});
