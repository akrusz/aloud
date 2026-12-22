/**
 * The flights of the particle kinds other than petals and embers (embers.ts
 * flies those): snow, leaves, dandelion seeds, bubbles, fireflies and sky
 * lanterns. Each is a span that flies and a dot inside it that shows, as
 * embers.ts has them, in a box that the stir moves (`particle`); the frames
 * give the span's top-left on screen, and the caller (embers.ts launch) turns
 * them into its flight and its stir path.
 */

/** What a particle's flight is in. */
export interface FlightScene {
    w: number;
    h: number;
    /** The level, for sizes. */
    level: number;
    /** The way the breeze blows. */
    breeze: 1 | -1;
    /** The light theme. */
    day: boolean;
    launch(p: Launch): void;
    /** Put an element that runs its own animations in a layer by depth. */
    place(el: HTMLElement, z: number): void;
    /** Every particle in flight, in all the layers. */
    all(selector: string): HTMLElement[];
    /** Burn one out where it is (embers.ts retireEmber). */
    retire(el: HTMLElement): void;
    later(fn: () => void, ms: number): void;
}

export interface Frame {
    offset: number;
    /** Its top-left on screen, px. */
    x: number;
    y: number;
    opacity: number;
    /** More transform after the translate (a turn, a scale). */
    tail?: string;
}

export interface Launch {
    span: HTMLElement;
    width: number;
    height: number;
    /** Its whole way, which the stir and a pointer find it by; and its flight,
     *  unless it has a `line`. */
    frames: Frame[];
    /** Its flight where the dot sways by itself (swayDot): the frames less
     *  the sway. */
    line?: Frame[];
    timing: KeyframeAnimationOptions;
    burst: boolean;
    /** 0 far to 1 near: the near ones pass in front of the gazed orb or candle. */
    z: number;
    /** It pops where a pointer or finger reaches it, gone at once: this draws
     *  the pop at its centre. */
    pop?: (x: number, y: number) => void;
    /** Its flight ends in a pop where it is, instead of off the screen. */
    popsAtEnd?: boolean;
}

/** How far over its least size a particle runs, per level (embers.ts). */
export const SIZE_RANGE: readonly number[] = [0, 2, 4.25, 6.5, 8];

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const pick = <T>(a: readonly T[]): T => a[Math.floor(R() * a.length)]!;
const TAU = Math.PI * 2;
const fmt = (n: number): string => n.toFixed(1);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A particle's span and the dot in it that shows. The span is a box that
 *  only the stir moves; the flight is on the `.ember-fly` between them. */
export function particle(width: number, height: number, dotClass: string): { span: HTMLElement; dot: HTMLElement } {
    const span = document.createElement('span');
    span.className = 'ember is-box';
    span.style.left = '0';
    span.style.width = `${width}px`;
    span.style.height = `${height}px`;
    const fly = document.createElement('span');
    fly.className = 'ember-fly';
    const dot = document.createElement('span');
    dot.className = `ember-dot ${dotClass}`;
    fly.appendChild(dot);
    span.appendChild(fly);
    return { span, dot };
}

/** Where a dot is off its line, px, its turn, deg, and how far it is squashed
 *  (0 for not), at `th` radians through one turn of its sway. */
type SwayAt = (th: number) => readonly [number, number, number, number?];

/**
 * Sway a particle's dot about its line for as long as it flies: `steps`
 * keyframes for one turn of `period` s, repeating, from `phase` radians in.
 * Folded into the flight, the same sway takes that many keyframes for every
 * turn, a hundred or more in all, and WebKit pays for each keyframe of a
 * flight as it sets out, a few times a second at the egg's level: that chops
 * the frames. A squash goes in the same animation, so a dot has one to tick;
 * `transform` is left to the burning out (embers.ts retireEmber).
 */
function swayDot(dot: HTMLElement, at: SwayAt, period: number, phase: number, steps: number, delay: number): void {
    const frames: Keyframe[] = [];
    const [, , turns, squashes] = at(1);
    for (let k = 0; k <= steps; k++) {
        const [x, y, turn, squash = 0] = at((TAU * k) / steps);
        const f: Keyframe = { offset: k / steps, translate: `${fmt(x)}px ${fmt(y)}px` };
        if (turns) f['rotate'] = `${fmt(turn)}deg`;
        if (squashes) f['scale'] = `${(1 + squash).toFixed(3)} ${(1 - squash).toFixed(3)}`;
        frames.push(f);
    }
    dot.animate(frames, { duration: period * 1000, iterations: Infinity, iterationStart: phase / TAU, delay });
}

/** Down from the top across the whole width, swaying, carried along by the
 *  breeze: snow. */
function fallFrames(
    sc: FlightScene,
    o: { size: number; speed: number; drift: number; sway: number; waveLen: number; opacity: number }
): { frames: Frame[]; ms: number } {
    const steps = 16;
    const y0 = -o.size - 8;
    const y1 = sc.h + 8;
    const ms = ((y1 - y0) / o.speed) * 1000;
    const x0 = rr(Math.min(0, -o.drift), Math.max(sc.w, sc.w - o.drift)) - o.size / 2;
    const waves = (y1 - y0) / o.waveLen;
    const phase = R() * TAU;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const s = Math.sin(phase + f * waves * TAU);
        frames.push({ offset: f, x: x0 + o.drift * f + o.sway * s, y: y0 + (y1 - y0) * f, opacity: o.opacity });
    }
    return { frames, ms };
}

/** Four six-sided flakes, as SVG arms. */
const FLAKES: readonly string[] = (() => {
    const branch = (t: number, l: number): string =>
        `M0 ${-t}l${(0.866 * l).toFixed(2)} ${(-0.5 * l).toFixed(2)}M0 ${-t}l${(-0.866 * l).toFixed(2)} ${(-0.5 * l).toFixed(2)}`;
    const hex = (r: number): string =>
        [0, 1, 2, 3, 4, 5]
            .map((k) => {
                const a = ((k * 60 - 90) * Math.PI) / 180;
                return (k ? 'L' : 'M') + (r * Math.cos(a)).toFixed(2) + ' ' + (r * Math.sin(a)).toFixed(2);
            })
            .join('') + 'Z';
    const kinds: [string, string][] = [
        ['M0 0V-10.5' + branch(3.8, 3.2) + branch(6.3, 2.6) + branch(8.5, 1.6), ''],
        [
            'M0 0V-10.5' +
                (
                    [
                        [2.6, 1.3],
                        [3.8, 2.1],
                        [5, 2.5],
                        [6.2, 2.4],
                        [7.4, 2],
                        [8.5, 1.5],
                        [9.5, 0.9],
                    ] as const
                )
                    .map(([t, l]) => branch(t, l))
                    .join(''),
            '',
        ],
        ['M0-4.6V-10' + branch(8.2, 1.8), hex(4.6) + hex(2.3)],
        ['M0 0V-9.4M-1.5-10.1L0-8.5L1.5-10.1' + branch(5, 2.4), hex(2.2)],
    ];
    return kinds.map(
        ([arm, mid]) =>
            [0, 60, 120, 180, 240, 300].map((r) => `<path d="${arm}" transform="rotate(${r})"/>`).join('') +
            (mid ? `<path d="${mid}"/>` : '')
    );
})();

/** Snow nearer than this (0 far, 1 near) falls as crystals, the rest as soft
 *  round dots. */
const CRYSTAL_DEPTH = 0.58;

/**
 * Snow in depth: far flakes are soft round dots, small, slow and faint; the
 * nearest are six-sided crystals, each tumbling about an axis with a real
 * in-plane part so it turns edge-on now and then. The nearest dots are about
 * as big as the smallest crystals, so there is no seam between them.
 */
export function spawnSnow(sc: FlightScene, delay: number, burst = false): void {
    const z = burst ? rr(0.2, 1) : R() ** 1.3;
    const range = SIZE_RANGE[burst ? 3 : sc.level] ?? 0;
    const crystal = z > CRYSTAL_DEPTH;
    const u = crystal ? (z - CRYSTAL_DEPTH) / (1 - CRYSTAL_DEPTH) : z / CRYSTAL_DEPTH;
    const size = crystal ? 10 + u * (10 + range * 1.5) : (sc.day ? 3 : 2) + u * (3.2 + range * 0.35);
    const { span, dot } = particle(size, size, crystal ? 'is-flake' : 'is-snow');
    if (crystal) {
        const sw = ((0.9 + size * 0.022) * 24) / size;
        dot.innerHTML = `<svg viewBox="-12 -12 24 24" aria-hidden="true"><g stroke-width="${sw.toFixed(2)}">${pick(FLAKES)}</g></svg>`;
        const th = R() * TAU;
        const tilt = rr(0.45, 1);
        const axis = `${fmt(Math.cos(th) * tilt)},${fmt(Math.sin(th) * tilt)},${fmt(rr(-0.5, 0.5))}`;
        const turn = R() < 0.5 ? 360 : -360;
        (dot.firstElementChild as SVGElement).animate(
            [{ transform: `rotate3d(${axis},0deg)` }, { transform: `rotate3d(${axis},${turn}deg)` }],
            { duration: rr(4500, 11000) / (burst ? 2 : 1), iterations: Infinity, delay: -R() * 11000 }
        );
    }
    const { frames, ms } = fallFrames(sc, {
        size,
        speed: burst ? rr(150, 260) : (16 + 44 * z) * rr(0.85, 1.15),
        drift: sc.breeze * (burst ? rr(0.7, 1.1) * sc.w : rr(0.05, 0.16) * sc.h * (0.5 + z)),
        sway: 3 + 18 * z,
        waveLen: rr(160, 300),
        opacity: sc.day ? (crystal ? 1 : 0.8 + 0.2 * u) : crystal ? 0.75 + 0.2 * u : 0.45 + 0.4 * u,
    });
    sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay: burst ? R() * 2500 : delay }, burst, z });
}

const LEAVES = [
    { d: 'M0-11C6-7 7.5 1 0 9C-7.5 1-6-7 0-11Z', v: 'M0-9V12M0-3 3.5-6M0-3-3.5-6M0 2 4-1M0 2-4-1' },
    {
        d: 'M0-11L1.6-6.6 4.4-8.2 3.9-3.6 8.6-5 7.3-1.4 10.4.4 5.6 2.6 6.4 5.6 1.2 4.6.7 6.5-.7 6.5-1.2 4.6-6.4 5.6-5.6 2.6-10.4.4-7.3-1.4-8.6-5-3.9-3.6-4.4-8.2-1.6-6.6Z',
        v: 'M0 12V-9M0 3 7.5-3.5M0 3-7.5-3.5',
    },
    { d: 'M0-9C6-9 9-2 6 4C4 8 1 9 0 9C-1 9-4 8-6 4C-9-2-6-9 0-9Z', v: 'M0-7V12M0 0 4-3M0 0-4-3M0 4 3.5 2M0 4-3.5 2' },
    {
        d: 'M0 4C-5 3-10-2-9.5-7C-6-9.8-2.5-9.5-.6-7.4L0-4.5.6-7.4C2.5-9.5 6-9.8 9.5-7C10-2 5 3 0 4Z',
        v: 'M0 4V12',
        gold: true,
    },
];
const LEAF_COLORS = ['#c4501f', '#e07a22', '#d99a1e', '#a8262e', '#b8652a', '#8f4a24'];

/** Leaves, swinging side to side as they fall; some tumble. */
export function spawnLeaf(sc: FlightScene, delay: number, burst = false): void {
    const z = R();
    const size = burst ? rr(14, 24) : 13 + z * 6 + (SIZE_RANGE[sc.level] ?? 0) * 1.3;
    const shape = pick(LEAVES);
    const color = shape.gold ? '#e8b420' : pick(LEAF_COLORS);
    const { span, dot } = particle(size, size, 'is-leaf');
    dot.innerHTML = `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path d="${shape.d}" fill="${color}" stroke="${color}" stroke-width=".6" stroke-linejoin="round"/><path class="leaf-vein" d="${shape.v}"/></svg>`;
    if (burst || R() < 0.35) {
        (dot.firstElementChild as SVGElement).animate(
            [{ transform: 'rotate3d(1,.2,0,0deg)' }, { transform: 'rotate3d(1,.2,0,360deg)' }],
            { duration: rr(2200, 4500), iterations: Infinity, delay: -R() * 4000 }
        );
    }
    const speed = burst ? rr(110, 190) : rr(38, 62);
    const y0 = -size - 20;
    const y1 = sc.h + size + 20;
    const sec = (y1 - y0) / speed;
    const period = burst ? rr(1, 1.8) : rr(2.4, 4.2);
    const swing = burst ? rr(15, 35) : rr(22, 58);
    const dip = swing * 0.22;
    const rock = rr(18, 42);
    const rot0 = rr(0, 360);
    const drift = sc.breeze * (burst ? rr(0.9, 1.4) * sc.w : rr(0.06, 0.3) * sc.h);
    const x0 = rr(Math.min(0, -drift), Math.max(sc.w, sc.w - drift)) - size / 2;
    const phase = R() * TAU;
    const at: SwayAt = (th) => [swing * Math.sin(th), dip * Math.cos(2 * th), rot0 + rock * Math.sin(th)];
    const steps = Math.min(140, Math.ceil((sec / period) * 10) + 1);
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const [x, y] = at((TAU * f * sec) / period + phase);
        frames.push({ offset: f, x: x0 + drift * f + x, y: y0 + (y1 - y0) * f + y, opacity: 0.95 });
    }
    const wait = burst ? R() * 1800 : delay;
    swayDot(dot, at, period, phase, 10, wait);
    sc.launch({
        span,
        width: size,
        height: size,
        frames,
        line: [
            { offset: 0, x: x0, y: y0, opacity: 0.95 },
            { offset: 1, x: x0 + drift, y: y1, opacity: 0.95 },
        ],
        timing: { duration: sec * 1000, delay: wait },
        burst,
        z,
    });
}

/** The filaments of a seed's tuft: at these sizes more of them, or a wider
 *  fan, run together into a solid white parasol. */
const SEED_FILAMENTS = 13;

function seedSVG(): string {
    let d = '';
    let tips = '';
    const fan = rr(132, 156);
    for (let k = 0; k < SEED_FILAMENTS; k++) {
        const a = ((-90 - fan / 2 + ((k + rr(-0.25, 0.25)) * fan) / (SEED_FILAMENTS - 1)) * Math.PI) / 180;
        const r = rr(7.2, 10);
        const x = (r * Math.cos(a)).toFixed(2);
        const y = (-2 + r * Math.sin(a)).toFixed(2);
        d += `M0-2L${x} ${y}`;
        tips += `<circle class="seed-tip" cx="${x}" cy="${y}" r=".7"/>`;
    }
    return `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path class="seed-under" d="${d}M0-2V8.6"/><path class="seed-fil" d="${d}"/>${tips}<path class="seed-beak" d="M0-2V8.6"/><ellipse class="seed-ach" cx="0" cy="10" rx=".95" ry="2"/></svg>`;
}

/** A seed's size by its depth, before the level's share. */
const seedSize = (z: number): number => 16 + 18 * z;

/** The window width past which seeds fly faster, so a slow one still gets
 *  all the way across within its longest flight. */
const SEED_REF_WIDTH = 1100;

/** A seed's way across on the breeze from (sx, sy), bobbing, tuft first, the
 *  far ones slower and fainter; `out` puffs it outward first, as a blown seed head does. Without a puff it comes with its
 *  bob apart, for swayDot, and its `line`. */
function seedFrames(
    sc: FlightScene,
    size: number,
    z: number,
    sx: number,
    sy: number,
    out: { a: number; r: number } | null
): { frames: Frame[]; ms: number; line: Frame[]; bob: { at: SwayAt; period: number; phase: number } } {
    const speed = (22 + 18 * z) * rr(0.9, 1.1) * Math.max(1, sc.w / SEED_REF_WIDTH);
    const rise = rr(-8, 3);
    const opacity = 0.65 + 0.3 * z;
    const edge = sc.breeze > 0 ? sc.w + 20 - sx : sx + size + 20;
    const sec = Math.min(70, (edge + (out ? out.r : 0)) / speed + 1);
    const bob = rr(10, 28);
    const bobT = rr(5, 9);
    const phase = R() * TAU;
    const rot0 = sc.breeze * rr(2, 24);
    const at: SwayAt = (th) => [0, bob * Math.sin(th), rot0 + 11 * Math.cos(th)];
    const steps = Math.ceil((sec / bobT) * 8) + 6;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = out ? (i / steps) ** 2 : i / steps;
        const t = f * sec;
        const puff = out ? out.r * (1 - Math.exp(-t / 0.45)) : 0;
        const [, by, turn] = at((TAU * t) / bobT + phase);
        const x = sx + (out ? Math.cos(out.a) * puff : 0) + sc.breeze * speed * t;
        const y = sy + (out ? Math.sin(out.a) * puff : 0) + rise * t + by;
        frames.push({ offset: f, x: x - size / 2, y: y - size / 2, opacity, tail: ` rotate(${fmt(turn)}deg)` });
    }
    const line = [0, 1].map((f) => ({
        offset: f,
        x: sx + sc.breeze * speed * f * sec - size / 2,
        y: sy + rise * f * sec - size / 2,
        opacity,
    }));
    return { frames, ms: sec * 1000, line, bob: { at, period: bobT, phase } };
}

/** Dandelion seeds, across on the breeze. In a batch (`slot`, as spawnLantern
 *  has it) they set out over a whole flight: a crossing is many times the
 *  stagger, so otherwise they went over in one clump, lap after lap. */
export function spawnSeed(sc: FlightScene, delay: number, slot: readonly [number, number] | null = null): void {
    const z = R();
    const size = seedSize(z) + (SIZE_RANGE[sc.level] ?? 0) * 1.2;
    const { span, dot } = particle(size, size, 'is-seed');
    dot.innerHTML = seedSVG();
    const sx = sc.breeze > 0 ? -size : sc.w + size;
    const { frames, ms, line, bob } = seedFrames(sc, size, z, sx, rr(0.12, 0.92) * sc.h, null);
    const [k, n] = slot ?? [0, 1];
    const wait = k ? Math.max(delay, ((k + R() - 0.5) / n) * ms) : delay;
    swayDot(dot, bob.at, bob.period, bob.phase, 8, wait);
    sc.launch({ span, width: size, height: size, frames, line, timing: { duration: ms, delay: wait }, burst: false, z });
}

/** A seed head blown from low on the upwind side. */
export function blowSeeds(sc: FlightScene): void {
    const px = sc.breeze > 0 ? rr(0.06, 0.25) * sc.w : rr(0.75, 0.94) * sc.w;
    const py = rr(0.55, 0.8) * sc.h;
    for (let i = 0; i < 40; i++) {
        const z = R();
        const size = seedSize(z);
        const { span, dot } = particle(size, size, 'is-seed');
        dot.innerHTML = seedSVG();
        const t = rr(-1.1, 0.45);
        const a = sc.breeze > 0 ? t : Math.PI - t;
        const { frames, ms } = seedFrames(sc, size, z, px, py, { a, r: rr(50, 190) });
        sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay: R() * 250 }, burst: true, z });
    }
}

/** Soap film's faint tints, one to a bubble: the brand's pastels. */
const BUBBLE_TINTS: readonly string[] = ['#ffc6dc', '#ffd3bf', '#fff0a8', '#c2f3df', '#c4eefb', '#dcd0ff'];
/** The share of bubbles that pop by themselves, high on the screen. */
const BUBBLE_SELF_POP = 0.1;
const POP_MS = 200;

/** A bubble `size` px across: a thin ring over a faint tint, with a highlight
 *  arc at the top left and a smaller one opposite. */
function bubbleSVG(size: number): string {
    const u = 24 / size;
    const ring = ((1 + size * 0.012) * u).toFixed(2);
    const shine = ((1.3 + size * 0.03) * u).toFixed(2);
    return (
        `<svg viewBox="-12 -12 24 24" aria-hidden="true">` +
        `<circle r="11" fill="${pick(BUBBLE_TINTS)}" fill-opacity=".55"/>` +
        `<circle class="bubble-ring" r="11" stroke-width="${ring}"/>` +
        `<path class="bubble-shine" d="M-6.95-2.53A7.4 7.4 0 0 1-2.29-7.04" stroke-width="${shine}"/>` +
        `<path class="bubble-shine" d="M6.71 3.13A7.4 7.4 0 0 1 4.76 5.67" stroke-width="${(Number(shine) * 0.7).toFixed(2)}"/>` +
        `</svg>`
    );
}

/** A bubble's span and look. */
function bubble(size: number): { span: HTMLElement; dot: HTMLElement } {
    const { span, dot } = particle(size, size, 'is-bubble');
    dot.innerHTML = bubbleSVG(size);
    return { span, dot };
}

/** A bubble popping at (x, y): a ring that snaps outward and a few short
 *  dashes, gone in a moment. */
function popBubble(sc: FlightScene, x: number, y: number, size: number, z: number): void {
    const r = size / 2;
    const el = document.createElement('span');
    el.className = 'bubble-pop';
    el.style.transform = `translate(${fmt(x)}px, ${fmt(y)}px)`;
    const ring = document.createElement('i');
    ring.className = 'bubble-pop-ring';
    ring.style.cssText = `left:${fmt(-r)}px;top:${fmt(-r)}px;width:${fmt(size)}px;height:${fmt(size)}px`;
    el.appendChild(ring);
    const snap = 'cubic-bezier(.15,.8,.3,1)';
    ring.animate(
        [
            { transform: 'scale(1)', opacity: 1, easing: snap },
            { offset: 0.55, transform: 'scale(1.22)', opacity: 0.8 },
            { transform: 'scale(1.3)', opacity: 0 },
        ],
        { duration: POP_MS * 0.8, fill: 'forwards' }
    );
    const n = size < 24 ? 5 : 7;
    const len = 2.5 + size * 0.12;
    const from = r + 2;
    const to = r + 6 + size * 0.22;
    const turn = R() * 360;
    for (let i = 0; i < n; i++) {
        const dash = document.createElement('i');
        dash.className = 'bubble-pop-dash';
        dash.style.height = `${fmt(len)}px`;
        const a = `rotate(${fmt(turn + (i * 360) / n + rr(-12, 12))}deg)`;
        el.appendChild(dash);
        dash.animate(
            [
                { transform: `${a} translateY(${fmt(from)}px) scaleY(1)`, opacity: 1, easing: snap },
                { offset: 0.5, opacity: 1 },
                { transform: `${a} translateY(${fmt(to)}px) scaleY(0.35)`, opacity: 0 },
            ],
            { duration: POP_MS, fill: 'forwards' }
        );
    }
    sc.place(el, z);
    sc.later(() => el.remove(), POP_MS + 40);
}

/**
 * A soap bubble rising from below the screen, wobbling a little side to side
 * and carried on the breeze: far ones small, slow and fainter, a few near ones
 * large. It pops where a pointer or finger reaches it, and now and then by
 * itself high on the screen. In a batch (`slot`, as spawnLantern has it) the
 * first sets out within `delay` and the rest over half a flight, so a level's
 * worth does not rise as one cloud.
 */
export function spawnBubble(sc: FlightScene, delay: number, slot: readonly [number, number] | null = null): void {
    const z = R();
    const size = 10 + 34 * z ** 1.8;
    const { span, dot } = bubble(size);
    const speed = (14 + 30 * z) * rr(0.85, 1.15);
    const y0 = sc.h + 10;
    const popsAtEnd = R() < BUBBLE_SELF_POP;
    const y1 = popsAtEnd ? rr(0.08, 0.35) * sc.h - size / 2 : -size - 10;
    const sec = (y0 - y1) / speed;
    const drift = sc.breeze * rr(0.04, 0.14) * sc.h * (0.5 + z) * ((y0 - y1) / sc.h);
    const x0 = rr(Math.min(0, -drift), Math.max(sc.w, sc.w - drift)) - size / 2;
    const sway = 4 + 10 * z;
    const period = rr(3, 6);
    const phase = R() * TAU;
    const opacity = 0.6 + 0.35 * z;
    const steps = Math.ceil((sec / period) * 8) + 2;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        frames.push({
            offset: f,
            x: x0 + drift * f + sway * Math.sin(phase + (TAU * f * sec) / period),
            y: y0 + (y1 - y0) * f,
            opacity,
        });
    }
    const [k, n] = slot ?? [0, 1];
    const wait = k ? Math.max(delay, ((k + R() - 0.5) / n) * sec * 500) : delay;
    // It squashes and stretches a little once a sway.
    const squashAt = R() * TAU;
    swayDot(dot, (th) => [sway * Math.sin(th), 0, 0, 0.038 * Math.sin(th + squashAt)], period, phase, 8, wait);
    sc.launch({
        span,
        width: size,
        height: size,
        frames,
        line: [
            { offset: 0, x: x0, y: y0, opacity },
            { offset: 1, x: x0 + drift, y: y1, opacity },
        ],
        timing: { duration: sec * 1000, delay: wait },
        burst: false,
        z,
        pop: (x, y) => popBubble(sc, x, y, size, z),
        popsAtEnd,
    });
}

/** A stream of bubbles blown from a wand low on the upwind side, spreading
 *  as they go and rising away on the breeze. */
export function blowBubbles(sc: FlightScene): void {
    const px = sc.breeze > 0 ? rr(0.06, 0.18) * sc.w : rr(0.82, 0.94) * sc.w;
    const py = rr(0.62, 0.8) * sc.h;
    const count = 34;
    for (let i = 0; i < count; i++) {
        const z = rr(0.15, 1);
        const size = 10 + 30 * z ** 1.6;
        const { span } = bubble(size);
        const t0 = rr(-0.6, 0.25);
        const a = sc.breeze > 0 ? t0 : Math.PI - t0;
        const out = rr(80, 380);
        const rise = (16 + 26 * z) * rr(0.8, 1.2);
        const wind = sc.breeze * rr(10, 40);
        const sway = 3 + 8 * z;
        const period = rr(3, 5.5);
        const phase = R() * TAU;
        const sec = Math.min(40, (py + Math.sin(a) * out + size + 20) / rise + 1.5);
        const steps = Math.ceil((sec / period) * 8) + 8;
        const frames: Frame[] = [];
        for (let k = 0; k <= steps; k++) {
            const f = (k / steps) ** 1.6;
            const t = f * sec;
            const puff = out * (1 - Math.exp(-t / 0.7));
            const up = rise * Math.max(0, t - 0.7 * (1 - Math.exp(-t / 0.7)));
            frames.push({
                offset: f,
                x: px + Math.cos(a) * puff + wind * t + sway * Math.sin(phase + (TAU * t) / period) * Math.min(1, t / 1.5) - size / 2,
                y: py + Math.sin(a) * puff - up - size / 2,
                opacity: 0.65 + 0.3 * z,
            });
        }
        sc.launch({
            span,
            width: size,
            height: size,
            frames,
            timing: { duration: sec * 1000, delay: i * 120 + R() * 90 },
            burst: true,
            z,
            pop: (x, y) => popBubble(sc, x, y, size, z),
        });
    }
}

/** A firefly's glow, s: it swells, holds a moment and fades for longer. */
const GLOW_IN_S = 1;
const GLOW_HOLD_S = 0.35;
const GLOW_OUT_S = 1.9;
const GLOW_S = GLOW_IN_S + GLOW_HOLD_S + GLOW_OUT_S;
/** How long the rise it makes while lit lasts, s, from the glow's start. */
const SWOOP_S = 2.4;
const BREATHE = 'cubic-bezier(0.45, 0, 0.55, 1)';

/** A firefly's light over a flight of `sec` s, glowing at each of `glows` (s),
 *  up to `peak`. */
function glowFrames(glows: readonly number[], sec: number, peak: number): Keyframe[] {
    const frames: Keyframe[] = [{ offset: 0, opacity: 0 }];
    for (const g of glows) {
        frames.push(
            { offset: g / sec, opacity: 0, easing: BREATHE },
            { offset: (g + GLOW_IN_S) / sec, opacity: peak },
            { offset: (g + GLOW_IN_S + GLOW_HOLD_S) / sec, opacity: peak, easing: BREATHE },
            { offset: (g + GLOW_S) / sec, opacity: 0 }
        );
    }
    frames.push({ offset: 1, opacity: 0 });
    return frames;
}

/**
 * A firefly, near or far (the far ones smaller, dimmer and slower), drifting
 * through the lower screen on a heading that turns smoothly, and glowing every
 * few seconds. It sinks a little in the dark and rises in a short swoop while
 * lit, the way they do; the light and the flight are one timeline, so each
 * swoop comes with its glow. It is dark as it sets out and as it ends. A
 * burst's first glows wait for fireflyWave's light to pass.
 */
export function spawnFly(sc: FlightScene, delay: number, burst = false): void {
    const z = burst ? rr(0.35, 1) : R();
    const size = 2 + z * 2.4;
    const { span, dot } = particle(size, size, 'is-fly');
    const light = document.createElement('b');
    dot.appendChild(light);
    const { w, h } = sc;
    const sec = burst ? rr(14, 20) : rr(28, 46);
    const glows: number[] = [];
    for (let g = burst ? rr(4.5, 6.5) : rr(0.3, 2.5); g + GLOW_S < sec - 0.3; g += GLOW_S + rr(0.5, 2.6)) glows.push(g);

    const speed = 5 + 11 * z;
    const sink = 2 + 2.5 * z;
    const left = 16;
    const right = w - 16;
    const top = 0.22 * h;
    const bottom = 0.88 * h;
    let x = rr(left + 20, right - 20);
    let y = rr(top + 20, bottom - 20);
    let heading = R() * TAU;
    const wobble = [rr(5, 9), rr(11, 17), R() * TAU, R() * TAU];
    // Each swoop lifts it as far as it sank since the last, so it keeps its
    // height on the whole.
    const lift = glows.map((g, i) => (sink * (g - (i ? glows[i - 1]! : 0))) / (SWOOP_S / 2));
    const swoop = (t: number): [number, number] => {
        for (let i = 0; i < glows.length; i++) {
            const u = (t - glows[i]!) / SWOOP_S;
            if (u >= 0 && u <= 1) return [Math.sin(Math.PI * u) ** 2, lift[i]!];
        }
        return [0, 0];
    };
    const dt = 0.05;
    const every = 6;
    const steps = Math.ceil(sec / dt);
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const t = Math.min(sec, i * dt);
        if (i % every === 0 || i === steps) {
            frames.push({ offset: t / sec, x: x - size / 2, y: y - size / 2, opacity: 1 });
        }
        // Turn by a slow wobble, and back toward the middle near an edge.
        let turn = 0.32 * Math.sin((TAU * t) / wobble[0]! + wobble[2]!) + 0.2 * Math.sin((TAU * t) / wobble[1]! + wobble[3]!);
        const toward = Math.atan2((top + bottom) / 2 - y, w / 2 - x);
        const near = Math.max(0, 1 - Math.min(x - left, right - x, (y - top) * 2, (bottom - y) * 2) / 90);
        turn += 1.6 * near * Math.sin(toward - heading);
        heading += turn * dt;
        const [b, a] = swoop(t);
        const v = speed * (1 + b);
        x = clamp(x + Math.cos(heading) * v * dt, 4, w - 4);
        y = clamp(y + (0.6 * Math.sin(heading) * v + sink - a * b) * dt, 0.1 * h, h - 4);
    }
    sc.launch({ span, width: size, height: size, frames, timing: { duration: sec * 1000, delay }, burst, z });
    const peak = 0.5 + 0.5 * z;
    light.dataset['peak'] = peak.toFixed(2);
    light.animate(glowFrames(glows, sec, peak), { duration: sec * 1000, delay });
}

/** The fireflies' burst: a few more come out, and one slow wave of light runs
 *  out from the middle through all of them, each lighting once as it passes. */
export function fireflyWave(sc: FlightScene): void {
    for (let i = 0; i < 10; i++) spawnFly(sc, 0, true);
    const cx = sc.w / 2;
    const cy = sc.h / 2;
    const far = Math.hypot(cx, cy);
    for (const light of sc.all('.is-fly b')) {
        const r = light.getBoundingClientRect();
        const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
        light.animate(
            [
                { opacity: 0, easing: BREATHE },
                { offset: 0.35, opacity: Number(light.dataset['peak'] ?? 1), easing: BREATHE },
                { opacity: 0 },
            ],
            { duration: GLOW_S * 1000, delay: 300 + (d / far) * 3200, composite: 'add' }
        );
    }
}

const LANTERN =
    '<svg viewBox="0 0 20 26" aria-hidden="true"><g clip-path="url(#ember-lantern-clip)"><rect width="20" height="7" fill="#b8392a"/><rect y="7" width="20" height="6" fill="#d9532b"/><rect y="13" width="20" height="5" fill="#ee8434"/><rect y="18" width="20" height="8" fill="#ffc25a"/><path d="M7.2 1.4 8 22M12.8 1.4 12 22" stroke="rgba(90,20,10,.22)" stroke-width=".7" fill="none"/></g><ellipse cx="10" cy="22.6" rx="2.6" ry="1.4" fill="#fff2b8"/></svg>';

/** The lantern's paper outline, defined once for every lantern to clip to. */
export const LANTERN_DEFS =
    '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><clipPath id="ember-lantern-clip"><path d="M2.5 1.6Q10-.4 17.5 1.6L15.7 21.6Q10 23.6 4.3 21.6Z"/></clipPath></defs></svg>';

/** Sky lanterns: few and slow, smaller and dimmer as they rise away, the far
 *  ones smaller and dimmer than the near. In a batch (`slot`: its index and
 *  the batch's count) the first sets out within `delay` and the rest one by
 *  one over a whole flight: all within the usual stagger, they rose as one
 *  row. */
export function spawnLantern(
    sc: FlightScene,
    delay: number,
    burst = false,
    slot: readonly [number, number] | null = null
): void {
    const z = R();
    const w = 13 + z * 5 + (burst ? 0 : sc.level * 2);
    const h = w * 1.3;
    const { span, dot } = particle(w, h, 'is-lantern');
    dot.innerHTML = LANTERN;
    dot.style.setProperty('--flicker', `${fmt(rr(2, 3.4))}s`);
    dot.style.setProperty('--flicker-at', `-${fmt(rr(0, 3.4))}s`);
    const speed = burst ? rr(30, 55) : rr(14, 24);
    const y0 = sc.h + 20;
    const y1 = -h - 60;
    const sec = (y0 - y1) / speed;
    const x0 = burst ? rr(0.3, 0.7) * sc.w : rr(0.04, 0.96) * sc.w;
    const drift = sc.breeze * rr(30, 140) + (burst ? rr(-1, 1) * 0.35 * sc.w : 0);
    const sway = rr(5, 13);
    const period = rr(7, 12);
    const phase = R() * TAU;
    const far = rr(0.32, 0.6);
    const lit = 0.6 + 0.4 * z;
    const steps = Math.ceil((sec / period) * 6) + 2;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const s = Math.sin((TAU * f * sec) / period + phase);
        frames.push({
            offset: f,
            x: x0 + drift * f + sway * s - w / 2,
            y: y0 + (y1 - y0) * f,
            opacity: lit * (1 - 0.35 * f) * (f > 0.9 ? (1 - f) * 10 : 1),
            tail: ` rotate(${fmt(3 * s)}deg) scale(${(1 - (1 - far) * f).toFixed(3)})`,
        });
    }
    const [k, n] = slot ?? [0, 1];
    const wait = burst ? R() * 3000 : k ? Math.max(delay, ((k + R() - 0.5) / n) * sec * 1000) : delay;
    sc.launch({ span, width: w, height: h, frames, timing: { duration: sec * 1000, delay: wait }, burst, z });
}
