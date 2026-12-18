import { describe, expect, it } from 'vitest';
import { createSlosh } from '../ui/src/ember-stir.js';
import { createDrift, DRIFT_GAIN, DRIFT_MAX } from '../ui/src/orb-drift.js';

const HZ = 60;
const G = 9.81;

/** Hold a phone upright for a second, then do `pull(t)` (m/s² across the
 *  screen, t in s from then) for `seconds`. The furthest the orb showed from
 *  its place, and when it was last away from it. */
function floated(pull: (t: number) => number, seconds: number): { far: number; homeAt: number | null } {
    const slosh = createSlosh();
    const drift = createDrift();
    let far = 0;
    let homeAt: number | null = 0;
    const dt = 1 / HZ;
    for (let i = 0; i < (1 + seconds) * HZ; i++) {
        const t = i / HZ - 1;
        const [px] = slosh.feed(dt, t < 0 ? 0 : pull(t), 0);
        if (px !== 0) drift.push(-px * DRIFT_GAIN * dt, 0);
        const at = drift.step(dt);
        if (at) {
            far = Math.max(far, Math.hypot(at[0], at[1]));
            homeAt = null;
        } else if (homeAt === null) homeAt = t;
    }
    return { far, homeAt };
}

const tilt = (degrees: number) => () => G * Math.sin((degrees * Math.PI) / 180);

describe('the gazed orb floating with the phone', () => {
    it('goes a few px with a tilt, and further with a steeper one', () => {
        const ten = floated(tilt(10), 8).far;
        const twenty = floated(tilt(20), 8).far;
        expect(ten).toBeGreaterThan(2);
        expect(ten).toBeLessThan(7);
        expect(twenty).toBeGreaterThan(ten);
    });

    it('comes home while the tilt is still held', () => {
        const { homeAt } = floated(tilt(15), 8);
        expect(homeAt).not.toBeNull();
        expect(homeAt!).toBeLessThan(5);
    });

    it('never shows further than its limit, however hard the phone is shaken', () => {
        const { far, homeAt } = floated((t) => (t < 3 ? 25 * Math.sin(t * 20) : 0), 10);
        expect(far).toBeLessThanOrEqual(DRIFT_MAX);
        expect(far).toBeGreaterThan(DRIFT_MAX / 2);
        expect(homeAt).not.toBeNull();
    });

    it('stays put in a still hand', () => {
        expect(floated((t) => 0.25 * Math.sin(t * 60), 8).far).toBe(0);
    });
});
