/**
 * How shaken a phone is, 0 to 1, for water that is roughed up by it (the
 * ocean, particle-waves.ts). Only quick changes count: a phone tilted slowly,
 * or held in a hand that is never quite still, shakes nothing. Like the embers'
 * stirring it asks no permission, so Android gets it and iOS nothing yet.
 */

/** What counts as how the phone is held is what it has felt over this, s. */
const HELD_S = 0.3;
/** A pull this far off that is still a hand holding it, m/s². */
const STILL = 0.9;
/** How much of what is left to a full shaking each m/s² past that adds in a
 *  second, and how soon it calms, s. */
const GAIN = 0.3;
const CALMS_S = 2.6;
/** Longer than this between two readings and the phone may be held anew, s. */
const GAP_S = 0.5;

export interface Shake {
    /** A reading of the phone's pull, m/s², `dt` s after the last. */
    feed(dt: number, x: number, y: number, z: number): void;
    /** Let `dt` s pass; how shaken it is now. */
    step(dt: number): number;
}

export function createShake(): Shake {
    let held: [number, number, number] | null = null;
    let level = 0;
    return {
        feed(dt, x, y, z) {
            if (!held || dt > GAP_S) {
                held = [x, y, z];
                return;
            }
            const off = Math.hypot(x - held[0], y - held[1], z - held[2]);
            const a = 1 - Math.exp(-dt / HELD_S);
            held = [held[0] + (x - held[0]) * a, held[1] + (y - held[1]) * a, held[2] + (z - held[2]) * a];
            level += (1 - level) * (1 - Math.exp(-Math.max(0, off - STILL) * GAIN * dt));
        },
        step(dt) {
            level *= Math.exp(-dt / CALMS_S);
            if (level < 0.002) level = 0;
            return level;
        },
    };
}

/** Follow the phone's shaking until stop(); on a desktop it stays 0. */
export function watchShake(): { step(dt: number): number; stop(): void } {
    const shake = createShake();
    let last = 0;
    const onMotion = (e: DeviceMotionEvent): void => {
        const r = e.accelerationIncludingGravity;
        if (!r || r.x === null || r.y === null || r.z === null) return;
        shake.feed(last ? (e.timeStamp - last) / 1000 : Infinity, r.x, r.y, r.z);
        last = e.timeStamp;
    };
    const felt =
        typeof DeviceMotionEvent !== 'undefined' &&
        window.matchMedia('(pointer: coarse)').matches &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (felt) window.addEventListener('devicemotion', onMotion, { passive: true });
    return { step: shake.step, stop: () => window.removeEventListener('devicemotion', onMotion) };
}
