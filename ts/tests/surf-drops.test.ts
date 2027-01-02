/** ui/src/surf-drops.ts: which waves throw drops, and how those fly. */
import { describe, expect, it } from 'vitest';
import type { Drops, Lip } from '../ui/src/surf-drops.js';
import { DROPS_MOST, createDrops } from '../ui/src/surf-drops.js';

const DT = 1 / 60;
const lip = (over: Partial<Lip> = {}): Lip => ({ y: 2, z: 12, vz: -5, high: 2, breaks: 1, ...over });
/** What a 14-unit lip has in the air after some seconds. */
function thrown(seconds: number, l: Lip, dt = DT): Drops {
    const d = createDrops();
    for (let t = 0; t < seconds; t += dt) d.shed(dt, -7, 7, () => l);
    return d;
}

describe('drops off a wave', () => {
    it('come only off a tall one, and only where it is breaking', () => {
        expect(thrown(20, lip({ high: 0.96 })).count).toBe(0);
        expect(thrown(20, lip({ breaks: 0 })).count).toBe(0);
        expect(thrown(2, lip()).count).toBeGreaterThan(10);
    });

    it('are as many at any frame rate, and never more than there is room for', () => {
        const mean = (dt: number): number => Array.from({ length: 40 }, () => thrown(1, lip(), dt).count).reduce((a, b) => a + b) / 40;
        expect(mean(1 / 20) / mean(1 / 90)).toBeGreaterThan(0.75);
        expect(mean(1 / 20) / mean(1 / 90)).toBeLessThan(1.33);
        expect(thrown(60, lip()).count).toBe(DROPS_MOST);
    });

    it('rise off the lip, come on with the wave, and fall back into the sea', () => {
        const d = thrown(1, lip());
        const start = d.count;
        let top = 0;
        d.step(0.3);
        for (let i = 0; i < d.count; i++) {
            top = Math.max(top, d.at[i * 4 + 1]!);
            expect(d.at[i * 4 + 2]!).toBeLessThan(12);
        }
        expect(d.count).toBe(start);
        expect(top).toBeGreaterThan(2.1);
        for (let t = 0; t < 5; t += DT) d.step(DT);
        expect(d.count).toBe(0);
    });
});
