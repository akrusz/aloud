/**
 * The flights of the particle kinds other than petals and embers (embers.ts
 * flies those): snow, snowflakes, rain, leaves, dandelion seeds, fireflies and
 * sky lanterns. Each is a span that flies and a dot inside it that shows, as
 * embers.ts has them; the frames give the span's top-left on screen, and the
 * caller (embers.ts launch) turns them into its flight and its stir path.
 */

/** What a particle's flight is in. */
export interface FlightScene {
    w: number;
    h: number;
    /** The level, for sizes. */
    level: number;
    /** The way the breeze blows, and rain's slant (radians, + to the right). */
    breeze: 1 | -1;
    slant: number;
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
    frames: Frame[];
    timing: KeyframeAnimationOptions;
    burst: boolean;
    /** 0 far to 1 near: the near ones pass in front of the gazed orb or candle. */
    z: number;
}

/** How far over its least size a particle runs, per level (embers.ts). */
export const SIZE_RANGE: readonly number[] = [0, 2, 4.25, 6.5, 8];
const EGG = 4;

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const pick = <T>(a: readonly T[]): T => a[Math.floor(R() * a.length)]!;
const TAU = Math.PI * 2;
const fmt = (n: number): string => n.toFixed(1);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** A particle's span and the dot in it that shows. */
export function particle(width: number, height: number, dotClass: string): { span: HTMLElement; dot: HTMLElement } {
    const span = document.createElement('span');
    span.className = 'ember';
    span.style.left = '0';
    span.style.width = `${width}px`;
    span.style.height = `${height}px`;
    const dot = document.createElement('span');
    dot.className = `ember-dot ${dotClass}`;
    span.appendChild(dot);
    return { span, dot };
}

/** Down from the top across the whole width, swaying, carried along by the
 *  breeze: snow, snowflakes. */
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

/** Soft snow: round flakes, the near ones bigger and faster. */
export function spawnSnow(sc: FlightScene, delay: number, burst = false): void {
    const z = burst ? rr(0.4, 1) : R() ** 1.3;
    const size = (sc.day ? 3 : 2.2) + z * (2.5 + (SIZE_RANGE[burst ? 3 : sc.level] ?? 0) * 0.7);
    const { span } = particle(size, size, 'is-snow');
    const { frames, ms } = fallFrames(sc, {
        size,
        speed: burst ? rr(180, 300) : rr(24, 36) + z * 46,
        drift: sc.breeze * (burst ? rr(0.7, 1.1) * sc.w : rr(0.05, 0.16) * sc.h * (0.5 + z)),
        sway: 3 + z * 12,
        waveLen: rr(150, 260),
        opacity: sc.day ? 0.85 + 0.15 * z : 0.5 + 0.45 * z,
    });
    sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay: burst ? R() * 2500 : delay }, burst, z });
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

/** Six-sided snowflakes, every one tumbling about an axis with a real
 *  in-plane part, so each turns edge-on now and then. */
export function spawnFlake(sc: FlightScene, delay: number, burst = false): void {
    const z = burst ? rr(0.3, 1) : R() ** 1.2;
    const size = 14 + z * (10 + (SIZE_RANGE[burst ? 3 : sc.level] ?? 0) * 1.8);
    const { span, dot } = particle(size, size, 'is-flake');
    const shape = pick(FLAKES);
    const sw = ((0.9 + size * 0.022) * 24) / size;
    // On the day sky a blue line under the white one, or the white is lost.
    const under = sc.day ? `<g class="flake-under" stroke-width="${(sw * 2.8).toFixed(2)}">${shape}</g>` : '';
    dot.innerHTML = `<svg viewBox="-12 -12 24 24" aria-hidden="true">${under}<g stroke-width="${sw.toFixed(2)}">${shape}</g></svg>`;
    const th = R() * TAU;
    const tilt = rr(0.45, 1);
    const axis = `${fmt(Math.cos(th) * tilt)},${fmt(Math.sin(th) * tilt)},${fmt(rr(-0.5, 0.5))}`;
    const turn = R() < 0.5 ? 360 : -360;
    (dot.firstElementChild as SVGElement).animate(
        [{ transform: `rotate3d(${axis},0deg)` }, { transform: `rotate3d(${axis},${turn}deg)` }],
        { duration: rr(4500, 11000) / (burst ? 2 : 1), iterations: Infinity, delay: -R() * 11000 }
    );
    const { frames, ms } = fallFrames(sc, {
        size,
        speed: burst ? rr(140, 240) : rr(20, 30) + z * 30,
        drift: sc.breeze * (burst ? rr(0.7, 1.1) * sc.w : rr(0.05, 0.18) * sc.h),
        sway: 8 + z * 18,
        waveLen: rr(200, 320),
        opacity: sc.day ? 1 : 0.6 + 0.35 * z,
    });
    sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay: burst ? R() * 2500 : delay }, burst, z });
}

/** More drops than the level's count: the slant widens the band they fall
 *  through. */
export function rainDensity(slant: number, w: number, h: number): number {
    return 2.5 * (1 + (Math.abs(Math.tan(slant)) * h) / w);
}

/** A raindrop and the ring it leaves, on a loop like the rising embers, so
 *  nothing is made per drop. Not stirred: it falls too fast to push. */
export function spawnDrop(sc: FlightScene, delay: number, burst = false): void {
    const z = R() ** 1.1;
    const len = 9 + z * (14 + (SIZE_RANGE[burst ? EGG : sc.level] ?? 0) * 1.5);
    const wid = z > 0.55 ? 2 : 1.4;
    const wrap = document.createElement('span');
    wrap.className = 'ember ember-wrap';
    wrap.style.left = '0';
    wrap.style.width = `${len}px`;
    if (burst) wrap.dataset['burst'] = '1';
    const drop = document.createElement('span');
    const ring = document.createElement('span');
    drop.className = 'rain-drop';
    ring.className = 'rain-ring';
    drop.style.width = `${wid}px`;
    drop.style.height = `${len}px`;
    const rw = 5 + z * 13;
    ring.style.width = `${rw}px`;
    ring.style.height = `${rw * 0.3}px`;
    wrap.append(drop, ring);
    const { w, h } = sc;
    // The wrap rests 10px under the screen (.ember); the drops' paths are
    // from the top.
    const top = -(h + 10);
    const yEnd = h * (1 - (1 - z) * 0.2) - rr(0, 0.03) * h;
    const speed = (burst ? 1.5 : 1) * (0.55 + z * 0.5) * h;
    const yStart = -len - 10;
    const fallMs = ((yEnd - yStart) / speed) * 1000;
    const tanA = Math.tan(sc.slant);
    const dx = tanA * (yEnd - yStart);
    // Landing past the downwind edge, so the slant leaves no dry corner up top.
    const xLand = rr(Math.min(0, dx), w + Math.max(0, dx));
    const x0 = xLand - dx;
    const ang = (-Math.atan(tanA) * 180) / Math.PI;
    const landAt = 0.76;
    const period = fallMs / landAt;
    const opacity = 0.55 + z * 0.45;
    const timing = { duration: period, delay, iterations: Infinity };
    const at = `translate(${fmt(xLand)}px,${fmt(top + yEnd - len)}px) rotate(${fmt(ang)}deg)`;
    drop.animate(
        [
            { offset: 0, opacity, transform: `translate(${fmt(x0)}px,${fmt(top + yStart)}px) rotate(${fmt(ang)}deg)` },
            { offset: landAt, opacity, transform: at },
            { offset: landAt + 0.001, opacity: 0, transform: at },
            { offset: 1, opacity: 0, transform: at },
        ],
        timing
    );
    const ringAt = (s: number): string =>
        `translate(${fmt(xLand - rw / 2)}px,${fmt(top + yEnd - rw * 0.15)}px) scale(${s})`;
    ring.animate(
        [
            { offset: 0, opacity: 0, transform: ringAt(0.2) },
            { offset: landAt, opacity: 0, transform: ringAt(0.2) },
            { offset: landAt + 0.01, opacity, transform: ringAt(0.3) },
            { offset: 1, opacity: 0, transform: ringAt(1) },
        ],
        timing
    );
    sc.place(wrap, z);
}

/** A downpour: drops of the third level's number, gone again in 8 s. */
export function burstRain(sc: FlightScene, count: number): void {
    for (let i = 0; i < count; i++) spawnDrop(sc, R() * 600, true);
    sc.later(() => sc.all('[data-burst]').forEach((el) => sc.retire(el)), 8000);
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
    const steps = Math.min(140, Math.ceil((sec / period) * 10) + 1);
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const th = (TAU * f * sec) / period + phase;
        frames.push({
            offset: f,
            x: x0 + drift * f + swing * Math.sin(th),
            y: y0 + (y1 - y0) * f + dip * Math.cos(2 * th),
            opacity: 0.95,
            tail: ` rotate(${fmt(rot0 + rock * Math.sin(th))}deg)`,
        });
    }
    sc.launch({
        span,
        width: size,
        height: size,
        frames,
        timing: { duration: sec * 1000, delay: burst ? R() * 1800 : delay },
        burst,
        z,
    });
}

function seedSVG(): string {
    let d = '';
    let tips = '';
    for (let k = 0; k < 21; k++) {
        const a = ((-176 + k * (172 / 20)) * Math.PI) / 180;
        const r = rr(7.6, 9.4);
        const x = (r * Math.cos(a)).toFixed(2);
        const y = (-2 + r * Math.sin(a)).toFixed(2);
        d += `M0-2L${x} ${y}`;
        tips += `<circle class="seed-tip" cx="${x}" cy="${y}" r=".55"/>`;
    }
    return `<svg viewBox="-12 -12 24 24" aria-hidden="true"><path class="seed-under" d="${d}M0-2V8.6"/><path class="seed-fil" d="${d}"/>${tips}<path class="seed-beak" d="M0-2V8.6"/><ellipse class="seed-ach" cx="0" cy="10" rx=".95" ry="2"/></svg>`;
}

/** A seed's way across on the breeze from (sx, sy), bobbing; `out` puffs it
 *  outward first, as a blown seed head does. */
function seedFrames(
    sc: FlightScene,
    size: number,
    sx: number,
    sy: number,
    out: { a: number; r: number } | null
): { frames: Frame[]; ms: number } {
    const speed = rr(22, 40);
    const rise = rr(-14, 4);
    const edge = sc.breeze > 0 ? sc.w + 20 - sx : sx + size + 20;
    const sec = Math.min(70, (edge + (out ? out.r : 0)) / speed + 1);
    const bob = rr(10, 28);
    const bobT = rr(5, 9);
    const phase = R() * TAU;
    const rot0 = rr(-8, 8);
    const steps = Math.ceil((sec / bobT) * 8) + 6;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = out ? (i / steps) ** 2 : i / steps;
        const t = f * sec;
        const puff = out ? out.r * (1 - Math.exp(-t / 0.45)) : 0;
        const x = sx + (out ? Math.cos(out.a) * puff : 0) + sc.breeze * speed * t;
        const y = sy + (out ? Math.sin(out.a) * puff : 0) + rise * t + bob * Math.sin((TAU * t) / bobT + phase);
        frames.push({
            offset: f,
            x: x - size / 2,
            y: y - size / 2,
            opacity: 0.95,
            tail: ` rotate(${fmt(rot0 + 9 * Math.cos((TAU * t) / bobT + phase))}deg)`,
        });
    }
    return { frames, ms: sec * 1000 };
}

/** Dandelion seeds, across on the breeze. */
export function spawnSeed(sc: FlightScene, delay: number): void {
    const size = rr(24, 32) + (SIZE_RANGE[sc.level] ?? 0) * 1.4;
    const { span, dot } = particle(size, size, 'is-seed');
    dot.innerHTML = seedSVG();
    const sx = sc.breeze > 0 ? -size : sc.w + size;
    const { frames, ms } = seedFrames(sc, size, sx, rr(0.06, 0.88) * sc.h, null);
    sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay }, burst: false, z: R() });
}

/** A seed head blown from low on the upwind side. */
export function blowSeeds(sc: FlightScene): void {
    const px = sc.breeze > 0 ? rr(0.06, 0.25) * sc.w : rr(0.75, 0.94) * sc.w;
    const py = rr(0.55, 0.8) * sc.h;
    for (let i = 0; i < 40; i++) {
        const size = rr(22, 32);
        const { span, dot } = particle(size, size, 'is-seed');
        dot.innerHTML = seedSVG();
        const t = rr(-1.1, 0.45);
        const a = sc.breeze > 0 ? t : Math.PI - t;
        const { frames, ms } = seedFrames(sc, size, px, py, { a, r: rr(50, 190) });
        sc.launch({ span, width: size, height: size, frames, timing: { duration: ms, delay: R() * 250 }, burst: true, z: R() });
    }
}

/** A firefly's flash: dark most of the way, lit once somewhere in it. */
function blinkFrames(): Keyframe[] {
    const a = rr(0, 0.65);
    return [
        { offset: 0, opacity: 0 },
        { offset: a, opacity: 0 },
        { offset: a + 0.07, opacity: 1 },
        { offset: a + 0.11, opacity: 1 },
        { offset: a + 0.3, opacity: 0 },
        { offset: 1, opacity: 0 },
    ];
}

/** A firefly wandering a smooth path through the lower screen. */
export function spawnFly(sc: FlightScene, delay: number, burst = false): void {
    const size = rr(2.5, 4.5);
    const { span, dot } = particle(size, size, 'is-fly');
    const light = document.createElement('b');
    dot.appendChild(light);
    const { w, h } = sc;
    const pts: [number, number][] = [[rr(0, w), rr(0.25, 0.95) * h]];
    for (let i = 0; i < 10; i++) {
        const [px, py] = pts[i]!;
        const a = R() * TAU;
        const d = rr(50, 150);
        pts.push([clamp(px + Math.cos(a) * d, 10, w - 10), clamp(py + Math.sin(a) * d, 0.15 * h, h - 10)]);
    }
    const seg = pts.length - 1;
    const sub = 6;
    const path: [number, number][] = [];
    for (let i = 0; i < seg; i++) {
        const p0 = pts[Math.max(0, i - 1)]!;
        const p1 = pts[i]!;
        const p2 = pts[i + 1]!;
        const p3 = pts[Math.min(seg, i + 2)]!;
        for (let s = 0; s < sub; s++) {
            const t = s / sub;
            // Catmull-Rom through the points.
            const cr = (j: 0 | 1): number =>
                0.5 *
                (2 * p1[j] +
                    (-p0[j] + p2[j]) * t +
                    (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t * t +
                    (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t * t * t);
            path.push([cr(0), cr(1)]);
        }
    }
    path.push(pts[seg]!);
    const ms = burst ? rr(12000, 20000) : rr(25000, 45000);
    const n = path.length - 1;
    const frames = path.map(([x, y], i): Frame => ({
        offset: i / n,
        x: x - size / 2,
        y: y - size / 2,
        opacity: i === 0 || i === n ? 0 : 1,
    }));
    sc.launch({
        span,
        width: size,
        height: size,
        frames,
        timing: { duration: ms, delay: burst ? -R() * ms * 0.3 : delay },
        burst,
        z: R(),
    });
    const period = rr(2600, 6000);
    light.animate(blinkFrames(), { duration: period, iterations: Infinity, delay: -R() * period, easing: 'ease-in-out' });
}

/** The fireflies' burst: a few more come out, and one slow wave of light runs
 *  out from the middle through all of them, each lighting once as it passes. */
export function fireflyWave(sc: FlightScene): void {
    for (let i = 0; i < 24; i++) spawnFly(sc, 0, true);
    const cx = sc.w / 2;
    const cy = sc.h / 2;
    const far = Math.hypot(cx, cy);
    for (const light of sc.all('.is-fly b')) {
        const r = light.getBoundingClientRect();
        const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
        light.animate([{ opacity: 0 }, { offset: 0.35, opacity: 1 }, { opacity: 0 }], {
            duration: 1300,
            delay: 300 + (d / far) * 2400,
            easing: 'ease-in-out',
            composite: 'add',
        });
    }
}

const LANTERN =
    '<svg viewBox="0 0 20 26" aria-hidden="true"><g clip-path="url(#ember-lantern-clip)"><rect width="20" height="7" fill="#b8392a"/><rect y="7" width="20" height="6" fill="#d9532b"/><rect y="13" width="20" height="5" fill="#ee8434"/><rect y="18" width="20" height="8" fill="#ffc25a"/><path d="M7.2 1.4 8 22M12.8 1.4 12 22" stroke="rgba(90,20,10,.22)" stroke-width=".7" fill="none"/></g><ellipse cx="10" cy="22.6" rx="2.6" ry="1.4" fill="#fff2b8"/></svg>';

/** The lantern's paper outline, defined once for every lantern to clip to. */
export const LANTERN_DEFS =
    '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><clipPath id="ember-lantern-clip"><path d="M2.5 1.6Q10-.4 17.5 1.6L15.7 21.6Q10 23.6 4.3 21.6Z"/></clipPath></defs></svg>';

/** Sky lanterns: few and slow, smaller as they rise away. */
export function spawnLantern(sc: FlightScene, delay: number, burst = false): void {
    const z = R();
    const w = 13 + z * 5 + (burst ? 0 : sc.level * 2);
    const h = w * 1.3;
    const { span, dot } = particle(w, h, 'is-lantern');
    dot.innerHTML = LANTERN;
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
    const steps = Math.ceil((sec / period) * 6) + 2;
    const frames: Frame[] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const s = Math.sin((TAU * f * sec) / period + phase);
        frames.push({
            offset: f,
            x: x0 + drift * f + sway * s - w / 2,
            y: y0 + (y1 - y0) * f,
            opacity: f > 0.9 ? (1 - f) * 10 : 1,
            tail: ` rotate(${fmt(3 * s)}deg) scale(${(1 - (1 - far) * f).toFixed(3)})`,
        });
    }
    sc.launch({
        span,
        width: w,
        height: h,
        frames,
        timing: { duration: sec * 1000, delay: burst ? R() * 3000 : delay },
        burst,
        z,
    });
}
