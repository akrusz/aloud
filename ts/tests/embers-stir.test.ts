/**
 * The embers' count by screen width and by a timer's last stretch (embers.ts)
 * and the stir (ember-stir.ts):
 * a moving pointer pushes and curls embers by its speed, a phone moves them as
 * if they floated in a cup of water, every stir coasts to a stop so the frame
 * loop ends, and a pushed ember keeps its offset until the faint end of its
 * flight, and a pointer reaching a bubble pops it. The phone's side pins the
 * maths and the sign as Android reports it.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { candleBurn, emberCount, emberEbbShare, exitDistance, petalCourse } from '../ui/src/embers.js';
import {
    STIR_DRAG,
    STIR_FULL_SPEED,
    STIR_MAX_OFFSET,
    STIR_MAX_SPEED,
    STIR_MIN_SPEED,
    STIR_RADIUS,
    createSlosh,
    deviceToScreen,
    emberCenter,
    msToQuiet,
    newBody,
    reaches,
    resetBody,
    sloshBody,
    stepBody,
    stirBody,
    stirStrength,
    wakeWeight,
    type Slosh,
    type StirBody,
} from '../ui/src/ember-stir.js';

const DT = 1 / 60;

function still(): StirBody {
    return { ...newBody(() => 0.5), weight: 1, turn: 0 };
}

/** Sweep a pointer in a straight line along y = `y` at `speed` px/s past an
 *  ember at (0, 0), then let it coast to a stop. Returns how far from its path
 *  it stopped and how many frames that took. */
function sweepPast(speed: number, y = 0, b = still()): { rest: number; frames: number; body: StirBody } {
    let frames = 0;
    let px = -2 * STIR_RADIUS;
    while (px < 2 * STIR_RADIUS) {
        const nx = px + speed * DT;
        const pushed = stirBody(b, b.x, b.y, { ax: px, ay: y, bx: nx, by: y, vx: speed, vy: 0, dt: DT });
        stepBody(b, DT, pushed);
        px = nx;
        frames++;
    }
    while (stepBody(b, DT)) {
        frames++;
        if (frames > 100_000) break;
    }
    return { rest: Math.hypot(b.x, b.y), frames, body: b };
}

describe('emberCount', () => {
    it('triples each level from three at the reference width', () => {
        expect([0, 1, 2, 3, 4].map((l) => emberCount(l, 1100))).toEqual([0, 3, 9, 27, 81]);
    });

    it('scales with width between the clamps', () => {
        const at = (w: number) => [0, 1, 2, 3, 4].map((l) => emberCount(l, w));
        expect(at(390)).toEqual([0, 2, 5, 14, 41]);
        expect(at(800)).toEqual([0, 2, 7, 20, 59]);
        expect(at(1280)).toEqual([0, 3, 10, 31, 94]);
        expect(at(1920)).toEqual([0, 5, 14, 43, 130]);
        // Past the top clamp nothing grows, and a phone keeps at least one.
        expect(at(5000)).toEqual(at(1920));
        expect(emberCount(1, 200)).toBeGreaterThanOrEqual(1);
    });

    it('never falls as the width grows', () => {
        for (let level = 0; level <= 4; level++) {
            let prev = 0;
            for (let w = 200; w <= 3000; w += 10) {
                const n = emberCount(level, w);
                expect(n).toBeGreaterThanOrEqual(prev);
                prev = n;
            }
        }
    });

    it('takes another reference width', () => {
        expect(emberCount(3, 1600, 1600)).toBe(27);
        expect(emberCount(3, 800, 1600)).toBe(14);
    });

    it("steps by a kind's own gentler step", () => {
        expect([0, 1, 2, 3, 4].map((l) => emberCount(l, 1100, 1100, 2.3))).toEqual([0, 3, 7, 16, 37]);
    });
});

describe('the ebb before a timer ends', () => {
    it('leaves the embers alone with no timer, or early in one', () => {
        expect(emberEbbShare(null, 0)).toBe(1);
        expect(emberEbbShare(1200, 1200)).toBe(1);
        expect(emberEbbShare(120, 1200)).toBe(1);
    });

    it('thins them over the last two minutes, the last one out a few seconds before the end', () => {
        expect(emberEbbShare(62.5, 1200)).toBeCloseTo(0.5, 5);
        expect(emberEbbShare(5, 1200)).toBe(0);
        expect(emberEbbShare(0, 1200)).toBe(0);
        expect(emberEbbShare(-300, 1200)).toBe(0);
    });

    it('takes a quarter of a short countdown at most', () => {
        expect(emberEbbShare(16, 60)).toBe(1);
        expect(emberEbbShare(10, 60)).toBeCloseTo(0.5, 5);
        expect(emberEbbShare(5, 60)).toBe(0);
    });

    it('comes back when the countdown is extended', () => {
        expect(emberEbbShare(3, 1200)).toBe(0);
        expect(emberEbbShare(303, 1500)).toBe(1);
    });
});

describe('a star ember\'s way off the screen', () => {
    it('runs to the nearest edge its direction meets', () => {
        expect(exitDistance(500, 400, 0, 1000, 800)).toBeCloseTo(500, 5);
        expect(exitDistance(500, 400, Math.PI / 2, 1000, 800)).toBeCloseTo(400, 5);
        expect(exitDistance(500, 400, Math.PI, 1000, 800)).toBeCloseTo(500, 5);
        expect(exitDistance(100, 400, Math.PI, 1000, 800)).toBeCloseTo(100, 5);
        // Towards a corner, the top and bottom edges come first on a wide screen.
        expect(exitDistance(500, 400, Math.PI / 4, 1000, 800)).toBeCloseTo(400 * Math.SQRT2, 5);
    });

    it('is nothing from an orb dragged off the screen', () => {
        expect(exitDistance(-50, 400, Math.PI, 1000, 800)).toBe(0);
    });
});

describe("a petal's way across the screen", () => {
    const W = 390;
    const H = 844;
    const fall = Math.PI / 6;

    it('comes in off screen, over the side the breeze is from or the top, and ends off screen', () => {
        for (const way of [1, -1] as const) {
            for (let at = 0; at < 1; at += 0.05) {
                const { x, y, reach } = petalCourse(at, way, fall, W, H);
                const upwind = way === 1 ? x < 0 : x > W;
                expect(upwind || y < 0).toBe(true);
                const endX = x + way * Math.cos(fall) * reach;
                const endY = y + Math.sin(fall) * reach;
                expect(endX > W || endX < 0 || endY > H).toBe(true);
            }
        }
    });

    it('uses both the side and the top', () => {
        expect(petalCourse(0.2, 1, fall, W, H).x).toBeLessThan(0);
        expect(petalCourse(0.95, 1, fall, W, H).y).toBeLessThan(0);
    });
});

describe('stir strength', () => {
    it('is nothing at a slow pass and full at a quick sweep', () => {
        expect(stirStrength(0)).toBe(0);
        expect(stirStrength(STIR_MIN_SPEED)).toBe(0);
        expect(stirStrength(STIR_FULL_SPEED)).toBe(1);
        expect(stirStrength(STIR_FULL_SPEED * 4)).toBe(1);
        const mid = (STIR_MIN_SPEED + STIR_FULL_SPEED) / 2;
        expect(stirStrength(mid)).toBeCloseTo(0.25, 5);
    });

    it('falls off smoothly to nothing at the radius', () => {
        expect(wakeWeight(0)).toBe(1);
        expect(wakeWeight(STIR_RADIUS)).toBe(0);
        expect(wakeWeight(STIR_RADIUS * 2)).toBe(0);
        expect(wakeWeight(STIR_RADIUS / 2)).toBeGreaterThan(wakeWeight(STIR_RADIUS * 0.75));
    });
});

describe('stirring', () => {
    it('a slow pass barely moves an ember and a quick sweep sends it well off', () => {
        const slow = sweepPast(250);
        const medium = sweepPast(800);
        const quick = sweepPast(1500);
        expect(slow.rest).toBeLessThan(3);
        expect(medium.rest).toBeGreaterThan(slow.rest * 5);
        expect(quick.rest).toBeGreaterThan(medium.rest * 2);
        expect(quick.rest).toBeGreaterThan(60);
        expect(quick.rest).toBeLessThanOrEqual(STIR_MAX_OFFSET);
    });

    it('moves a gently stirred ember a little rather than not at all', () => {
        // Each frame's push alone is under the rest threshold here.
        expect(sweepPast(500).rest).toBeGreaterThan(3);
    });

    it('does nothing for a still pointer or an ember out of reach', () => {
        const b = still();
        expect(stirBody(b, 0, 0, { ax: 5, ay: 5, bx: 5, by: 5, vx: 0, vy: 0, dt: DT })).toBe(false);
        expect(
            stirBody(b, 0, 0, { ax: -50, ay: STIR_RADIUS + 1, bx: 50, by: STIR_RADIUS + 1, vx: 3000, vy: 0, dt: DT })
        ).toBe(false);
        expect(b).toEqual(still());
    });

    it('carries an ember the way the pointer goes', () => {
        const b = still();
        stirBody(b, 0, 0, { ax: -20, ay: 0, bx: 20, by: 0, vx: 2000, vy: 0, dt: DT });
        expect(b.vx).toBeGreaterThan(0);
        expect(Math.abs(b.vy)).toBeLessThan(1e-9);
    });

    it('curls embers on either side of the path away from it, in opposite senses', () => {
        // Screen y points down: y < 0 is above a rightward sweep.
        const a = still();
        const c = still();
        const s = { ax: -20, ay: 0, bx: 20, by: 0, vx: 2000, vy: 0, dt: DT };
        stirBody(a, 0, -30, s);
        stirBody(c, 0, 30, s);
        expect(a.spin).toBeLessThan(0);
        expect(c.spin).toBeGreaterThan(0);
        let minY = 0;
        let maxY = 0;
        for (let i = 0; i < 30; i++) {
            stepBody(a, DT);
            stepBody(c, DT);
            minY = Math.min(minY, a.y);
            maxY = Math.max(maxY, c.y);
        }
        expect(minY).toBeLessThan(-5);
        expect(maxY).toBeGreaterThan(5);
    });
});

describe('coasting', () => {
    it('coasts to a stop and stays where it was pushed', () => {
        const b = still();
        b.vx = 800;
        let frames = 0;
        while (stepBody(b, DT)) {
            frames++;
            expect(frames).toBeLessThan(60 * 3);
        }
        expect(b.x).toBeGreaterThan((800 / STIR_DRAG) * 0.9);
        expect(b.x).toBeLessThan((800 / STIR_DRAG) * 1.1);
        expect(b).toMatchObject({ vx: 0, vy: 0, spin: 0 });
        const x = b.x;
        expect(stepBody(b, DT)).toBe(false);
        expect(b.x).toBe(x);
    });

    it('a quick sweep is over within two seconds and leaves the ember off its path', () => {
        const { frames, rest, body } = sweepPast(3000, STIR_RADIUS / 3);
        expect(frames).toBeLessThan(60 * 2);
        expect(rest).toBeGreaterThan(30);
        expect(body).toMatchObject({ vx: 0, vy: 0, spin: 0 });
    });

    it('never piles up past the cap, however many stirs', () => {
        const b = still();
        for (let i = 0; i < 20; i++) {
            sweepPast(2500, 0, b);
            expect(Math.hypot(b.x, b.y)).toBeLessThanOrEqual(STIR_MAX_OFFSET + 1e-9);
        }
        expect(Math.hypot(b.x, b.y)).toBeGreaterThan(STIR_MAX_OFFSET * 0.9);
    });

    it('goes back on its own path for a new flight', () => {
        const b = sweepPast(1500).body;
        resetBody(b);
        expect(b).toMatchObject({ x: 0, y: 0, vx: 0, vy: 0, spin: 0 });
    });

    it('keeps a hard fling within its limits', () => {
        const b = still();
        b.vx = 50_000;
        b.spin = 40;
        for (let i = 0; i < 120; i++) {
            stepBody(b, DT);
            expect(Math.hypot(b.x, b.y)).toBeLessThanOrEqual(STIR_MAX_OFFSET + 1e-9);
            expect(Math.hypot(b.vx, b.vy)).toBeLessThanOrEqual(STIR_MAX_SPEED + 1e-9);
        }
    });

    it('slows without turning round, even over a long frame', () => {
        const b = still();
        b.vx = 500;
        stepBody(b, 0.05);
        expect(b.vx).toBeLessThan(500);
        expect(b.vx).toBeGreaterThan(0);
    });
});

describe('the quiet stretch of a flight', () => {
    const quiet = [0.002, 0.97] as const;

    it('is now at the faint start and end of a flight, and between flights', () => {
        expect(msToQuiet(0.001, 20_000, quiet)).toBe(0);
        expect(msToQuiet(0.98, 20_000, quiet)).toBe(0);
        expect(msToQuiet(null, 20_000, quiet)).toBe(0);
    });

    it('is the time to the faint end of this flight while the ember shows', () => {
        expect(msToQuiet(0.5, 20_000, quiet)).toBeCloseTo(0.47 * 20_000, 6);
        expect(msToQuiet(0.01, 10_000, quiet)).toBeCloseTo(0.96 * 10_000, 6);
    });
});

describe('ember positions', () => {
    const shape = {
        left: 0.5,
        size: 4,
        path: [
            [0, 0, 0, 0],
            [0.06, 2, 0, -5],
            [1, 30, 0, -95],
        ] as const,
    };

    it('follows the keyframes of the rise', () => {
        expect(emberCenter(shape, 0, 1000, 800)).toEqual([502, 808]);
        expect(emberCenter(shape, 0.06, 1000, 800)).toEqual([504, 808 - 40]);
        expect(emberCenter(shape, 1, 1000, 800)).toEqual([532, 808 - 760]);
        const [x, y] = emberCenter(shape, 0.53, 1000, 800);
        expect(x).toBeCloseTo(502 + 2 + 14, 6);
        expect(y).toBeCloseTo(808 - 400, 6);
    });

    it('reads px keyframes (the burst)', () => {
        const burst = { left: 0.1, size: 6, path: [[0, 0, 0, 0], [0.3, 15, -90, 0], [1, 50, -300, 0]] as const };
        expect(emberCenter(burst, 0.3, 1000, 800)).toEqual([100 + 3 + 15, 807 - 90]);
    });
});

describe('a pointer reaching a bubble', () => {
    it('reaches one it passes over, at any speed', () => {
        expect(reaches(0, 0, 10, -20, 0, 20, 0)).toBe(true);
        expect(reaches(0, 0, 10, -20, 9.9, 20, 9.9)).toBe(true);
    });

    it('does not reach one it passes beside, or stops short of', () => {
        expect(reaches(0, 0, 10, -20, 11, 20, 11)).toBe(false);
        expect(reaches(0, 0, 10, -40, 0, -11, 0)).toBe(false);
    });

    it('reaches one tapped inside its edge', () => {
        expect(reaches(0, 0, 10, 6, 6, 6, 6)).toBe(true);
        expect(reaches(0, 0, 10, 8, 8, 8, 8)).toBe(false);
    });
});

describe('the phone\'s motion', () => {
    const G = 9.81;
    /** What a phone held upright in portrait reads, tilted `deg` degrees with
     *  its right edge down. */
    const upright = (deg = 0): [number, number] => {
        const a = (deg * Math.PI) / 180;
        return [-G * Math.sin(a), G * Math.cos(a)];
    };

    /** Feed a reading at `hz` for `seconds`; returns what each sample gave. */
    function feed(
        slosh: Slosh,
        seconds: number,
        reading: [number, number] | ((t: number) => [number, number]),
        hz = 60
    ): [number, number][] {
        const out: [number, number][] = [];
        for (let i = 0; i < Math.round(seconds * hz); i++) {
            const [x, y] = typeof reading === 'function' ? reading(i / hz) : reading;
            out.push(slosh.feed(1 / hz, x, y));
        }
        return out;
    }

    const allZero = (out: [number, number][]) => out.every(([x, y]) => x === 0 && y === 0);

    /** The total of the samples taken at `hz`, m/s. */
    const total = (out: [number, number][], hz = 60) =>
        Math.hypot(...out.reduce(([sx, sy], [x, y]) => [sx + x / hz, sy + y / hz], [0, 0]));

    /** A phone settled upright, then tilted `deg` with its right edge down over
     *  `over` s, and held there. */
    function tilted(deg: number, over = 0, hz = 60): [number, number][] {
        const s = createSlosh();
        feed(s, 2, upright(), hz);
        return feed(
            s,
            6,
            (t) => {
                const u = over > 0 ? Math.min(1, t / over) : 1;
                return upright(deg * u * u * (3 - 2 * u));
            },
            hz
        );
    }

    /** A phone in the hand of someone sitting still: tremor at 9 Hz on both
     *  axes, a breathing sway of 2 degrees every 4 s, a drift of 3 degrees
     *  every 20 s, and sensor noise. `scale` scales the tremor and the sway. */
    function restingHand(scale: number, phase: number): (t: number) => [number, number] {
        let seed = 11;
        const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.1;
        return (t) => {
            const tremor = scale * 0.35 * Math.sin(2 * Math.PI * 9 * t);
            const [swayX] = upright(scale * 2 * Math.sin(2 * Math.PI * 0.25 * t + phase));
            const drift = G * Math.sin((((3 * t) / 20) * Math.PI) / 180);
            return [swayX + tremor + noise(), G + drift + tremor + noise()];
        };
    }

    it('does nothing for a phone held still, however it is held', () => {
        expect(allZero(feed(createSlosh(), 5, upright(25)))).toBe(true);
        expect(allZero(feed(createSlosh(), 5, [0.05, -0.02]))).toBe(true);
    });

    it('does nothing at all for a phone in a still hand, with half again to spare', () => {
        for (const phase of [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]) {
            expect(allZero(feed(createSlosh(), 60, restingHand(1, phase)))).toBe(true);
            expect(allZero(feed(createSlosh(), 60, restingHand(1.5, phase)))).toBe(true);
        }
    });

    it('moves them on a small deliberate tilt, and more on a bigger one', () => {
        const ten = total(tilted(10, 0.4));
        const twenty = total(tilted(20, 0.4));
        expect(ten).toBeGreaterThan(0.15);
        expect(twenty).toBeGreaterThan(ten * 3);
    });

    it('pushes on a tilt, then lets go once it is held', () => {
        const out = tilted(20);
        expect(out.slice(0, 18).some(([x]) => x < -1)).toBe(true);
        expect(allZero(out.slice(3 * 60))).toBe(true);
    });

    it('feels the same at 30 Hz as at 60 Hz', () => {
        const at60 = total(tilted(20, 0.4, 60), 60);
        const at30 = total(tilted(20, 0.4, 30), 30);
        expect(at60).toBeGreaterThan(1);
        expect(Math.abs(at30 / at60 - 1)).toBeLessThan(0.05);
    });

    it('pushes each ember by its own weight and angle', () => {
        const b = still();
        sloshBody(b, 100, 0);
        expect(b.vx).toBeCloseTo(100, 9);
        const turned = { ...still(), weight: 0.5, turn: Math.PI / 2 };
        sloshBody(turned, 100, 0);
        expect(turned.vx).toBeCloseTo(0, 9);
        expect(turned.vy).toBeCloseTo(50, 9);
        while (stepBody(b, DT));
        expect(b).toMatchObject({ vx: 0, vy: 0 });
        expect(b.x).toBeGreaterThan(0);
    });

    it('maps the device frame onto the screen at each orientation', () => {
        const near = ([x, y]: [number, number]) => [Math.round(x * 1e9) / 1e9 + 0, Math.round(y * 1e9) / 1e9 + 0];
        // Portrait: the device's top is the screen's top (CSS y up is negative).
        expect(near(deviceToScreen(1, 0, 0))).toEqual([1, 0]);
        expect(near(deviceToScreen(0, 1, 0))).toEqual([0, -1]);
        // Turned a quarter anticlockwise (angle 90): its top points left.
        expect(near(deviceToScreen(0, 1, 90))).toEqual([-1, 0]);
        expect(near(deviceToScreen(1, 0, 90))).toEqual([0, -1]);
        expect(near(deviceToScreen(0, 1, 270))).toEqual([1, 0]);
    });
});

describe('the frame loop', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    /** `phone`: a coarse pointer and motion events, held in portrait. */
    async function plant(phone = false) {
        vi.resetModules();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const handlers: Record<string, (e: unknown) => void> = {};
        const frames: ((t: number) => void)[] = [];
        vi.stubGlobal('window', {
            innerWidth: 1000,
            innerHeight: 800,
            addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
            removeEventListener: (type: string) => delete handlers[type],
            matchMedia: () => ({ matches: phone }),
        });
        if (phone) {
            vi.stubGlobal('DeviceMotionEvent', class {});
            vi.stubGlobal('screen', { orientation: { angle: 0 } });
        }
        vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => frames.push(cb));
        const stir = await import('../ui/src/ember-stir.js');
        // One ember halfway up a 20s flight, its centre at (500, 408): left
        // 0.498 of 1000 plus half its 4px size, and 50vh of 800 above its start
        // at 808. The test moves `timing.progress` to stand for time passing.
        const el = { style: { translate: '' }, isConnected: true };
        const timing: { progress: number | null; duration: number } = { progress: 0.5, duration: 20_000 };
        const anim = { effect: { getComputedTiming: () => ({ ...timing }) } };
        const container = { isConnected: true, children: [el] };
        stir.trackEmber(el as unknown as HTMLElement, anim as unknown as Animation, {
            left: 0.498,
            size: 4,
            path: [
                [0, 0, 0, 0],
                [1, 0, 0, -100],
            ],
            quiet: [0.002, 0.97],
        });
        stir.startStirring(container as unknown as HTMLElement);
        let now = 0;
        const move = (x: number, y: number, dtMs = 16) => {
            now += dtMs;
            handlers['pointermove']!({ pointerType: 'mouse', clientX: x, clientY: y, timeStamp: now });
        };
        /** One motion reading, as accelerationIncludingGravity or, without
         *  gravity, as acceleration alone. */
        const motion = (x: number, y: number, withGravity = true) => {
            now += 1000 / 60;
            const r = { x, y, z: 0 };
            handlers['devicemotion']!({
                accelerationIncludingGravity: withGravity ? r : null,
                acceleration: withGravity ? null : r,
                timeStamp: now,
            });
        };
        /** The ember's offset from its path, px. */
        const offset = () => el.style.translate.split(' ').map((v) => parseFloat(v));
        /** Run frames until the loop stops; returns how many ran. */
        const runFrames = (limit = 2000, onFrame?: () => void) => {
            let n = 0;
            while (frames.length && n < limit) {
                now += 1000 / 60;
                frames.shift()!(now);
                onFrame?.();
                n++;
            }
            return n;
        };
        /** A quick sweep through the ember, a frame per move. */
        const sweep = () => {
            for (let x = 300; x <= 700; x += 30) {
                move(x, 400);
                runFrames(1);
            }
        };
        return { stir, handlers, frames, el, timing, container, move, motion, offset, runFrames, sweep };
    }

    it('starts nothing for a still or slow pointer', async () => {
        const w = await plant();
        w.move(500, 300);
        w.move(500, 300);
        w.move(500, 300);
        expect(w.frames.length).toBe(0);
        // A jump after a pause is a new stroke, not a sweep; then 60 px/s.
        w.move(400, 400, 500);
        for (let i = 1; i < 20; i++) w.move(400 + i, 400);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).toBe('');
    });

    it('stirs on a quick sweep, stops the loop once the ember has coasted, and leaves it there', async () => {
        const w = await plant();
        w.sweep();
        expect(w.el.style.translate).not.toBe('');
        const n = w.runFrames(60 * 15);
        expect(n).toBeLessThan(60 * 3);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).not.toBe('');
    });

    it('takes the offset off at the faint end of the flight, on a timer and no frame loop', async () => {
        const w = await plant();
        w.sweep();
        w.runFrames(60 * 15);
        const offset = w.el.style.translate;
        expect(vi.getTimerCount()).toBe(1);
        // Most of the way to the end: still showing, still pushed aside.
        w.timing.progress = 0.9;
        vi.advanceTimersByTime(8000);
        expect(w.el.style.translate).toBe(offset);
        // The faint end, where the timer was set for.
        w.timing.progress = 0.975;
        vi.advanceTimersByTime(1500);
        expect(w.el.style.translate).toBe('');
        expect(vi.getTimerCount()).toBe(0);
        expect(w.frames.length).toBe(0);
    });

    it('waits out a whole flight rather than snap an ember that shows, if the timer is late', async () => {
        const w = await plant();
        w.sweep();
        w.runFrames(60 * 15);
        // The timer comes when the next flight is already well under way.
        w.timing.progress = 0.3;
        vi.advanceTimersByTime(9400);
        expect(w.el.style.translate).not.toBe('');
        expect(vi.getTimerCount()).toBe(1);
        w.timing.progress = 0.99;
        vi.advanceTimersByTime(14_000);
        expect(w.el.style.translate).toBe('');
    });

    it('lets a push at the faint end of a flight go at once', async () => {
        const w = await plant();
        w.timing.progress = 0.985;
        w.sweep();
        w.runFrames(60 * 15);
        expect(w.el.style.translate).toBe('');
        expect(w.frames.length).toBe(0);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('stops listening without leaving a moving ember stuck', async () => {
        const w = await plant();
        w.sweep();
        w.stir.stopStirring();
        expect(w.handlers['pointermove']).toBeUndefined();
        w.runFrames(60 * 15);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).not.toBe('');
        expect(vi.getTimerCount()).toBe(1);
    });

    it('sleeps while a phone is held still, and sends embers to the low side when it tilts', async () => {
        const w = await plant(true);
        for (let i = 0; i < 60; i++) w.motion(0, 9.81);
        expect(w.frames.length).toBe(0);
        // Upright in portrait, its right edge going down 20 degrees.
        const a = Math.PI / 9;
        for (let i = 0; i < 120; i++) {
            w.motion(-9.81 * Math.sin(a), 9.81 * Math.cos(a));
            w.runFrames(1);
        }
        w.runFrames(60 * 15);
        expect(w.frames.length).toBe(0);
        expect(w.offset()[0]).toBeGreaterThan(20);
    });

    it.each([true, false])('leaves embers behind a phone pushed to the right (with gravity: %s)', async (withGravity) => {
        const w = await plant(true);
        const rest = withGravity ? 9.81 : 0;
        for (let i = 0; i < 30; i++) w.motion(0, rest, withGravity);
        for (let i = 0; i < 6; i++) {
            w.motion(4, rest, withGravity);
            w.runFrames(1);
        }
        for (let i = 0; i < 60; i++) {
            w.motion(0, rest, withGravity);
            w.runFrames(1);
        }
        w.runFrames(60 * 15);
        expect(w.offset()[0]).toBeLessThan(-5);
    });

    it('takes the pose afresh after stopping, rather than push on the change', async () => {
        const w = await plant(true);
        for (let i = 0; i < 30; i++) w.motion(0, 9.81);
        w.stir.stopStirring();
        w.stir.startStirring(w.container as unknown as HTMLElement);
        for (let i = 0; i < 30; i++) w.motion(-3.4, 9.2);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).toBe('');
    });
});

describe('candleBurn', () => {
    it('is whole with no timer, burns down with one, and goes out at the end', () => {
        expect(candleBurn(null, 0, 0)).toEqual({ left: 1, lit: true });
        expect(candleBurn(1200, 1200, 0)).toEqual({ left: 1, lit: true });
        expect(candleBurn(300, 1200, 0)).toEqual({ left: 0.25, lit: true });
        expect(candleBurn(0, 1200, 0)).toEqual({ left: 0, lit: false });
    });

    it('is lit again once the session has gone on past the time', () => {
        expect(candleBurn(-60, 1200, 2).lit).toBe(false);
        expect(candleBurn(-60, 1200, 3)).toEqual({ left: 0, lit: true });
    });
});
