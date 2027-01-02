/**
 * Drops thrown off a really big wave as it goes over, for the ocean
 * (particle-waves.ts). Each leaves the lip with the wave's own speed and flies
 * an arc; a few go together, as one splash does. How high the wave stands and
 * how much it is breaking decide whether it throws any, so the swell's everyday
 * breakers (surf.ts), about half as high, don't.
 */

/** The most in the air at once. */
export const DROPS_MOST = 160;
/** A lip this high over the swell throws none, and this high as many as any. */
const HIGH: readonly [number, number] = [1, 1.5];
/** Splashes a second from each unit of such a lip, and the drops in one. */
const SPLASHES = 1.5;
const TOGETHER: readonly [number, number] = [2, 5];
/** How quickly they fall, units/s²: slowly, as what is big and far off does. */
const FALL = 3.4;
/** Nearer than this, or this far under the level sea, one is gone. */
const NEAREST = 1;
const UNDER = -1.5;

export interface Lip {
    y: number;
    z: number;
    /** How quickly the wave comes, along z: below 0 is toward the viewer. */
    vz: number;
    /** How high it stands over the swell, and how much it is breaking, 0 to 1. */
    high: number;
    breaks: number;
}

export interface Drops {
    /** Of each in the air: x, y, z and a number of its own, 0 to 1. */
    readonly at: Float32Array;
    readonly count: number;
    /** What the lip between two x throws in `dt` s. */
    shed(dt: number, from: number, to: number, lip: (x: number) => Lip): void;
    step(dt: number): void;
}

const rr = (a: number, b: number): number => a + Math.random() * (b - a);

export function createDrops(): Drops {
    const at = new Float32Array(DROPS_MOST * 4);
    const speed = new Float32Array(DROPS_MOST * 3);
    let count = 0;
    /** Splashes due, carried over so a short frame throws its share. */
    let due = 0;

    function splash(x: number, lip: Lip, force: number): void {
        const up = rr(1.2, 2.9) * (0.6 + 0.4 * force);
        const along = rr(-0.5, 0.5);
        // Some go on ahead of the wave, and some are blown back over it.
        const on = lip.vz * rr(0.86, 1.12);
        for (let n = Math.round(rr(...TOGETHER)); n > 0 && count < DROPS_MOST; n--) {
            at.set([x + rr(-0.15, 0.15), lip.y, lip.z + rr(-0.1, 0.1), Math.random()], count * 4);
            speed.set([along + rr(-0.3, 0.3), up * rr(0.65, 1.15), on + rr(-0.35, 0.35)], count * 3);
            count++;
        }
    }

    return {
        at,
        get count() {
            return count;
        },
        shed(dt, from, to, lip) {
            due += Math.max(0, to - from) * SPLASHES * dt;
            for (; due >= 1; due--) {
                const x = rr(from, to);
                const l = lip(x);
                const force = Math.min(1, Math.max(0, (l.high - HIGH[0]) / (HIGH[1] - HIGH[0]))) * Math.sqrt(l.breaks);
                if (Math.random() < force) splash(x, l, force);
            }
        },
        step(dt) {
            for (let i = 0; i < count; i++) {
                const p = i * 4;
                const v = i * 3;
                speed[v + 1]! -= FALL * dt;
                at[p]! += speed[v]! * dt;
                at[p + 1]! += speed[v + 1]! * dt;
                at[p + 2]! += speed[v + 2]! * dt;
                if (at[p + 1]! > UNDER && at[p + 2]! > NEAREST) continue;
                count--;
                at.copyWithin(p, count * 4, count * 4 + 4);
                speed.copyWithin(v, count * 3, count * 3 + 3);
                i--;
            }
        },
    };
}
