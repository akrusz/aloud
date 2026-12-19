/**
 * Stirring the embers. A pointer moving through them drags them along and
 * curls the ones to either side of its path, the way a stick stirs water; a
 * phone moves them as if they floated in a cup of water, drifting to the low
 * side when it is tilted and lagging behind when it is moved. They coast to
 * rest where they were pushed and rise on from there; the next flight starts on
 * the ember's own path again.
 *
 * The rise animation (embers.ts) is left alone: a stir writes the separate CSS
 * `translate` property, which the browser applies on top of the animated
 * `transform`. The frame loop runs only while an ember is moving, and where an
 * ember is comes from its animation's own timing, never from reading layout.
 * A pushed ember at rest costs one timer for the moment its offset comes off,
 * in the faint end of its flight where the change can't be seen.
 */

/** How far from the pointer's path an ember feels it, px. */
export const STIR_RADIUS = 90;
/** Pointer speed (px/s) below which nothing stirs, so a slow pass leaves them be. */
export const STIR_MIN_SPEED = 120;
/** Pointer speed (px/s) at which a stir is at full strength. In between it
 *  grows with the square of the speed: a quick sweep does far more than an
 *  amble. */
export const STIR_FULL_SPEED = 1500;
/** How quickly an ember in the pointer's wake takes on its velocity, per second
 *  at full strength. Higher carries them along more tightly. */
export const STIR_GRIP = 6;
/** The curl the wake gives embers to either side of the path, rad/s at full
 *  strength; they curl away from it, the two sides in opposite senses. 0 is a
 *  straight push. */
export const STIR_SWIRL = 9;
/** How long a curl lasts, s. */
export const STIR_SWIRL_FADE = 0.8;
/** The air's drag on a moving ember, 1/s: how soon it coasts to a stop. Let go
 *  at v px/s, it travels about v / STIR_DRAG px further. */
export const STIR_DRAG = 3.6;
/** Top speed of a flung ember (px/s), and the furthest it can be pushed from
 *  its own path (px), however many stirs it takes. */
export const STIR_MAX_SPEED = 1200;
export const STIR_MAX_OFFSET = 240;
/** A finger dragged across the screen stirs too, not only a mouse. */
export const STIR_BY_TOUCH = true;

// A phone moves them as if they floated in a cup of water: only the pull's
// change from the pose it is held in pushes, smoothed, and past a dead zone, so
// a tilt held still stops pushing and they stay where they drifted. The dead
// zone is set so a phone in a still hand moves nothing at all, with a 1.5x
// margin (the resting-hand test in embers-stir.test.ts); a tilt of about 6
// degrees or more gets through.

/** How long a new pose takes to become the held one, s: longer lets a held
 *  tilt push for longer. */
export const SLOSH_SETTLE_S = 1;
/** Smoothing before the dead zone, s: longer takes off more hand tremor
 *  (8-12 Hz) but dulls a quick jolt. */
export const SLOSH_SMOOTH_S = 0.08;
/** Change in the pull (m/s²) under which nothing moves: higher keeps a still
 *  hand still, lower lets smaller tilts through. */
export const SLOSH_DEAD_ZONE = 0.7;
/** Px/s of ember speed per m/s of change in the pull: how far a tilt carries
 *  them. A 10 degree tilt takes them about 20 px, a 20 degree one about 105,
 *  and a hard shake as far as the caps above allow. */
export const SLOSH_GAIN = 255;

/** Below this an ember has stopped (px/s). */
const REST_SPEED = 4;
/** A gap this long between moves starts a new stroke, so a pointer that left
 *  the window and came back elsewhere isn't read as one huge sweep. */
const STROKE_GAP_MS = 100;
/** Smoothing of the pointer's velocity, s. */
const VELOCITY_SMOOTHING = 0.03;
/** Longest physics step, s: a frame after a stall doesn't fling anything. */
const MAX_STEP = 0.05;
/** Shortest wait before looking at resting embers again, ms. */
const MIN_RESET_WAIT_MS = 50;

/** One ember's displacement from its path, and its share of the phone's push. */
export interface StirBody {
    x: number;
    y: number;
    vx: number;
    vy: number;
    /** Rad/s its velocity is turning: the curl of a stir. */
    spin: number;
    /** Its own scale and angle on the phone's push, so the embers scatter
     *  rather than move as one sheet. */
    weight: number;
    turn: number;
}

export function newBody(random: () => number = Math.random): StirBody {
    return {
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        spin: 0,
        weight: 0.6 + random() * 0.8,
        turn: (random() - 0.5) * 1.0,
    };
}

/** The pointer's movement since the last frame: from (ax, ay) to (bx, by) over
 *  `dt` seconds, at a smoothed velocity (vx, vy) px/s. */
export interface Stroke {
    ax: number;
    ay: number;
    bx: number;
    by: number;
    vx: number;
    vy: number;
    dt: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** How strongly a pointer moving at `speed` px/s stirs, 0 to 1. */
export function stirStrength(speed: number): number {
    if (speed <= STIR_MIN_SPEED) return 0;
    const f = Math.min(1, (speed - STIR_MIN_SPEED) / (STIR_FULL_SPEED - STIR_MIN_SPEED));
    return f * f;
}

/** How much of a stir reaches an ember `dist` px from the pointer's path: all
 *  of it on the path, falling smoothly to nothing at STIR_RADIUS. */
export function wakeWeight(dist: number): number {
    if (dist >= STIR_RADIUS) return 0;
    const q = 1 - (dist / STIR_RADIUS) ** 2;
    return q * q;
}

/** Stir one ember whose centre is at (px, py). Returns whether it was touched. */
export function stirBody(b: StirBody, px: number, py: number, s: Stroke): boolean {
    const speed = Math.hypot(s.vx, s.vy);
    const strength = stirStrength(speed);
    if (strength === 0) return false;
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const len2 = dx * dx + dy * dy;
    const along = len2 > 0 ? clamp(((px - s.ax) * dx + (py - s.ay) * dy) / len2, 0, 1) : 0;
    const cx = s.ax + along * dx;
    const cy = s.ay + along * dy;
    const w = wakeWeight(Math.hypot(px - cx, py - cy));
    if (w === 0) return false;
    const k = Math.min(1, STIR_GRIP * w * strength * s.dt);
    b.vx += (s.vx - b.vx) * k;
    b.vy += (s.vy - b.vy) * k;
    // Signed distance to the side of the path (screen y points down, so a
    // negative side is above a rightward stroke). Embers on the path are
    // carried straight; out to the side they curl away from it.
    const lateral = (s.vx * (py - cy) - s.vy * (px - cx)) / speed;
    const side = clamp((2 * lateral) / STIR_RADIUS, -1, 1);
    b.spin += (side * STIR_SWIRL - b.spin) * Math.min(1, 3 * k);
    return true;
}

/** Give one ember its share of the phone's push (screen px/s). */
export function sloshBody(b: StirBody, dvx: number, dvy: number): void {
    const c = Math.cos(b.turn);
    const s = Math.sin(b.turn);
    b.vx += (dvx * c - dvy * s) * b.weight;
    b.vy += (dvx * s + dvy * c) * b.weight;
}

/** Advance one ember by `dt` s: curl and drag. Returns false once it has
 *  stopped, its offset kept and its motion zeroed; `pushed` (stirred or moved
 *  by the phone this frame) keeps it going. */
export function stepBody(b: StirBody, dt: number, pushed = false): boolean {
    const turn = b.spin * dt;
    if (turn !== 0) {
        const c = Math.cos(turn);
        const s = Math.sin(turn);
        const vx = b.vx * c - b.vy * s;
        b.vy = b.vx * s + b.vy * c;
        b.vx = vx;
    }
    const keep = Math.exp(-STIR_DRAG * dt);
    b.vx *= keep;
    b.vy *= keep;
    const speed = Math.hypot(b.vx, b.vy);
    if (speed > STIR_MAX_SPEED) {
        b.vx *= STIR_MAX_SPEED / speed;
        b.vy *= STIR_MAX_SPEED / speed;
    }
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const r = Math.hypot(b.x, b.y);
    if (r > STIR_MAX_OFFSET) {
        const nx = b.x / r;
        const ny = b.y / r;
        b.x = nx * STIR_MAX_OFFSET;
        b.y = ny * STIR_MAX_OFFSET;
        const out = b.vx * nx + b.vy * ny;
        if (out > 0) {
            b.vx -= out * nx;
            b.vy -= out * ny;
        }
    }
    b.spin *= Math.exp(-dt / STIR_SWIRL_FADE);
    // A frame's push on its own can be under REST_SPEED: an ember being
    // pushed is never stopped, or a gentle stir would be zeroed every frame.
    if (!pushed && Math.hypot(b.vx, b.vy) < REST_SPEED) {
        b.vx = b.vy = b.spin = 0;
        return false;
    }
    return true;
}

/** Back on its own path, for a new flight. */
export function resetBody(b: StirBody): void {
    b.x = b.y = b.vx = b.vy = b.spin = 0;
}

/** An ember's flight, as embers.ts animates it: where its box sits and the
 *  keyframes of its rise. */
export interface EmberShape {
    /** Its left edge, as a fraction of the container's width. */
    left: number;
    size: number;
    /** Keyframes as [offset, x px, y px, y vh]; linear between them. */
    path: readonly (readonly [number, number, number, number])[];
    /** For a repeating flight: the progress up to which it is still too faint
     *  to see at the start, and from which it is again at the end. A pushed
     *  ember's offset comes off in that stretch. */
    quiet?: readonly [number, number];
    /** Called once when a pointer or finger reaches it (within `size / 2`),
     *  at any speed, with its centre on screen: a bubble pops. */
    touched?: (x: number, y: number) => void;
}

/** How long (ms) until an ember `progress` through a flight of `duration` ms
 *  is next in its quiet stretch; 0 if it is now, or between flights. */
export function msToQuiet(
    progress: number | null | undefined,
    duration: number,
    quiet: readonly [number, number]
): number {
    if (progress === null || progress === undefined) return 0;
    if (progress <= quiet[0] || progress >= quiet[1]) return 0;
    return (quiet[1] - progress) * duration;
}

/** Whether a pointer moving from (ax, ay) to (bx, by) comes within `r` of
 *  (px, py). */
export function reaches(px: number, py: number, r: number, ax: number, ay: number, bx: number, by: number): boolean {
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const f = len2 > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
    return Math.hypot(px - ax - f * dx, py - ay - f * dy) <= r;
}

/** Where an ember's centre is at `progress` through its flight, in a
 *  `w` x `h` container, before any stir. */
export function emberCenter(shape: EmberShape, progress: number, w: number, h: number): [number, number] {
    const path = shape.path;
    let i = 1;
    while (i < path.length - 1 && path[i]![0] < progress) i++;
    const [o0, x0, y0, v0] = path[i - 1]!;
    const [o1, x1, y1, v1] = path[i]!;
    const f = o1 > o0 ? clamp((progress - o0) / (o1 - o0), 0, 1) : 1;
    const dx = x0 + (x1 - x0) * f;
    const dy = y0 + (y1 - y0) * f + ((v0 + (v1 - v0) * f) * h) / 100;
    // `bottom: -10px` is .ember's in app-base.css.
    return [shape.left * w + shape.size / 2 + dx, h + 10 - shape.size / 2 + dy];
}

export interface Slosh {
    /** Feed one motion reading (m/s², device frame, x and y), `dt` s after the
     *  last. Returns how far it has moved off the held pose, smoothed and past
     *  the dead zone; the embers are pushed the opposite way. The first
     *  reading only sets the pose. */
    feed(dt: number, x: number, y: number): [number, number];
}

export function createSlosh(): Slosh {
    let pose: [number, number] | null = null;
    let sx = 0;
    let sy = 0;
    return {
        feed(dt, x, y) {
            if (!pose) {
                pose = [x, y];
                return [0, 0];
            }
            const dx = x - pose[0];
            const dy = y - pose[1];
            const a = 1 - Math.exp(-dt / SLOSH_SETTLE_S);
            pose[0] += dx * a;
            pose[1] += dy * a;
            const b = 1 - Math.exp(-dt / SLOSH_SMOOTH_S);
            sx += (dx - sx) * b;
            sy += (dy - sy) * b;
            const m = Math.hypot(sx, sy);
            if (m <= SLOSH_DEAD_ZONE) return [0, 0];
            const k = (m - SLOSH_DEAD_ZONE) / m;
            return [sx * k, sy * k];
        },
    };
}

/** A device-frame acceleration (x to the device's right, y to its top) on the
 *  screen (x right, y down), with the screen turned `angle` degrees as
 *  screen.orientation.angle reports it. */
export function deviceToScreen(x: number, y: number, angle: number): [number, number] {
    const a = (angle * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [x * c - y * s, -(x * s + y * c)];
}

// ---------------------------------------------------------------------------
// The page side: listeners and the frame loop.

interface Tracked extends EmberShape {
    anim: Animation;
    body: StirBody;
    awake: boolean;
}

const tracked = new WeakMap<Element, Tracked>();
let host: HTMLElement | null = null;
/** More layers of embers stirred with the host's (stirLayer). */
const layers = new Set<HTMLElement>();
let listening = false;
let raf = 0;
let lastFrame = 0;
let viewW = 0;
let viewH = 0;
let pointer: { x: number; y: number; t: number; vx: number; vy: number; id: number } | null = null;
let stroke: Stroke | null = null;
let sloshVx = 0;
let sloshVy = 0;
let lastMotion = 0;
let slosh = createSlosh();
/** Repeating embers off their own path, moving or at rest. */
const displaced = new Set<HTMLElement>();
let resetTimer: ReturnType<typeof setTimeout> | null = null;
/** Embers that want to know when a pointer reaches them (EmberShape.touched). */
const touchable = new Set<HTMLElement>();
/** How far past its edge a finger still reaches one: a fingertip is wide. */
const FINGER_SLACK = 8;

/** Called by embers.ts for each ember it starts. */
export function trackEmber(el: HTMLElement, anim: Animation, shape: EmberShape): void {
    tracked.set(el, { ...shape, anim, body: newBody(), awake: false });
    if (!shape.touched) return;
    if (touchable.size > 32) for (const old of touchable) if (!old.isConnected) touchable.delete(old);
    touchable.add(el);
}

/** How far it has been stirred from its own path, px. */
export function stirOffset(el: Element): [number, number] {
    const t = tracked.get(el);
    return t ? [t.body.x, t.body.y] : [0, 0];
}

/** Listen for stirring while embers are up in `container`. */
export function startStirring(container: HTMLElement): void {
    host = container;
    if (listening) return;
    listening = true;
    measure();
    window.addEventListener('resize', measure, { passive: true });
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    // Touch has its own listener: a drag that scrolls the transcript cancels
    // its pointer events a few px in, while touchmove carries on.
    if (STIR_BY_TOUCH) window.addEventListener('touchmove', onTouchMove, { passive: true });
    // No permission prompt: Android's WebView delivers this freely, and iOS
    // delivers nothing until DeviceMotionEvent.requestPermission() is granted.
    if (typeof DeviceMotionEvent !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) {
        window.addEventListener('devicemotion', onMotion, { passive: true });
    }
}

/** Stir the embers in `layer` along with the container's: the rainbow orb's
 *  burst and the near particles each have one (embers.ts). */
export function stirLayer(layer: HTMLElement): void {
    layers.add(layer);
}

/** Stop listening. Embers already moving coast to rest on their own. */
export function stopStirring(): void {
    if (!listening) return;
    listening = false;
    window.removeEventListener('resize', measure);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('devicemotion', onMotion);
    pointer = null;
    stroke = null;
    sloshVx = sloshVy = 0;
    lastMotion = 0;
    slosh = createSlosh();
}

function measure(): void {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
}

function wake(): void {
    if (!raf && host) raf = requestAnimationFrame(frame);
}

/** Tell each touchable ember the pointer's way from (ax, ay) to (bx, by)
 *  reaches that it was touched. */
function feelTouch(ax: number, ay: number, bx: number, by: number, slack: number): void {
    for (const el of touchable) {
        const t = tracked.get(el);
        if (!t || !el.isConnected) {
            touchable.delete(el);
            continue;
        }
        const progress = t.anim.effect?.getComputedTiming().progress;
        if (progress === null || progress === undefined) continue;
        const [cx, cy] = emberCenter(t, progress, viewW, viewH);
        const x = cx + t.body.x;
        const y = cy + t.body.y;
        if (reaches(x, y, t.size / 2 + slack, ax, ay, bx, by)) {
            touchable.delete(el);
            t.touched?.(x, y);
        }
    }
}

function feedPointer(x: number, y: number, t: number, id: number): void {
    const p = pointer;
    if (touchable.size) {
        const joined = p && p.id === id && t - p.t <= STROKE_GAP_MS;
        feelTouch(joined ? p.x : x, joined ? p.y : y, x, y, id === -1 ? 0 : FINGER_SLACK);
    }
    if (!p || p.id !== id || t - p.t > STROKE_GAP_MS) {
        pointer = { x, y, t, vx: 0, vy: 0, id };
        return;
    }
    if (t - p.t < 1) return;
    const dt = (t - p.t) / 1000;
    const a = 1 - Math.exp(-dt / VELOCITY_SMOOTHING);
    p.vx += ((x - p.x) / dt - p.vx) * a;
    p.vy += ((y - p.y) / dt - p.vy) * a;
    if (stroke) {
        stroke.bx = x;
        stroke.by = y;
        stroke.vx = p.vx;
        stroke.vy = p.vy;
        stroke.dt += dt;
    } else {
        stroke = { ax: p.x, ay: p.y, bx: x, by: y, vx: p.vx, vy: p.vy, dt };
    }
    p.x = x;
    p.y = y;
    p.t = t;
    if (stirStrength(Math.hypot(p.vx, p.vy)) > 0) wake();
    else if (!raf) stroke = null;
}

function onPointerMove(e: PointerEvent): void {
    if (e.pointerType === 'touch') return;
    feedPointer(e.clientX, e.clientY, e.timeStamp, -1);
}

function onPointerDown(e: PointerEvent): void {
    if (touchable.size) feelTouch(e.clientX, e.clientY, e.clientX, e.clientY, e.pointerType === 'touch' ? FINGER_SLACK : 0);
}

function onTouchMove(e: TouchEvent): void {
    const t = e.touches[0];
    if (t) feedPointer(t.clientX, t.clientY, e.timeStamp, t.identifier);
}

export function screenAngle(): number {
    const legacy = (window as { orientation?: number }).orientation;
    return screen.orientation?.angle ?? legacy ?? 0;
}

/** The pull a motion event reports (m/s², device frame, x and y), or null
 *  when it carries none. */
export function motionPull(e: DeviceMotionEvent): [number, number] | null {
    // By the spec, and on Android, a phone lying still face up reads z = +9.8:
    // the reading is the phone's acceleration less gravity, so what floats
    // inside it feels the opposite. iOS Safari has historically reported this
    // with the opposite sign, so check it on an iPhone once iOS gets motion
    // (meditation-pal-5v4q). Without gravity, only moves are felt, not tilt.
    const g = e.accelerationIncludingGravity;
    const r = g && g.x !== null && g.y !== null ? g : e.acceleration;
    return r && r.x !== null && r.y !== null ? [r.x, r.y] : null;
}

function onMotion(e: DeviceMotionEvent): void {
    const r = motionPull(e);
    if (!r) return;
    const t = e.timeStamp;
    const dt = lastMotion ? clamp((t - lastMotion) / 1000, 0, 0.1) : 0;
    lastMotion = t;
    const [px, py] = slosh.feed(dt, r[0], r[1]);
    if ((px === 0 && py === 0) || dt === 0) return;
    const [sx, sy] = deviceToScreen(px, py, screenAngle());
    sloshVx -= sx * SLOSH_GAIN * dt;
    sloshVy -= sy * SLOSH_GAIN * dt;
    wake();
}

function frame(now: number): void {
    raf = 0;
    const container = host;
    if (!container || !container.isConnected) {
        host = null;
        lastFrame = 0;
        scheduleResets();
        return;
    }
    const dt = lastFrame ? Math.min(MAX_STEP, (now - lastFrame) / 1000) : 1 / 60;
    lastFrame = now;
    const s = stroke;
    stroke = null;
    const dvx = sloshVx;
    const dvy = sloshVy;
    sloshVx = sloshVy = 0;
    const sloshing = dvx !== 0 || dvy !== 0;
    let moving = false;
    for (const layer of layers) if (!layer.isConnected) layers.delete(layer);
    const all = [container, ...layers].flatMap((layer) => [...layer.children]);
    for (const el of all) {
        const t = tracked.get(el);
        if (!t) continue;
        const ember = el as HTMLElement;
        let pushed = false;
        if (s || sloshing) {
            const progress = t.anim.effect?.getComputedTiming().progress;
            // One still waiting for its flight is unseen, and not there to push.
            if (progress !== null && progress !== undefined) {
                if (s) {
                    const [cx, cy] = emberCenter(t, progress, viewW, viewH);
                    pushed = stirBody(t.body, cx + t.body.x, cy + t.body.y, s);
                }
                if (sloshing) {
                    sloshBody(t.body, dvx, dvy);
                    pushed = true;
                }
            }
        }
        if (!t.awake && !pushed) continue;
        t.awake = stepBody(t.body, dt, pushed);
        if (untilQuiet(t) === 0) {
            settleHome(ember, t);
            continue;
        }
        ember.style.translate = `${t.body.x.toFixed(1)}px ${t.body.y.toFixed(1)}px`;
        if (t.quiet) displaced.add(ember);
        moving ||= t.awake;
    }
    if (moving || stroke || sloshVx || sloshVy) {
        raf = requestAnimationFrame(frame);
    } else {
        lastFrame = 0;
        scheduleResets();
    }
}

function untilQuiet(t: Tracked): number {
    if (!t.quiet) return Infinity;
    const timing = t.anim.effect?.getComputedTiming();
    return msToQuiet(timing?.progress, Number(timing?.duration) || 0, t.quiet);
}

function settleHome(el: HTMLElement, t: Tracked): void {
    resetBody(t.body);
    t.awake = false;
    el.style.translate = '';
    displaced.delete(el);
}

/** Take the offset off any resting ember now in its quiet stretch, and set one
 *  timer for the soonest of the rest. A timer that comes late finds the ember
 *  visible again and waits for the end of that flight instead. */
function scheduleResets(): void {
    if (resetTimer) clearTimeout(resetTimer);
    resetTimer = null;
    let soonest = Infinity;
    for (const el of displaced) {
        const t = tracked.get(el);
        if (!t || !el.isConnected) {
            displaced.delete(el);
            continue;
        }
        if (t.awake) continue;
        const ms = untilQuiet(t);
        if (ms === 0) settleHome(el, t);
        else soonest = Math.min(soonest, ms);
    }
    if (soonest < Infinity) resetTimer = setTimeout(scheduleResets, Math.max(MIN_RESET_WAIT_MS, soonest));
}

// ---------------------------------------------------------------------------
// For what leans rather than moves: the fire and the candle's flame.

/** Which way is up on screen from a pull in the screen's frame (deviceToScreen),
 *  degrees clockwise from the screen's own up, within ±40; 0 with the phone
 *  near flat, where it is no guide. */
export function upAngle(x: number, y: number): number {
    if (Math.hypot(x, y) <= 3) return 0;
    return clamp((Math.atan2(x, -y) * 180) / Math.PI, -40, 40);
}

/** Follow which way is up while the returned stop() is not called; on a
 *  desktop it stays 0. */
export function watchUp(): { angle(): number; stop(): void } {
    let angle = 0;
    const onUp = (e: DeviceMotionEvent): void => {
        const g = e.accelerationIncludingGravity;
        if (!g || g.x === null || g.y === null) return;
        const [x, y] = deviceToScreen(g.x, g.y, screenAngle());
        angle = upAngle(x, y);
    };
    const coarse = typeof DeviceMotionEvent !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
    if (coarse) window.addEventListener('devicemotion', onUp, { passive: true });
    return {
        angle: () => angle,
        stop: () => window.removeEventListener('devicemotion', onUp),
    };
}

/** Call `feel` with each move of a pointer or finger fast enough to stir
 *  (stirStrength), until the returned function is called. */
export function watchStrokes(feel: (s: Stroke, strength: number) => void): () => void {
    let p: { x: number; y: number; t: number; vx: number; vy: number; id: number } | null = null;
    const move = (x: number, y: number, t: number, id: number): void => {
        if (!p || p.id !== id || t - p.t > STROKE_GAP_MS) {
            p = { x, y, t, vx: 0, vy: 0, id };
            return;
        }
        if (t - p.t < 1) return;
        const dt = (t - p.t) / 1000;
        const a = 1 - Math.exp(-dt / VELOCITY_SMOOTHING);
        p.vx += ((x - p.x) / dt - p.vx) * a;
        p.vy += ((y - p.y) / dt - p.vy) * a;
        const strength = stirStrength(Math.hypot(p.vx, p.vy));
        if (strength > 0) feel({ ax: p.x, ay: p.y, bx: x, by: y, vx: p.vx, vy: p.vy, dt }, strength);
        p.x = x;
        p.y = y;
        p.t = t;
    };
    const onPointer = (e: PointerEvent): void => {
        if (e.pointerType !== 'touch') move(e.clientX, e.clientY, e.timeStamp, -1);
    };
    const onTouch = (e: TouchEvent): void => {
        const t = e.touches[0];
        if (t) move(t.clientX, t.clientY, e.timeStamp, t.identifier);
    };
    window.addEventListener('pointermove', onPointer, { passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });
    return () => {
        window.removeEventListener('pointermove', onPointer);
        window.removeEventListener('touchmove', onTouch);
    };
}
