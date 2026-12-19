/**
 * String lights (lightsPlan in particle-sky.ts): each level adds pieces and
 * leaves the ones already up exactly as they were, and on a phone the sides
 * keep to the margin.
 */
import { describe, it, expect } from 'vitest';
import { lightsPlan, type LightsLook } from '../ui/src/particle-sky.js';

const look: LightsLook = { phase: [0.4, 2.1], colour: 1 };

describe('lightsPlan', () => {
    for (const [w, h] of [
        [1100, 760],
        [390, 844],
        [1920, 1080],
    ] as const) {
        it(`only adds as the level rises, at ${w}x${h}`, () => {
            for (let level = 1; level < 4; level++) {
                const now = lightsPlan(level, w, h, 56, look);
                const next = new Map(lightsPlan(level + 1, w, h, 56, look).map((p) => [p.key, p]));
                expect(next.size).toBeGreaterThan(now.length);
                for (const p of now) expect(next.get(p.key)).toEqual(p);
            }
        });
    }

    it('hangs nothing below level 1', () => {
        expect(lightsPlan(0, 1100, 760, 56, look)).toEqual([]);
    });

    it('keeps the sides to the margin on a phone and clear of the controls', () => {
        const h = 844;
        for (const p of lightsPlan(4, 390, h, 56, look)) {
            if (!p.side) continue;
            for (const b of p.bulbs) {
                const x = p.x + b.x;
                expect(p.side === 'left' ? x : 390 - x).toBeLessThan(24);
                expect(p.y + b.y).toBeLessThan(h - 150);
            }
        }
    });

    it('fits more swags across a wider screen', () => {
        const fronts = (w: number): number => lightsPlan(1, w, 800, 56, look).length;
        expect(fronts(390)).toBe(2);
        expect(fronts(1920)).toBeGreaterThan(fronts(1100));
    });
});
