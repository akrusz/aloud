/**
 * The embers' count by screen width (embers.ts) and the stir (ember-stir.ts):
 * a moving pointer pushes and curls embers by its speed, a deliberate shake
 * throws them, and every stir settles back to rest so the frame loop stops.
 * Shake is untested on hardware; this pins its maths.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { emberCount } from '../ui/src/embers.js';
import {
    SHAKE_HOLD_MS,
    STIR_FULL_SPEED,
    STIR_MAX_OFFSET,
    STIR_MAX_SPEED,
    STIR_MIN_SPEED,
    STIR_RADIUS,
    createGravityFilter,
    createShakeGate,
    deviceToScreen,
    emberCenter,
    newBody,
    shakeBody,
    stepBody,
    stirBody,
    stirStrength,
    wakeWeight,
    type StirBody,
} from '../ui/src/ember-stir.js';

const DT = 1 / 60;

function still(): StirBody {
    return { ...newBody(() => 0.5), weight: 1, turn: 0 };
}

/** Sweep a pointer in a straight line along y = `y` at `speed` px/s past an
 *  ember resting at (0, 0), then let it settle. Returns the furthest it got
 *  and how many frames it took to come to rest. */
function sweepPast(speed: number, y = 0): { peak: number; frames: number; body: StirBody } {
    const b = still();
    let peak = 0;
    let frames = 0;
    let px = -2 * STIR_RADIUS;
    while (px < 2 * STIR_RADIUS) {
        const nx = px + speed * DT;
        const pushed = stirBody(b, b.x, b.y, { ax: px, ay: y, bx: nx, by: y, vx: speed, vy: 0, dt: DT });
        stepBody(b, DT, pushed);
        peak = Math.max(peak, Math.hypot(b.x, b.y));
        px = nx;
        frames++;
    }
    while (stepBody(b, DT)) {
        peak = Math.max(peak, Math.hypot(b.x, b.y));
        frames++;
        if (frames > 100_000) break;
    }
    return { peak, frames, body: b };
}

describe('emberCount', () => {
    it('keeps today\'s counts at the reference width', () => {
        expect([0, 1, 2, 3, 4, 5].map((l) => emberCount(l, 1100))).toEqual([0, 3, 6, 12, 24, 48]);
    });

    it('scales with width between the clamps', () => {
        const at = (w: number) => [0, 1, 2, 3, 4, 5].map((l) => emberCount(l, w));
        expect(at(390)).toEqual([0, 2, 3, 6, 12, 24]);
        expect(at(800)).toEqual([0, 2, 4, 9, 17, 35]);
        expect(at(1280)).toEqual([0, 3, 7, 14, 28, 56]);
        expect(at(1920)).toEqual([0, 5, 10, 19, 38, 77]);
        // Past the top clamp nothing grows, and a phone keeps at least one.
        expect(at(5000)).toEqual(at(1920));
        expect(emberCount(1, 200)).toBeGreaterThanOrEqual(1);
    });

    it('never falls as the width grows', () => {
        for (let level = 0; level <= 5; level++) {
            let prev = 0;
            for (let w = 200; w <= 3000; w += 10) {
                const n = emberCount(level, w);
                expect(n).toBeGreaterThanOrEqual(prev);
                prev = n;
            }
        }
    });

    it('takes another reference width', () => {
        expect(emberCount(4, 1600, 1600)).toBe(24);
        expect(emberCount(4, 800, 1600)).toBe(12);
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
        expect(slow.peak).toBeLessThan(3);
        expect(medium.peak).toBeGreaterThan(slow.peak * 5);
        expect(quick.peak).toBeGreaterThan(medium.peak * 2);
        expect(quick.peak).toBeGreaterThan(60);
        expect(quick.peak).toBeLessThanOrEqual(STIR_MAX_OFFSET);
    });

    it('moves a gently stirred ember a little rather than not at all', () => {
        // Each frame's push alone is under the rest threshold here.
        expect(sweepPast(500).peak).toBeGreaterThan(3);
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

describe('settling', () => {
    it('eases home without overshoot and comes exactly to rest', () => {
        const b = still();
        b.vx = 800;
        let frames = 0;
        let minX = 0;
        while (stepBody(b, DT)) {
            minX = Math.min(minX, b.x);
            frames++;
            expect(frames).toBeLessThan(60 * 15);
        }
        expect(minX).toBeGreaterThan(-0.5);
        expect(b).toMatchObject({ x: 0, y: 0, vx: 0, vy: 0, spin: 0 });
    });

    it('a quick sweep is over within ten seconds', () => {
        const { frames, body } = sweepPast(3000, STIR_RADIUS / 3);
        expect(frames).toBeLessThan(60 * 10);
        expect(body).toMatchObject({ x: 0, y: 0, vx: 0, vy: 0, spin: 0 });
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

    it('takes a long frame without flinging', () => {
        const b = still();
        b.x = 100;
        stepBody(b, 0.05);
        expect(b.x).toBeLessThan(100);
        expect(b.x).toBeGreaterThan(0);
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

describe('shake', () => {
    /** Feed a signal sampled at 60 Hz; returns the times (ms) the gate was open. */
    function run(signal: (t: number) => [number, number, number], ms: number): number[] {
        const gate = createShakeGate();
        const open: number[] = [];
        for (let t = 0; t <= ms; t += 1000 / 60) {
            const [x, y, z] = signal(t);
            if (gate.feed(t, x, y, z)) open.push(t);
        }
        return open;
    }

    it('opens on a deliberate shake and closes after it', () => {
        // 3 Hz, 20 m/s² side to side, for one second.
        const open = run((t) => [t < 1000 ? 20 * Math.sin((2 * Math.PI * 3 * t) / 1000) : 0, 0, 0], 3000);
        expect(open.length).toBeGreaterThan(0);
        expect(open[0]!).toBeLessThan(700);
        expect(open[open.length - 1]!).toBeLessThanOrEqual(1000 + SHAKE_HOLD_MS);
    });

    it('stays shut while walking', () => {
        // Steps at 1.8 Hz with a heel strike, a sway, and noise.
        let seed = 7;
        const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
        const open = run((t) => {
            const p = (2 * Math.PI * 1.8 * t) / 1000;
            return [1.5 * Math.sin(p / 2) + noise(), 4 * Math.sin(p) + 3 * Math.max(0, Math.sin(p)) ** 8 + noise(), noise()];
        }, 30_000);
        expect(open).toEqual([]);
    });

    it('stays shut when the phone is set down, bounce and all', () => {
        const open = run((t) => {
            if (t >= 500 && t < 550) return [0, 0, -25];
            if (t >= 550 && t < 590) return [0, 0, 16];
            return [0, 0, 0];
        }, 2000);
        expect(open).toEqual([]);
    });

    it('pushes each ember by its own weight and angle', () => {
        const b = still();
        shakeBody(b, 100, 0);
        expect(b.vx).toBeCloseTo(100, 9);
        const turned = { ...still(), weight: 0.5, turn: Math.PI / 2 };
        shakeBody(turned, 100, 0);
        expect(turned.vx).toBeCloseTo(0, 9);
        expect(turned.vy).toBeCloseTo(50, 9);
        while (stepBody(b, DT));
        expect(b).toMatchObject({ x: 0, y: 0, vx: 0, vy: 0 });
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

    it('takes gravity off a device that only reports it included', () => {
        const filter = createGravityFilter();
        let out: [number, number, number] = [0, 0, 0];
        for (let i = 0; i < 60; i++) out = filter(0.3, 9.81, 0.2);
        expect(Math.hypot(...out)).toBeLessThan(0.01);
        out = filter(15.3, 9.81, 0.2);
        expect(out[0]).toBeGreaterThan(10);
    });
});

describe('the frame loop', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    async function plant() {
        vi.resetModules();
        const handlers: Record<string, (e: unknown) => void> = {};
        const frames: ((t: number) => void)[] = [];
        vi.stubGlobal('window', {
            innerWidth: 1000,
            innerHeight: 800,
            addEventListener: (type: string, fn: (e: unknown) => void) => (handlers[type] = fn),
            removeEventListener: (type: string) => delete handlers[type],
            matchMedia: () => ({ matches: false }),
        });
        vi.stubGlobal('requestAnimationFrame', (cb: (t: number) => void) => frames.push(cb));
        const stir = await import('../ui/src/ember-stir.js');
        // One ember halfway up, its centre at (500, 408): left 0.498 of 1000
        // plus half its 4px size, and 50vh of 800 above its start at 808.
        const el = { style: { translate: '' } };
        const anim = { effect: { getComputedTiming: () => ({ progress: 0.5 }) } };
        const container = { isConnected: true, children: [el] };
        stir.trackEmber(el as unknown as HTMLElement, anim as unknown as Animation, {
            left: 0.498,
            size: 4,
            path: [
                [0, 0, 0, 0],
                [1, 0, 0, -100],
            ],
        });
        stir.startStirring(container as unknown as HTMLElement);
        let now = 0;
        const move = (x: number, y: number, dtMs = 16) => {
            now += dtMs;
            handlers['pointermove']!({ pointerType: 'mouse', clientX: x, clientY: y, timeStamp: now });
        };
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
        return { stir, handlers, frames, el, container, move, runFrames };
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

    it('stirs on a quick sweep, then stops the loop once the ember is home', async () => {
        const w = await plant();
        let displaced = false;
        for (let x = 300; x <= 700; x += 30) {
            w.move(x, 400);
            w.runFrames(1, () => (displaced ||= w.el.style.translate !== ''));
        }
        expect(displaced).toBe(true);
        const n = w.runFrames(60 * 15, () => (displaced ||= w.el.style.translate !== ''));
        expect(n).toBeLessThan(60 * 12);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).toBe('');
    });

    it('stops listening without leaving a moving ember stuck', async () => {
        const w = await plant();
        for (let x = 300; x <= 700; x += 30) {
            w.move(x, 400);
            w.runFrames(1);
        }
        w.stir.stopStirring();
        expect(w.handlers['pointermove']).toBeUndefined();
        w.runFrames(60 * 15);
        expect(w.frames.length).toBe(0);
        expect(w.el.style.translate).toBe('');
    });
});
