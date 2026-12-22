/**
 * The candle flame's body (candle.ts draws it). It is a stream of hot gas
 * rising off the wick, and the air it rises through carries it sideways, so it
 * bends from the root up instead of tipping over as one piece: a draft curves
 * it, the bottom straightens first and the tip trails after, and the air
 * swings back a little past where it was. It keeps its length as it bends, is
 * pressed shorter by a draft, and stretches up again behind it.
 *
 * All in px, x to the right and y down, the wick at x 0.
 */

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Where the flame is rooted, and how tall it stands in still air. */
export const ROOT_Y = 16;
export const HEIGHT = 84;

/** Pieces of the stream, root to tip. */
const N = 10;
/** How long the gas takes from the root to the tip, s: longer is a lazier
 *  flame, that trails more. */
const RISE_S = 0.2;
/** Longest step of the simulation, s: past about 0.015 the stream is unstable. */
const STEP_S = 1 / 120;

/** The fastest air that reaches it, px/s; anything harder is eased to it. */
const AIR_MAX = 290;
/** The air swinging back after a push: its pace, 1/s, and how soon it is spent
 *  (1 would not swing back at all). */
const AIR_PACE = 5.2;
const AIR_DAMP = 0.7;
/** Eddies a push leaves in the air: their strength, px/s, and how long they
 *  last, s. */
const EDDY = 190;
const EDDY_FADE_S = 1;
/** The room's own air, px/s: a slow sway and a finer waver that climbs. */
const SWAY = 30;
const WAVER = 24;

/** The flame's height on its spring: 1/s, and its damping. Under 1 it
 *  overshoots, which is the stretch after a draft. */
const STRETCH_PACE = 11;
const STRETCH_DAMP = 0.42;
/** How much shorter the hardest air presses it. */
const PRESS = 0.26;

type Pt = [number, number];
type Curve = [Pt, Pt, Pt, Pt];

/** One side of the outline in still air, tip to root. */
const SIDE: [Curve, Curve] = [
    [[0, -68], [2, -54], [10, -32], [10.5, -12]],
    [[10.5, -12], [11, 4], [6, 16], [0, 16]],
];

/** Points along that side, root to tip, as [half width, height as a share of
 *  the whole]. */
const PROFILE: Pt[] = (() => {
    const at = ([a, b, c, d]: Curve, t: number, i: 0 | 1): number =>
        (1 - t) ** 3 * a[i] + 3 * (1 - t) ** 2 * t * b[i] + 3 * (1 - t) * t * t * c[i] + t ** 3 * d[i];
    const pts: Pt[] = [];
    for (const [curve, steps] of [[SIDE[1], 5], [SIDE[0], 8]] as const) {
        for (let i = pts.length ? 1 : 0; i <= steps; i++) {
            const t = 1 - i / steps;
            pts.push([at(curve, t, 0), (ROOT_Y - at(curve, t, 1)) / HEIGHT]);
        }
    }
    return pts;
})();

/** What an outline is traced on: a canvas, or a stand-in in the tests. */
export type Pen = Pick<CanvasRenderingContext2D, 'moveTo' | 'bezierCurveTo' | 'closePath'>;

/** A smooth curve on from `pts[0]`, `before` and `after` being where it comes
 *  from and goes on to. */
function through(pen: Pen, pts: Pt[], before: Pt, after: Pt): void {
    for (let i = 0; i < pts.length - 1; i++) {
        const [a, b, c, e] = [pts[i - 1] ?? before, pts[i]!, pts[i + 1]!, pts[i + 2] ?? after];
        pen.bezierCurveTo(
            b[0] + (c[0] - a[0]) / 6,
            b[1] + (c[1] - a[1]) / 6,
            c[0] - (e[0] - b[0]) / 6,
            c[1] - (e[1] - b[1]) / 6,
            c[0],
            c[1]
        );
    }
}

/** Smooth noise from a table of random values, about -1 to 1, one bump a unit. */
export function noise1d(random: () => number = Math.random): (t: number) => number {
    const g = Array.from({ length: 256 }, () => random() * 2 - 1);
    return (t) => {
        const i = Math.floor(t);
        const f = t - i;
        const u = f * f * (3 - 2 * f);
        return g[i & 255]! * (1 - u) + g[(i + 1) & 255]! * u;
    };
}

export interface Flame {
    /** Air carried along at `speed` px/s, taking `grip` (0 to 1) of what is
     *  round the flame with it. */
    blow(speed: number, grip: number): void;
    /** Press it down (or, below 0, draw it up), as a share of its height. */
    press(by: number): void;
    step(dt: number): void;
    /** The stream from the root (0) to the tip (1). */
    at(h: number): Pt;
    /** How tall it stands, 1 in still air, and how hard the air blows, 0 to 1. */
    height(): number;
    blown(): number;
    /** Whether only the room's own air is moving it. */
    calm(): boolean;
    /** Trace its outline, `grow` times as wide as it is. */
    trace(pen: Pen, grow: number): void;
    /** What fits something made for still air to it as it stands: how far it
     *  leans, x per y down, and how tall it is. */
    lean(): { slant: number; tall: number };
}

export function createFlame(random: () => number = Math.random): Flame {
    const n = noise1d(random);
    /** How far each piece has been carried off the wick's line. */
    const x = new Array<number>(N + 1).fill(0);
    let spine: Pt[] = [];
    let t = random() * 200;
    let air = 0;
    let carried = 0;
    let eddies = 0;
    let tall = 1;
    let tallV = 0;
    let felt = 0;

    function advance(dt: number): void {
        t += dt;
        air += (-2 * AIR_DAMP * AIR_PACE * air - AIR_PACE ** 2 * carried) * dt;
        carried += air * dt;
        eddies *= Math.exp(-dt / EDDY_FADE_S);
        // Quiet stretches and livelier ones, some seconds each.
        const lively = 0.35 + 0.65 * clamp(0.5 + n(t * 0.16 + 130), 0, 1);
        const wind = AIR_MAX * Math.tanh(air / AIR_MAX);
        felt = Math.abs(wind) / AIR_MAX;
        // From the tip down, so each piece takes over from where the one
        // under it was.
        for (let i = N; i > 0; i--) {
            const h = i / N;
            const open = Math.min(1, h / 0.4);
            const u =
                wind +
                eddies * EDDY * n(t * 5.2 - h * 1.6 + 60) +
                lively * (SWAY * n(t * 1.1 + 20) + WAVER * n(t * 3.4 - h * 1.8 + 90));
            // It speeds up as it rises.
            const pace = (N / RISE_S) * (0.6 + 0.8 * h);
            x[i] = x[i]! + ((x[i - 1]! - x[i]!) * pace + u * open * open) * dt;
        }
        const want =
            1 + lively * (0.035 * n(t * 1.3 + 40) + 0.03 * n(t * 3.1 + 10)) + 0.14 * eddies * n(t * 6 + 170) - PRESS * felt;
        tallV += (STRETCH_PACE ** 2 * (want - tall) - 2 * STRETCH_DAMP * STRETCH_PACE * tallV) * dt;
        tall = clamp(tall + tallV * dt, 0.55, 1.12);
    }

    function lay(): void {
        const piece = (HEIGHT * tall) / N;
        spine = [[0, ROOT_Y]];
        for (let i = 1; i <= N; i++) {
            const [px, py] = spine[i - 1]!;
            const dx = clamp(x[i]! - x[i - 1]!, -0.9 * piece, 0.9 * piece);
            spine.push([px + dx, py - Math.sqrt(piece * piece - dx * dx)]);
        }
    }
    lay();

    /** Halfway along the pieces on either side of `h`, so the line has no
     *  corners; past either end it goes straight on. */
    function at(h: number): Pt {
        if (h <= 0) return [0, ROOT_Y - h * HEIGHT * tall];
        const f = Math.min(h, 1) * N;
        const i = Math.min(N - 1, Math.floor(f));
        const u = f - i;
        const p = (k: number): Pt => spine[clamp(k, 0, N)]!;
        const cubic = (j: 0 | 1): number => {
            const [a, b, c, d] = [p(i - 1)[j], p(i)[j], p(i + 1)[j], p(i + 2)[j]];
            return b + 0.5 * u * (c - a + u * (2 * a - 5 * b + 4 * c - d + u * (3 * (b - c) + d - a)));
        };
        const over = Math.max(0, h - 1) * N;
        const [tx, ty] = p(N);
        const [ux, uy] = p(N - 1);
        return [cubic(0) + (tx - ux) * over, cubic(1) + (ty - uy) * over];
    }

    function trace(pen: Pen, grow: number): void {
        const right: Pt[] = [];
        const left: Pt[] = [];
        const slim = grow * (1 - 0.45 * (tall - 1) - 0.12 * felt);
        for (const [w, h] of PROFILE) {
            const [cx, cy] = at(h);
            const [ax, ay] = at(h - 0.04);
            const [bx, by] = at(h + 0.04);
            const len = Math.hypot(bx - ax, by - ay) || 1;
            // A swelling that climbs with the gas.
            const swell = 1 + clamp(h, 0, 1) * (0.07 + 0.16 * eddies) * n(t * 4.2 - h * 2.4 + 210);
            const half = w * slim * swell;
            right.push([cx - ((by - ay) / len) * half, cy + ((bx - ax) / len) * half]);
            left.push([cx + ((by - ay) / len) * half, cy - ((bx - ax) / len) * half]);
        }
        const tip = right[right.length - 1]!;
        const root = right[0]!;
        pen.moveTo(root[0], root[1]);
        through(pen, right, left[1]!, tip);
        through(pen, left.reverse(), tip, right[1]!);
        pen.closePath();
    }

    return {
        blow(speed, grip) {
            const k = clamp(grip, 0, 1);
            air += (speed - air) * k;
            eddies = Math.min(1, eddies + (k * Math.abs(speed)) / AIR_MAX);
        },
        press(by) {
            tallV -= by * STRETCH_PACE;
        },
        step(dt) {
            const steps = Math.max(1, Math.ceil(dt / STEP_S));
            for (let i = 0; i < steps; i++) advance(dt / steps);
            lay();
        },
        at,
        height: () => tall,
        blown: () => felt,
        calm: () => felt < 0.04 && eddies < 0.08,
        trace,
        lean() {
            const [mx, my] = at(0.7);
            return { slant: mx / (my - ROOT_Y), tall: (ROOT_Y - my) / (0.7 * HEIGHT) };
        },
    };
}
