/**
 * The aurora: curtains of light across the upper sky, on one canvas in the sky
 * layer (embers.ts fitSky starts and stops it), over the night sky and a few
 * stars. Each curtain hangs from a slow, wandering curve, brightest along its
 * hem and fading upward through teal to violet in fine upright rays. Its sheet
 * folds, and where a fold turns it edge-on the rays crowd together and
 * brighten, as the line of sight through a real one does. Level 1 is one
 * faint low arc; 2 one curtain with rays; 3 two more at other depths; the
 * egg's fills the sky, its rays drawn up toward a crown overhead, with a rose
 * fringe under the hems.
 *
 * A fast sweep through a curtain swings it there like a hanging cloth: a
 * damped spring per stretch of its length, tied to its neighbours so the swing
 * travels a little along it. A phone's tilt leans the rays to the world's up.
 * The burst is a substorm: a wave of light runs along the curtains while their
 * rays lengthen. WebGL draws it at a fraction of the screen's resolution (it
 * is all soft light); without it, gradient strips on a 2D canvas.
 */

import type { Stroke } from './ember-stir.js';
import { watchStrokes } from './ember-stir.js';

type Levels = readonly [number, number, number, number, number];

/** One curtain, with what it is at each level (0 to the egg's 4). */
interface Curtain {
    /** Where its hem hangs at its middle, as a share of the screen's height
     *  from the top. */
    hem: Levels;
    /** How much it bows: its ends lower than its middle by this share of the
     *  screen's height. */
    bow: Levels;
    /** 0 near to 1 far: finer rays, a softer hem. */
    far: number;
    /** The middle of its length, as a share of the screen's width. */
    centre: number;
    /** How bright; 0 is not up. */
    bright: Levels;
    /** How far its rays reach above the hem, as a share of the screen's height. */
    tall: Levels;
    /** How distinct its rays are: 0 an even glow, 1 separate rays. */
    rays: Levels;
    /** How deeply its sheet folds. */
    fold: Levels;
    /** Half its length, as a share of the screen's width. */
    span: Levels;
    /** How much of the egg's rose fringe it has. */
    fringe: number;
}

const CURTAINS: readonly Curtain[] = [
    // The main one, nearest: a quiet low arc at level 1, a rayed curtain from 2.
    {
        hem: [0.37, 0.37, 0.36, 0.35, 0.34],
        bow: [0.07, 0.07, 0.03, 0.02, 0.02],
        far: 0,
        centre: 0.55,
        bright: [0, 0.65, 0.8, 0.9, 1],
        tall: [0.11, 0.11, 0.24, 0.3, 0.35],
        rays: [0.12, 0.12, 0.75, 0.85, 0.9],
        fold: [0.2, 0.2, 0.5, 0.6, 0.7],
        span: [0.38, 0.38, 0.62, 0.8, 1.2],
        fringe: 1,
    },
    // Farther off and lower.
    {
        hem: [0.5, 0.5, 0.5, 0.5, 0.49],
        bow: [0.02, 0.02, 0.02, 0.02, 0.02],
        far: 0.75,
        centre: 0.22,
        bright: [0, 0, 0, 0.45, 0.6],
        tall: [0.12, 0.12, 0.12, 0.12, 0.15],
        rays: [0.6, 0.6, 0.6, 0.6, 0.7],
        fold: [0.4, 0.4, 0.4, 0.45, 0.6],
        span: [0.28, 0.28, 0.28, 0.28, 0.55],
        fringe: 0.4,
    },
    // Higher, behind the main one.
    {
        hem: [0.22, 0.22, 0.22, 0.22, 0.21],
        bow: [0.02, 0.02, 0.02, 0.02, 0.02],
        far: 0.45,
        centre: 0.72,
        bright: [0, 0, 0, 0.42, 0.58],
        tall: [0.18, 0.18, 0.18, 0.2, 0.24],
        rays: [0.9, 0.9, 0.9, 0.9, 0.95],
        fold: [0.4, 0.4, 0.4, 0.4, 0.6],
        span: [0.34, 0.34, 0.34, 0.34, 0.8],
        fringe: 0.5,
    },
    // The egg's, near the top.
    {
        hem: [0.12, 0.12, 0.12, 0.12, 0.12],
        bow: [0.02, 0.02, 0.02, 0.02, 0.02],
        far: 0.3,
        centre: 0.38,
        bright: [0, 0, 0, 0, 0.5],
        tall: [0.16, 0.16, 0.16, 0.16, 0.18],
        rays: [0.95, 0.95, 0.95, 0.95, 0.95],
        fold: [0.6, 0.6, 0.6, 0.6, 0.6],
        span: [0.5, 0.5, 0.5, 0.5, 0.9],
        fringe: 0,
    },
];

/** The canvas covers this share of the screen from the top, at this many
 *  texels per CSS px across and down: the rays are nearly upright, so it can
 *  be coarser down than across. */
const SKY_SHARE = 0.74;
const RES_X = 0.5;
const RES_Y = 0.4;
/** The 2D fallback's canvas, texels per CSS px, and its strips' width, px. */
const RES_2D = 0.25;
const STRIP_PX = 6;
/** How quickly a curtain takes on a new level's look, s; and how long the
 *  whole aurora takes to come up or go out. */
const EASE_S = 0.7;
const FADE_S = 2;
/** How quickly the rays follow a phone's tilt, s. */
const TILT_S = 0.5;
/** Where the rays point, over the middle of the screen, as a share of its
 *  height above its top: far off they are all but upright; at the egg's level
 *  they fan toward a crown. */
const CROWN: readonly [number, number] = [3, 0.8];

/** A sweep's swing: the stretches each curtain is cut into, the most one
 *  swings (px), its spring (rad/s) and damping ratio, how fast the swing
 *  travels along the curtain (px/s), how far to either side of the pointer's
 *  path it is felt (px), and how much swing a px of the pointer's sideways
 *  travel gives at full strength (1/s). */
const BINS = 64;
const SWING_MAX = 40;
const SWING_OMEGA = 4;
const SWING_DAMPING = 0.3;
const SWING_SPEED = 150;
const SWING_REACH = 90;
const SWING_GAIN = 1.4;
/** How much a swing lifts the hem, per px it swings. */
const SWING_LIFT = 0.3;

/** The substorm: how long the wave of light takes to run across, as a share
 *  of the burst, how wide its front is (a share of the width), and how much
 *  brighter it makes the curtains at most. */
const STORM_RUN = 0.6;
const STORM_FRONT = 0.2;
const STORM_GAIN = 1;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smooth = (v: number): number => {
    const u = clamp(v, 0, 1);
    return u * u * (3 - 2 * u);
};

/** The hem's wander, shared by the shader and the pointer's test of which
 *  curtain it went through: [amplitude (share of the height), 1/px, 1/s]. */
const WANDER: readonly (readonly [number, number, number])[] = [
    [0.045, 1 / 340, 0.029],
    [0.022, 1 / 160, -0.043],
];
/** The fold: its two waves' [1/px, 1/s, depth], and how much the hem kinks
 *  with the first (a share of the height). */
const FOLD: readonly (readonly [number, number, number])[] = [
    [1 / 70, 0.06, 0.8],
    [1 / 26, -0.09, 0.3],
];
const FOLD_HEM = 0.025;

/** A curtain's seed, so each wanders its own way. */
const seed = (i: number): number => i * 2.39 + 0.7;

const f = (n: number): string => n.toFixed(6);

const FRAG = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 view;uniform float sh;uniform float t;uniform float rt;
uniform vec4 ca[4];uniform vec4 cb[4];uniform vec4 cc[4];uniform vec4 storm[2];
uniform float tilt;uniform vec2 crown;uniform float fringe;uniform float dim;
uniform sampler2D swing;
varying vec2 uv;
float h11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float n1(float x){float i=floor(x);float u=x-i;return mix(h11(i),h11(i+1.),u*u*u*(u*(u*6.-15.)+10.));}
void main(){
  vec2 p=uv*view;
  vec3 col=vec3(0.);
  for(int i=0;i<4;i++){
    vec4 A=ca[i];vec4 B=cb[i];vec4 C=cc[i];
    if(A.x<.003)continue;
    float k=float(i)*2.39+.7;
    float f1=p.x*${f(FOLD[0]![0])}+t*${f(FOLD[0]![1])}+k;
    float bw=(p.x-B.y)/B.z;
    float hem=A.y+sh*(${f(WANDER[0]![0])}*sin(p.x*${f(WANDER[0]![1])}+t*${f(WANDER[0]![2])}+k*3.)
      +${f(WANDER[1]![0])}*sin(p.x*${f(WANDER[1]![1])}+t*${f(WANDER[1]![2])}+k*5.)
      +${f(FOLD_HEM)}*B.x*sin(f1)+C.x*bw*bw);
    vec4 sw=texture2D(swing,vec2(p.x/view.x,(float(i)+.5)*.25));
    float d=(sw.r*255.-128.)/127.*${f(SWING_MAX)};
    hem-=d*${f(SWING_LIFT)};
    float h=hem-p.y;
    float hp=max(h,0.);
    float tall=max(A.z,1.);
    float c=clamp(h/(hem-crown.y),0.,.9);
    float x=(p.x-crown.x*c)/(1.-c)-hp*tilt;
    float give=1.-.45*clamp(h/tall,0.,1.);
    x-=d*give;
    float stretch=1.-(sw.g*255.-128.)/127.*give;
    f1=x*${f(FOLD[0]![0])}+t*${f(FOLD[0]![1])}+k;
    float f2=x*${f(FOLD[1]![0])}+t*${f(FOLD[1]![1])}+k*2.;
    float s=x-${f(FOLD[0]![2] / FOLD[0]![0])}*B.x*sin(f1)-${f(FOLD[1]![2] / FOLD[1]![0])}*B.x*sin(f2);
    float dens=max(.08,1.-${f(FOLD[0]![2])}*B.x*cos(f1)-${f(FOLD[1]![2])}*B.x*cos(f2))*stretch;
    float fine=1.+B.w*.9;
    float r=n1(s*fine/38.+rt*.16+k*7.)*.5+n1(s*fine/14.-rt*.27+k*3.)*.32+n1(s*fine/8.+rt*.4+k)*.18;
    float len=n1(s*fine/60.-rt*.05+k*11.);
    float big=n1(s/230.+t*.015+k*4.);
    float g=1.,grow=1.;
    for(int j=0;j<2;j++){
      vec4 S=storm[j];
      if(S.z<=0.)continue;
      float q=(x-S.x)*S.y;
      float pulse=exp(-q*q/(S.w*S.w));
      float past=1.-smoothstep(-S.w,S.w*.3,q);
      g+=S.z*(.8*pulse+.4*past);
      grow+=S.z*(.35*pulse+.3*past);
    }
    float Hr=tall*(.45+.8*len)*(.65+.5*big)*grow;
    float e=sh*(.006+.012*(1.-A.w)+.006*B.w);
    float lo=exp(-h*h/(e*e));
    float body=exp(-hp/(Hr*.5));
    float hemb=exp(-hp/(sh*(.014+.03*(1.-A.w))));
    float rayed=mix(1.,.2+r*r*2.4,A.w*smoothstep(0.,tall*.1,hp));
    float pr=h<0.?lo:.32*hemb+.68*body*rayed;
    pr*=mix(1.,.55+.9*r,A.w*.6);
    float win=smoothstep(B.z,B.z*.45,abs(x-B.y));
    float along=.3+.7*smoothstep(.15,.85,n1(s/280.+t*.018+k*5.)*.6+n1(s/95.-t*.03+k*9.)*.4);
    float I=A.x*win*dens*g*along*pr;
    float u=hp/(tall*1.2);
    vec3 cl=mix(vec3(.58,.9,.52),vec3(.2,.78,.48),smoothstep(0.,.1,u));
    cl=mix(cl,vec3(.12,.55,.62),smoothstep(.2,.45,u));
    cl=mix(cl,vec3(.42,.32,.82),smoothstep(.4,.72,u));
    cl=mix(cl,vec3(.72,.3,.74),smoothstep(.68,1.,u));
    col+=cl*I;
    float fr=(h+sh*.016)/(sh*.011);
    col+=vec3(.86,.2,.5)*.34*fringe*C.y*A.x*win*along*dens*exp(-fr*fr);
  }
  col*=dim;
  col=1.-exp(-col);
  col*=smoothstep(1.,.86,uv.y);
  col+=(h11(dot(gl_FragCoord.xy,vec2(1.,113.)))-.5)/255.;
  col=max(col,0.);
  gl_FragColor=vec4(col,max(col.r,max(col.g,col.b)));
}`;

/** The fallback's colours down a ray, tip to hem (at HEM_2D) and the glow
 *  under it. */
const STOPS_2D: readonly (readonly [number, string])[] = [
    [0, 'rgba(168,108,184,0)'],
    [0.28, 'rgba(97,77,199,0.35)'],
    [0.5, 'rgba(31,140,158,0.7)'],
    [0.72, 'rgba(51,199,122,1)'],
    [0.8, 'rgba(148,230,133,1)'],
    [0.86, 'rgba(120,214,128,0.4)'],
    [1, 'rgba(51,199,122,0)'],
];
const HEM_2D = 0.8;

function h11(p: number): number {
    p = p * 0.1031;
    p -= Math.floor(p);
    p *= p + 33.33;
    p *= p + p;
    return p - Math.floor(p);
}

function n1(x: number): number {
    const i = Math.floor(x);
    const u = x - i;
    const a = h11(i);
    return a + (h11(i + 1) - a) * u * u * u * (u * (u * 6 - 15) + 10);
}

export interface Aurora {
    /** The level, and the share of it the timer leaves; 0 takes it out over
     *  FADE_S. */
    set(level: number, share: number): void;
    /** The burst: a substorm over `ms`. */
    substorm(ms: number): void;
    stop(): void;
}

/** What one curtain is now, eased toward its level. */
interface Now {
    hem: number;
    bow: number;
    bright: number;
    tall: number;
    rays: number;
    fold: number;
    span: number;
}

/** Draws a frame from the eased state: the WebGL painter, or the 2D one. */
interface Painter {
    canvas: HTMLCanvasElement;
    fit(): void;
    paint(): void;
    swing(): void;
    stop(): void;
}

/** Start the aurora in `host` (a full-screen layer). `up` is the screen's lean
 *  from the world's up, degrees, which the rays keep to. */
export function startAurora(host: HTMLElement, up: () => number): Aurora {
    let w = 0;
    let h = 0;
    let level = 0;
    let shown = 0;
    let target = 0;
    let t = 0;
    let rt = 0;
    let tilt = 0;
    let fringe = 0;
    let crown = CROWN[0];
    let raf = 0;
    let last = 0;
    let on = true;
    let swinging = false;
    let storms: { start: number; ms: number; dir: 1 | -1 }[] = [];
    const stormNow: number[][] = [
        [0, 1, 0, 1],
        [0, 1, 0, 1],
    ];
    const now: Now[] = CURTAINS.map((c) => ({
        hem: c.hem[1],
        bow: c.bow[1],
        bright: 0,
        tall: c.tall[1],
        rays: c.rays[1],
        fold: c.fold[1],
        span: c.span[1],
    }));
    const swing = CURTAINS.map(() => new Float32Array(BINS));
    const swingV = CURTAINS.map(() => new Float32Array(BINS));
    /** Each curtain's swing and its slope, as the texture takes them. */
    const swingBytes = new Uint8Array(BINS * CURTAINS.length * 4).fill(128);

    /** A curtain's breathing: slow, and never on a beat. */
    const breath = (i: number): number => {
        const k = seed(i);
        return 0.84 + 0.1 * Math.sin(t * 0.071 + k) + 0.06 * Math.sin(t * 0.043 + k * 2);
    };

    /** Where curtain `i`'s hem is at `x`, px down: the shader's sum. */
    function hemAt(i: number, x: number): number {
        const k = seed(i);
        const c = now[i]!;
        const [a0, x0, t0] = WANDER[0]!;
        const [a1, x1, t1] = WANDER[1]!;
        const f1 = x * FOLD[0]![0] + t * FOLD[0]![1] + k;
        const bw = (x - CURTAINS[i]!.centre * w) / (c.span * w);
        return (
            c.hem * h +
            h *
                (a0 * Math.sin(x * x0 + t * t0 + k * 3) +
                    a1 * Math.sin(x * x1 + t * t1 + k * 5) +
                    FOLD_HEM * c.fold * Math.sin(f1) +
                    c.bow * bw * bw)
        );
    }

    function glPainter(): Painter | null {
        const canvas = document.createElement('canvas');
        canvas.className = 'ember-aurora';
        const gl = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false });
        if (!gl) return null;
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
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            return null;
        }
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
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, BINS, CURTAINS.length, 0, gl.RGBA, gl.UNSIGNED_BYTE, swingBytes);
        const at = (name: string): WebGLUniformLocation | null => gl.getUniformLocation(prog, name);
        const u = {
            view: at('view'),
            sh: at('sh'),
            t: at('t'),
            rt: at('rt'),
            ca: at('ca'),
            cb: at('cb'),
            cc: at('cc'),
            storm: at('storm'),
            tilt: at('tilt'),
            crown: at('crown'),
            fringe: at('fringe'),
            dim: at('dim'),
        };
        const ca = new Float32Array(16);
        const cb = new Float32Array(16);
        const cc = new Float32Array(16);
        const st = new Float32Array(8);
        return {
            canvas,
            fit() {
                canvas.width = Math.max(1, Math.round(w * RES_X));
                canvas.height = Math.max(1, Math.round(h * SKY_SHARE * RES_Y));
                gl.viewport(0, 0, canvas.width, canvas.height);
                gl.uniform2f(u.view, w, h * SKY_SHARE);
                gl.uniform1f(u.sh, h);
            },
            paint() {
                CURTAINS.forEach((c, i) => {
                    const n = now[i]!;
                    ca.set([n.bright * breath(i), n.hem * h, n.tall * h, n.rays], i * 4);
                    cb.set([n.fold, c.centre * w, n.span * w, c.far], i * 4);
                    cc.set([n.bow, c.fringe, 0, 0], i * 4);
                });
                stormNow.forEach((s, j) => st.set(s, j * 4));
                gl.uniform1f(u.t, t);
                gl.uniform1f(u.rt, rt);
                gl.uniform4fv(u.ca, ca);
                gl.uniform4fv(u.cb, cb);
                gl.uniform4fv(u.cc, cc);
                gl.uniform4fv(u.storm, st);
                gl.uniform1f(u.tilt, tilt);
                gl.uniform2f(u.crown, w / 2, -crown * h);
                gl.uniform1f(u.fringe, fringe);
                gl.uniform1f(u.dim, smooth(shown));
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            },
            swing() {
                gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BINS, CURTAINS.length, gl.RGBA, gl.UNSIGNED_BYTE, swingBytes);
            },
            stop() {
                gl.getExtension('WEBGL_lose_context')?.loseContext();
            },
        };
    }

    /** Without WebGL: each curtain as upright strips of one gradient, as tall
     *  and bright as its rays, on a small canvas the browser scales up. */
    function flatPainter(): Painter {
        const canvas = document.createElement('canvas');
        canvas.className = 'ember-aurora';
        const ctx = canvas.getContext('2d')!;
        const ray = ctx.createLinearGradient(0, 0, 0, 1);
        for (const [at, colour] of STOPS_2D) ray.addColorStop(at, colour);
        return {
            canvas,
            fit() {
                canvas.width = Math.max(1, Math.round(w * RES_2D));
                canvas.height = Math.max(1, Math.round(h * SKY_SHARE * RES_2D));
            },
            paint() {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                const dim = smooth(shown);
                if (dim <= 0) return;
                ctx.globalCompositeOperation = 'lighter';
                ctx.fillStyle = ray;
                CURTAINS.forEach((c, i) => {
                    const n = now[i]!;
                    const bright = n.bright * breath(i) * dim;
                    if (bright < 0.003) return;
                    const k = seed(i);
                    for (let x = 0; x < w; x += STRIP_PX) {
                        const mid = x + STRIP_PX / 2;
                        const sx = mid - swing[i]![clamp(Math.floor((mid / w) * BINS), 0, BINS - 1)]!;
                        const f1 = sx * FOLD[0]![0] + t * FOLD[0]![1] + k;
                        const dens = Math.max(0.08, 1 - FOLD[0]![2] * n.fold * Math.cos(f1));
                        const s = sx - (FOLD[0]![2] / FOLD[0]![0]) * n.fold * Math.sin(f1);
                        const r = n1(s / 38 + rt * 0.16 + k * 7) * 0.6 + n1(s / 14 - rt * 0.27 + k * 3) * 0.4;
                        const tall = n.tall * h * (0.45 + 0.8 * n1(s / 60 - rt * 0.05 + k * 11));
                        const win = smooth((n.span * w - Math.abs(sx - c.centre * w)) / (n.span * w * 0.55));
                        const a = bright * win * dens * (1 - n.rays + n.rays * r * r * 2.2) * 0.55;
                        if (a < 0.004) continue;
                        const hem = hemAt(i, mid);
                        ctx.globalAlpha = Math.min(1, a);
                        ctx.setTransform(RES_2D, 0, 0, (tall / HEM_2D) * RES_2D, x * RES_2D, (hem - tall) * RES_2D);
                        ctx.fillRect(0, 0, STRIP_PX, 1);
                    }
                });
                ctx.globalAlpha = 1;
                ctx.globalCompositeOperation = 'source-over';
            },
            swing() {},
            stop() {},
        };
    }

    const painter = glPainter() ?? flatPainter();
    host.appendChild(painter.canvas);

    function fit(): void {
        w = window.innerWidth;
        h = window.innerHeight;
        painter.canvas.style.width = `${w}px`;
        painter.canvas.style.height = `${h * SKY_SHARE}px`;
        painter.fit();
    }
    fit();

    /** Each curtain's swing a step on: a damped spring per stretch, pulled
     *  toward its neighbours, so a push travels a little along it. */
    function stepSwing(dt: number): void {
        const gap = w / BINS;
        const pull = (SWING_SPEED / gap) ** 2;
        const stiff = SWING_OMEGA * SWING_OMEGA;
        const damp = 2 * SWING_DAMPING * SWING_OMEGA;
        const n = Math.ceil(dt / 0.012);
        const step = dt / n;
        let most = 0;
        for (let i = 0; i < CURTAINS.length; i++) {
            const d = swing[i]!;
            const v = swingV[i]!;
            for (let k = 0; k < n; k++) {
                for (let b = 0; b < BINS; b++) {
                    const l = d[b > 0 ? b - 1 : 0]!;
                    const r = d[b < BINS - 1 ? b + 1 : BINS - 1]!;
                    v[b] = v[b]! + (pull * (l + r - 2 * d[b]!) - stiff * d[b]! - damp * v[b]!) * step;
                }
                for (let b = 0; b < BINS; b++) d[b] = clamp(d[b]! + v[b]! * step, -SWING_MAX, SWING_MAX);
            }
            for (let b = 0; b < BINS; b++) {
                most = Math.max(most, Math.abs(d[b]!), Math.abs(v[b]!));
                const slope = clamp((d[b < BINS - 1 ? b + 1 : b]! - d[b > 0 ? b - 1 : b]!) / (2 * gap), -0.8, 0.8);
                const o = (i * BINS + b) * 4;
                swingBytes[o] = 128 + Math.round((d[b]! / SWING_MAX) * 127);
                swingBytes[o + 1] = 128 + Math.round(slope * 127);
            }
        }
        if (most < 0.05) {
            swing.forEach((d) => d.fill(0));
            swingV.forEach((v) => v.fill(0));
            swingBytes.fill(128);
            swinging = false;
        }
        painter.swing();
    }

    function feel(s: Stroke, strength: number): void {
        if (!on || shown < 0.05) return;
        const x = (s.ax + s.bx) / 2;
        const y = (s.ay + s.by) / 2;
        const x0 = Math.min(s.ax, s.bx) - SWING_REACH;
        const x1 = Math.max(s.ax, s.bx) + SWING_REACH;
        const kick = SWING_GAIN * s.vx * Math.min(s.dt, 0.05) * Math.sqrt(strength);
        CURTAINS.forEach((_, i) => {
            const c = now[i]!;
            if (c.bright < 0.05) return;
            const hem = hemAt(i, x);
            const tall = c.tall * h * 1.1;
            // Through its lit sheet: from just under the hem to its rays' tops.
            const into = Math.min((hem + 24 - y) / 24, (y - (hem - tall)) / (tall * 0.3));
            if (into <= 0) return;
            const gate = smooth(into) * Math.min(1, c.bright);
            for (let b = Math.max(0, Math.floor((x0 / w) * BINS)); b <= Math.min(BINS - 1, Math.ceil((x1 / w) * BINS)); b++) {
                const bx = ((b + 0.5) * w) / BINS;
                const d = bx < x0 + SWING_REACH ? x0 + SWING_REACH - bx : bx > x1 - SWING_REACH ? bx - x1 + SWING_REACH : 0;
                if (d >= SWING_REACH) continue;
                const q = 1 - (d / SWING_REACH) ** 2;
                swingV[i]![b] = swingV[i]![b]! + kick * gate * q * q;
            }
            swinging = true;
        });
        wake();
    }

    function update(dt: number, ms: number): void {
        const lv = level;
        const ease = 1 - Math.exp(-dt / EASE_S);
        CURTAINS.forEach((c, i) => {
            const n = now[i]!;
            n.hem += (c.hem[lv]! - n.hem) * ease;
            n.bow += (c.bow[lv]! - n.bow) * ease;
            n.bright += (c.bright[lv]! - n.bright) * ease;
            n.tall += (c.tall[lv]! - n.tall) * ease;
            n.rays += (c.rays[lv]! - n.rays) * ease;
            n.fold += (c.fold[lv]! - n.fold) * ease;
            n.span += (c.span[lv]! - n.span) * ease;
        });
        const egg = lv >= 4 ? 1 : 0;
        fringe += (egg - fringe) * ease;
        crown += (CROWN[egg]! - crown) * ease;
        shown = target > shown ? Math.min(target, shown + dt / FADE_S) : Math.max(target, shown - dt / FADE_S);
        tilt += (Math.tan((up() * Math.PI) / 180) - tilt) * (1 - Math.exp(-dt / TILT_S));

        storms = storms.filter((s) => ms < s.start + s.ms);
        let stormy = 0;
        for (let j = 0; j < 2; j++) {
            const s = storms[j];
            const out = stormNow[j]!;
            if (!s) {
                out[2] = 0;
                continue;
            }
            const u = (ms - s.start) / s.ms;
            const from = s.dir > 0 ? -0.15 * w : 1.15 * w;
            out[0] = from + s.dir * 1.3 * w * smooth(u / STORM_RUN);
            out[1] = s.dir;
            out[2] = STORM_GAIN * smooth(u / 0.1) * (1 - smooth((u - 0.5) / 0.5));
            out[3] = STORM_FRONT * w;
            stormy += out[2];
        }
        t += dt;
        rt += dt * (1 + 1.2 * stormy);
        if (swinging) stepSwing(dt);
    }

    function frame(ms: number): void {
        raf = 0;
        if (!on) return;
        const dt = Math.min(0.1, Math.max(0, (ms - last) / 1000));
        last = ms;
        update(dt, ms);
        painter.paint();
        // Gone out, with nothing to come: rest until set().
        if (shown > 0 || target > 0) wake();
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
    const onResize = (): void => {
        fit();
        wake();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('resize', onResize, { passive: true });
    const unwatch = watchStrokes(feel);

    let started = false;
    return {
        set(lv, share) {
            if (lv > 0) level = Math.min(lv, 4);
            target = lv > 0 ? clamp(share, 0, 1) : 0;
            if (!started && lv > 0) {
                // The first level comes up as it is, not grown into.
                CURTAINS.forEach((c, i) => {
                    Object.assign(now[i]!, {
                        hem: c.hem[level]!,
                        bow: c.bow[level]!,
                        bright: c.bright[level]!,
                        tall: c.tall[level]!,
                        rays: c.rays[level]!,
                        fold: c.fold[level]!,
                        span: c.span[level]!,
                    });
                });
                fringe = level >= 4 ? 1 : 0;
                crown = CROWN[level >= 4 ? 1 : 0]!;
                started = true;
            }
            wake();
        },
        substorm(ms) {
            storms.push({ start: performance.now(), ms, dir: Math.random() < 0.5 ? 1 : -1 });
            if (storms.length > 2) storms.shift();
            wake();
        },
        stop() {
            on = false;
            cancelAnimationFrame(raf);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('resize', onResize);
            unwatch();
            painter.stop();
            painter.canvas.remove();
        },
    };
}
