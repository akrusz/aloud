/** ui/src/surf-drops.ts: which waves throw drops, and how those fly. */
import { describe, expect, it } from 'vitest';
import type { Drops, Lip } from '../ui/src/surf-drops.js';
import { DROPS_MOST, createDrops } from '../ui/src/surf-drops.js';

const DT = 1 / 60;
const lip = (over: Partial<Lip> = {}): Lip => ({ y: 2, z: 12, vz: -5, high: 2, rising: 2, breaks: 0, ...over });
/** What a 14-unit lip has in the air after some seconds. */
function thrown(seconds: number, l: Lip, dt = DT): Drops {
    const d = createDrops();
    for (let t = 0; t < seconds; t += dt) d.shed(dt, -7, 7, () => l);
    return d;
}
/** How many that is, over forty goes. */
const mean = (seconds: number, l: Lip, dt = DT): number =>
    Array.from({ length: 40 }, () => thrown(seconds, l, dt).count).reduce((a, b) => a + b) / 40;

describe('drops off a wave', () => {
    it('come only off a tall one: most as it shoots up, some as it breaks', () => {
        expect(thrown(20, lip({ high: 0.96 })).count).toBe(0);
        expect(thrown(20, lip({ rising: 0 })).count).toBe(0);
        const up = mean(0.5, lip());
        const over = mean(0.5, lip({ rising: -1, breaks: 1 }));
        expect(up).toBeGreaterThan(10);
        expect(over).toBeGreaterThan(2);
        expect(over).toBeLessThan(up / 2);
    });

    it('leave a lip that shoots up faster than one that stands', () => {
        const top = (l: Lip): number => {
            const d = thrown(0.5, l);
            d.step(0.1);
            return Math.max(...Array.from({ length: d.count }, (_, i) => d.at[i * 4 + 1]!));
        };
        expect(top(lip({ rising: 2.5 }))).toBeGreaterThan(top(lip({ rising: 0, breaks: 1 })) + 0.05);
    });

    it('are as many at any frame rate, and never more than there is room for', () => {
        const ratio = mean(0.5, lip(), 1 / 20) / mean(0.5, lip(), 1 / 90);
        expect(ratio).toBeGreaterThan(0.75);
        expect(ratio).toBeLessThan(1.33);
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
