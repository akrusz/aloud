/** ui/src/shake.ts: what shakes the water, and what doesn't. */
import { describe, expect, it } from 'vitest';
import { createShake } from '../ui/src/shake.js';

const HZ = 60;
/** The most shaken it gets, and how shaken it ends up, with a pull over time. */
function shaken(seconds: number, pull: (t: number) => [number, number, number]): { most: number; end: number } {
    const s = createShake();
    let most = 0;
    let end = 0;
    for (let i = 0; i < seconds * HZ; i++) {
        s.feed(1 / HZ, ...pull(i / HZ));
        end = s.step(1 / HZ);
        most = Math.max(most, end);
    }
    return { most, end };
}
/** Gravity on a phone turned `deg` from upright. */
const turned = (deg: number): [number, number, number] => {
    const a = (deg * Math.PI) / 180;
    return [9.8 * Math.sin(a), 9.8 * Math.cos(a), 0];
};

describe('shaking', () => {
    it('is nothing in a hand that holds it', () => {
        expect(shaken(10, (t) => [0.3 * Math.sin(t * 50), 9.8 + 0.3 * Math.sin(t * 31), 0.2 * Math.sin(t * 9)]).most).toBe(0);
    });

    it('is nothing as the phone is slowly turned on its side', () => {
        expect(shaken(6, (t) => turned(Math.min(90, t * 18))).most).toBeLessThan(0.02);
    });

    it('is little as the phone is quickly tipped', () => {
        const { most } = shaken(3, (t) => turned(Math.min(30, t * 75)));
        expect(most).toBeGreaterThan(0);
        expect(most).toBeLessThan(0.25);
    });

    it('is a lot when it is shaken, whichever way', () => {
        for (const way of [0, 1, 2]) {
            const pull = (t: number): [number, number, number] => {
                const at: [number, number, number] = [0, 6, 7.7];
                at[way]! += 12 * Math.sin(t * 2 * Math.PI * 4);
                return at;
            };
            expect(shaken(1.5, pull).most).toBeGreaterThan(0.7);
        }
    });

    it('calms down in some seconds', () => {
        const pull = (t: number): [number, number, number] => [t < 1.5 ? 12 * Math.sin(t * 25) : 0, 9.8, 0];
        expect(shaken(4, pull).end).toBeGreaterThan(0.15);
        expect(shaken(20, pull).end).toBe(0);
    });
});
