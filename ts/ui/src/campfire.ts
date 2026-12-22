/**
 * A campfire to gaze at in the orb's place. The wood is drawn in 3D and lit by
 * the flames (WOOD and FIRE in campfire-shaders.ts); the flames are a small
 * fluid simulation, so a pointer swept past, a phone tilted, a tap's breath and
 * the fire being carried about all move them as air would. Each level puts on
 * a bigger piece of wood: a twig, a stick, two logs, and the egg's two big
 * ones. At 0 it is down to its coals. With a session timer it burns lower as
 * the time goes, and is coals at the end.
 */

import type { CandleBurn } from './candle.js';
import * as sh from './campfire-shaders.js';
import { watchStrokes, watchUp } from './ember-stir.js';
import { createFireSparks } from './fire-sparks.js';

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export const CAMPFIRE_TOP_LEVEL = 4;

/** The canvas in world units (100 px at scale 1), and where on it the fire's
 *  foot stands, up from its bottom left. */
const WIDE = 6.4;
const TALL = 5.6;
const FOOT_X = WIDE / 2;
const FOOT_Y = 1.3;
/** How far under the host's middle the foot stands, units. */
const FOOT_DROP = 0.95;
/** The share of the canvas, from its bottom, that the wood can reach. */
const WOOD_TOP = 0.5;
/** Air cells across, and how many times finer the flames are. */
const AIR_ACROSS = 128;
const FLAME_FINER = 3;
/** Each is two rounds (PRESS). */
const PRESSURE_PASSES = 9;
const STEP_S = 1 / 60;

/** Per level: how tall the flames stand and how wide the coals lie, units. */
const FLAME_TALL: readonly number[] = [0, 1, 1.25, 1.65, 2.5];
const COALS_WIDE: readonly number[] = [0.5, 0.42, 0.56, 0.78, 1.05];
/** How hard hot air is lifted, units/s². With it, a flame of a height burns
 *  for the time it takes to rise that far. */
const LIFT = 6;
/** How soon the flames follow a change of level, and the wood's change, s. */
const EASE_S = 0.9;
const WOOD_FADE_S = 0.7;
/** The wood is drawn a strip a frame, so a phone doesn't stop for it. */
const WOOD_STRIPS = 10;

/** The wood is lit again every so many steps: its light may run a frame late. */
const WOOD_LIT_EVERY = 2;

/** The canvas's pixels to a screen px. A device that can't keep up drops to the
 *  next, once it has taken over SLOW_FRAME_S a frame for SLOW_FOR_S. */
const SHARP: readonly number[] = [2, 1.5, 1];
const SLOW_FRAME_S = 0.026;
const SLOW_FOR_S = 1.5;

/** Of a phone's tilt, as the candle takes it. */
const TILT_SHARE = 0.75;
const TILT_SMOOTH_S = 0.25;
/** A pointer's stroke: how wide it pushes the air, units², and how much of its
 *  speed the air takes on. */
const STROKE_WIDE = 0.12;
const STROKE_PUSH = 0.22;
const BURN_POLL_MS = 500;
/** It is carried from the top bar to the middle as it is lit, with no wind of that. */
const SETTLE_MS = 800;

/** A piece of wood: its two ends (x, y, z), the radius at each, its bend, and
 *  the level that puts it on. */
interface Wood {
    level: number;
    a: readonly [number, number, number];
    b: readonly [number, number, number];
    ra: number;
    rb: number;
    bend: readonly [number, number, number];
    seed: number;
}

const WOOD: readonly Wood[] = [
    // A twig with a side shoot.
    { level: 1, a: [-0.78, 0.07, 0.16], b: [0.72, 0.12, -0.02], ra: 0.052, rb: 0.028, bend: [0, 0.05, 0.05], seed: 1.3 },
    { level: 1, a: [0.02, 0.13, 0.1], b: [0.5, 0.3, 0.3], ra: 0.026, rb: 0.012, bend: [0, 0.03, 0], seed: 2.1 },
    // A stick over it.
    { level: 2, a: [-0.72, 0.1, -0.3], b: [0.92, 0.24, 0.3], ra: 0.085, rb: 0.068, bend: [0, 0.03, -0.04], seed: 3.7 },
    // Two logs, crossed.
    { level: 3, a: [-1.22, 0.14, -0.42], b: [0.86, 0.36, -0.3], ra: 0.165, rb: 0.15, bend: [0, 0.02, 0.03], seed: 5.2 },
    { level: 3, a: [1.18, 0.13, 0.36], b: [-0.62, 0.5, -0.12], ra: 0.14, rb: 0.125, bend: [0, 0.02, 0], seed: 6.4 },
    // Two big ones.
    { level: 4, a: [-1.62, 0.2, 0.5], b: [0.5, 0.52, -0.42], ra: 0.23, rb: 0.21, bend: [0, 0, 0.03], seed: 8.8 },
    { level: 4, a: [1.62, 0.2, -0.6], b: [-0.35, 0.78, -0.3], ra: 0.22, rb: 0.2, bend: [0, 0.02, 0], seed: 9.5 },
];

/** Where a flame comes off the wood: on the canvas in units, how wide, how
 *  strong, whether it stands before the wood, and its own flicker. */
interface Source {
    x: number;
    y: number;
    r: number;
    amp: number;
    front: boolean;
    rate: number;
    seed: number;
}

export interface Campfire {
    /** The wood for a level, 0 (coals) to CAMPFIRE_TOP_LEVEL. */
    feed(level: number): void;
    /** A breath on it, as from a tap. */
    puff(): void;
    /** It is stirred up: it flares and throws a shower of sparks. */
    flare(): void;
    stop(): void;
}

/** Smooth noise from a table of random values, 0 to 1. */
function noise1d(): (t: number) => number {
    const g = Array.from({ length: 256 }, R);
    return (t) => {
        const i = Math.floor(t);
        const f = t - i;
        const u = f * f * (3 - 2 * f);
        return g[i & 255]! * (1 - u) + g[(i + 1) & 255]! * u;
    };
}

/** A point in the world on the canvas, in units from its bottom left. */
function onCanvas(x: number, y: number, z: number): [number, number] {
    const s = Math.sin(sh.CAMERA_PITCH);
    const c = Math.cos(sh.CAMERA_PITCH);
    const k = sh.CAMERA_FAR / (sh.CAMERA_FAR - y * s - z * c);
    return [x * k + FOOT_X, (y * c - z * s) * k + FOOT_Y];
}

function sourcesFor(level: number): Source[] {
    const out: Source[] = [];
    const add = (x: number, y: number, z: number, r: number, amp: number, front: boolean): void => {
        const [cx, cy] = onCanvas(x, y, z);
        out.push({ x: cx, y: cy, r, amp, front, rate: rr(0.7, 1.5), seed: rr(0, 250) });
    };
    const wide = COALS_WIDE[level]!;
    // Off the coals, behind the wood.
    const n = [0, 3, 4, 6, 8][level]!;
    for (let i = 0; i < n; i++) {
        const u = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
        add(u * wide * 0.72, 0.12, -0.12 - 0.1 * R(), [0, 0.15, 0.19, 0.23, 0.28][level]!, 1.15 - 0.35 * u * u, false);
    }
    // Along the top of each piece, where it lies over the coals.
    for (const w of WOOD) {
        if (w.level > level) continue;
        const big = w.ra > 0.1;
        const steps = big ? 4 : 3;
        for (let i = 0; i < steps; i++) {
            const u = 0.28 + (0.44 * (i + rr(0.3, 0.7))) / steps;
            const at = (k: 0 | 1 | 2): number => w.a[k] + (w.b[k] - w.a[k]) * u + w.bend[k] * 4 * u * (1 - u);
            const x = at(0);
            const z = at(2);
            const off = Math.hypot(x, z) / wide;
            if (off > 0.95) continue;
            const r = w.ra + (w.rb - w.ra) * u;
            const front = z > 0.02 || (w.level === level && i === 1);
            add(x, at(1) + r * (front ? 0.6 : 0.8), z, 0.07 + r * 0.7, (front ? 0.6 : 0.9) * (1 - 0.5 * off * off), front);
        }
    }
    return out.slice(0, sh.MAX_SOURCES);
}

interface Target {
    tex: WebGLTexture[];
    fbo: WebGLFramebuffer;
    w: number;
    h: number;
}

type Uniforms = Record<string, number | readonly number[] | Float32Array>;

interface Program {
    prog: WebGLProgram;
    at: Map<string, { loc: WebGLUniformLocation; type: number }>;
}

/** Light a campfire in `host`, its foot a little under the host's middle; null
 *  where WebGL2 is not to be had. `lost` is called if the device takes the
 *  drawing away, as a phone may from an app in the background. */
export function mountCampfire(
    host: HTMLElement,
    firstLevel: number,
    burnNow: () => CandleBurn = () => ({ left: 1, lit: true }),
    lost?: () => void
): Campfire | null {
    const root = document.createElement('div');
    root.className = 'campfire';
    // The hearth takes the taps and drags; the canvas is mostly night.
    root.innerHTML = '<div class="campfire-glow"></div><div class="campfire-hearth"></div>';
    const glowEl = root.firstElementChild as HTMLElement;
    const canvas = document.createElement('canvas');
    canvas.className = 'campfire-canvas';
    root.append(canvas);
    const context = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: false, depth: false });
    if (!context) return null;
    const gl = context;
    host.append(root);
    const onLost = (): void => lost?.();
    canvas.addEventListener('webglcontextlost', onLost);
    if (!gl.getExtension('EXT_color_buffer_float')) gl.getExtension('EXT_color_buffer_half_float');

    /** Screen px to a unit, and which of SHARP it is drawn at. */
    let unit = 100;
    let dull = 0;
    let slowFor = 0;
    let level = clamp(firstLevel, 0, CAMPFIRE_TOP_LEVEL);
    let sources = sourcesFor(level);
    /** The sources of the level before, dying down. */
    let leaving: Source[] = [];
    let tall = FLAME_TALL[level]!;
    let heat = level > 0 ? 1 : 0;
    let came = 1;
    let burn = burnNow();
    let burnRead = performance.now();
    let left = burn.left;
    let lit = burn.lit ? 1 : 0;
    let flaring = 0;
    let blown = 0;
    let gust = 0;
    let lean = 0;
    let wind = 0;
    let dragWind = 0;
    let strokes: { s: number[]; v: number[] }[] = [];
    const n = noise1d();
    const up = watchUp();
    const sparks = createFireSparks(root);

    const compile = (type: number, src: string): WebGLShader => {
        const o = gl.createShader(type)!;
        gl.shaderSource(o, src);
        gl.compileShader(o);
        if (import.meta.env?.DEV && !gl.getShaderParameter(o, gl.COMPILE_STATUS)) {
            console.error(gl.getShaderInfoLog(o));
        }
        return o;
    };
    const vert = compile(gl.VERTEX_SHADER, sh.VERT);
    const program = (src: string): Program => {
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vert);
        gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, src));
        gl.bindAttribLocation(prog, 0, 'p');
        gl.linkProgram(prog);
        const at: Program['at'] = new Map();
        const count = (gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number | null) ?? 0;
        for (let i = 0; i < count; i++) {
            const u = gl.getActiveUniform(prog, i)!;
            at.set(u.name.replace('[0]', ''), { loc: gl.getUniformLocation(prog, u.name)!, type: u.type });
        }
        return { prog, at };
    };
    const P = {
        wood: program(sh.WOOD),
        air: program(sh.AIR),
        diverge: program(sh.DIVERGE),
        press: program(sh.PRESS),
        project: program(sh.PROJECT),
        sources: program(sh.SOURCES),
        carry: program(sh.CARRY),
        glow: program(sh.GLOW),
        lit: program(sh.LIT),
        fire: program(sh.FIRE),
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const half = [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] as const;
    const byte = [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE] as const;
    function target(w: number, h: number, formats: readonly (typeof half | typeof byte)[], mips = false): Target {
        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        const tex = formats.map((f, i) => {
            const o = gl.createTexture()!;
            gl.bindTexture(gl.TEXTURE_2D, o);
            gl.texImage2D(gl.TEXTURE_2D, 0, f[0], w, h, 0, f[1], f[2], null);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, o, 0);
            return o;
        });
        gl.drawBuffers(formats.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        return { tex, fbo, w, h };
    }
    const drop = (o: Target): void => {
        o.tex.forEach((x) => gl.deleteTexture(x));
        gl.deleteFramebuffer(o.fbo);
    };

    function draw(p: Program, to: Target | null, uniforms: Uniforms, textures: Record<string, WebGLTexture> = {}): void {
        gl.useProgram(p.prog);
        gl.bindFramebuffer(gl.FRAMEBUFFER, to?.fbo ?? null);
        gl.viewport(0, 0, to?.w ?? canvas.width, to?.h ?? canvas.height);
        let slot = 0;
        for (const [name, tex] of Object.entries(textures)) {
            const u = p.at.get(name);
            if (!u) continue;
            gl.activeTexture(gl.TEXTURE0 + slot);
            gl.bindTexture(gl.TEXTURE_2D, tex);
            gl.uniform1i(u.loc, slot++);
        }
        for (const [name, v] of Object.entries(uniforms)) {
            const u = p.at.get(name);
            if (!u) continue;
            if (u.type === gl.INT) gl.uniform1i(u.loc, v as number);
            else if (u.type === gl.FLOAT) gl.uniform1f(u.loc, v as number);
            else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.loc, v as number[]);
            else gl.uniform4fv(u.loc, v as number[]);
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    const aw = AIR_ACROSS;
    const ah = Math.round((AIR_ACROSS * TALL) / WIDE);
    let air = target(aw, ah, [half]);
    let airTo = target(aw, ah, [half]);
    let press = target(aw, ah, [half]);
    let pressTo = target(aw, ah, [half]);
    const div = target(aw, ah, [half]);
    const src = target(aw, ah, [half]);
    let smoke = target(aw * FLAME_FINER, ah * FLAME_FINER, [half]);
    let smokeTo = target(aw * FLAME_FINER, ah * FLAME_FINER, [half]);
    const glow = target(128, 128, [byte], true);
    const dom = [WIDE, TALL];
    const texel = [1 / aw, 1 / ah];
    const view = [WIDE, TALL, FOOT_X, FOOT_Y];

    /** The wood as it is, as it was, and as it is being drawn. */
    let wood: Target | null = null;
    let woodWas: Target | null = null;
    let woodTo: Target | null = null;
    let woodStrip = 0;
    let woodFade = 1;
    /** The wood as it is lit now. */
    let woodLit: Target | null = null;
    let sinceLit = Infinity;

    function fit(): void {
        unit = 100 * clamp(Math.min(window.innerWidth / 520, window.innerHeight / 700), 0.62, 1);
        canvas.style.width = `${WIDE * unit}px`;
        canvas.style.height = `${TALL * unit}px`;
        canvas.style.left = `${-FOOT_X * unit}px`;
        canvas.style.top = `${(FOOT_DROP - (TALL - FOOT_Y)) * unit}px`;
        root.style.setProperty('--unit', `${unit}px`);
        const dpr = SHARP[dull]! * Math.min(1, (window.devicePixelRatio || 1) / 1.5);
        const across = Math.round(WIDE * unit * dpr);
        if (woodLit && canvas.width === across) return;
        canvas.width = across;
        canvas.height = Math.round(TALL * unit * dpr);
        if (woodLit) drop(woodLit);
        woodLit = target(canvas.width, Math.round(canvas.height * WOOD_TOP), [byte, byte]);
        sinceLit = Infinity;
        drawWood();
    }

    /** Start drawing the level's wood; woodDrawn puts it in place. */
    function drawWood(): void {
        if (woodTo) drop(woodTo);
        woodTo = target(canvas.width, Math.round(canvas.height * WOOD_TOP), [half, byte, byte]);
        woodStrip = 0;
    }

    function woodUniforms(): Uniforms {
        const on = WOOD.filter((w) => w.level <= level);
        const pack = (f: (w: Wood) => readonly number[]): Float32Array => {
            const o = new Float32Array(4 * sh.MAX_WOOD);
            on.forEach((w, i) => o.set(f(w), 4 * i));
            return o;
        };
        return {
            count: on.length,
            A: pack((w) => [...w.a, w.ra]),
            B: pack((w) => [...w.b, w.rb]),
            C: pack((w) => [...w.bend, w.seed]),
            bedR: COALS_WIDE[level]!,
            view: [WIDE, TALL * WOOD_TOP, FOOT_X, FOOT_Y],
        };
    }

    function drawWoodStrip(): void {
        if (!woodTo) return;
        const strips = wood ? WOOD_STRIPS : 1;
        const y0 = Math.floor((woodTo.h * woodStrip) / strips);
        const y1 = Math.floor((woodTo.h * (woodStrip + 1)) / strips);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(0, y0, woodTo.w, y1 - y0);
        draw(P.wood, woodTo, woodUniforms());
        gl.disable(gl.SCISSOR_TEST);
        if (++woodStrip < strips) return;
        if (woodWas) drop(woodWas);
        woodWas = wood;
        wood = woodTo;
        woodTo = null;
        woodFade = woodWas ? 0 : 1;
    }

    const stopStrokes = watchStrokes((s, strength) => {
        const r = canvas.getBoundingClientRect();
        if (!r.width) return;
        const k = WIDE / r.width;
        const at = (x: number, y: number): [number, number] => [(x - r.left) * k, (r.bottom - y) * k];
        const a = at(s.ax, s.ay);
        const b = at(s.bx, s.by);
        if (Math.max(a[0], b[0]) < -0.5 || Math.min(a[0], b[0]) > WIDE + 0.5 || Math.max(a[1], b[1]) < -0.5 || Math.min(a[1], b[1]) > TALL + 0.5) return;
        strokes.push({
            s: [...a, ...b],
            v: [clamp(s.vx * k, -14, 14), clamp(-s.vy * k, -14, 14), STROKE_WIDE, STROKE_PUSH * Math.min(1, strength)],
        });
        if (strokes.length > sh.MAX_STROKES) strokes.shift();
    });

    let clock = rr(0, 100);
    let sway = 0;

    function step(): void {
        const dt = STEP_S;
        clock += dt;
        sinceLit++;
        const ease = 1 - Math.exp(-dt / EASE_S);
        // Low by the end of a timed session, and out with it.
        const low = 0.5 + 0.5 * clamp(left / 0.5, 0, 1);
        tall += (FLAME_TALL[level]! * low - tall) * ease;
        heat += ((level > 0 ? 1 : 0) * lit - heat) * ease;
        came += (1 - came) * ease;
        left += (burn.left - left) * (1 - Math.exp(-dt / 1.5));
        lit += ((burn.lit ? 1 : 0) - lit) * (1 - Math.exp(-dt / 2.5));
        flaring *= Math.exp(-dt / 0.9);
        blown *= Math.exp(-dt / 1.1);
        gust *= Math.exp(-dt / 0.45);
        lean += (up.angle() * TILT_SHARE - lean) * (1 - Math.exp(-dt / TILT_SMOOTH_S));
        dragWind *= Math.exp(-dt / 0.25);
        // A light air that comes and goes.
        sway = (n(clock * 0.21) - 0.5) * 0.5 + (n(clock * 0.9 + 40) - 0.5) * 0.45;
        wind = sway * Math.sqrt(tall / 1.8) + gust + dragWind;

        const h = Math.max(0.35, tall * (1 + 0.45 * flaring));
        const life = Math.sqrt((2 * h) / LIFT) * 1.35;
        const all = [...sources, ...leaving];
        const Q = new Float32Array(4 * sh.MAX_SOURCES);
        const W = new Float32Array(2 * sh.MAX_SOURCES);
        all.slice(0, sh.MAX_SOURCES).forEach((s, i) => {
            const mine = i < sources.length ? came : 1 - came;
            // Each catches and dies down by itself.
            const f = n(clock * s.rate + s.seed) * 0.75 + n(clock * s.rate * 3.1 + s.seed + 60) * 0.35;
            const amp = s.amp * mine * heat * clamp(0.42 + 1.1 * f + 0.5 * flaring, 0, 1.2) * (0.55 + 0.45 * low);
            Q.set([s.x + 0.05 * (n(clock * 0.8 + s.seed + 9) - 0.5), s.y, s.r * (0.8 + 0.4 * f), Math.min(1, amp)], 4 * i);
            W.set([s.front ? 1 : 0, 0.55], 2 * i);
        });
        draw(P.sources, src, { Q, W, count: Math.min(all.length, sh.MAX_SOURCES), dom });

        const a = (lean * Math.PI) / 180;
        const upV = [Math.sin(a), Math.cos(a)];
        const S = new Float32Array(4 * sh.MAX_STROKES);
        const V = new Float32Array(4 * sh.MAX_STROKES);
        strokes.forEach((k, i) => {
            S.set(k.s, 4 * i);
            V.set(k.v, 4 * i);
        });
        draw(
            P.air,
            airTo,
            { dom, texel, dt, lift: LIFT, t: clock, swirl: 1.1, rough: 10, wind, up: upV, S, V, strokes: strokes.length },
            { air: air.tex[0]!, smoke: smoke.tex[0]!, src: src.tex[0]! }
        );
        strokes = [];
        [air, airTo] = [airTo, air];
        draw(P.diverge, div, { texel, swell: 0.03 }, { air: air.tex[0]!, smoke: smoke.tex[0]! });
        for (let i = 0; i < PRESSURE_PASSES; i++) {
            draw(P.press, pressTo, { texel }, { press: press.tex[0]!, div: div.tex[0]! });
            [press, pressTo] = [pressTo, press];
        }
        draw(P.project, airTo, { texel }, { press: press.tex[0]!, air: air.tex[0]! });
        [air, airTo] = [airTo, air];
        draw(P.carry, smokeTo, { dom, dt, life, t: clock, up: upV, tall: h, foot: FOOT_Y }, { air: air.tex[0]!, smoke: smoke.tex[0]!, src: src.tex[0]! });
        [smoke, smokeTo] = [smokeTo, smoke];

        sparks.step(dt, {
            rate: (0.35 + 0.55 * level) * heat * heat,
            up: a,
            wind: wind * unit * 0.35,
            from: () => {
                const s = sources[Math.floor(R() * sources.length)];
                if (!s) return null;
                return [(s.x - FOOT_X + rr(-0.12, 0.12)) * unit, (FOOT_DROP - (s.y - FOOT_Y) - rr(0.1, 0.5) * tall) * unit];
            },
            scale: 0.7 + 0.1 * level,
        });
    }

    function paint(): void {
        if (woodFade < 1) woodFade = Math.min(1, woodFade + STEP_S / WOOD_FADE_S);
        draw(P.glow, glow, {}, { smoke: smoke.tex[0]! });
        gl.bindTexture(gl.TEXTURE_2D, glow.tex[0]!);
        gl.generateMipmap(gl.TEXTURE_2D);
        if (!wood || !woodLit) return;
        if (sinceLit >= WOOD_LIT_EVERY) {
            sinceLit = 0;
            const was = woodWas ?? wood;
            // Out, the coals stay a long while.
            const coals = (1.25 - 0.35 * heat) * (0.6 + 0.4 * lit) * (1 + 0.9 * blown);
            draw(
                P.lit,
                woodLit,
                { view, fade: woodFade, woodTop: WOOD_TOP, t: clock, heat, coals, burnt: 1 - left, tall, ember: coals },
                {
                    glow: glow.tex[0]!,
                    a0: wood.tex[0]!,
                    a1: wood.tex[1]!,
                    a2: wood.tex[2]!,
                    b0: was.tex[0]!,
                    b1: was.tex[1]!,
                    b2: was.tex[2]!,
                }
            );
        }
        draw(
            P.fire,
            null,
            { dom, px: [1 / woodLit.w, 1 / woodLit.h], t: clock, woodTop: WOOD_TOP },
            { smoke: smoke.tex[0]!, glow: glow.tex[0]!, lit: woodLit.tex[0]!, edge: woodLit.tex[1]! }
        );
        sparks.draw();
        const flick = 0.82 + 0.3 * (n(clock * 2.3) - 0.5) + 0.2 * (n(clock * 5.7 + 80) - 0.5);
        glowEl.style.opacity = clamp((0.16 + heat * (0.35 + 0.13 * tall + 0.4 * flaring)) * flick, 0, 1).toFixed(3);
    }

    let raf = 0;
    let last = performance.now();
    const lighted = last;
    let acc = 0;
    let place: { x: number; y: number } | null = null;

    function frame(now: number): void {
        raf = requestAnimationFrame(frame);
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        slowFor = dt > SLOW_FRAME_S ? slowFor + dt : Math.max(0, slowFor - dt);
        if (slowFor > SLOW_FOR_S && dull < SHARP.length - 1) {
            slowFor = 0;
            dull++;
            fit();
        }
        if (now - burnRead > BURN_POLL_MS) {
            burnRead = now;
            burn = burnNow();
        }
        drawWoodStrip();
        // Carried about, it feels the air it moves through.
        const r = host.getBoundingClientRect();
        if (place && dt > 0 && now - lighted > SETTLE_MS) {
            const vx = (r.left - place.x) / dt / unit;
            if (Math.abs(vx) < 40) dragWind = clamp(dragWind - vx * 0.5, -9, 9);
        }
        place = { x: r.left, y: r.top };
        acc += dt;
        let stepped = false;
        while (acc >= STEP_S * 0.98) {
            acc -= STEP_S;
            step();
            stepped = true;
        }
        if (acc < 0) acc = 0;
        if (stepped) paint();
    }

    window.addEventListener('resize', fit, { passive: true });
    fit();
    drawWoodStrip();
    // It is already burning when it is lit.
    for (let i = 0; i < 70; i++) step();
    raf = requestAnimationFrame(frame);

    return {
        feed(to) {
            const next = clamp(Math.round(to), 0, CAMPFIRE_TOP_LEVEL);
            if (next === level) return;
            const more = next > level;
            level = next;
            leaving = sources.slice(0, sh.MAX_SOURCES / 2);
            sources = sourcesFor(level);
            came = 0;
            drawWood();
            if (more) {
                sparks.shower(10 + 6 * level);
                flaring = Math.max(flaring, 0.35);
            }
        },
        puff() {
            gust = (R() < 0.5 ? -1 : 1) * rr(5, 8);
            blown = 1;
        },
        flare() {
            flaring = 1;
            blown = 1;
            sparks.shower(55);
        },
        stop() {
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', fit);
            canvas.removeEventListener('webglcontextlost', onLost);
            stopStrokes();
            up.stop();
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            root.remove();
        },
    };
}
