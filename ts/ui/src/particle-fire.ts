/**
 * A fire along the bottom of the screen. A small heat grid (3px cells): each
 * step every cell takes the average of the ones under it, less a cooling map
 * that scrolls upward, which makes the tongues. The heat comes from burning
 * spots along the bottom, three times as many with each level, which run
 * together into one fire as they grow in number. WebGL draws it where there is
 * one (a bicubic sample, so the colours' edges are smooth curves); otherwise a
 * 2D canvas the browser scales up.
 */

import type { FlightScene, Frame } from './particle-flights.js';
import { particle } from './particle-flights.js';

/** Flame height per level, as a share of the screen; the burst flares it to
 *  FLARE times that. Isolated spots burn lower than this, so the low levels
 *  are set higher than a straight line would put them. */
const FLAME: readonly number[] = [0, 0.12, 0.12, 0.13, 0.22];
const FLARE = 1.2;
/** The most of the screen the heat grid covers: the egg's flare at its tallest. */
const GRID_SHARE = 0.42;
const CELL = 3;
const STEP_MS = 33;

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const FRAG = `precision mediump float;
uniform sampler2D heat;uniform vec2 size;uniform float banded;varying vec2 uv;
vec4 cubic(float v){vec4 n=vec4(1.,2.,3.,4.)-v;vec4 s=n*n*n;float x=s.x;float y=s.y-4.*s.x;float z=s.z-4.*s.y+6.*s.x;return vec4(x,y,z,6.-x-y-z)/6.;}
float sampleHeat(vec2 t){
  vec2 inv=1./size;t=t*size-.5;vec2 f=fract(t);t-=f;
  vec4 xc=cubic(f.x),yc=cubic(f.y);vec4 c=t.xxyy+vec2(-.5,1.5).xyxy;
  vec4 s=vec4(xc.xz+xc.yw,yc.xz+yc.yw);vec4 o=(c+vec4(xc.yw,yc.yw)/s)*inv.xxyy;
  float s0=texture2D(heat,o.xz).r,s1=texture2D(heat,o.yz).r,s2=texture2D(heat,o.xw).r,s3=texture2D(heat,o.yw).r;
  float sx=s.x/(s.x+s.y),sy=s.z/(s.z+s.w);
  return mix(mix(s3,s2,sx),mix(s1,s0,sx),sy);}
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

interface Spot {
    /** Column, width in columns, how lit (0..1), where that is heading, and
     *  its own flicker. */
    x: number;
    s: number;
    a: number;
    target: number;
    f: number;
}

export interface Fire {
    /** The level and how many spots burn at it (the timer's ebb counts). */
    set(level: number, spots: number): void;
    /** The burst: the flames stand taller for a while. */
    flare(ms: number): void;
    /** A pointer sweeping low across the screen blows the flames over:
     *  `vx` px/s, `y` where it passed, `strength` 0..1. */
    feel(vx: number, y: number, strength: number): void;
    /** Where a spark leaves from, px across the screen. */
    sparkX(): number;
    /** How tall the flames stand now, px. */
    flameHeight(): number;
    /** -1..1, the way the flames lean. */
    wind(): number;
    stop(): void;
}

/** Light a fire in `host` (a full-screen layer). `up` is the screen's lean
 *  from the world's up, degrees, which the flames keep to. */
export function startFire(host: HTMLElement, banded: boolean, up: () => number): Fire {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const cols = Math.ceil(w / CELL) + 4;
    const rows = Math.ceil((h * GRID_SHARE) / CELL);
    const coolRows = rows * 2;
    const heat = new Float32Array(cols * (rows + 2));
    const fuel = new Float32Array(cols).map(() => R());
    const cover = new Float32Array(cols);
    const bytes = new Uint8Array(cols * rows);
    let spots: Spot[] = [];
    let level = 0;
    let flaring = 0;
    let push = 0;
    let wind = 0;
    let scroll = 0;
    let raf = 0;
    let acc = 0;
    let last = performance.now();
    let on = true;

    // The cooling map: noise blurred into soft blobs, stretched upward.
    const cool = ((): Float32Array => {
        const m = new Float32Array(cols * coolRows).map(() => R());
        const tmp = new Float32Array(m.length);
        for (let pass = 0; pass < 3; pass++) {
            for (let y = 0; y < coolRows; y++) {
                for (let x = 0; x < cols; x++) {
                    let s = 0;
                    for (let d = -2; d <= 2; d++) s += m[y * cols + ((x + d + cols) % cols)]!;
                    tmp[y * cols + x] = s / 5;
                }
            }
            for (let y = 0; y < coolRows; y++) {
                for (let x = 0; x < cols; x++) {
                    let s = 0;
                    for (let d = -5; d <= 5; d++) s += tmp[((y + d + coolRows) % coolRows) * cols + x]!;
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
        return m.map((v) => clamp(((v - lo) / (hi - lo) - 0.5) * 1.6 + 0.5, 0, 1));
    })();

    const glow = document.createElement('div');
    glow.className = 'ember-fire-glow';
    const canvas = document.createElement('canvas');
    canvas.className = 'ember-fire';
    canvas.style.width = `${cols * CELL}px`;
    canvas.style.height = `${rows * CELL}px`;
    canvas.style.left = `${-2 * CELL}px`;
    host.append(glow, canvas);

    const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
    let draw: () => void;
    if (gl) {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(cols * CELL * dpr);
        canvas.height = Math.round(rows * CELL * dpr);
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
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, cols, rows, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes);
        gl.uniform2f(gl.getUniformLocation(prog, 'size'), cols, rows);
        gl.uniform1f(gl.getUniformLocation(prog, 'banded'), banded ? 1 : 0);
        gl.viewport(0, 0, canvas.width, canvas.height);
        draw = () => {
            for (let i = 0, n = cols * rows; i < n; i++) {
                const v = heat[i]!;
                bytes[i] = v >= 1 ? 255 : (v * 255) | 0;
            }
            gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
    } else {
        canvas.width = cols;
        canvas.height = rows;
        const ctx = canvas.getContext('2d')!;
        const img = ctx.createImageData(cols, rows);
        const px = new Uint32Array(img.data.buffer);
        const table = colourTable(banded);
        draw = () => {
            for (let i = 0, n = cols * rows; i < n; i++) {
                const v = heat[i]!;
                px[i] = table[v >= 1 ? 255 : (v * 255) | 0]!;
            }
            ctx.putImageData(img, 0, 0);
        };
    }

    const flameH = (lv = level): number => (FLAME[lv] ?? 0) * h * (flaring > performance.now() ? FLARE : 1);
    // How fast heat cools: taller flames cool slower.
    const coolingFor = (lv: number): number => 2.1 / Math.max(2, flameH(lv) / CELL);
    let k = coolingFor(0);

    /** A new spot goes into the widest gap and catches slowly; one no longer
     *  wanted dies down. */
    function layout(want: number, now: boolean): void {
        const alive = spots.filter((p) => p.target > 0);
        while (alive.length > want) {
            const p = alive.splice(Math.floor(R() * alive.length), 1)[0]!;
            p.target = 0;
        }
        while (alive.length < want) {
            const xs = [1, ...alive.map((p) => p.x).sort((a, b) => a - b), cols - 2];
            let gi = 0;
            for (let i = 1; i < xs.length - 1; i++) if (xs[i + 1]! - xs[i]! > xs[gi + 1]! - xs[gi]!) gi = i;
            const gap = xs[gi + 1]! - xs[gi]!;
            const x = clamp((xs[gi]! + xs[gi + 1]!) / 2 + rr(-0.2, 0.2) * gap, 3, cols - 4);
            const target = rr(0.8, 1);
            const p: Spot = { x, s: rr(4, 7), a: now ? target : 0, target, f: R() };
            spots.push(p);
            alive.push(p);
        }
    }

    function step(): void {
        k += (coolingFor(level) - k) * 0.04;
        const lit = level > 0 ? (flaring > performance.now() ? 1.2 : 1) : 0;
        for (let x = 0; x < cols; x++) fuel[x] = clamp(fuel[x]! + (R() - 0.5) * 0.18, 0, 1);
        for (let x = 1; x < cols - 1; x++) fuel[x] = (fuel[x - 1]! + fuel[x]! * 2 + fuel[x + 1]!) / 4;
        // Where spots overlap they add up to a full flame, never more.
        cover.fill(1);
        spots = spots.filter((p) => p.target > 0 || p.a > 0.01);
        for (const p of spots) {
            p.a += (p.target - p.a) * 0.03;
            p.f = clamp(p.f + (R() - 0.5) * 0.25, 0, 1);
            const amp = p.a * (0.7 + 0.3 * p.f);
            const r = Math.ceil(p.s * 2.5);
            for (let x = Math.max(0, Math.floor(p.x - r)); x <= Math.min(cols - 1, Math.ceil(p.x + r)); x++) {
                const d = (x - p.x) / p.s;
                cover[x] = cover[x]! * (1 - amp * Math.exp(-d * d));
            }
        }
        for (let x = 0; x < cols; x++) {
            const v = (1 - cover[x]!) * (0.72 + 0.45 * fuel[x]!) * lit;
            heat[rows * cols + x] = v;
            heat[(rows + 1) * cols + x] = v * (0.85 + 0.3 * R());
        }
        // The drag of a sweep, and the lean of a phone: flames stay upright.
        push *= 0.95;
        wind = clamp(push + up() / 35, -1, 1);
        const shiftChance = Math.min(0.75, Math.abs(wind));
        const way = Math.sign(wind);
        scroll = (scroll + 1) % coolRows;
        for (let y = 0; y < rows; y++) {
            const cy = ((y + scroll) % coolRows) * cols;
            const sh = R() < shiftChance ? way : 0;
            const b1 = (y + 1) * cols - sh;
            const b2 = (y + 2) * cols - sh;
            const row = y * cols;
            for (let x = 2; x < cols - 2; x++) {
                const v = (heat[b1 + x - 1]! + heat[b1 + x]! + heat[b1 + x + 1]! + heat[b2 + x]!) * 0.25 - cool[cy + x]! * k;
                heat[row + x] = v > 0 ? v : 0;
            }
        }
        draw();
        let sum = 0;
        for (let x = 0; x < cols; x += 4) sum += heat[(rows - 2) * cols + x]!;
        glow.style.opacity = clamp((sum / (cols / 4)) * 1.1, 0, 1).toFixed(2);
    }

    function loop(now: number): void {
        if (!on) return;
        raf = requestAnimationFrame(loop);
        acc += now - last;
        last = now;
        if (acc < STEP_MS) return;
        acc = Math.min(acc - STEP_MS, STEP_MS * 2);
        step();
    }
    raf = requestAnimationFrame(loop);

    let started = false;
    return {
        set(lv, want) {
            level = lv;
            layout(want, !started);
            if (!started) k = coolingFor(lv);
            started = true;
        },
        flare(ms) {
            flaring = performance.now() + ms;
        },
        feel(vx, y, strength) {
            if (y < h * 0.5) return;
            push = clamp(push + (vx / 1500) * strength, -1, 1);
        },
        sparkX() {
            const lit = spots.filter((p) => p.a > 0.3);
            if (!lit.length) return rr(0.1, 0.9) * w;
            const p = lit[Math.floor(R() * lit.length)]!;
            return (p.x + (R() + R() + R() - 1.5) * p.s * 0.9) * CELL + CELL / 2 - 2 * CELL;
        },
        flameHeight: () => flameH(),
        wind: () => wind,
        stop() {
            on = false;
            cancelAnimationFrame(raf);
            gl?.getExtension('WEBGL_lose_context')?.loseContext();
            canvas.remove();
            glow.remove();
        },
    };
}

/** One of the fire's sparks: small and white-hot, thrown up fast on a jittery
 *  path, drawn out along its way while it is fast, reddening as it cools and
 *  gone in a second or two. */
export function spawnSpark(sc: FlightScene, fire: Fire, delay: number, burst = false): void {
    const size = rr(1.6, 2.8) * (burst ? 1.2 : 1);
    const { span, dot } = particle(size, size, 'is-spark');
    const sx = fire.sparkX();
    const sy = sc.h - rr(0.15, 0.7) * fire.flameHeight() - size / 2;
    const sec = rr(1, 2.3) * (burst ? 1.3 : 1);
    const rise = rr(0.2, 0.5) * sc.h * (burst ? 1.5 : 1);
    const wind = fire.wind();
    const steps = 16;
    const frames: Frame[] = [];
    let x = sx;
    let vx = rr(-40, 40) + wind * 140;
    let px = sx;
    let py = sy;
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const y = sy - rise * (1 - (1 - f) ** 1.8);
        if (i) {
            vx += rr(-110, 110) + wind * 50 + (R() < 0.12 ? rr(-260, 260) : 0);
            x += (vx * sec) / steps;
        }
        const speed = Math.hypot(x - px, y - py) / (sec / steps);
        const ang = i ? (Math.atan2(x - px, py - y) * 180) / Math.PI : 0;
        const shrink = 1 - 0.5 * f;
        const long = clamp(speed / 160, 1, 3.2);
        px = x;
        py = y;
        const opacity = i === 0 || i === steps ? 0 : (f < 0.45 ? 1 : 1 - (f - 0.45) * 1.4) * rr(0.6, 1);
        frames.push({
            offset: f,
            x: x - size / 2,
            y,
            opacity,
            tail: ` rotate(${ang.toFixed(1)}deg) scale(${(shrink / Math.sqrt(long)).toFixed(2)},${(shrink * long).toFixed(2)})`,
        });
    }
    const timing = { duration: sec * 1000, delay: burst ? R() * 1500 : delay };
    dot.animate(
        [
            { backgroundColor: '#fffcee' },
            { offset: 0.3, backgroundColor: '#ffdc80' },
            { offset: 0.72, backgroundColor: '#ff8c28' },
            { backgroundColor: '#cf3e0c' },
        ],
        timing
    );
    sc.launch({ span, width: size, height: size, frames, timing, burst, z: 0 });
}
