/**
 * Water stirred by a pointer, for the ocean (particle-waves.ts): a small
 * simulation of the surface, run only while there is something to see. A sweep
 * presses the water down and roughs it up, and ripples run out and cross; it
 * carries the water along with it, curling back on either side, and the water
 * stays where it was carried; and it lights the water, more the more a place
 * is stirred. Carried water does drift home, but slowly, as its light goes: a
 * quick return looked like gel.
 *
 * It is a grid over the sea as the viewer sees it, its cells the same size on
 * screen near and far. Lengths in it are cells; what it holds is in px.
 */

/** The size of a sweep's ripples and eddies, and of its light, px. */
const BRUSH_PX = 23;
const LIGHT_PX = 27;
/** How hard a sweep presses the water, px/s; the deepest it can, px, so going
 *  over one place again and again doesn't dig a pit that hides its light; and
 *  how fast the ripples run, px/s, and die down, 1/s. */
const PRESS = 200;
const DEEPEST = 20;
const RIPPLE_SPEED = 120;
/** How hard the water is pulled back level, as the pace it would bob at by
 *  itself, radians/s. It makes long ripples outrun short ones, as they do. */
const BOB = 5;
const RIPPLE_DRAG = 0.9;
/** How fast a sweep carries the water along, and round in eddies, px/s; how
 *  soon that stops, 1/s; and how soon the water has drifted home, 1/s. */
const CARRY = 26;
const EDDY = 34;
const CARRY_DRAG = 1.9;
const HOME = 0.3;
/** The light one pass leaves, how much a place can gather, and how soon it
 *  fades, 1/s. */
const LIGHT = 0.46;
export const LIGHT_MOST = 1.6;
const LIGHT_FADE = 0.62;

/** The most the texture holds of height and of distance carried, px. */
export const HEIGHT_MOST = 40;
export const CARRIED_MOST = 64;

const STEP_S = 1 / 60;
/** Below this share of the most of everything the water is taken to be still. */
const STILL = 0.008;
/** Ripples die out over this many cells at the grid's edge. */
const SHORE = 6;

export interface WaterStir {
    /** The grid as RGBA bytes: height, light, and how far it is carried right
     *  and away. The signed ones are 0 at 128. */
    readonly pixels: Uint8Array;
    /** The rows the last step() wrote: the first, and the one after the last. */
    readonly changed: readonly [number, number];
    /** A sweep from a to b, in cells, of a strength 0 to 1. Its light is
     *  `deep` times as long away from the viewer as it is wide. */
    sweep(ax: number, ay: number, bx: number, by: number, strength: number, deep: number): void;
    /** Let `dt` seconds pass. False once the water is still again. */
    step(dt: number): boolean;
}

export function createWaterStir(cols: number, rows: number, cellPx: number, random: () => number = Math.random): WaterStir {
    const n = cols * rows;
    const high = new Float32Array(n);
    const rise = new Float32Array(n);
    const lit = new Float32Array(n);
    const goX = new Float32Array(n);
    const goY = new Float32Array(n);
    const farX = new Float32Array(n);
    const farY = new Float32Array(n);
    const pixels = new Uint8Array(n * 4);
    // The same bytes, rounding and keeping to 0..255 by itself.
    const bytes = new Uint8ClampedArray(pixels.buffer);
    let changed: readonly [number, number] = [0, rows];
    const still = (): void => {
        for (const a of [high, rise, lit, goX, goY, farX, farY]) a.fill(0);
        for (let i = 0; i < n * 4; i++) pixels[i] = i % 4 === 1 ? 0 : 128;
    };
    still();
    const shore = new Float32Array(n);
    for (let y = 0, i = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++, i++) {
            shore[i] = Math.min(1, 0.7 + (0.3 * Math.min(x, y, cols - 1 - x, rows - 1 - y)) / SHORE);
        }
    }

    /** The rows with anything in them, which grow as fast as ripples run. */
    let top = rows;
    let foot = -1;
    let owed = 0;
    const brush = BRUSH_PX / cellPx;
    const light = LIGHT_PX / cellPx;
    const pace = (RIPPLE_SPEED / cellPx) ** 2;
    const reach = (1.3 * RIPPLE_SPEED * STEP_S) / cellPx;

    /** Each cell within 3 of `sx` and `sy` of a point, with how far it is off
     *  and how much of the brush is on it. The outermost cells stay still. */
    function dab(cx: number, cy: number, sx: number, sy: number, on: (i: number, dx: number, dy: number, g: number) => void): void {
        const x0 = Math.max(1, Math.ceil(cx - 3 * sx));
        const x1 = Math.min(cols - 2, Math.floor(cx + 3 * sx));
        const y0 = Math.max(1, Math.ceil(cy - 3 * sy));
        const y1 = Math.min(rows - 2, Math.floor(cy + 3 * sy));
        if (y0 > y1) return;
        top = Math.min(top, y0);
        foot = Math.max(foot, y1);
        for (let y = y0; y <= y1; y++) {
            for (let x = x0; x <= x1; x++) {
                const dx = (x - cx) / sx;
                const dy = (y - cy) / sy;
                on(y * cols + x, dx, dy, Math.exp(-0.5 * (dx * dx + dy * dy)));
            }
        }
    }

    function tick(): void {
        top = Math.max(1, top - reach);
        foot = Math.min(rows - 2, foot + reach);
        const from = Math.floor(top) * cols;
        const to = (Math.ceil(foot) + 1) * cols;
        const drag = 1 - RIPPLE_DRAG * STEP_S;
        for (let i = from; i < to; i++) {
            const round = high[i - 1]! + high[i + 1]! + high[i - cols]! + high[i + cols]! - 4 * high[i]!;
            rise[i] = (rise[i]! + (pace * round - BOB * BOB * high[i]!) * STEP_S) * drag * shore[i]!;
        }
        const slow = 1 - CARRY_DRAG * STEP_S;
        const home = 1 - HOME * STEP_S;
        const fade = 1 - LIGHT_FADE * STEP_S;
        for (let i = from; i < to; i++) {
            high[i] = high[i]! * shore[i]! + rise[i]! * STEP_S;
            goX[i] = goX[i]! * slow;
            goY[i] = goY[i]! * slow;
            farX[i] = farX[i]! * home + goX[i]! * STEP_S;
            farY[i] = farY[i]! * home + goY[i]! * STEP_S;
            lit[i] = lit[i]! * fade;
        }
    }

    return {
        pixels,
        get changed() {
            return changed;
        },
        sweep(ax, ay, bx, by, strength, deep) {
            const long = Math.hypot(bx - ax, by - ay);
            if (!(long > 0)) return;
            const sx = (bx - ax) / long;
            const sy = (by - ay) / long;
            const dabs = Math.ceil(long / (brush * 0.6));
            const dose = (strength * long) / dabs / brush;
            for (let k = 0; k < dabs; k++) {
                const f = (k + random()) / dabs;
                const cx = ax + (bx - ax) * f;
                const cy = ay + (by - ay) * f;
                // No two places are roughed up alike.
                const press = dose * PRESS * (0.35 + 1.3 * random());
                const eddy = dose * EDDY * (random() * 2 - 1);
                const carry = dose * CARRY;
                const off = (random() - 0.5) * 1.3 * brush;
                dab(cx - sy * off, cy + sx * off, brush, brush, (i, dx, dy, g) => {
                    rise[i] = rise[i]! - press * (1 - 0.5 * (dx * dx + dy * dy)) * g * Math.max(0, 1 - Math.abs(high[i]!) / DEEPEST);
                    // The curl of a field, so the water goes round and never
                    // piles up.
                    const side = sx * dy - sy * dx;
                    goX[i] = goX[i]! + (carry * (sx - side * dy) - eddy * dy) * g;
                    goY[i] = goY[i]! + (carry * (sy + side * dx) + eddy * dx) * g;
                });
                const glow = ((strength * long) / dabs / light) * LIGHT;
                dab(cx, cy, light, light * deep, (i, _dx, _dy, g) => {
                    lit[i] = lit[i]! + glow * g * (1 - lit[i]! / LIGHT_MOST);
                });
            }
        },
        step(dt) {
            if (foot < 0) return false;
            owed = Math.min(owed + dt, 4 * STEP_S);
            while (owed >= STEP_S * 0.99) {
                tick();
                owed -= STEP_S;
            }
            const first = Math.floor(top);
            const end = Math.ceil(foot) + 1;
            changed = [first, end];
            let most = 0;
            for (let i = first * cols, o = i * 4; i < end * cols; i++, o += 4) {
                const h = high[i]! / HEIGHT_MOST;
                const l = lit[i]! / LIGHT_MOST;
                const x = farX[i]! / CARRIED_MOST;
                const y = farY[i]! / CARRIED_MOST;
                bytes[o] = 128 + h * 127;
                bytes[o + 1] = l * 255;
                bytes[o + 2] = 128 + x * 127;
                bytes[o + 3] = 128 + y * 127;
                const size = h * h + l * l + x * x + y * y;
                if (size > most) most = size;
            }
            if (most < STILL ** 2) {
                still();
                top = rows;
                foot = -1;
                owed = 0;
                changed = [0, rows];
                return false;
            }
            return true;
        },
    };
}
