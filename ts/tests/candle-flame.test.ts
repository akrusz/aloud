/**
 * The candle flame's body (ui/src/candle-flame.ts): rooted at the wick, bent by
 * the air rather than tipped, and quiet again soon after.
 */
import { describe, expect, it } from 'vitest';
import type { Flame } from '../ui/src/candle-flame.js';
import { HEIGHT, ROOT_Y, createFlame } from '../ui/src/candle-flame.js';

/** Air without the room's own noise: every table value comes out 0. */
const still = (): Flame => createFlame(() => 0.5);

function seeded(seed: number): () => number {
    let s = seed;
    return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const run = (f: Flame, seconds: number, each: () => void = () => {}): void => {
    for (let i = 0; i < seconds * 60; i++) {
        each();
        f.step(1 / 60);
    }
};

describe('the candle flame', () => {
    it('stands straight in still air', () => {
        const f = still();
        run(f, 1);
        expect(f.at(1)[0]).toBeCloseTo(0);
        expect(f.at(1)[1]).toBeCloseTo(ROOT_Y - HEIGHT);
        expect(f.calm()).toBe(true);
    });

    it('bends the way the air goes, more the higher up, and stays on the wick', () => {
        for (const way of [1, -1]) {
            const f = still();
            run(f, 0.15, () => f.blow(way * 300, 0.3));
            const [low, tip] = [0.25, 1].map((h) => f.at(h)[0] * way);
            expect(f.at(0)).toEqual([0, ROOT_Y]);
            expect(tip).toBeGreaterThan(12);
            // A curve, not a tilt: well under its share of the lean lower down.
            expect(low!).toBeLessThan(tip! * 0.15);
            expect(f.calm()).toBe(false);
            expect(f.height()).toBeLessThan(1);
        }
    });

    it('lets go from the bottom up, and is calm again within 3 seconds', () => {
        const f = still();
        run(f, 0.2, () => f.blow(300, 0.3));
        let crossed: number[] = [];
        run(f, 0.6, () => {
            if (!crossed.length && f.at(0.4)[0] < 0) crossed = [f.at(0.4)[0], f.at(1)[0]];
        });
        expect(crossed[1]).toBeGreaterThan(0);
        run(f, 2.4);
        expect(f.calm()).toBe(true);
        expect(Math.abs(f.at(1)[0])).toBeLessThan(1);
    });

    it('wavers only a little when left alone', () => {
        for (const seed of [1, 2, 3, 4]) {
            const f = createFlame(seeded(seed));
            let most = 0;
            run(f, 60, () => (most = Math.max(most, Math.abs(f.at(1)[0]))));
            expect(most).toBeGreaterThan(1.5);
            expect(most).toBeLessThan(9);
            expect(f.calm()).toBe(true);
        }
    });

    it('stays on its canvas (candle.ts) however hard it is fanned, at any frame rate', () => {
        for (const fps of [20, 60, 120]) {
            const f = createFlame(seeded(7));
            let [side, top] = [0, 0];
            const pen = {
                moveTo: () => {},
                closePath: () => {},
                bezierCurveTo: (...p: number[]) => {
                    for (let i = 0; i < 6; i += 2) {
                        side = Math.max(side, Math.abs(p[i]!));
                        top = Math.min(top, p[i + 1]!);
                    }
                },
            };
            for (let i = 0; i < fps * 8; i++) {
                f.blow(Math.sin((i / fps) * 9) * 4000, 0.9);
                f.press(Math.sin((i / fps) * 5) * 0.5);
                f.step(1 / fps);
                f.trace(pen, 1.17);
            }
            expect(side).toBeGreaterThan(20);
            expect(side).toBeLessThan(64);
            expect(top).toBeGreaterThan(ROOT_Y - 96);
        }
    });
});
