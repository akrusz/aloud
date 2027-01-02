/** Waves over a seabed (ui/src/surf.ts): which break, where, and what is left. */
import { describe, expect, it } from 'vitest';
import type { Crest, Surf } from '../ui/src/surf.js';
import { CRESTS, HALF_WIDE, STRETCHES, createSurf } from '../ui/src/surf.js';

const GRID = { cols: 72, rows: 72, half: 0.85, near: 2.5, far: 30 };
const SHALLOW = { x: 4, z: 12, wide: 4.5, long: 4.2, rise: 0.65 };
const SPEED = 1.5;

/** How much crest 0 is breaking at x, and its height against the swell's. */
function at(surf: Surf, x: number): { breaks: number; net: number } {
    const k = Math.round(((x + HALF_WIDE) / (2 * HALF_WIDE)) * STRETCHES) * 4;
    const [whole, rest, , breaks] = surf.crests.subarray(k, k + 4) as unknown as [number, number, number, number];
    return { breaks: breaks / 255, net: (whole + rest / 255) / 127.5 - 1 };
}

/** One crest of an even height comes in from far off, past the viewer. */
function comesIn(height: number, { tide = 0, fps = 60, each = (_: Surf, _z: number): void => {} } = {}): Surf {
    const surf = createSurf([SHALLOW], GRID);
    let z = 26;
    const crest: Crest = { id: 1, z: () => z, swell: () => height, own: () => 0 };
    const sea = Array.from({ length: CRESTS }, (_, i) => (i ? null : crest));
    for (; z > 3; z -= SPEED / fps) {
        surf.step(1 / fps, sea, tide);
        each(surf, z);
    }
    return surf;
}
/** The most it breaks at each x on its way in, and how far off it first does. */
function breaking(height: number, xs: number[], options = {}): { most: number; from: number }[] {
    const seen = xs.map(() => ({ most: 0, from: 0 }));
    comesIn(height, {
        ...options,
        each: (surf, z) =>
            xs.forEach((x, i) => {
                const { breaks } = at(surf, x);
                if (breaks > 0.5 && !seen[i]!.from) seen[i]!.from = z;
                seen[i]!.most = Math.max(seen[i]!.most, breaks);
            }),
    });
    return seen;
}

describe('surf', () => {
    it('lets a small wave swell over the shallow and pass', () => {
        let rise = 0;
        const surf = comesIn(0.25, { each: (s) => (rise = Math.max(rise, at(s, 4).net)) });
        expect(rise).toBeGreaterThan(0.05);
        expect(breaking(0.25, [4])[0]!.most).toBe(0);
        expect(surf.foamy).toBe(false);
    });

    it('breaks a middling wave over the shallow and not beside it', () => {
        const [over, beside] = breaking(0.65, [4, -12]);
        expect(over!.most).toBeGreaterThan(0.7);
        expect(beside!.most).toBeLessThan(0.1);
    });

    it('breaks a really big wave everywhere, over the shallow first', () => {
        const [over, beside] = breaking(1.4, [4, -12]);
        expect(beside!.most).toBeGreaterThan(0.7);
        expect(over!.from).toBeGreaterThan(beside!.from);
    });

    it('runs the break out along the crest from where it began', () => {
        const from = breaking(0.8, [4, 6, 8]).map((s) => s.from);
        expect(from[0]!).toBeGreaterThan(from[1]!);
        expect(from[1]!).toBeGreaterThan(from[2]!);
    });

    it('leaves a broken wave lower than it came, and foam that goes', () => {
        const surf = comesIn(0.8);
        expect(at(surf, 4).net).toBeLessThan(-0.2);
        expect(surf.foamy).toBe(true);
        for (let i = 0; i < 60 * 30; i++) surf.step(1 / 60, Array(CRESTS).fill(null), 0);
        expect(surf.foamy).toBe(false);
        expect(Math.max(...surf.foam)).toBeLessThan(4);
        expect(surf.states.some((s) => s.foams)).toBe(false);
    });

    it('breaks nothing in deep water', () => {
        expect(breaking(1, [4, -12], { tide: 4 }).map((s) => s.most)).toEqual([0, 0]);
    });

    it("carries a burst's wave from the horizon, and leaves the far swell alone", () => {
        const surf = createSurf([SHALLOW], GRID);
        const far = (own: number): Crest => ({ id: 1, z: () => 90, swell: () => 0.4, own: () => own });
        surf.step(1 / 60, [far(0), null, null, far(1), null], 0);
        expect(surf.states.map((s) => s.changed)).toEqual([false, false, false, true, false]);
        expect(surf.height(3, 0)).toBeCloseTo(1, 2);
    });

    it('comes out much the same at any frame rate', () => {
        const [fast, slow] = [60, 12].map((fps) => at(comesIn(0.8, { fps }), 4).net);
        expect(Math.abs(fast! - slow!)).toBeLessThan(0.05);
    });
});
