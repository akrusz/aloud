/**
 * Rain, on one canvas in the sky layer (embers.ts fitSky starts and stops it).
 * Far off it is many fine, short, faint streaks falling slowly; near, fewer
 * long, clear, fast ones; each fades toward its tail. It falls on the
 * session's slant and, on a phone, along the world's down (watchUp). The far
 * drops land on still water higher up the screen and the near ones low, and
 * some leave a flat ring there that widens and fades, bigger the nearer it is.
 * A fast pointer sweep is a gust that bends the rain near it for a moment and
 * lets it swing back; the burst is a downpour. A depth band's streaks are one
 * path for each stretch of their length, so a frame is a clear and a few
 * strokes however many are falling.
 */

import type { Stroke } from './ember-stir.js';
import { STIR_FULL_SPEED, watchStrokes } from './ember-stir.js';

/** Streaks falling at level 1 on a screen of REF_AREA, and what each level up
 *  multiplies them by. Other screens scale it by area, within AREA_MIN and
 *  AREA_MAX. */
const RAIN_BASE = 75;
const RAIN_STEP = 3;
const REF_AREA = 1100 * 760;
const AREA_MIN = 0.35;
const AREA_MAX = 2.4;
/** How quickly the count follows a change, s; new drops come in from above
 *  over STAGGER_S, and ones no longer wanted go as they land. */
const EASE_S = 0.5;
const STAGGER_S = 1.2;
/** Seconds to cross the screen, farthest and nearest. */
const CROSS_S: readonly [number, number] = [1.9, 0.62];
/** A streak's length per px/s of its speed, farthest and nearest. */
const BLUR_S: readonly [number, number] = [0.02, 0.05];
/** Where the water is, as shares down the screen: the farthest drops land at
 *  its top, the nearest at its bottom. */
const WATER: readonly [number, number] = [0.8, 0.985];
/** Past the screen's sides drops start from, px. */
const EDGE = 24;

interface Band {
    /** Depths up to this one. */
    upTo: number;
    width: number;
    /** The head's opacity. */
    alpha: number;
    color: string;
}

/** Depth bands, far to near: the farthest a little darker than the overcast,
 *  the rest white. */
const BANDS: readonly Band[] = [
    { upTo: 0.3, width: 0.7, alpha: 0.26, color: '#3b5f7d' },
    { upTo: 0.55, width: 0.85, alpha: 0.46, color: '#ffffff' },
    { upTo: 0.8, width: 1, alpha: 0.58, color: '#ffffff' },
    { upTo: 1, width: 1.35, alpha: 0.74, color: '#ffffff' },
];
/** A streak in equal stretches from its head back, each this share of the
 *  head's opacity. */
const TAIL: readonly number[] = [1, 0.7, 0.42, 0.18];

/** How many landing drops leave a ring: about RING_RATE over the square root
 *  of the count, so heavy rain does not cover the water in them, and fewer far
 *  off. Then how long one lasts, its widest half-width, how flat it is and how
 *  clear, farthest to nearest. */
const RING_RATE = 5;
const RING_CHANCE_MAX = 0.55;
const RING_LIFE_S: readonly [number, number] = [0.7, 1.15];
const RING_R: readonly [number, number] = [4, 15];
const RING_FLAT: readonly [number, number] = [0.2, 0.3];
const RING_ALPHA: readonly [number, number] = [0.28, 0.5];
const RING_COLOR = '#ffffff';

/** The gust a sweep makes: its grid's cell, px; how far from the pointer's
 *  path it reaches, px; how hard a full-speed sweep pushes; the most it bends
 *  the rain, rad; and the spring that brings it back (stiffness and damping,
 *  a little under critical, so it swings back without wobbling). */
const GUST_CELL = 40;
const GUST_REACH = 220;
const GUST_GAIN = 14;
const GUST_MAX = 0.5;
const GUST_SPRING = 7;
const GUST_DAMP = 4.6;
/** How quickly the rain follows a phone's tilt, s. */
const TILT_S = 0.35;

/** A downpour swells over this share of its time and eases back over the rest;
 *  at its height there are this many times more drops, longer, under a deeper
 *  overcast (POUR_SKY is .ember-overcast's colour in app-base.css). */
const POUR_SWELL = 0.25;
const POUR_EXTRA = 1;
const POUR_LONGER = 0.4;
const POUR_DARK = 0.12;
const POUR_SKY = '#3d6585';

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const lerp = (ab: readonly [number, number], t: number): number => ab[0] + (ab[1] - ab[0]) * t;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smooth = (t: number): number => t * t * (3 - 2 * t);

interface Drop {
    /** Its head, px. */
    x: number;
    y: number;
    /** 0 far to 1 near. */
    z: number;
    speed: number;
    len: number;
    /** Where it meets the water, px down, and whether it has. */
    land: number;
    hit: boolean;
    /** The way it is falling. */
    dx: number;
    dy: number;
}

interface Ring {
    x: number;
    y: number;
    r: number;
    flat: number;
    alpha: number;
    age: number;
    life: number;
}

export interface Rain {
    /** The level, and the share of it the timer leaves. */
    set(level: number, share: number): void;
    /** The burst: a downpour that swells and eases back over `ms`. */
    downpour(ms: number): void;
    stop(): void;
}

/** Start the rain in `host` (a full-screen layer), on `slant` (radians, + to
 *  the right). `up` is the screen's lean from the world's up, degrees. */
export function startRain(host: HTMLElement, slant: number, up: () => number): Rain {
    const canvas = document.createElement('canvas');
    canvas.className = 'ember-rain';
    host.appendChild(canvas);
    const ctx = canvas.getContext('2d')!;

    const layers: Drop[][] = BANDS.map(() => []);
    let rings: Ring[] = [];
    const ringBuckets: Ring[][] = Array.from({ length: 11 }, () => []);
    let count = 0;
    let level = 0;
    let share = 1;
    let eased = 0;
    let pours: { start: number; ms: number }[] = [];
    let pour = 0;
    let tilt = 0;
    let angle = slant;
    let w = 0;
    let h = 0;
    let dpr = 1;
    let gcols = 0;
    let grows = 0;
    let gust = new Float32Array(0);
    let gustV = new Float32Array(0);
    let gusty = false;
    let raf = 0;
    let last = 0;
    let on = true;

    function fit(): void {
        w = window.innerWidth;
        h = window.innerHeight;
        dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        gcols = Math.ceil(w / GUST_CELL) + 2;
        grows = Math.ceil(h / GUST_CELL) + 2;
        gust = new Float32Array(gcols * grows);
        gustV = new Float32Array(gcols * grows);
        gusty = false;
    }
    fit();

    function bandOf(z: number): number {
        let b = 0;
        while (b < BANDS.length - 1 && z > BANDS[b]!.upTo) b++;
        return b;
    }

    /** Send a drop in from above the screen, up to `aboveS` of its fall
     *  higher. */
    function place(d: Drop, aboveS: number): void {
        d.speed = (h / lerp(CROSS_S, d.z)) * rr(0.9, 1.1);
        d.len = d.speed * lerp(BLUR_S, d.z) * (1 + POUR_LONGER * pour) * rr(0.85, 1.15);
        d.land = h * (lerp(WATER, d.z) + rr(-0.015, 0.015));
        d.hit = false;
        const travel = Math.tan(angle) * d.land;
        d.x = rr(Math.min(0, -travel) - EDGE, w + Math.max(0, -travel) + EDGE);
        d.y = -R() * aboveS * d.speed;
    }

    function addDrop(aboveS: number): void {
        const z = R() ** 1.6;
        const d: Drop = { x: 0, y: 0, z, speed: 0, len: 0, land: 0, hit: false, dx: 0, dy: 1 };
        place(d, aboveS);
        layers[bandOf(z)]!.push(d);
        count++;
    }

    function ring(d: Drop): void {
        const near = clamp((d.land / h - WATER[0]) / (WATER[1] - WATER[0]), 0, 1);
        const chance = Math.min(RING_CHANCE_MAX, RING_RATE / Math.sqrt(count)) * (0.35 + 0.65 * near);
        if (d.x < 0 || d.x > w || R() > chance) return;
        rings.push({
            x: d.x,
            y: d.land,
            r: lerp(RING_R, near) * rr(0.8, 1.2),
            flat: lerp(RING_FLAT, near),
            alpha: lerp(RING_ALPHA, near),
            age: 0,
            life: lerp(RING_LIFE_S, near) * rr(0.85, 1.15),
        });
    }

    function gustAt(x: number, y: number): number {
        const gx = clamp(x / GUST_CELL, 0, gcols - 1.001);
        const gy = clamp(y / GUST_CELL, 0, grows - 1.001);
        const i = gx | 0;
        const j = gy | 0;
        const fx = gx - i;
        const fy = gy - j;
        const k = j * gcols + i;
        const top = gust[k]! + (gust[k + 1]! - gust[k]!) * fx;
        const bot = gust[k + gcols]! + (gust[k + gcols + 1]! - gust[k + gcols]!) * fx;
        return top + (bot - top) * fy;
    }

    function stepGust(dt: number): void {
        let most = 0;
        for (let i = 0; i < gust.length; i++) {
            const v = gustV[i]! - (GUST_SPRING * gust[i]! + GUST_DAMP * gustV[i]!) * dt;
            gustV[i] = v;
            gust[i] = clamp(gust[i]! + v * dt, -GUST_MAX, GUST_MAX);
            most = Math.max(most, Math.abs(gust[i]!) + Math.abs(v));
        }
        if (most < 1e-3) {
            gust.fill(0);
            gustV.fill(0);
            gusty = false;
        }
    }

    function feel(s: Stroke, strength: number): void {
        const push = clamp(s.vx / STIR_FULL_SPEED, -1, 1) * strength * GUST_GAIN * Math.min(s.dt, 0.05);
        if (!push || !on) return;
        const dx = s.bx - s.ax;
        const dy = s.by - s.ay;
        const len2 = dx * dx + dy * dy;
        const i0 = Math.max(0, Math.floor((Math.min(s.ax, s.bx) - GUST_REACH) / GUST_CELL));
        const i1 = Math.min(gcols - 1, Math.ceil((Math.max(s.ax, s.bx) + GUST_REACH) / GUST_CELL));
        const j0 = Math.max(0, Math.floor((Math.min(s.ay, s.by) - GUST_REACH) / GUST_CELL));
        const j1 = Math.min(grows - 1, Math.ceil((Math.max(s.ay, s.by) + GUST_REACH) / GUST_CELL));
        for (let j = j0; j <= j1; j++) {
            for (let i = i0; i <= i1; i++) {
                const px = i * GUST_CELL;
                const py = j * GUST_CELL;
                const t = len2 > 0 ? clamp(((px - s.ax) * dx + (py - s.ay) * dy) / len2, 0, 1) : 0;
                const d = Math.hypot(px - s.ax - t * dx, py - s.ay - t * dy);
                if (d >= GUST_REACH) continue;
                const q = 1 - (d / GUST_REACH) ** 2;
                gustV[j * gcols + i]! += push * q * q;
            }
        }
        gusty = true;
        wake();
    }

    function update(dt: number, now: number): void {
        pours = pours.filter((p) => now < p.start + p.ms);
        pour = Math.min(
            2,
            pours.reduce((sum, p) => {
                const u = (now - p.start) / p.ms;
                return sum + smooth(clamp(u < POUR_SWELL ? u / POUR_SWELL : (1 - u) / (1 - POUR_SWELL), 0, 1));
            }, 0)
        );
        tilt += ((up() * Math.PI) / 180 - tilt) * (1 - Math.exp(-dt / TILT_S));
        angle = slant - tilt;
        const wide = 1 + (Math.abs(Math.tan(angle)) * h) / w;
        const want =
            level > 0
                ? RAIN_BASE *
                  RAIN_STEP ** (Math.min(level, 4) - 1) *
                  share *
                  clamp((w * h) / REF_AREA, AREA_MIN, AREA_MAX) *
                  wide *
                  (1 + POUR_EXTRA * pour)
                : 0;
        eased += (want - eased) * (1 - Math.exp(-dt / EASE_S));
        const target = Math.round(eased);
        if (gusty) stepGust(dt);

        const sa = Math.sin(angle);
        const ca = Math.cos(angle);
        for (const drops of layers) {
            for (let n = drops.length - 1; n >= 0; n--) {
                const d = drops[n]!;
                if (gusty) {
                    const a = angle + gustAt(d.x, d.y) * (0.45 + 0.55 * d.z);
                    d.dx = Math.sin(a);
                    d.dy = Math.cos(a);
                } else {
                    d.dx = sa;
                    d.dy = ca;
                }
                d.x += d.dx * d.speed * dt;
                d.y += d.dy * d.speed * dt;
                if (!d.hit && d.y >= d.land) {
                    d.hit = true;
                    ring(d);
                }
                const gone = d.y - d.dy * d.len >= d.land || d.x < -w || d.x > 2 * w;
                // Too many: one that has landed or is still above the screen
                // goes, unseen.
                if (count > target && (gone || d.y < 0)) {
                    drops[n] = drops[drops.length - 1]!;
                    drops.pop();
                    count--;
                } else if (gone) {
                    place(d, 0.04);
                }
            }
        }
        while (count < target) addDrop(STAGGER_S);

        rings = rings.filter((r) => (r.age += dt) < r.life);
    }

    function draw(): void {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        if (pour > 0.005) {
            ctx.globalAlpha = POUR_DARK * Math.min(1, pour);
            ctx.fillStyle = POUR_SKY;
            ctx.fillRect(0, 0, w, h);
        }
        ctx.lineCap = 'butt';
        BANDS.forEach((band, b) => {
            const drops = layers[b]!;
            if (!drops.length) return;
            ctx.strokeStyle = band.color;
            ctx.lineWidth = band.width;
            TAIL.forEach((share, k) => {
                const f0 = k / TAIL.length;
                const f1 = (k + 1) / TAIL.length;
                ctx.globalAlpha = band.alpha * share;
                ctx.beginPath();
                for (const d of drops) {
                    if (d.y <= 0) continue;
                    const lx = d.dx * d.len;
                    const ly = d.dy * d.len;
                    // Into the water, the head stops there and the tail
                    // follows it in.
                    const cut = d.y > d.land ? (d.y - d.land) / d.dy : 0;
                    const a = Math.max(f0 * d.len, cut);
                    const z = f1 * d.len;
                    if (a >= z) continue;
                    ctx.moveTo(d.x - (lx * a) / d.len, d.y - (ly * a) / d.len);
                    ctx.lineTo(d.x - (lx * z) / d.len, d.y - (ly * z) / d.len);
                }
                ctx.stroke();
            });
        });
        if (rings.length) {
            for (const bucket of ringBuckets) bucket.length = 0;
            for (const r of rings) {
                const u = r.age / r.life;
                const a = r.alpha * (1 - u) ** 1.5;
                ringBuckets[Math.round(a * 20)]?.push(r);
            }
            ctx.strokeStyle = RING_COLOR;
            ctx.lineWidth = 1;
            ringBuckets.forEach((bucket, q) => {
                if (!q || !bucket.length) return;
                ctx.globalAlpha = q / 20;
                ctx.beginPath();
                for (const r of bucket) {
                    const u = r.age / r.life;
                    const rx = r.r * (0.25 + 0.75 * (1 - (1 - u) ** 2.5));
                    ctx.moveTo(r.x + rx, r.y);
                    ctx.ellipse(r.x, r.y, rx, rx * r.flat, 0, 0, Math.PI * 2);
                }
                ctx.stroke();
            });
        }
        ctx.globalAlpha = 1;
    }

    function frame(now: number): void {
        raf = 0;
        if (!on) return;
        const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
        last = now;
        update(dt, now);
        draw();
        // Nothing falling and nothing to come: rest until set() or a gust.
        if (count || rings.length || eased > 0.5 || pours.length || gusty || (level > 0 && share > 0)) wake();
    }

    function wake(): void {
        if (raf || !on || document.hidden) return;
        if (!last || performance.now() - last > 100) last = performance.now();
        raf = requestAnimationFrame(frame);
    }

    const onVisible = (): void => {
        if (document.hidden) {
            cancelAnimationFrame(raf);
            raf = 0;
        } else {
            wake();
        }
    };
    const onResize = (): void => fit();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('resize', onResize, { passive: true });
    const unwatch = watchStrokes(feel);

    return {
        set(lv, sh) {
            level = lv;
            share = sh;
            wake();
        },
        downpour(ms) {
            pours.push({ start: performance.now(), ms });
            wake();
        },
        stop() {
            on = false;
            cancelAnimationFrame(raf);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('resize', onResize);
            unwatch();
            canvas.remove();
        },
    };
}
