/**
 * Waves coming in over an uneven seabed, for the ocean (particle-waves.ts).
 * Nothing here is a timeline: each stretch of each crest goes by how high it
 * is for the depth under it, as in the models coasts are planned with. It
 * grows as the water shoals. Too high for the depth, it breaks, more readily
 * beside a stretch that is breaking already; and it goes on until it is down to
 * what the depth can carry, losing height the faster the more it is over. What
 * it loses is foam, which stays on the water and fades.
 */

/** The crests followed at once: the swell's, then the bursts' waves. */
export const SWELLS = 3;
export const CRESTS = SWELLS + 2;
/** The stretches of a crest, and how far to either side they go. */
export const STRETCHES = 64;
export const HALF_WIDE = 19;
/** The highest a crest can stand over the swell. */
export const TALLEST = 2;

/** The water's depth at SLOPE_FROM and nearer, and how much deeper it gets a
 *  unit farther out. */
const DEPTH = 1.75;
const SLOPE_FROM = 8;
const SLOPE = 0.08;
/** The depth a wave starts to grow at, and how much it does as the depth halves
 *  (a power of it): more than a real one, which shows at this distance. */
const FEELS = 1.94;
const SHOALING = 1.9;
/** Higher than this share of the depth, a wave breaks; breaking already, or
 *  beside one that is, sooner; and it is stable again at STABLE of it. */
const TOO_HIGH = 0.8;
const ONGOING = 0.4;
const BESIDE = 0.2;
const STABLE = 0.38;
/** How quickly a stretch goes over and comes to rest, s; how quickly breaking
 *  reaches along the crest, units² a second; and the share of the height it is
 *  over by that is lost in a second. */
const GOES_S = 0.45;
const RESTS_S = 1.1;
const REACHES = 1.1;
const LOSES = 0.62;
/** Farther out than this the swell doesn't feel the seabed, and is left as it
 *  is. A burst's wave is followed all the way: its height is its own. */
const FEELS_FROM = 26;
/** The foam: how quickly breaking water is covered and how long it lasts, s. */
const COVERS_S = 0.4;
const LASTS_S = 3.8;
/** What a crest's rise is smoothed over, s. */
const RISE_S = 0.06;

export interface Shallow {
    x: number;
    z: number;
    /** How far it reaches across and out, and how much of the depth it takes. */
    wide: number;
    long: number;
    rise: number;
}

export interface Crest {
    /** Which wave it is: a new one starts afresh. */
    id: number;
    /** Where it is, and how high the sea without this makes it there. */
    z(x: number): number;
    swell(x: number, z: number): number;
    /** The height it has of its own there, for a burst's wave. */
    own(x: number): number;
}

/** Where on the water the foam's grid is: even steps in x/z, `half` to either
 *  side, and in the logarithm of z from `near` to `far`. */
export interface FoamGrid {
    cols: number;
    rows: number;
    half: number;
    near: number;
    far: number;
}

export interface Surf {
    /** STRETCHES by CRESTS, RGBA bytes. The first two are one number, a whole
     *  and its fraction, -1 to 1: above 0 how high the crest stands over the
     *  swell (of TALLEST), below 0 how much of the swell there is gone. Then how
     *  high it is for the depth, and how much it is breaking. */
    readonly crests: Uint8Array;
    /** The foam on the water, a byte a cell, and whether there is any. */
    readonly foam: Uint8Array;
    readonly foamy: boolean;
    /** Of each crest: whether the seabed has changed it at all, whether its foam
     *  is still there, and where the middle of that is. */
    readonly states: readonly { changed: boolean; foams: boolean; x: number }[];
    /** `tide` is added to the depth. */
    step(dt: number, crests: readonly (Crest | null)[], tide: number): void;
    /** How high a crest stands over the swell at x, how quickly that is growing,
     *  units/s, and how much it is breaking. */
    height(crest: number, x: number): number;
    rising(crest: number, x: number): number;
    breaking(crest: number, x: number): number;
}

/** A longer step than this is taken in parts, s: breaking would spread unevenly. */
const STEP_MOST = 1 / 30;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const xOf = (i: number): number => ((i + 0.5) / STRETCHES) * 2 * HALF_WIDE - HALF_WIDE;

export function depthAt(shallows: readonly Shallow[], x: number, z: number): number {
    let d = DEPTH + Math.max(0, z - SLOPE_FROM) * SLOPE;
    for (const s of shallows) d -= s.rise * Math.exp(-(((x - s.x) / s.wide) ** 2) - ((z - s.z) / s.long) ** 2);
    return Math.max(0.35, d);
}

export function createSurf(shallows: readonly Shallow[], grid: FoamGrid): Surf {
    const n = STRETCHES * CRESTS;
    /** The share of its height a stretch has kept, how much it is breaking, and
     *  how high it stands over the swell. */
    const kept = new Float32Array(n).fill(1);
    const breaks = new Float32Array(n);
    const over = new Float32Array(n);
    const rises = new Float32Array(n);
    const was = new Float32Array(STRETCHES);
    const ids: number[] = Array(CRESTS).fill(NaN);
    const crestBytes = new Uint8Array(n * 4);
    const foam = new Float32Array(grid.cols * grid.rows);
    const foamBytes = new Uint8Array(foam.length);
    const states = Array.from({ length: CRESTS }, () => ({ changed: false, foams: false, x: 0, foam: 0 }));
    const deep = Math.log(grid.far / grid.near);
    let foamy = false;

    function write(k: number, net: number, steep: number, breaks: number): void {
        const whole = (clamp(net, -1, 1) * 0.5 + 0.5) * 255;
        crestBytes[k * 4] = Math.floor(whole);
        crestBytes[k * 4 + 1] = Math.round((whole % 1) * 255);
        crestBytes[k * 4 + 2] = Math.round(steep * 255);
        crestBytes[k * 4 + 3] = Math.round(breaks * 255);
    }

    function follow(c: number, crest: Crest, dt: number, tide: number): void {
        const at = c * STRETCHES;
        const fresh = ids[c] !== crest.id;
        if (fresh) {
            ids[c] = crest.id;
            rises.fill(0, at, at + STRETCHES);
            kept.fill(1, at, at + STRETCHES);
            breaks.fill(0, at, at + STRETCHES);
        }
        const b = states[c]!;
        b.changed = false;
        if (c < SWELLS && Math.min(crest.z(-HALF_WIDE), crest.z(HALF_WIDE)) > FEELS_FROM) return;
        was.set(breaks.subarray(at, at + STRETCHES));
        const step = (2 * HALF_WIDE) / STRETCHES;
        let sum = 0;
        let middle = 0;
        let first = STRETCHES;
        let end = 0;
        for (let i = 0; i < STRETCHES; i++) {
            const k = at + i;
            const x = xOf(i);
            const z = crest.z(x);
            const swell = Math.max(0.02, crest.swell(x, z));
            const depth = depthAt(shallows, x, z) + tide;
            const grown = (swell + crest.own(x)) * Math.max(1, FEELS / depth) ** SHOALING;
            const most = depth * TOO_HIGH;
            const high = grown * kept[k]!;
            const left = was[Math.max(0, i - 1)]!;
            const right = was[Math.min(STRETCHES - 1, i + 1)]!;
            const is = was[i]!;
            const goes = z > 0 && high > most * (1 - ONGOING * is - BESIDE * Math.max(left, right) * (1 - is));
            let next = is + (goes ? (1 - is) * (dt / GOES_S) : -is * (dt / RESTS_S));
            next += ((left + right - 2 * is) * REACHES * dt) / step ** 2;
            breaks[k] = clamp(next, 0, 1);
            const excess = Math.max(0, 1 - (STABLE * most) / high);
            kept[k] = kept[k]! * (1 - is * excess * LOSES * dt);
            const now = grown * kept[k]!;
            const stood = over[k]!;
            over[k] = clamp(now - swell, 0, TALLEST);
            if (!fresh) rises[k]! += ((over[k]! - stood) / dt - rises[k]!) * (1 - Math.exp(-dt / RISE_S));
            if (Math.abs(now - swell) > 0.004 || breaks[k]! > 0.004) b.changed = true;
            write(k, now > swell ? over[k]! / TALLEST : now / swell - 1, clamp(now / most, 0, 1) ** 2, breaks[k]!);
            if (breaks[k]! > 0.02) {
                first = Math.min(first, i);
                end = i;
            }
            const white = breaks[k]! * excess;
            sum += white;
            middle += white * x;
        }
        b.foam = sum > 0.15 ? 1.5 * LASTS_S : b.foam - dt;
        b.foams = b.foam > 0;
        if (sum > 0.15) b.x = middle / sum;
        if (sum > 0.05) cover(at, crest, first, end, dt);
    }

    /** Foam where a crest is breaking: on it, and down its front as far as what
     *  has fallen has got. */
    function cover(at: number, crest: Crest, first: number, end: number, dt: number): void {
        foamy = true;
        const ends = [xOf(first), xOf((first + end) / 2), xOf(end)].map((x) => crest.z(x));
        const row = (z: number): number => (Math.log(Math.max(z, grid.near) / grid.near) / deep) * grid.rows;
        const to = Math.min(grid.rows - 1, Math.ceil(row(Math.max(...ends) + 1)));
        for (let r = Math.max(1, Math.floor(row(Math.min(...ends) - 4))); r < to; r++) {
            const z = grid.near * Math.exp(((r + 0.5) / grid.rows) * deep);
            for (let c = 1; c < grid.cols - 1; c++) {
                const x = (((c + 0.5) / grid.cols) * 2 - 1) * grid.half * z;
                const f = ((x + HALF_WIDE) / (2 * HALF_WIDE)) * STRETCHES - 0.5;
                if (f < first - 1 || f > end + 1) continue;
                const i = Math.floor(f);
                if (i < 0 || i >= STRETCHES - 1) continue;
                const mix = f - i;
                const b = breaks[at + i]! * (1 - mix) + breaks[at + i + 1]! * mix;
                if (b < 0.02) continue;
                const off = z - crest.z(x);
                const fallen = 1 - (kept[at + i]! * (1 - mix) + kept[at + i + 1]! * mix);
                const reach = 0.35 + 0.5 * b + 2.2 * fallen;
                if (off > 0.5 || off < -reach) continue;
                const here = b * Math.min(1, (0.5 - off) * 2.5) * Math.min(1, (off + reach) * 2.5);
                const k = r * grid.cols + c;
                foam[k] = foam[k]! + Math.max(0, here - foam[k]!) * Math.min(1, dt / COVERS_S);
            }
        }
    }

    const stretch = (crest: number, x: number): number =>
        crest * STRETCHES + clamp(Math.floor(((x + HALF_WIDE) / (2 * HALF_WIDE)) * STRETCHES), 0, STRETCHES - 1);

    return {
        crests: crestBytes,
        foam: foamBytes,
        states,
        get foamy() {
            return foamy;
        },
        step(dt, crests, tide) {
            if (foamy) {
                const fade = Math.exp(-dt / LASTS_S);
                let most = 0;
                for (let i = 0; i < foam.length; i++) {
                    foam[i] = foam[i]! * fade;
                    if (foam[i]! > most) most = foam[i]!;
                }
                foamy = most > 0.01;
            }
            crests.forEach((crest, c) => {
                if (crest) {
                    const parts = Math.ceil(dt / STEP_MOST);
                    for (let i = 0; i < parts; i++) follow(c, crest, dt / parts, tide);
                } else if (!Number.isNaN(ids[c])) {
                    ids[c] = NaN;
                    Object.assign(states[c]!, { changed: false, foams: false, foam: 0 });
                    over.fill(0, c * STRETCHES, (c + 1) * STRETCHES);
                }
            });
            for (let i = 0; i < foam.length; i++) foamBytes[i] = foam[i]! * 255;
        },
        height: (crest, x) => over[stretch(crest, x)]!,
        rising: (crest, x) => rises[stretch(crest, x)]!,
        breaking: (crest, x) => breaks[stretch(crest, x)]!,
    };
}
