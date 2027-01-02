/**
 * What the particle kinds put in the sky rather than fly: the night sky that
 * snow falls on in the dark theme and the winter sky it falls on in the light,
 * stars, meteors, string lights, and the overcast rain brings. All of it in
 * one layer behind the particles (embers.ts skyLayer).
 */

import type { Stroke } from './ember-stir.js';
import { watchStrokes } from './ember-stir.js';

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const pick = <T>(a: readonly T[]): T => a[Math.floor(R() * a.length)]!;
const fmt = (n: number): string => n.toFixed(1);

/** How dark the overcast gets with each level of rain. */
const OVERCAST: readonly number[] = [0, 0.16, 0.21, 0.26, 0.32];
/** Mean seconds between meteors per level: a third as long with each. */
const METEOR_MEAN_S: readonly number[] = [0, 9, 3, 1, 1 / 3];

/** Stars' colours, as r g b. */
const STAR_COLOURS = ['244 239 230', '223 231 255', '255 233 196'];
/** The share of stars that twinkle, each on its own, and the most that do;
 *  the rest are steady, or in one of two groups that breathe as one. */
const STAR_TWINKLE_SHARE = 0.05;
const STAR_TWINKLE_MAX = 10;
const STAR_FADE_MS = 1800;
const METEOR_COLOURS = ['#fff1cc', '#fff1cc', '#d6ffe0', '#ffd8a8'];

/** String lights' bulbs, as [glass, the lighter tint it burns at inside]: the
 *  brand's magenta, amber and orange, and a green and a blue that sit with
 *  them. */
const BULBS: readonly (readonly [string, string])[] = [
    ['#e71f75', '#ff9cc4'],
    ['#fba715', '#ffe08a'],
    ['#4f93ee', '#bcd8ff'],
    ['#f18123', '#ffc690'],
    ['#3cbf7a', '#aef0ca'],
];
/** The fairy lights' warm white and amber. */
const FAIRY: readonly string[] = ['#ffedb8', '#ffedb8', '#ffc766'];
/** A bulb hanging from its socket at 0,0, pointing down: the level control's
 *  bulb, 7px wide; BULB_MID is the middle of its glass. */
const BULB_GLASS = 'M0 2.4c2.25 0 3.5 2 3.5 4.25S1.88 11.78 0 11.78s-3.5-2.88-3.5-5.13S-2.25 2.4 0 2.4z';
const BULB_MID = 7.2;
/** How long a piece takes to hang or come down, ms. */
const LIGHTS_FADE_MS = 1000;
/** The burst: a wave of light running round at this many px/s, this many
 *  times, each bulb glowing for CHASE_GLOW_MS as it passes. */
const CHASE_SPEED = 750;
const CHASE_PASSES = 3;
const CHASE_GLOW_MS = 900;
/** How soon a swung strand settles: its damping ratio. */
const SWING_DAMPING = 0.18;
const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export interface Sky {
    nightSky(on: boolean): void;
    winterSky(on: boolean): void;
    /** Whether the night sky's bands rise from the sea's horizon or from the
     *  foot of the screen. */
    atSea(on: boolean): void;
    overcast(level: number): void;
    stars(count: number): void;
    /** Meteors at a level's rate, times `share` (the timer's ebb); 0 stops them. */
    meteors(level: number, share: number): void;
    /** A shower: many at once, over a few seconds. */
    meteorShower(count: number): void;
    /** String lights for a level (lightsPlan), lit to `share`. */
    lights(level: number, share: number): void;
    /** A wave of light running round the strings. */
    chase(): void;
    /** Take down everything but the night and winter skies and the overcast,
     *  which fade. */
    clear(): void;
}

export function createSky(host: HTMLElement): Sky {
    const night = document.createElement('div');
    night.className = 'ember-night-sky';
    const winter = document.createElement('div');
    winter.className = 'ember-winter-sky';
    const cloud = document.createElement('div');
    cloud.className = 'ember-overcast';
    // Steady, and two breathing slowly out of step: three layers, not a
    // twinkle per star.
    const starLayers = [0, 1, 2].map((i) => {
        const layer = document.createElement('div');
        layer.className = `ember-stars ember-stars-${i}`;
        return layer;
    });
    host.append(night, winter, cloud, ...starLayers);
    const shining: HTMLElement[] = [];
    let twinklers = 0;

    let meteorTimer: ReturnType<typeof setTimeout> | null = null;
    let meteorMean = 0;
    let radiant: { x: number; y: number } | null = null;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let lightsWrap: HTMLElement | null = null;
    /** The pieces of string lights up, by key, and what they were hung from. */
    const hung = new Map<string, { el: HTMLElement; piece: LightPiece }>();
    let hungFor = { w: 0, h: 0, top: 0 };
    const look: LightsLook = { phase: [R() * TAU, R() * TAU], colour: Math.floor(R() * BULBS.length) };
    const swayOf = new Map<string, { ms: number; at: number }>();
    /** What a pointer swept through has set swinging, by what it hangs from
     *  (a swag's key, or a side), in degrees and degrees a second. */
    const swinging = new Map<string, { angle: number; speed: number }>();
    let swingFrame = 0;
    let swungAt = 0;
    let stopFeeling: (() => void) | null = null;

    const later = (fn: () => void, ms: number): void => {
        const id = setTimeout(() => {
            timers.delete(id);
            fn();
        }, ms);
        timers.add(id);
    };

    /** One meteor, out from the shower's radiant, gone in about a second: it
     *  brightens and fades as it goes, its tail drawn out behind it. About one
     *  in eight is brighter and longer. */
    function meteor(fast = false): void {
        const w = window.innerWidth;
        const h = window.innerHeight;
        radiant ??= { x: rr(0.15, 0.85) * w, y: -rr(0.2, 0.5) * h };
        const sx = rr(0.05, 0.95) * w;
        const sy = rr(0.03, 0.62) * h;
        const ang = (Math.atan2(sy - radiant.y, sx - radiant.x) * 180) / Math.PI;
        const bright = R() < 0.12;
        const peak = bright ? 1 : rr(0.45, 0.85);
        const len = rr(110, 240) * (fast ? 1.3 : 1) * (bright ? 1.4 : 1);
        const tail = len * rr(0.5, 0.75);
        const el = document.createElement('span');
        el.className = bright ? 'ember-meteor bright' : 'ember-meteor';
        el.style.width = `${tail}px`;
        el.style.left = `${sx - tail}px`;
        el.style.top = `${sy}px`;
        el.style.setProperty('--c', pick(METEOR_COLOURS));
        // The tail alone stretches: scaled with it, the round head is a flat
        // dash across its own path.
        const streak = document.createElement('i');
        el.appendChild(streak);
        host.appendChild(el);
        const timing = { duration: rr(650, 1100) * (fast ? 0.75 : 1) * (bright ? 1.25 : 1) };
        const at = (x: number): string => `rotate(${fmt(ang)}deg) translateX(${fmt(x)}px)`;
        // One speed the whole way: eased stretch by stretch, it lurched where
        // they met. The tail grows from where it began, then keeps its length.
        streak.animate(
            [
                { offset: 0, transform: 'scaleX(0.02)' },
                { offset: tail / len, transform: 'scaleX(1)' },
                { offset: 1, transform: 'scaleX(1)' },
            ],
            timing
        );
        el.animate({ transform: [at(0), at(len)] }, timing);
        el.animate(
            [
                { offset: 0, opacity: 0, easing: 'ease-out' },
                { offset: 0.35, opacity: peak, easing: 'ease-in-out' },
                { offset: 1, opacity: 0 },
            ],
            timing
        ).onfinish = () => el.remove();
    }

    function nextMeteor(): void {
        if (!meteorMean) return;
        meteorTimer = setTimeout(() => {
            meteor();
            nextMeteor();
        }, -Math.log(1 - R()) * meteorMean * 1000);
    }

    /** Stars to `count`, many faint and a few bright. The new ones fade in
     *  together, in a layer of their own within each group, and the ones too
     *  many, picked at random, are moved into one that fades out: a fade per
     *  star was hundreds of animated layers at once. */
    function stars(count: number): void {
        if (count > shining.length) {
            const batch: (HTMLElement | null)[] = [null, null, null];
            while (shining.length < count) {
                const s = document.createElement('span');
                const twinkle = twinklers < STAR_TWINKLE_MAX && R() < STAR_TWINKLE_SHARE;
                const b = twinkle ? rr(0.4, 1) : R() ** 2.4;
                const size = 0.9 + 1.4 * b;
                const c = pick(STAR_COLOURS);
                s.className = b > 0.75 ? 'ember-star bright' : 'ember-star';
                s.style.cssText = `left:${fmt(rr(0, 100))}%;top:${fmt(rr(0, 88))}%;width:${fmt(size)}px;height:${fmt(size)}px;background:rgb(${c} / ${(0.25 + 0.75 * b).toFixed(2)});--c:rgb(${c} / 0.5)`;
                if (twinkle) {
                    twinklers++;
                    s.classList.add('twinkle');
                    s.style.setProperty('--d', `${fmt(rr(3, 6))}s`);
                    s.style.setProperty('--dl', `-${fmt(rr(0, 6))}s`);
                }
                const g = twinkle || R() < 0.45 ? 0 : R() < 0.5 ? 1 : 2;
                s.dataset['g'] = String(g);
                batch[g] ??= starBatch(g, [0, 1], 'ease-out');
                batch[g].appendChild(s);
                shining.push(s);
            }
            return;
        }
        if (count === shining.length) return;
        const leaving: (HTMLElement | null)[] = [null, null, null];
        while (shining.length > count) {
            const s = shining.splice(Math.floor(R() * shining.length), 1)[0]!;
            if (s.classList.contains('twinkle')) twinklers--;
            const g = Number(s.dataset['g']);
            leaving[g] ??= starBatch(g, [1, 0], 'ease-in', true);
            leaving[g].appendChild(s);
        }
        for (const layer of starLayers) {
            layer.querySelectorAll(':scope > .ember-star-batch:empty').forEach((el) => el.remove());
        }
    }

    /** A layer in star group `g` fading `opacity` over STAR_FADE_MS, gone
     *  after if it is `leaving`. */
    function starBatch(g: number, opacity: [number, number], easing: string, leaving = false): HTMLElement {
        const batch = document.createElement('div');
        batch.className = 'ember-star-batch';
        starLayers[g]!.appendChild(batch);
        const fade = batch.animate({ opacity }, { duration: STAR_FADE_MS, easing, fill: leaving ? 'forwards' : 'none' });
        if (leaving) fade.onfinish = () => batch.remove();
        return batch;
    }

    /** Hang one piece of string lights: it unrolls down from its pin. */
    function hang(p: LightPiece): HTMLElement {
        const el = document.createElement('div');
        el.className = `ember-swag is-${p.strand}`;
        const origin = `${fmt(p.pinX)}px ${fmt(p.pinY)}px`;
        el.style.cssText = `left:${fmt(p.x)}px;top:${fmt(p.y)}px;width:${fmt(p.w)}px;height:${fmt(p.h)}px;transform-origin:${origin}`;
        const inner = document.createElement('div');
        inner.className = 'ember-swag-hang';
        inner.style.transformOrigin = origin;
        inner.innerHTML = piecesSVG(p) + glintSVG(p);
        el.appendChild(inner);
        // A side's two pieces, and fairy lights and what they are wound round,
        // sway as one: the same pace from the same start.
        const key = p.side ?? p.host ?? p.key;
        let sway = swayOf.get(key);
        if (!sway) {
            sway = { ms: p.side ? rr(6500, 9000) : rr(4500, 7000), at: performance.now() - rr(0, 9000) };
            swayOf.set(key, sway);
        }
        const swing = inner.animate(
            p.side
                ? [{ transform: 'rotate(-0.25deg)' }, { transform: 'rotate(0.25deg)' }]
                : [{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.965)' }],
            { duration: sway.ms, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out' }
        );
        swing.startTime = sway.at;
        el.animate(
            [
                { opacity: 0, clipPath: 'inset(0 0 100% 0)' },
                { opacity: 1, clipPath: 'inset(0 0 0% 0)' },
            ],
            { duration: LIGHTS_FADE_MS, easing: 'ease-out' }
        );
        return el;
    }

    function takeDown(el: HTMLElement): void {
        el.animate({ opacity: 0 }, { duration: LIGHTS_FADE_MS * 0.8, easing: 'ease-in', fill: 'forwards' }).onfinish = () =>
            el.remove();
    }

    function lights(level: number, share: number): void {
        if (level < 1 && !hung.size) return;
        const w = window.innerWidth;
        const h = window.innerHeight;
        if (w !== hungFor.w || h !== hungFor.h) {
            hung.forEach(({ el }) => takeDown(el));
            hung.clear();
            hungFor = { w, h, top: document.querySelector('.nav')?.getBoundingClientRect().bottom ?? 0 };
        }
        const plan = lightsPlan(level, w, h, hungFor.top, look);
        const keys = new Set(plan.map((p) => p.key));
        for (const [key, { el }] of hung) {
            if (keys.has(key)) continue;
            takeDown(el);
            hung.delete(key);
        }
        if (plan.length && !lightsWrap) {
            lightsWrap = document.createElement('div');
            lightsWrap.className = 'ember-lights';
            host.appendChild(lightsWrap);
        }
        for (const piece of plan) {
            if (hung.has(piece.key)) continue;
            const el = hang(piece);
            lightsWrap!.appendChild(el);
            hung.set(piece.key, { el, piece });
        }
        if (lightsWrap) lightsWrap.style.opacity = String(share);
        if (hung.size && !stopFeeling) stopFeeling = watchStrokes(feel);
        else if (!hung.size && stopFeeling) {
            stopFeeling();
            stopFeeling = null;
        }
    }

    /** A pointer or finger swept fast through a strand sets it swinging: a
     *  swag sideways under its pins, a side about its top. */
    function feel(s: Stroke, strength: number): void {
        for (const { piece: p } of hung.values()) {
            if (p.strand === 'fairy' || !p.bulbs.some((b) => nearStroke(p.x + b.x, p.y + b.y, s))) continue;
            const key = p.side ?? p.key;
            const sw = swinging.get(key) ?? { angle: 0, speed: 0 };
            sw.speed = clamp(sw.speed + clamp(s.vx / 1500, -1, 1) * strength * (p.side ? 8 : 30), -60, 60);
            swinging.set(key, sw);
        }
        if (swinging.size && !swingFrame) {
            swungAt = performance.now();
            swingFrame = requestAnimationFrame(swing);
        }
    }

    function swing(now: number): void {
        const dt = Math.min(0.05, (now - swungAt) / 1000);
        swungAt = now;
        for (const [key, sw] of swinging) {
            const side = key === 'left' || key === 'right';
            const w = TAU / (side ? 2.6 : 1.6);
            const most = side ? 1.5 : 7;
            sw.speed += (-w * w * sw.angle - 2 * SWING_DAMPING * w * sw.speed) * dt;
            sw.angle = clamp(sw.angle + sw.speed * dt, -most, most);
            const still = Math.abs(sw.angle) < 0.02 && Math.abs(sw.speed) < 0.05;
            if (still) swinging.delete(key);
            const transform = still ? '' : `${side ? 'rotate' : 'skewX'}(${sw.angle.toFixed(3)}deg)`;
            for (const { el, piece } of hung.values()) {
                if ((piece.side ?? piece.host ?? piece.key) === key) el.style.transform = transform;
            }
        }
        swingFrame = swinging.size ? requestAnimationFrame(swing) : 0;
    }

    /** One wave of light round the run, a few times over: up the left side,
     *  along the top and down the right, every strand together. */
    function chase(): void {
        if (!hung.size) return;
        const { w, top } = hungFor;
        let sideH = 0;
        for (const { piece: p } of hung.values()) {
            if (p.side) for (const b of p.bulbs) sideH = Math.max(sideH, p.y + b.y - top);
        }
        const along = (p: LightPiece, b: LightBulb): number => {
            const x = p.x + b.x;
            const y = p.y + b.y - top;
            return p.side === 'left' ? sideH - y : p.side === 'right' ? sideH + w + y : sideH + x;
        };
        const pass = ((2 * sideH + w) / CHASE_SPEED) * 1000 + CHASE_GLOW_MS;
        const glow: Keyframe[] = [
            { offset: 0, opacity: 0, easing: 'ease-out' },
            { offset: 220 / pass, opacity: 1, easing: 'ease-in-out' },
            { offset: CHASE_GLOW_MS / pass, opacity: 0 },
            { offset: 1, opacity: 0 },
        ];
        for (const { el, piece: p } of hung.values()) {
            const inner = el.firstElementChild as HTMLElement;
            inner.querySelector(':scope > .ember-chase')?.remove();
            inner.insertAdjacentHTML('beforeend', chaseSVG(p));
            const lit = inner.lastElementChild!.children;
            p.bulbs.forEach((b, i) => {
                lit[i]?.animate(glow, {
                    duration: pass,
                    delay: (along(p, b) / CHASE_SPEED) * 1000,
                    iterations: CHASE_PASSES,
                });
            });
        }
        later(
            () => hung.forEach(({ el }) => el.querySelector('.ember-chase')?.remove()),
            ((2 * sideH + w) / CHASE_SPEED) * 1000 + pass * CHASE_PASSES
        );
    }

    return {
        nightSky(on) {
            night.classList.toggle('shown', on);
        },
        winterSky(on) {
            winter.classList.toggle('shown', on);
        },
        atSea(on) {
            night.classList.toggle('at-sea', on);
        },
        overcast(level) {
            cloud.style.opacity = String(OVERCAST[Math.min(level, 4)] ?? 0);
        },
        stars,
        meteors(level, share) {
            const mean = share > 0 ? (METEOR_MEAN_S[Math.min(level, 4)] ?? 0) / share : 0;
            if (mean === meteorMean) return;
            const was = meteorMean;
            meteorMean = mean;
            if (meteorTimer) clearTimeout(meteorTimer);
            meteorTimer = null;
            // The first comes soon after they start, not a whole wait later.
            if (mean && !was) later(meteor, rr(600, 2500));
            nextMeteor();
        },
        meteorShower(count) {
            for (let i = 0; i < count; i++) later(() => meteor(true), R() * 6000);
        },
        lights,
        chase,
        clear() {
            meteorMean = 0;
            if (meteorTimer) clearTimeout(meteorTimer);
            meteorTimer = null;
            radiant = null;
            timers.forEach(clearTimeout);
            timers.clear();
            hung.clear();
            swayOf.clear();
            swinging.clear();
            cancelAnimationFrame(swingFrame);
            swingFrame = 0;
            stopFeeling?.();
            stopFeeling = null;
            hungFor = { w: 0, h: 0, top: 0 };
            lightsWrap?.remove();
            lightsWrap = null;
            shining.length = 0;
            twinklers = 0;
            starLayers.forEach((layer) => layer.replaceChildren());
            host.querySelectorAll(':scope > .ember-meteor').forEach((el) => el.remove());
        },
    };
}

export interface LightBulb {
    /** Its socket, in its piece's box. */
    x: number;
    y: number;
    /** Degrees it hangs off straight down, clockwise. */
    turn: number;
    /** Index into BULBS (or FAIRY). */
    colour: number;
}

/** One piece of string lights: a swag between two pins under the top bar, the
 *  upper or lower half of a side's strand, or a run of fairy lights. Each is
 *  its own element, hung and taken down on its own. */
export interface LightPiece {
    key: string;
    strand: 'front' | 'back' | 'fairy';
    /** The side it hangs down, if it does. */
    side: 'left' | 'right' | null;
    /** The piece it is wound round, and sways with. */
    host: string | null;
    /** Its box on screen; the rest is in the box. */
    x: number;
    y: number;
    w: number;
    h: number;
    /** What it hangs from, and sways about. */
    pinX: number;
    pinY: number;
    wire: string;
    bulbs: LightBulb[];
    /** Of a bulb's size. */
    scale: number;
}

/** A session's own choices for its lights, so what a level adds later matches
 *  what is already up. */
export interface LightsLook {
    /** Where each side's wave starts. */
    phase: readonly [number, number];
    /** The first bulb's colour. */
    colour: number;
}

/**
 * String lights framing a `w` x `h` screen under a top bar ending at `top`.
 * Each level adds to the last, and what a level has is the same at every
 * level above it, so going up only hangs more and nothing moves:
 * 1, one strand across the top in shallow swags; 2, it runs down both sides
 * to about halfway; 3, the sides reach nearly to the controls, and a second
 * strand hangs deeper behind the first with smaller bulbs; 4, a fine strand
 * of fairy lights wound round the first.
 */
export function lightsPlan(level: number, w: number, h: number, top: number, look: LightsLook): LightPiece[] {
    if (level < 1) return [];
    const phone = w < 640;
    const inset = phone ? 11 : 20;
    const spacing = clamp(w * 0.05, 44, 58);
    const n = Math.max(2, Math.round(w / 370));
    const sw = (w - 2 * inset) / n;
    const sag = Math.min(phone ? 32 : 62, sw * 0.17);
    const y0 = top + 1;
    // Clear of the controls at the foot.
    const bottom = h - (phone ? 190 : 130);
    const pieces: LightPiece[] = [];
    const scale = phone ? 0.85 : 1;
    // Each with the line of its wire, for the egg's fairy lights to wind round.
    const front: [LightPiece, Point[]][] = [];
    let colour = look.colour;
    for (let i = 0; i < n; i++) {
        const hung = swag(`front${i}`, 'front', inset + i * sw, y0, sw, sag, spacing, scale, colour, 0);
        front.push(hung);
        colour += hung[0].bulbs.length;
    }
    if (level >= 2) {
        const mid = y0 + (bottom - y0) / 2;
        (['left', 'right'] as const).forEach((side, k) => {
            const sx = side === 'left' ? inset : w - inset;
            const [upper, lower] = strandDown(side, sx, y0, mid, bottom, spacing, scale, look.phase[k]!, look.colour + 3 + k);
            front.push(upper);
            if (level >= 3 && lower) front.push(lower);
        });
    }
    pieces.push(...front.map(([piece]) => piece));
    if (level >= 3) {
        // Its bulbs stay off the ends, clear of the front strand's at the pins.
        colour = look.colour + 2;
        for (let i = 0; i < n; i++) {
            const [piece] = swag(`back${i}`, 'back', inset + i * sw, y0, sw, sag * 1.6, spacing * 0.72, scale * 0.72, colour, 0.14);
            pieces.push(piece);
            colour += piece.bulbs.length;
        }
    }
    if (level >= 4) pieces.push(...front.map(([piece, line]) => fairyRound(piece, line)));
    return pieces;
}

type Point = readonly [number, number];

/** A swag from (x0, y0), `sw` across, sagging `sag` at its middle, a bulb every
 *  `spacing` px along it but the `bare` share at each end, each turned half
 *  the wire's slope; and its wire's line. */
function swag(
    key: string,
    strand: 'front' | 'back',
    x0: number,
    y0: number,
    sw: number,
    sag: number,
    spacing: number,
    scale: number,
    colour: number,
    bare: number
): [LightPiece, Point[]] {
    const pad = 18;
    const at = (x: number): number => 4 * sag * (x / sw) * (1 - x / sw);
    const steps = 64;
    const arc = [0];
    for (let i = 1; i <= steps; i++) {
        arc.push(arc[i - 1]! + Math.hypot(sw / steps, at((i * sw) / steps) - at(((i - 1) * sw) / steps)));
    }
    const len = arc[steps]!;
    const m = Math.max(1, Math.round((len * (1 - 2 * bare)) / spacing));
    const bulbs: LightBulb[] = [];
    for (let j = 0; j < m; j++) {
        const s = (bare + ((1 - 2 * bare) * (j + 0.5)) / m) * len;
        let i = 1;
        while (i < steps && arc[i]! < s) i++;
        const x = ((i - 1 + (s - arc[i - 1]!) / (arc[i]! - arc[i - 1]!)) * sw) / steps;
        const slope = (4 * sag * (1 - (2 * x) / sw)) / sw;
        bulbs.push({ x: pad + x, y: pad + at(x), turn: (Math.atan(slope) * 90) / Math.PI, colour: colour + j });
    }
    const line: Point[] = [];
    for (let i = 0; i <= steps; i++) line.push([pad + (i * sw) / steps, pad + at((i * sw) / steps)]);
    const piece: LightPiece = {
        key,
        strand,
        side: null,
        host: null,
        x: x0 - pad,
        y: y0 - pad,
        w: sw + 2 * pad,
        h: sag + 2 * pad + 14 * scale,
        pinX: pad + sw / 2,
        pinY: pad,
        wire: `M${fmt(pad)} ${fmt(pad)}Q${fmt(pad + sw / 2)} ${fmt(pad + 2 * sag)} ${fmt(pad + sw)} ${fmt(pad)}`,
        bulbs,
        scale,
    };
    return [piece, line];
}

/** A side's strand, hanging from (sx, y0) to about `bottom` with a slight
 *  wave, its bulbs turned out and in by turns: the half above `mid`, and the
 *  rest, which hangs on from where the first ends. */
function strandDown(
    side: 'left' | 'right',
    sx: number,
    y0: number,
    mid: number,
    bottom: number,
    spacing: number,
    scale: number,
    phase: number,
    colour: number
): [[LightPiece, Point[]], [LightPiece, Point[]] | null] {
    const wave = 3;
    const wx = (y: number): number => sx + wave * (Math.sin(phase + (TAU * (y - y0)) / 210) - Math.sin(phase));
    const out = side === 'left' ? 1 : -1;
    const sockets: { x: number; y: number; turn: number; colour: number }[] = [];
    for (let j = 0, y = y0 + 30; y < bottom; j++, y += spacing) {
        sockets.push({ x: wx(y), y, turn: (j % 2 ? -38 : 38) * out, colour: colour + j * 2 });
    }
    const upper = sockets.filter((b) => b.y < mid);
    const lower = sockets.filter((b) => b.y >= mid);
    const pad = 22;
    const piece = (key: string, from: number, bulbs: typeof sockets): [LightPiece, Point[]] => {
        const to = bulbs[bulbs.length - 1]!.y + 1;
        const x = sx - pad - wave;
        const y = from - 4;
        const line: Point[] = [];
        for (let yy = from; ; yy = Math.min(to, yy + 6)) {
            line.push([wx(yy) - x, yy - y]);
            if (yy >= to) break;
        }
        const wire = line.map(([px, py], i) => `${i ? 'L' : 'M'}${fmt(px)} ${fmt(py)}`).join('');
        const p: LightPiece = {
            key,
            strand: 'front',
            side,
            host: null,
            x,
            y,
            w: 2 * (pad + wave),
            h: to - y + 14 * scale + pad,
            pinX: sx - x,
            pinY: y0 - y,
            wire,
            bulbs: bulbs.map((b) => ({ ...b, x: b.x - x, y: b.y - y })),
            scale,
        };
        return [p, line];
    };
    const first = piece(`${side}0`, y0, upper);
    const last = lower.length ? piece(`${side}1`, upper[upper.length - 1]!.y + 1, lower) : null;
    return [first, last];
}

/** The egg's fairy lights round a piece of the front strand: a fine wire
 *  winding about its `line`, a tiny light at each turn. */
function fairyRound(host: LightPiece, line: readonly Point[]): LightPiece {
    const turn = 17;
    const reach = 3;
    const bulbs: LightBulb[] = [];
    let wire = '';
    let along = 0;
    let next = turn / 2;
    for (let i = 0; i < line.length - 1; i++) {
        const [ax, ay] = line[i]!;
        const [bx, by] = line[i + 1]!;
        const seg = Math.hypot(bx - ax, by - ay);
        const nx = -(by - ay) / seg;
        const ny = (bx - ax) / seg;
        for (let d = 0; d < seg; d += 2) {
            const s = along + d;
            const off = reach * Math.sin((Math.PI * s) / turn);
            const px = ax + ((bx - ax) * d) / seg + nx * off;
            const py = ay + ((by - ay) * d) / seg + ny * off;
            wire += `${wire ? 'L' : 'M'}${fmt(px)} ${fmt(py)}`;
            if (s >= next) {
                bulbs.push({ x: px, y: py, turn: 0, colour: bulbs.length % FAIRY.length });
                next += turn;
            }
        }
        along += seg;
    }
    return { ...host, key: `fairy-${host.key}`, strand: 'fairy', host: host.key, wire, bulbs, scale: 1 };
}

const bulbAt = (p: LightPiece, b: LightBulb): string =>
    `translate(${fmt(b.x)} ${fmt(b.y)}) rotate(${fmt(b.turn)}) scale(${p.scale})`;

/** A piece's wire, its bulbs, and a small flat halo round each. */
function piecesSVG(p: LightPiece): string {
    let halos = '';
    let glass = '';
    for (const b of p.bulbs) {
        if (p.strand === 'fairy') {
            const c = FAIRY[b.colour % FAIRY.length]!;
            halos += `<circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="3" fill="${c}" fill-opacity=".16"/>`;
            glass += `<circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="1.1" fill="${c}"/>`;
            continue;
        }
        const [c, tint] = BULBS[b.colour % BULBS.length]!;
        halos += `<g transform="${bulbAt(p, b)}" fill="${c}"><circle cy="${BULB_MID}" r="11" fill-opacity=".07"/><circle cy="${BULB_MID}" r="6.5" fill-opacity=".15"/></g>`;
        glass += `<g transform="${bulbAt(p, b)}"><rect class="ember-socket" x="-1.9" y="-.6" width="3.8" height="3.4" rx=".7"/><path d="${BULB_GLASS}" fill="${c}"/><ellipse cy="7.7" rx="1.7" ry="2.6" fill="${tint}"/></g>`;
    }
    return `<svg viewBox="0 0 ${fmt(p.w)} ${fmt(p.h)}" aria-hidden="true">${halos}<path class="ember-wire" d="${p.wire}"/>${glass}</svg>`;
}

/** A third of a piece's bulbs, brighter: a layer that comes and goes slowly,
 *  for a twinkle without one animation per bulb. */
function glintSVG(p: LightPiece): string {
    const which = Math.floor(R() * 3);
    let lit = '';
    p.bulbs.forEach((b, i) => {
        if ((i + which) % 3) return;
        if (p.strand === 'fairy') {
            lit += `<circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="2" fill="${FAIRY[0]}" fill-opacity=".4"/>`;
            return;
        }
        const tint = BULBS[b.colour % BULBS.length]![1];
        lit += `<g transform="${bulbAt(p, b)}" fill="${tint}"><circle cy="${BULB_MID}" r="8.5" fill-opacity=".12"/><ellipse cy="7.5" rx="2.4" ry="3.5" fill-opacity=".5"/></g>`;
    });
    if (!lit) return '';
    const d = rr(3, 6);
    return `<svg class="ember-glint" style="--d:${fmt(d)}s;--dl:-${fmt(rr(0, d))}s" viewBox="0 0 ${fmt(p.w)} ${fmt(p.h)}" aria-hidden="true">${lit}</svg>`;
}

/** Every bulb of a piece, lit, for the burst's wave to bring up one by one. */
function chaseSVG(p: LightPiece): string {
    let lit = '';
    for (const b of p.bulbs) {
        if (p.strand === 'fairy') {
            lit += `<g opacity="0"><circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="4" fill="${FAIRY[0]}" fill-opacity=".25"/><circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="1.5" fill="#fff"/></g>`;
            continue;
        }
        const tint = BULBS[b.colour % BULBS.length]![1];
        lit += `<g transform="${bulbAt(p, b)}" fill="${tint}" opacity="0"><circle cy="${BULB_MID}" r="13" fill-opacity=".1"/><circle cy="${BULB_MID}" r="8" fill-opacity=".22"/><ellipse cy="7.5" rx="2.7" ry="3.8" fill-opacity=".9"/></g>`;
    }
    return `<svg class="ember-chase" viewBox="0 0 ${fmt(p.w)} ${fmt(p.h)}" aria-hidden="true">${lit}</svg>`;
}

/** Whether (x, y) is within reach of a stroke's path. */
function nearStroke(x: number, y: number, s: Stroke): boolean {
    const dx = s.bx - s.ax;
    const dy = s.by - s.ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? clamp(((x - s.ax) * dx + (y - s.ay) * dy) / len2, 0, 1) : 0;
    return Math.hypot(x - s.ax - t * dx, y - s.ay - t * dy) < 22;
}
