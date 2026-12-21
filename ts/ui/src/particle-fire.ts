/**
 * A campfire at the bottom of the screen, in the middle: a hearth wider with
 * each level, tallest at its heart. (It ran edge to edge at first, which gave
 * "'hell' more than 'cozy campfire'", Alex; only the egg's level may be a
 * little extra.) A small heat grid (3px cells): each
 * step every cell takes the average of the ones under it, less a cooling map
 * that scrolls upward, which makes the tongues. The heat comes from a bed of
 * coals across the hearth, which breathes but barely flames, and
 * from the spots on it where the fire has caught, more with each level: they
 * wander, die down and catch elsewhere, and run together into one fire.
 *
 * Wind leans each column on a spring of its own, so a pointer through the
 * flames sways them only around its path. The heat rising through a leaning
 * column is carried across by a share that grows with height, so the base
 * stays put and the tips lean. It steps at 30 Hz and draws every frame, between
 * the last two steps. WebGL draws it where there is one (a bicubic sample, so
 * the colours' edges are smooth curves); otherwise a 2D canvas the browser
 * scales up. The sparks are the fire's own, on a canvas over it.
 */

import type { Stroke } from './ember-stir.js';
import { stirBody } from './ember-stir.js';

/** Flame height per level, as a share of the screen; the burst flares it to
 *  FLARE times that. */
const FLAME: readonly number[] = [0, 0.12, 0.155, 0.21, 0.37];
const FLARE = 1.2;
/** The hearth's width per level, px, and the most of the screen's it takes. */
const HEARTH_PX: readonly number[] = [0, 140, 210, 300, 460];
const HEARTH_SHARE: readonly number[] = [0, 0.4, 0.55, 0.7, 0.9];
/** How much faster heat cools at the hearth's edges than at its heart, so the
 *  flames there are shorter and the fire is a mound. */
const EDGE_CHILL = 1.1;
/** The hearth's width to a burning spot, px. */
const SPOT_EVERY_PX = 32;
/** How wide a spot burns per level (the spread of its heat, px): wide at the
 *  low levels, so a lone one is a small fire of a few tongues, not a candle. */
const SPOT_PX: readonly number[] = [0, 30, 24, 18, 14];
/** A spot burns in three tongues, each this share of its spread wide. */
const TONGUE = 0.55;
/** How long a spot burns before it dies down and the fire catches elsewhere, s. */
const SPOT_LIFE_S = [18, 50] as const;
/** The coal bed's heat at the bottom edge (a flame's is about 1), how far
 *  apart its slow swells are (cells), and how much faster heat cools away from
 *  the spots, so the coals barely flame. */
const BED = 0.5;
const COAL_CELLS = 12;
const BED_CHILL = 1;
/** The most of the screen the heat grid covers: the egg's flare at its tallest. */
const GRID_SHARE = 0.52;
const CELL = 3;
const STEP_MS = 33;

/** A column's lean (its tip's sideways offset over the flame's height) swings
 *  back on a spring: rad/s, and its damping ratio, under 1 so it overshoots a
 *  little and settles in about a second. */
const LEAN_OMEGA = 6;
const LEAN_DAMPING = 0.55;
const LEAN_MAX = 0.9;
/** Of a pointer's stroke through the flames: how far to either side of its
 *  path they feel it (px), how far over their tips it still reaches (a share
 *  of their height, at least WAKE_OVER_PX), and how much lean a px of its
 *  sideways travel gives at full strength. */
const WAKE_PX = 130;
const WAKE_OVER = 0.6;
const WAKE_OVER_PX = 50;
const LEAN_PER_PX = 0.07;
/** A fast pass fans the flames it crosses: how much hotter at most, how far
 *  it goes through them for that (px), and how soon that passes (s). */
const FAN = 0.3;
const FAN_PX = 140;
const FAN_S = 0.5;

/** Sparks per second at one fully lit spot, growing a little slower than the
 *  spots do; and a burst's shower. */
const SPARK_RATE = 0.6;
const SPARK_GROWTH = 0.8;
const SHOWER = 45;
/** How long a spark's streak is: the way it went over this long, s, up to
 *  SPARK_TAIL_PX. */
const SPARK_EXPOSURE = 0.035;
const SPARK_TAIL_PX = 24;
/** How far a spark's glow reaches round it, px, and how strong it is. */
const SPARK_GLOW_PX = 9;
const SPARK_GLOW_ALPHA = 0.9;
/** White-hot, cooling through amber to a deep red: [cooled 0..1, r, g, b]. */
const SPARK_COLOURS: readonly (readonly [number, number, number, number])[] = [
    [0, 255, 252, 238],
    [0.3, 255, 220, 128],
    [0.72, 255, 140, 40],
    [1, 207, 62, 12],
];

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D heat;uniform vec2 size;uniform float banded;uniform float t;varying vec2 uv;
vec4 cubic(float v){vec4 n=vec4(1.,2.,3.,4.)-v;vec4 s=n*n*n;float x=s.x;float y=s.y-4.*s.x;float z=s.z-4.*s.y+6.*s.x;return vec4(x,y,z,6.-x-y-z)/6.;}
float sampleHeat(vec2 p){
  vec2 inv=1./size;p=p*size-.5;vec2 f=fract(p);p-=f;
  vec4 xc=cubic(f.x),yc=cubic(f.y);vec4 c=p.xxyy+vec2(-.5,1.5).xyxy;
  vec4 s=vec4(xc.xz+xc.yw,yc.xz+yc.yw);vec4 o=(c+vec4(xc.yw,yc.yw)/s)*inv.xxyy;
  vec2 s0=texture2D(heat,o.xz).ra,s1=texture2D(heat,o.yz).ra,s2=texture2D(heat,o.xw).ra,s3=texture2D(heat,o.yw).ra;
  float sx=s.x/(s.x+s.y),sy=s.z/(s.z+s.w);
  vec2 v=mix(mix(s3,s2,sx),mix(s1,s0,sx),sy);
  return mix(v.x,v.y,t);}
vec4 real(float h){
  vec3 c=mix(vec3(.43,.03,.06),vec3(.8,.2,.11),smoothstep(.12,.36,h));
  c=mix(c,vec3(.93,.41,.13),smoothstep(.3,.5,h));
  c=mix(c,vec3(.98,.63,.18),smoothstep(.45,.66,h));
  c=mix(c,vec3(1.,.83,.4),smoothstep(.6,.82,h));
  c=mix(c,vec3(1.,.97,.83),smoothstep(.78,1.,h));
  float a=smoothstep(.08,.34,h);
  return vec4(c*a,a);}
vec4 bands(float h){
  float w=.012;
  vec4 c=vec4(0.);
  c=mix(c,vec4(.906,.122,.459,1.),smoothstep(.17-w,.17+w,h));
  c=mix(c,vec4(.945,.506,.137,1.),smoothstep(.34-w,.34+w,h));
  c=mix(c,vec4(.984,.655,.082,1.),smoothstep(.51-w,.51+w,h));
  c=mix(c,vec4(.961,.859,.216,1.),smoothstep(.68-w,.68+w,h));
  c=mix(c,vec4(1.,.957,.753,1.),smoothstep(.84-w,.84+w,h));
  return vec4(c.rgb*c.a,c.a);}
void main(){float h=sampleHeat(uv);vec4 c=banded>.5?bands(h):real(h);gl_FragColor=c*smoothstep(0.,.18,uv.y);}`;

/** The 2D fallback's colours, 256 steps of heat as RGBA in a Uint32. */
function colourTable(banded: boolean): Uint32Array {
    const out = new Uint32Array(256);
    const bandStops: [number, string][] = [
        [0.17, '#e71f75'],
        [0.34, '#f18123'],
        [0.51, '#fba715'],
        [0.68, '#f5db37'],
        [0.84, '#fff4c0'],
    ];
    const realStops: [number, number, number, number, number][] = [
        [0, 0, 0, 0, 0],
        [0.1, 110, 8, 16, 0],
        [0.22, 150, 18, 28, 0.5],
        [0.36, 205, 52, 28, 0.88],
        [0.5, 238, 104, 32, 1],
        [0.66, 250, 160, 46, 1],
        [0.82, 255, 212, 100, 1],
        [1, 255, 246, 210, 1],
    ];
    for (let i = 0; i < 256; i++) {
        const t = i / 255;
        let c = [0, 0, 0, 0];
        if (banded) {
            for (const [s, hex] of bandStops) {
                if (t >= s) c = [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), 1];
            }
        } else {
            let k = 0;
            while (k < realStops.length - 2 && t > realStops[k + 1]![0]) k++;
            const a = realStops[k]!;
            const b = realStops[k + 1]!;
            const u = clamp((t - a[0]) / (b[0] - a[0]), 0, 1);
            c = [1, 2, 3, 4].map((j) => a[j]! + (b[j]! - a[j]!) * u);
        }
        out[i] =
            (Math.round(c[0]!) | (Math.round(c[1]!) << 8) | (Math.round(c[2]!) << 16) | (Math.round(c[3]! * 255) << 24)) >>> 0;
    }
    return out;
}

/** The cooling map: noise blurred into soft blobs, stretched upward. */
function coolingMap(cols: number, rows: number): Float32Array {
    const m = new Float32Array(cols * rows).map(() => R());
    const tmp = new Float32Array(m.length);
    for (let pass = 0; pass < 3; pass++) {
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                let s = 0;
                for (let d = -2; d <= 2; d++) s += m[y * cols + ((x + d + cols) % cols)]!;
                tmp[y * cols + x] = s / 5;
            }
        }
        for (let y = 0; y < rows; y++) {
            for (let x = 0; x < cols; x++) {
                let s = 0;
                for (let d = -5; d <= 5; d++) s += tmp[((y + d + rows) % rows) * cols + x]!;
                m[y * cols + x] = s / 11;
            }
        }
    }
    let lo = 1;
    let hi = 0;
    for (const v of m) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
    }
    return m.map((v) => 0.06 + 0.94 * clamp(((v - lo) / (hi - lo) - 0.5) * 1.6 + 0.5, 0, 1));
}

/** A log from (x1, y1) to (x2, y2), `r` thick: bark lit along its top by the
 *  flames, a seam of coal, and a sawn end at the second point. */
function logSVG(x1: number, y1: number, x2: number, y2: number, r: number): string {
    const len = Math.hypot(x2 - x1, y2 - y1);
    const deg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    // The lit side is the one that is up, whichever way the log points.
    const flip = Math.abs(deg) > 90 ? ' scale(1 -1)' : '';
    return (
        `<g transform="translate(${x1} ${y1}) rotate(${deg.toFixed(1)})${flip}">` +
        `<rect x="${-r}" y="${-r}" width="${len + r}" height="${2 * r}" rx="${r * 0.7}" fill="url(#fire-bark)"/>` +
        `<path d="M${len * 0.12} ${-r * 0.1}q${len * 0.12} ${r * 0.5} ${len * 0.26} ${r * 0.1}t${len * 0.24} ${r * 0.1}" class="fire-seam"/>` +
        `<path d="M${len * 0.5} ${r * 0.5}q${len * 0.1} ${-r * 0.3} ${len * 0.3} 0" class="fire-crack"/>` +
        `<ellipse cx="${len}" cy="0" rx="${r * 0.45}" ry="${r}" fill="#6b3d1c"/>` +
        `<ellipse cx="${len}" cy="0" rx="${r * 0.27}" ry="${r * 0.62}" fill="none" stroke="#2e180a" stroke-width=".8"/>` +
        `</g>`
    );
}

/** The logs it burns on: two crossed and one lying in front. */
const LOGS =
    `<svg viewBox="0 0 200 40" aria-hidden="true"><defs><linearGradient id="fire-bark" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="#c4622a"/><stop offset=".16" stop-color="#6e3516"/><stop offset=".5" stop-color="#34190b"/><stop offset="1" stop-color="#170b05"/>` +
    `</linearGradient></defs>${logSVG(38, 14, 166, 31, 7.5)}${logSVG(160, 13, 30, 30, 7.5)}${logSVG(58, 34, 146, 35, 6.5)}</svg>`;

/** How wide the logs are drawn, px at scale 1: the hearth's width. */
const LOGS_PX = 142;

interface Spot {
    /** Column, spread in columns and its own share of the level's, how lit
     *  (0..1) and where that is heading, its tongues, its drift (columns a
     *  step) and the steps it has left to burn. */
    x: number;
    s: number;
    k: number;
    a: number;
    target: number;
    tongues: Tongue[];
    v: number;
    life: number;
}

/** One of a spot's few tongues: where it stands from the spot's middle, in
 *  spreads, and its own flicker (0..1). */
interface Tongue {
    o: number;
    f: number;
}

/** A spark, with what a pointer's stir needs of it (ember-stir.ts StirBody):
 *  where it is (px) and its velocity (px/s). */
interface Spark {
    x: number;
    y: number;
    vx: number;
    vy: number;
    spin: number;
    weight: number;
    turn: number;
    age: number;
    life: number;
    size: number;
    bright: number;
    /** How fast it takes on the air's speed (1/s), how fast that air rises
     *  (px/s), and its jitter. */
    drag: number;
    lift: number;
    wob: number;
    wobRate: number;
    jit: number;
}

export interface Fire {
    /** The level and how many spots burn at it (the timer's ebb counts). Also
     *  fits the fire to the window, if that has been resized. */
    set(level: number, spots: number): void;
    /** The burst: the flames stand taller for a while and throw a shower of
     *  sparks. */
    flare(ms: number): void;
    /** A pointer's stroke (watchStrokes): through the flames or just over them
     *  it leans them around its path, and it stirs the sparks near it. */
    feel(s: Stroke, strength: number): void;
    stop(): void;
}

/** Light a fire in `host` (a full-screen layer). `up` is the screen's lean
 *  from the world's up, degrees, which the flames and sparks keep to. */
export function startFire(host: HTMLElement, banded: boolean, up: () => number): Fire {
    let w = 0;
    let h = 0;
    let cols = 0;
    let rows = 0;
    let coolRows = 0;
    let heat: Float32Array = new Float32Array(0);
    let cool: Float32Array = new Float32Array(0);
    let fuel: Float32Array = new Float32Array(0);
    let cover: Float32Array = new Float32Array(0);
    let bed: Float32Array = new Float32Array(0);
    let lean: Float32Array = new Float32Array(0);
    let leanV: Float32Array = new Float32Array(0);
    let push: Float32Array = new Float32Array(0);
    let fan: Float32Array = new Float32Array(0);
    let tmp: Float32Array = new Float32Array(0);
    let chill: Float32Array = new Float32Array(0);
    /** The last two steps' heat, interleaved, as the texture takes them. */
    let bytes: Uint8Array = new Uint8Array(0);
    let coalPhase: Float32Array = new Float32Array(0);
    let coalRate: Float32Array = new Float32Array(0);
    let spots: Spot[] = [];
    let wanted = 0;
    let level = 0;
    /** Half the hearth's width now, columns: it eases to the level's. */
    let half = 0;
    let flaring = 0;
    let burn = 0;
    let tilt = 0;
    let upRad = 0;
    let windy = false;
    let scroll = 0;
    let raf = 0;
    let acc = 0;
    let last = performance.now();
    let on = true;
    let glowAt = -1;
    let hearthAt = -1;
    const sparks: Spark[] = [];
    let sparkDue = 0;
    let shower = 0;
    let sparksDrawn = false;

    const glow = document.createElement('div');
    glow.className = 'ember-fire-glow';
    const canvas = document.createElement('canvas');
    canvas.className = 'ember-fire';
    const sparkCanvas = document.createElement('canvas');
    sparkCanvas.className = 'ember-fire-sparks';
    // In front of the flames' foot, behind the sparks.
    const logs = document.createElement('div');
    logs.className = 'ember-fire-logs';
    logs.innerHTML = LOGS;
    host.append(glow, canvas, logs, sparkCanvas);
    const sctx = sparkCanvas.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const halo = document.createElement('canvas');
    halo.width = halo.height = 32;
    const hctx = halo.getContext('2d')!;
    const grad = hctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,210,130,1)');
    grad.addColorStop(0.25, 'rgba(255,160,60,0.55)');
    grad.addColorStop(0.6, 'rgba(255,105,25,0.14)');
    grad.addColorStop(1, 'rgba(255,90,20,0)');
    hctx.fillStyle = grad;
    hctx.fillRect(0, 0, 32, 32);

    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
    let paint: (t: number) => void;
    let resizePaint: () => void;
    if (gl) {
        const shader = (type: number, src: string): WebGLShader => {
            const o = gl.createShader(type)!;
            gl.shaderSource(o, src);
            gl.compileShader(o);
            return o;
        };
        const prog = gl.createProgram()!;
        gl.attachShader(
            prog,
            shader(gl.VERTEX_SHADER, 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}')
        );
        gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(prog);
        gl.useProgram(prog);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'p');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.uniform1f(gl.getUniformLocation(prog, 'banded'), banded ? 1 : 0);
        const sizeAt = gl.getUniformLocation(prog, 'size');
        const tAt = gl.getUniformLocation(prog, 't');
        resizePaint = () => {
            canvas.width = Math.round(cols * CELL * dpr);
            canvas.height = Math.round(rows * CELL * dpr);
            gl.viewport(0, 0, canvas.width, canvas.height);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE_ALPHA, cols, rows, 0, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, bytes);
            gl.uniform2f(sizeAt, cols, rows);
        };
        paint = (t) => {
            gl.uniform1f(tAt, t);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
    } else {
        const ctx = canvas.getContext('2d')!;
        const table = colourTable(banded);
        let img = ctx.createImageData(1, 1);
        let px = new Uint32Array(0);
        resizePaint = () => {
            canvas.width = cols;
            canvas.height = rows;
            img = ctx.createImageData(cols, rows);
            px = new Uint32Array(img.data.buffer);
        };
        paint = (t) => {
            for (let i = 0, n = cols * rows; i < n; i++) {
                const a = bytes[2 * i]!;
                px[i] = table[(a + (bytes[2 * i + 1]! - a) * t) | 0]!;
            }
            ctx.putImageData(img, 0, 0);
        };
    }

    /** Size everything to the window, keeping the fire that is burning. */
    function fit(): void {
        const oldCols = cols;
        const oldRows = rows;
        const oldHeat = heat;
        const oldBytes = bytes;
        w = window.innerWidth;
        h = window.innerHeight;
        cols = Math.ceil(w / CELL) + 4;
        rows = Math.ceil((h * GRID_SHARE) / CELL);
        coolRows = rows * 2;
        heat = new Float32Array(cols * (rows + 2));
        bytes = new Uint8Array(cols * rows * 2);
        if (oldCols) {
            // Bottom to bottom, stretched across.
            for (let y = 0; y < rows + 2; y++) {
                const oy = y - rows + oldRows;
                if (oy < 0) continue;
                for (let x = 0; x < cols; x++) {
                    const ox = Math.min(oldCols - 1, Math.round((x * oldCols) / cols));
                    heat[y * cols + x] = oldHeat[oy * oldCols + ox]!;
                    if (y < rows) {
                        bytes[2 * (y * cols + x)] = oldBytes[2 * (oy * oldCols + ox)]!;
                        bytes[2 * (y * cols + x) + 1] = oldBytes[2 * (oy * oldCols + ox) + 1]!;
                    }
                }
            }
            for (const p of spots) p.x = clamp((p.x * cols) / oldCols, 3, cols - 4);
        }
        cool = coolingMap(cols, coolRows);
        fuel = new Float32Array(cols).map(() => R());
        cover = new Float32Array(cols);
        bed = new Float32Array(cols);
        lean = new Float32Array(cols);
        leanV = new Float32Array(cols);
        push = new Float32Array(cols);
        fan = new Float32Array(cols);
        tmp = new Float32Array(cols);
        chill = new Float32Array(cols);
        const knots = Math.ceil(cols / COAL_CELLS) + 2;
        coalPhase = new Float32Array(knots).map(() => R() * TAU);
        // A swell every 3 to 8 seconds.
        coalRate = new Float32Array(knots).map(() => (TAU * STEP_MS) / 1000 / rr(3, 8));
        scroll = 0;
        windy = false;
        canvas.style.width = `${cols * CELL}px`;
        canvas.style.height = `${rows * CELL}px`;
        canvas.style.left = `${-2 * CELL}px`;
        sparkCanvas.width = Math.round(w * dpr);
        sparkCanvas.height = Math.round(h * dpr);
        sparkCanvas.style.width = `${w}px`;
        sparkCanvas.style.height = `${h}px`;
        sparksDrawn = true;
        resizePaint();
    }
    fit();

    const flameH = (lv = level): number => (FLAME[lv] ?? 0) * h * (flaring > performance.now() ? FLARE : 1);
    /** The flames' height in rows, for the lean: the last level's while it goes out. */
    let leanRows = 1;
    // How fast heat cools: taller flames cool slower.
    const coolingFor = (lv: number): number => 2.1 / Math.max(2, flameH(lv) / CELL);
    let k = coolingFor(0);
    const lifeSteps = (): number => (rr(SPOT_LIFE_S[0], SPOT_LIFE_S[1]) * 1000) / STEP_MS;
    const spotWidth = (): number => (SPOT_PX[level] ?? SPOT_PX[1]!) / CELL;

    /** Half the level's hearth, columns: the last level's while it goes out. */
    const halfWanted = (): number =>
        level > 0 ? Math.min(HEARTH_PX[level] ?? 0, w * (HEARTH_SHARE[level] ?? 0)) / 2 / CELL : half;
    /** Where spots may burn: a little in from the hearth's edges. */
    const spotRange = (): [number, number] => [(cols - 1) / 2 - half * 0.68, (cols - 1) / 2 + half * 0.68];

    /** A new spot goes somewhere in the widest gap and catches slowly; one no
     *  longer wanted dies down. */
    function layout(want: number, now: boolean): void {
        const alive = spots.filter((p) => p.target > 0);
        while (alive.length > want) {
            const p = alive.splice(Math.floor(R() * alive.length), 1)[0]!;
            p.target = 0;
        }
        const [from, to] = spotRange();
        while (alive.length < want) {
            const xs = [from, ...alive.map((p) => p.x).sort((a, b) => a - b), to];
            let gi = 0;
            for (let i = 1; i < xs.length - 1; i++) if (xs[i + 1]! - xs[i]! > xs[gi + 1]! - xs[gi]!) gi = i;
            const gap = xs[gi + 1]! - xs[gi]!;
            const x = clamp((xs[gi]! + xs[gi + 1]!) / 2 + rr(-0.3, 0.3) * gap, from, to);
            const target = rr(0.8, 1);
            const k = rr(0.75, 1.25);
            const tongues = [-1, 0, 1].map((o) => ({ o: o * rr(0.7, 1.1) + rr(-0.2, 0.2), f: R() }));
            const p: Spot = { x, s: spotWidth() * k, k, a: now ? target : 0, target, tongues, v: 0, life: lifeSteps() * (now ? R() : 1) };
            spots.push(p);
            alive.push(p);
        }
    }

    function step(): void {
        const now = performance.now();
        const flare = flaring > now;
        k += (coolingFor(level) - k) * 0.04;
        burn += ((level > 0 ? 1 : 0) - burn) * 0.03;
        if (level > 0) leanRows = flameH() / CELL;
        const F = Math.max(6, leanRows);
        for (let x = 0; x < cols; x++) fuel[x] = clamp(fuel[x]! + (R() - 0.5) * 0.18, 0, 1);
        for (let x = 1; x < cols - 1; x++) fuel[x] = (fuel[x - 1]! + fuel[x]! * 2 + fuel[x + 1]!) / 4;

        half += (halfWanted() - half) * 0.03;
        const [from, to] = spotRange();

        // The spots: wandering, flickering, dying down when their time is up.
        const sw = spotWidth();
        for (const p of spots) {
            p.a += (p.target - p.a) * (p.target > p.a ? 0.012 : 0.02);
            for (const t of p.tongues) {
                t.f = clamp(t.f + (R() - 0.5) * 0.1, 0, 1);
                t.o = clamp(t.o + (R() - 0.5) * 0.02, -1.4, 1.4);
            }
            if (level > 0) p.s += (sw * p.k - p.s) * 0.01;
            p.v = clamp(p.v + (R() - 0.5) * 0.01, -0.04, 0.04);
            p.x += p.v;
            if (p.x < from || p.x > to) {
                p.v = p.x < from ? Math.abs(p.v) : -Math.abs(p.v);
                p.x += (clamp(p.x, from, to) - p.x) * 0.05;
            }
            if (p.target > 0 && --p.life <= 0) p.target = 0;
        }
        spots = spots.filter((p) => p.target > 0 || p.a > 0.01);
        layout(wanted, false);

        // Where spots overlap they add up to a full flame, never more.
        cover.fill(1);
        for (const p of spots) {
            for (const t of p.tongues) {
                const amp = p.a * (0.45 + 0.55 * t.f);
                const c = p.x + t.o * p.s;
                const s = p.s * TONGUE;
                const r = Math.ceil(s * 2.5);
                for (let x = Math.max(0, Math.floor(c - r)); x <= Math.min(cols - 1, Math.ceil(c + r)); x++) {
                    const d = (x - c) / s;
                    cover[x] = cover[x]! * (1 - amp * Math.exp(-d * d));
                }
            }
        }
        // The coals: slow swells between knots, smoothly joined.
        for (let j = 0; j < coalPhase.length; j++) coalPhase[j] = coalPhase[j]! + coalRate[j]!;
        for (let x = 0; x < cols; x++) {
            const j = Math.floor(x / COAL_CELLS);
            const u = (x - j * COAL_CELLS) / COAL_CELLS;
            const e = u * u * (3 - 2 * u);
            const a = Math.sin(coalPhase[j]!);
            const b = Math.sin(coalPhase[j + 1]!);
            bed[x] = BED * (0.75 + 0.35 * (a + (b - a) * e)) * (0.92 + 0.16 * fuel[x]!);
        }
        const boost = flare ? 1.2 : 1;
        for (let x = 0; x < cols; x++) {
            // Off the hearth nothing burns.
            const u2 = Math.min(1, ((x - (cols - 1) / 2) / Math.max(1, half)) ** 2);
            const flame = 1 - cover[x]!;
            const v = (flame * (0.72 + 0.45 * fuel[x]!) * boost + (1 - flame) * bed[x]!) * burn * (1 + FAN * fan[x]!) * (1 - u2) ** 0.7;
            heat[rows * cols + x] = v;
            heat[(rows + 1) * cols + x] = v * (0.85 + 0.3 * R());
            chill[x] = k * (1 + BED_CHILL * cover[x]! + EDGE_CHILL * u2);
        }

        // The wind in each column swings back on its spring, a little evened
        // out with its neighbours'; a phone's tilt leans the whole fire.
        const dt = STEP_MS / 1000;
        const stiff = LEAN_OMEGA * LEAN_OMEGA;
        const damp = 2 * LEAN_DAMPING * LEAN_OMEGA;
        let most = 0;
        for (let x = 0; x < cols; x++) {
            leanV[x] = leanV[x]! + push[x]! - (stiff * lean[x]! + damp * leanV[x]!) * dt;
            push[x] = 0;
            fan[x] = fan[x]! * Math.exp(-dt / FAN_S);
        }
        for (let x = 1; x < cols - 1; x++) tmp[x] = leanV[x]! + 0.15 * (leanV[x - 1]! + leanV[x + 1]! - 2 * leanV[x]!);
        for (let x = 1; x < cols - 1; x++) {
            leanV[x] = tmp[x]!;
            lean[x] = clamp(lean[x]! + leanV[x]! * dt, -LEAN_MAX, LEAN_MAX);
            most = Math.max(most, Math.abs(lean[x]!), Math.abs(leanV[x]!));
        }
        upRad = (up() * Math.PI) / 180;
        tilt += (Math.tan(upRad) - tilt) * 0.15;
        windy = most > 1e-4 || Math.abs(tilt) > 1e-4;
        if (!windy) {
            lean.fill(0);
            leanV.fill(0);
            tilt = 0;
        }

        // Each row takes the heat under it, carried across by the column's
        // wind, by more the higher it is; the cooling map is looked up where
        // that heat has come from, so the tongues lean with it.
        scroll = (scroll + 1) % coolRows;
        for (let y = 0; y < rows; y++) {
            const cy = ((y + scroll) % coolRows) * cols;
            const b1 = (y + 1) * cols;
            const b2 = (y + 2) * cols;
            const row = y * cols;
            if (!windy) {
                for (let x = 2; x < cols - 2; x++) {
                    const v = (heat[b1 + x - 1]! + heat[b1 + x]! + heat[b1 + x + 1]! + heat[b2 + x]!) * 0.25 - cool[cy + x]! * chill[x]!;
                    heat[row + x] = v > 0 ? v : 0;
                }
                continue;
            }
            const hy = rows - y;
            const g = (2 * Math.min(hy, F)) / F;
            const G = hy <= F ? (hy * hy) / F : 2 * hy - F;
            for (let x = 2; x < cols - 2; x++) {
                const l = lean[x]!;
                const sx = clamp(x - tilt - l * g, 1, cols - 3);
                const i = sx | 0;
                const t = sx - i;
                const a = b1 + i;
                const v1 = (1 - t) * heat[a - 1]! + heat[a]! + heat[a + 1]! + t * heat[a + 2]!;
                const v2 = heat[b2 + i]! + t * (heat[b2 + i + 1]! - heat[b2 + i]!);
                let cx = (x - tilt * hy - l * G) % cols;
                if (cx < 0) cx += cols;
                const ci = cx | 0;
                const ct = cx - ci;
                const c0 = cool[cy + ci]!;
                const c = c0 + ct * (cool[cy + (ci + 1 === cols ? 0 : ci + 1)]! - c0);
                const v = (v1 + v2) * 0.25 - c * chill[x]!;
                heat[row + x] = v > 0 ? v : 0;
            }
        }
        for (let i = 0, n = cols * rows; i < n; i++) {
            const v = heat[i]!;
            bytes[2 * i] = bytes[2 * i + 1]!;
            bytes[2 * i + 1] = v >= 1 ? 255 : (v * 255) | 0;
        }
        if (gl) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.LUMINANCE_ALPHA, gl.UNSIGNED_BYTE, bytes);

        let sum = 0;
        for (let x = 0; x < cols; x += 4) sum += heat[(rows - 2) * cols + x]!;
        const lum = clamp((sum / Math.max(1, half / 2)) * 1.3, 0, 1);
        // Both go by the hearth, and only while it is changing.
        const across = Math.round(2 * half * CELL);
        if (across !== hearthAt) {
            hearthAt = across;
            logs.style.transform = `translateX(-50%) scale(${(across / LOGS_PX).toFixed(3)})`;
            glow.style.transform = `translateX(-50%) scale(${(across / 320).toFixed(3)})`;
        }
        logs.style.opacity = Math.min(1, burn * 1.2).toFixed(2);
        if (Math.abs(lum - glowAt) >= 0.02) {
            glowAt = lum;
            glow.style.opacity = lum.toFixed(2);
        }
    }

    /** A spark from somewhere in a lit spot's flames. */
    function throwSpark(p: Spot, big: boolean): void {
        const F = flameH();
        const a = upRad + rr(-0.35, 0.35);
        const speed = rr(160, 360) * (big ? 1.4 : 1);
        sparks.push({
            x: (p.x + (R() + R() + R() - 1.5) * p.s * 0.8) * CELL + CELL / 2 - 2 * CELL,
            y: h - rr(0.15, 0.6) * F,
            vx: Math.sin(a) * speed,
            vy: -Math.cos(a) * speed,
            spin: 0,
            weight: 1,
            turn: 0,
            age: 0,
            life: rr(0.8, 1.9) * (big ? 1.3 : 1),
            size: rr(1.5, 2.5) * (big ? 1.15 : 1),
            bright: rr(0.65, 1),
            drag: rr(1.8, 3.2),
            lift: rr(50, 110),
            wob: R() * TAU,
            wobRate: rr(16, 40),
            jit: rr(250, 600),
        });
    }

    function litSpot(): Spot | null {
        let total = 0;
        for (const p of spots) total += p.a;
        let pick = R() * total;
        for (const p of spots) {
            pick -= p.a;
            if (pick <= 0 && p.a > 0.2) return p;
        }
        return null;
    }

    function moveSparks(dt: number): void {
        let lit = 0;
        for (const p of spots) lit += p.a;
        // A pop throws one to three at once.
        sparkDue += SPARK_RATE * lit ** SPARK_GROWTH * burn * dt;
        while (sparkDue >= 1) {
            sparkDue -= 1;
            const p = litSpot();
            if (!p) continue;
            const n = 1 + (R() < 0.35 ? 1 : 0) + (R() < 0.12 ? 1 : 0);
            for (let i = 0; i < n; i++) throwSpark(p, false);
        }
        if (shower > 0) {
            const n = Math.min(Math.ceil(shower), Math.max(1, Math.round((SHOWER / 1.2) * dt)));
            shower -= n;
            for (let i = 0; i < n; i++) {
                const p = litSpot();
                if (p) throwSpark(p, true);
            }
        }
        const F = Math.max(6, leanRows) * CELL;
        const ux = Math.sin(upRad);
        const uy = -Math.cos(upRad);
        for (let i = sparks.length - 1; i >= 0; i--) {
            const s = sparks[i]!;
            s.age += dt;
            if (s.age >= s.life || s.y < -30 || s.x < -60 || s.x > w + 60) {
                sparks[i] = sparks[sparks.length - 1]!;
                sparks.pop();
                continue;
            }
            // The air: rising off the fire, slower as the spark cools, and
            // low down, the flames' own wind.
            const col = clamp(Math.round((s.x + 2 * CELL) / CELL), 0, cols - 1);
            const low = clamp(2 - (h - s.y) / F, 0, 1);
            const lift = s.lift * (1 - 0.6 * (s.age / s.life));
            const ax = ux * lift + lean[col]! * 300 * low;
            const ay = uy * lift;
            const d = 1 - Math.exp(-s.drag * dt);
            s.vx += (ax - s.vx) * d;
            s.vy += (ay - s.vy) * d;
            s.wob += s.wobRate * dt;
            s.vx += Math.cos(s.wob) * s.jit * dt;
            if (R() < 2.5 * dt) s.vx += rr(-140, 140);
            if (s.spin) {
                const c = Math.cos(s.spin * dt);
                const n = Math.sin(s.spin * dt);
                const vx = s.vx * c - s.vy * n;
                s.vy = s.vx * n + s.vy * c;
                s.vx = vx;
                s.spin *= Math.exp(-dt / 0.8);
                if (Math.abs(s.spin) < 0.01) s.spin = 0;
            }
            s.x += s.vx * dt;
            s.y += s.vy * dt;
        }
    }

    /** Each spark drawn out along its way, hot at its head. */
    function drawSparks(): void {
        if (!sparks.length && !sparksDrawn) return;
        sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        sctx.clearRect(0, 0, w, h);
        sparksDrawn = sparks.length > 0;
        if (!sparksDrawn) return;
        sctx.globalCompositeOperation = 'lighter';
        sctx.lineCap = 'round';
        for (const s of sparks) {
            const f = s.age / s.life;
            const o = Math.min(1, s.age / 0.06) * (f < 0.4 ? 1 : (1 - f) / 0.6) * s.bright;
            let j = 1;
            while (j < SPARK_COLOURS.length - 1 && SPARK_COLOURS[j]![0] < f) j++;
            const c0 = SPARK_COLOURS[j - 1]!;
            const c1 = SPARK_COLOURS[j]!;
            const u = (f - c0[0]) / (c1[0] - c0[0]);
            const r = Math.round(c0[1] + (c1[1] - c0[1]) * u);
            const g = Math.round(c0[2] + (c1[2] - c0[2]) * u);
            const b = Math.round(c0[3] + (c1[3] - c0[3]) * u);
            const speed = Math.hypot(s.vx, s.vy) || 1;
            const len = Math.min(SPARK_TAIL_PX, speed * SPARK_EXPOSURE);
            const tx = s.x - (s.vx / speed) * len;
            const ty = s.y - (s.vy / speed) * len;
            const width = s.size * (1 - 0.45 * f);
            // The glow, drawn out the same way, and the core over it.
            const cos = (s.vx / speed) * dpr;
            const sin = (s.vy / speed) * dpr;
            sctx.setTransform(cos, sin, -sin, cos, ((s.x + tx) / 2) * dpr, ((s.y + ty) / 2) * dpr);
            sctx.globalAlpha = o * SPARK_GLOW_ALPHA;
            sctx.drawImage(halo, -len / 2 - SPARK_GLOW_PX, -SPARK_GLOW_PX, len + 2 * SPARK_GLOW_PX, 2 * SPARK_GLOW_PX);
            sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            sctx.globalAlpha = 1;
            sctx.beginPath();
            sctx.moveTo(tx, ty);
            sctx.lineTo(s.x, s.y);
            sctx.lineWidth = width;
            sctx.strokeStyle = `rgba(${r},${g},${b},${o.toFixed(3)})`;
            sctx.stroke();
        }
    }

    function loop(now: number): void {
        if (!on) return;
        raf = requestAnimationFrame(loop);
        const dt = Math.max(0, now - last);
        last = now;
        acc += dt;
        if (acc >= STEP_MS) {
            acc = Math.min(acc - STEP_MS, STEP_MS);
            step();
        }
        paint(Math.min(1, acc / STEP_MS));
        moveSparks(Math.min(0.05, dt / 1000));
        drawSparks();
    }
    raf = requestAnimationFrame(loop);

    let started = false;
    return {
        set(lv, want) {
            if (window.innerWidth !== w || window.innerHeight !== h) fit();
            level = lv;
            if (!started) half = halfWanted();
            // As many as fit the hearth, and no more than are asked for, so
            // the timer's ebb still takes them to none.
            wanted = Math.min(want, Math.ceil((2 * halfWanted() * CELL) / SPOT_EVERY_PX));
            layout(wanted, !started);
            if (!started) {
                k = coolingFor(lv);
                burn = lv > 0 ? 1 : 0;
            }
            started = true;
        },
        flare(ms) {
            flaring = performance.now() + ms;
            shower += SHOWER;
        },
        feel(s, strength) {
            for (const sp of sparks) stirBody(sp, sp.x, sp.y, s);
            const F = flameH();
            if (!F) return;
            const y = (s.ay + s.by) / 2;
            const over = h - F - y;
            const reach = Math.max(WAKE_OVER_PX, F * WAKE_OVER);
            if (over >= reach) return;
            const q = over <= 0 ? 1 : 1 - over / reach;
            const gate = q * q * (3 - 2 * q);
            const x0 = Math.min(s.ax, s.bx);
            const x1 = Math.max(s.ax, s.bx);
            const kick = LEAN_PER_PX * s.vx * s.dt * Math.sqrt(strength) * gate;
            const heatUp = (Math.hypot(s.vx, s.vy) * s.dt * strength * gate) / FAN_PX;
            const c0 = Math.max(1, Math.floor((x0 - WAKE_PX) / CELL) + 2);
            const c1 = Math.min(cols - 2, Math.ceil((x1 + WAKE_PX) / CELL) + 2);
            for (let c = c0; c <= c1; c++) {
                const px = (c - 2) * CELL + CELL / 2;
                const d = px < x0 ? x0 - px : px > x1 ? px - x1 : 0;
                if (d >= WAKE_PX) continue;
                const q2 = 1 - (d / WAKE_PX) ** 2;
                const wake = q2 * q2;
                push[c] = push[c]! + kick * wake;
                fan[c] = Math.min(1, fan[c]! + heatUp * wake);
            }
        },
        stop() {
            on = false;
            cancelAnimationFrame(raf);
            gl?.getExtension('WEBGL_lose_context')?.loseContext();
            canvas.remove();
            logs.remove();
            sparkCanvas.remove();
            glow.remove();
        },
    };
}
