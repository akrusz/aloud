/**
 * The sea at night, on one canvas in the sky layer (embers.ts fitSky starts
 * and stops it), from a horizon a little under the middle of the screen down
 * to its foot, over the night sky and a few stars. The swell is a handful of
 * long waves rolling in, each at the pace its length gives it in deep water,
 * slowed down; the water is a solid, dark sheet, so a crest hides the trough
 * behind it. What shows is the plankton in it: thousands of small lights, in
 * drifting patches, that brighten as a crest lifts them and fade after it has
 * passed. Level 1 is a few lights on a calm sea; each level up is more of them
 * on a higher swell.
 *
 * Any water stirred moves a little and lights up, also where the level leaves
 * it dark: a fast sweep leaves ripples and a trail that spreads and fades. The burst is one big wave, in
 * from the horizon and under the viewer. A phone's tilt keeps the horizon
 * level with the world's. WebGL only: without it the night sky and its stars
 * are all there is.
 */

import type { Stroke } from './ember-stir.js';
import { watchStrokes } from './ember-stir.js';

type Levels = readonly [number, number, number, number, number];

/** What each level (0 to the egg's 4) is: the share of the lights that show,
 *  how high the swell is, and how bright the lights are. */
const SHOWN: Levels = [0, 0.1, 0.3, 0.65, 1];
const SWELL: Levels = [0.45, 0.45, 0.75, 1, 1.3];
const BRIGHT: Levels = [0.85, 0.85, 0.92, 1, 1.05];

/** The lights in the water at REF_AREA; other screens scale it by area,
 *  within AREA_MIN and AREA_MAX. */
const LIGHTS = 60000;
const REF_AREA = 1100 * 760;
const AREA_MIN = 0.45;
const AREA_MAX = 2;

/** The share of the lights with a wide, faint glow round them, which runs
 *  together where they crowd. */
const GLOWS = 0.25;

/** The share of the lights that can glint in the light of what is gazed at, at
 *  any level. */
const GLINTS = 0.45;

/** The horizon, as a share of the screen's height from its top. */
const HORIZON = 0.6;
/** The canvas starts this far down the screen: over the horizon there is only
 *  room for a high crest, or for a phone held askew. */
const TOP = 0.4;
/** The viewer's height over the water, and the focal length as a share of the
 *  screen's height, or of its width where it is narrower. */
const EYE = 2.1;
const FOCAL_H = 0.95;
const FOCAL_W = 1.15;
/** How far out the sea is drawn, and how much nearer than the screen's foot it
 *  starts, so a crest there has its near side. */
const FAR = 150;
const NEAR_SHARE = 0.5;
/** How far past the screen's sides the sea runs, as a share of its width, and
 *  the lights do on a phone, whose tilt brings more of them in. */
const MARGIN = 1.12;
const TILT_MARGIN = 1.35;
/** The sheet's grid, across and out. */
const GRID_X = 88;
const GRID_Z = 190;
/** A frame sooner than this after the last is let go, ms: a 120 Hz screen draws
 *  the sea at 60. */
const FRAME_MS = 10;
/** Texels per CSS px, at most. */
const DPR_MAX = 1.5;

/** The lights are dimmer by FOOT_DIM at the screen's foot, where a session has
 *  its words and controls: from the first share down the screen to the second. */
const FOOT: readonly [number, number] = [0.76, 0.87];
const FOOT_DIM = 0.58;

interface Wave {
    /** Crest to crest, and its height either side of level water. */
    length: number;
    height: number;
    /** The way it runs: degrees off straight at the viewer, + to the right. */
    way: number;
    /** How far its crests are pinched, 0 to 1. */
    pinch: number;
}

const WAVES: readonly Wave[] = [
    { length: 17, height: 0.42, way: -11, pinch: 0.95 },
    { length: 9.8, height: 0.27, way: 21, pinch: 0.95 },
    { length: 6.1, height: 0.15, way: -34, pinch: 0.85 },
    { length: 3.9, height: 0.07, way: 47, pinch: 0.8 },
    { length: 2.3, height: 0.028, way: 4, pinch: 0.6 },
];
/** The waves' clock against the real one: the longest passes in about 11 s,
 *  the length of a slow breath. */
const SLOW = 0.3;
const GRAVITY = 9.8;

/** How many points of a stirred trail are kept, the last few of which fade as
 *  new ones come to take their places, and how long one glows, s. */
const WAKES = 32;
const WAKES_GOING = 8;
const WAKE_S = 4.5;
/** A trail's half-width on screen, and how far apart its points are, px. */
const WAKE_PX = 44;
const WAKE_GAP_PX = 40;
/** How brightly stirred water lights up. */
const WAKE_LIT = 1.34;
/** How stirred water moves, in half-widths of the trail: how far each of its
 *  points pushes the water along with the stroke, how high the ring that
 *  spreads from it stands, and how fast that spreads, a second. */
const WAKE_PUSH = 0.24;
const WAKE_RING = 0.29;
const WAKE_SPREAD = 1.1;

/** The burst's wave: where it starts out, how high and how long it is, and
 *  when in the burst it reaches the viewer. */
const ROLLER_FROM = 95;
const ROLLER_HEIGHT = 1.15;
const ROLLER_LENGTH = 3.4;
const ROLLER_ARRIVES = 0.86;

/** How quickly the sea takes on a new level's look, s. */
const EASE_S = 1.6;
/** How often it looks where the lamp is, ms; the lowest it is taken to hang, as
 *  a share of the focal length, so its path still reaches down the water; and
 *  how quickly its light comes up or goes, s. */
const LAMP_LOOK_MS = 90;
const LAMP_LOW = 0.1;
const LAMP_EASE_S = 0.7;
/** How quickly the horizon follows a phone's tilt, s. */
const TILT_S = 0.5;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const smooth = (v: number): number => {
    const u = clamp(v, 0, 1);
    return u * u * (3 - 2 * u);
};
const g = (n: number): string => n.toFixed(6);

/** A share of the way down the screen, in the canvas's clip space. */
const onCanvas = (down: number): number => 1 - (2 * (down - TOP)) / (1 - TOP);

/** The waves as the shader and the pointer's ray take them. */
const SUMS = WAVES.map((w, i) => {
    const k = (2 * Math.PI) / w.length;
    const a = (w.way * Math.PI) / 180;
    return {
        k,
        dx: Math.sin(a),
        dz: -Math.cos(a),
        a: w.height,
        w: Math.sqrt(GRAVITY * k) * SLOW,
        q: w.pinch,
        ph: i * 2.1 + 0.6,
        /** Short waves go under far off, where the grid is too wide for them. */
        out: 0.055 / w.length,
    };
});

/** sea() is the water at a point on the level sea: where the swell has moved it
 *  to, how it slopes, and how lit its lights are by the crest over or just past
 *  it. shot() puts it on screen: the lens is shifted rather than turned down,
 *  so the horizon is where it is asked to be and uprights stay upright; `bias`
 *  brings a light nearer than the water it is in, by 2.5 times that share of
 *  its distance. `stir` is how lit the water is by a pointer gone through it,
 *  which also moves it: pushed along, and ringed like a pond. `own` is a light's
 *  own number, so they don't all light up at once. shine() is how squarely water of that slope throws the lamp's
 *  light at the eye. */
const SEA = `
uniform float t;uniform float swell;uniform vec4 roller[2];
uniform vec3 eye;uniform vec2 view;uniform float focal;uniform float horizon;uniform vec2 lean;
uniform vec4 lamp;uniform float now;
uniform vec4 wake[${WAKES}];uniform vec2 push[${WAKES}];uniform float wakes;
float h21(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float vn(vec2 p){vec2 i=floor(p);vec2 f=p-i;f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x),f.y);}
vec3 sea(vec2 p,float own,out vec2 slope,out float crest,out float stir){
  float set=swell*(.55+.9*vn(p*vec2(.03,.045)+vec2(t*.012,t*.05)))*(1.-smoothstep(45.,140.,p.y));
  vec3 o=vec3(p.x,0.,p.y);slope=vec2(0.);crest=0.;
  float a,th,s,c;
${SUMS.map(
    (w) => `  a=set*${g(w.a)}*exp(-p.y*${g(w.out)});
  th=dot(p,vec2(${g(w.dx)},${g(w.dz)}))*${g(w.k)}-t*${g(w.w)}+${g(w.ph)};s=sin(th);c=cos(th);
  o.y+=a*c;o.xz-=vec2(${g(w.dx)},${g(w.dz)})*(a*${g(w.q)}*s);
  slope-=vec2(${g(w.dx)},${g(w.dz)})*(a*${g(w.k)}*s);crest+=a*(c*.62-s*.78);`
).join('\n')}
  crest/=.8*swell+.12;
  for(int i=0;i<2;i++){
    vec4 R=roller[i];
    if(R.y<=0.)continue;
    float u=(p.y+.0035*p.x*p.x+1.6*sin(p.x*.11+R.w)-R.x)/R.z;
    float e=exp(-abs(u)*2.);float sech=2.*exp(-abs(u))/(1.+e);
    float y=R.y*sech*sech*(.8+.35*vn(vec2(p.x*.09+R.w,1.)));
    o.y+=y;slope.y-=2.*y*(u>0.?1.-e:e-1.)/(1.+e)/R.z;
    crest+=1.1*R.y*(u<0.?sech*sech:exp(-u*.55));
  }
  stir=0.;
  if(wakes>0.){
    for(int i=0;i<${WAKES};i++){
      vec4 W=wake[i];
      if(W.w<=0.)continue;
      float rx=${g(WAKE_PX)}*W.y/focal;
      vec2 R=vec2(rx,clamp(rx*W.y/eye.y*.55,rx,rx*5.));
      vec2 d=(p-W.xy)/R;
      float r2=dot(d,d);
      if(r2>36.)continue;
      float age=now-W.z;
      float wide=1.+.35*age;
      float late=age-.25*own;
      stir+=W.w*${g(WAKE_LIT)}*exp(-1.6*r2/(wide*wide))*smoothstep(0.,.18,late)*exp(-max(late,0.)*(.7+.9*own));
      float moved=W.w*smoothstep(0.,.3,age)*exp(-1.05*age);
      o.xz+=push[i]*R*(${g(WAKE_PUSH)}*moved*exp(-.7*r2));
      float r=sqrt(r2)+.001;
      float q=.78*(r-${g(WAKE_SPREAD)}*age);
      float y=${g(WAKE_RING)}*rx*moved*exp(-q*q)/(1.+.04*W.y);
      o.y+=y*(1.-2.*q*q);
      slope+=d/R*(y*.78*(4.*q*q-6.)*q/r);
    }
  }
  return o;
}
float shine(vec3 q,vec2 slope,float tight){
  vec3 to=normalize(normalize(eye-q)+normalize(vec3(lamp.xy,1.)));
  return exp((dot(normalize(vec3(-slope.x,1.,-slope.y)),to)-1.)*tight);
}
vec4 shot(vec3 q,float bias){
  float z=max(q.z,.05);
  vec2 s=vec2(q.x,q.y-eye.y)*focal;
  s=vec2(s.x*lean.x-s.y*lean.y,s.x*lean.y+s.y*lean.x);
  return vec4(s.x*2./view.x,s.y*2./view.y+horizon*z,z-.4-bias,z);
}
`;

/** The colour of the lamp's light on the water. */
const LAMP = 'vec3(1.,.6,.3)';

/** The sheet's nearest row hangs straight down, so the big wave going under the
 *  viewer doesn't lift the water's edge off the foot of the screen. */
const SHEET_V = `precision highp float;
attribute vec2 p;
uniform vec3 span;
varying vec3 v;varying vec2 n;varying float lamplit;
${SEA}
void main(){
  float z=span.x*pow(span.y/span.x,p.y);
  vec2 slope;float crest;float stir;
  vec3 q=sea(vec2(p.x*(z*span.z+2.),z),0.,slope,crest,stir);
  if(p.y==0.)q.y-=4.*eye.y;
  v=q;n=slope;lamplit=lamp.z>0.?lamp.z*shine(q,slope,26.):0.;
  gl_Position=shot(q,0.);
}`;

const SHEET_F = `#define LAMP ${LAMP}
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 v;varying vec2 n;varying float lamplit;
uniform vec3 eye;
void main(){
  vec3 to=normalize(vec3(-v.x,eye.y-v.y,-v.z));
  vec3 up=normalize(vec3(-n.x,1.,-n.y));
  float f=pow(1.-clamp(dot(to,up),0.,1.),3.);
  vec3 deep=vec3(.026,.047,.098);
  vec3 sky=vec3(.085,.13,.25);
  vec3 col=mix(deep,sky,f*.75);
  float mid=v.x/v.z;
  col*=1.+.5*f*exp(-mid*mid*9.);
  float mist=smoothstep(14.,120.,v.z);
  col=mix(col,vec3(.083,.122,.235),mist*.85);
  col+=LAMP*lamplit*.2;
  gl_FragColor=vec4(col,1.);
}`;

const LIGHT_V = `#define LAMP ${LAMP}
precision highp float;
attribute vec4 p;
uniform vec3 span;uniform float shown;uniform float bright;uniform float px;uniform float glow;
varying vec4 c;varying float soft;
${SEA}
void main(){
  float z=span.x*pow(span.y/span.x,p.y);
  vec2 at=vec2(p.x*(z*span.z+1.),z);
  vec2 slope;float crest;float stir;
  vec3 q=sea(at,p.w,slope,crest,stir);
  float patch1=vn(at*vec2(.3,.2)+vec2(t*.03,-t*.045));
  float patch2=vn(at*vec2(.85,.6)+vec2(-t*.04,t*.02)+9.);
  float lit=smoothstep(.27,.72,patch1*.66+patch2*.34);
  float rank=p.z;
  float on=smoothstep(rank-.02,rank+.02,shown*1.04-.02);
  float tw=.72+.28*sin(now*(.35+rank*1.1)+p.w*40.);
  float e=on*bright*tw*(.1+.55*lit*lit+smoothstep(.0,1.,crest)*(.34+1.9*lit));
  e+=stir;
  float depth=clamp(log(z/span.x)/log(span.y/span.x),0.,1.);
  e*=1.-smoothstep(.7,1.,depth)*.75;
  float gl=0.;
  if(lamp.z>0.&&rank<${g(GLINTS)}){
    vec2 rough=.2*vec2(sin(now*(.5+p.w)+p.w*50.),sin(now*(.4+rank)+rank*90.));
    gl=lamp.z*shine(q,slope+rough,150.)*(.5+.9*p.w);
    e+=gl*1.2;
  }
  q.y+=.012;
  vec4 seen=shot(q,mix(.016,.028,glow));
  e*=1.-${g(FOOT_DIM)}*smoothstep(${g(onCanvas(FOOT[0]))},${g(onCanvas(FOOT[1]))},seen.y/seen.w);
  if(e<mix(.012,.22,glow)){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=1.;c=vec4(0.);soft=0.;return;}
  float big=pow(p.w,7.);
  float size=px*(.017+.03*big+.007*min(e,1.5))*focal/max(q.z,.4);
  size=min(size,px*15.);
  float s=max(size,1.5);
  e*=min(1.,size*size/(s*s)*1.6);
  gl_Position=seen;
  soft=smoothstep(2.5*px,9.*px,size);
  gl_PointSize=mix(s*1.9,min(s*9.,px*64.),glow);
  vec3 near=vec3(.2,.74,.93);vec3 mid=vec3(.29,.52,1.);vec3 far=vec3(.52,.42,.98);
  vec3 tint=mix(near,mid,smoothstep(.12,.5,depth));
  tint=mix(tint,far,smoothstep(.5,.85,depth));
  tint=mix(tint*vec3(.62,.78,1.06),tint,smoothstep(.1,.7,e));
  tint=mix(tint,vec3(.72,.94,1.),clamp(e-.8,0.,1.)*.45*(1.-glow));
  tint=mix(tint,mix(LAMP,vec3(1.,.86,.62),clamp(gl-.5,0.,1.)),clamp(gl*2.2/(e+.2),0.,1.));
  c=vec4(tint*mix(min(e,1.25),min(e,1.6)*.075,glow),glow);
}`;

const LIGHT_F = `precision mediump float;
varying vec4 c;varying float soft;
void main(){
  vec2 d=gl_PointCoord*2.-1.;
  float r=dot(d,d);
  float core=1.-smoothstep(.12,mix(.36,.62,soft),r);
  float halo=max(0.,1.-r);
  float a=core*mix(1.,.55,soft)+halo*halo*.28;
  gl_FragColor=vec4(c.rgb*mix(a,halo*halo,c.a),0.);
}`;

export interface Waves {
    /** The level, and the share of it the timer leaves: the sea goes dark and
     *  still with it. 0 fades it out (.ember-waves in app-base.css). */
    set(level: number, share: number): void;
    /** The burst: one big wave, in from the horizon over `ms`. */
    roller(ms: number): void;
    stop(): void;
}

/** What is gazed at, as a light over the water: its middle on screen, px, and
 *  how bright it is, 0 to 1. */
export interface Lamp {
    x: number;
    y: number;
    bright: number;
}

const NONE: Waves = { set() {}, roller() {}, stop() {} };

/** Start the sea in `host` (a full-screen layer). `up` is the screen's lean
 *  from the world's up, degrees; `gazed` is the light over the water, if there
 *  is one. */
export function startWaves(host: HTMLElement, up: () => number, gazed: () => Lamp | null): Waves {
    const canvas = document.createElement('canvas');
    canvas.className = 'ember-waves';
    const ctx = canvas.getContext('webgl', { premultipliedAlpha: true, antialias: false, depth: true });
    if (!ctx) return NONE;
    const gl = ctx;

    function program(vert: string, frag: string): WebGLProgram | null {
        const prog = gl.createProgram()!;
        for (const [type, src] of [
            [gl.VERTEX_SHADER, vert],
            [gl.FRAGMENT_SHADER, frag],
        ] as const) {
            const o = gl.createShader(type)!;
            gl.shaderSource(o, src);
            gl.compileShader(o);
            if (import.meta.env.DEV && !gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o));
            gl.attachShader(prog, o);
        }
        gl.linkProgram(prog);
        return gl.getProgramParameter(prog, gl.LINK_STATUS) ? prog : null;
    }
    const sheet = program(SHEET_V, SHEET_F);
    const light = program(LIGHT_V, LIGHT_F);
    if (!sheet || !light) {
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return NONE;
    }
    host.appendChild(canvas);

    const uniforms = (prog: WebGLProgram) => (name: string) => gl.getUniformLocation(prog, name);
    const both = [sheet, light].map((prog) => {
        const at = uniforms(prog);
        return {
            prog,
            p: gl.getAttribLocation(prog, 'p'),
            t: at('t'),
            swell: at('swell'),
            roller: at('roller'),
            eye: at('eye'),
            view: at('view'),
            focal: at('focal'),
            horizon: at('horizon'),
            lean: at('lean'),
            lamp: at('lamp'),
            now: at('now'),
            wake: at('wake'),
            push: at('push'),
            wakes: at('wakes'),
            span: at('span'),
        };
    });
    const [onSheet, onLight] = both as [(typeof both)[0], (typeof both)[0]];
    const at = uniforms(light);
    const u = {
        shown: at('shown'),
        bright: at('bright'),
        px: at('px'),
        glow: at('glow'),
    };

    // The sheet: even steps out in the logarithm of the distance, so its rows
    // are about as far apart on screen everywhere.
    const grid = new Float32Array((GRID_X + 1) * (GRID_Z + 1) * 2);
    for (let j = 0, o = 0; j <= GRID_Z; j++) {
        for (let i = 0; i <= GRID_X; i++) {
            grid[o++] = (i / GRID_X) * 2 - 1;
            grid[o++] = j / GRID_Z;
        }
    }
    const faces = new Uint16Array(GRID_X * GRID_Z * 6);
    for (let j = 0, o = 0; j < GRID_Z; j++) {
        for (let i = 0; i < GRID_X; i++) {
            const a = j * (GRID_X + 1) + i;
            const b = a + GRID_X + 1;
            faces.set([a, a + 1, b, a + 1, b + 1, b], o);
            o += 6;
        }
    }
    const gridBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
    gl.bufferData(gl.ARRAY_BUFFER, grid, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW);

    // The lights, in the order they come on by level: x, how far out, that
    // order (0 to 1) and a number of its own.
    const most = Math.round(LIGHTS * AREA_MAX);
    const seeds = new Float32Array(most * 4);
    for (let i = 0; i < most; i++) {
        seeds[i * 4] = Math.random() * 2 - 1;
        seeds[i * 4 + 1] = Math.random() ** 0.85;
        seeds[i * 4 + 3] = Math.random();
    }
    const seedBuf = gl.createBuffer();
    const tilts = window.matchMedia('(pointer: coarse)').matches;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let focal = 1;
    let near = 1;
    let across = 1;
    let lights = 0;

    let level = 0;
    let share = 1;
    let started = false;
    let t = Math.random() * 400;
    let now = 0;
    let shown = 0;
    let swell = SWELL[1];
    let bright = BRIGHT[1];
    let lean = 0;
    let bob = 0;
    let lamp: Lamp | null = null;
    let lampSeen = 0;
    let lampX = 0;
    let lampY = 0.3;
    let lampLit = 0;
    let last = 0;
    let raf = 0;
    let on = true;
    let rollers: { start: number; ms: number; seed: number }[] = [];
    const rollerNow = new Float32Array(8);
    const wakes: { x: number; z: number; at: number; strength: number; way: readonly [number, number] }[] = [];
    const wakeNow = new Float32Array(WAKES * 4);
    const pushNow = new Float32Array(WAKES * 2);
    let wokenAt: readonly [number, number] = [-1e4, 0];
    let wokenUntil = -1;

    function fit(): void {
        w = window.innerWidth;
        h = window.innerHeight;
        dpr = Math.min(DPR_MAX, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * (1 - TOP) * dpr);
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h * (1 - TOP)}px`;
        canvas.style.top = `${h * TOP}px`;
        gl.viewport(0, 0, canvas.width, canvas.height);
        focal = Math.min(FOCAL_H * h, FOCAL_W * w);
        near = ((focal * EYE) / (h * (1 - HORIZON))) * NEAR_SHARE;
        across = (w / 2 / focal) * (tilts ? TILT_MARGIN : MARGIN);
        const n = Math.round(LIGHTS * clamp((w * h) / REF_AREA, AREA_MIN, AREA_MAX));
        if (n !== lights) {
            lights = n;
            for (let i = 0; i < n; i++) seeds[i * 4 + 2] = (i + 0.5) / n;
            gl.bindBuffer(gl.ARRAY_BUFFER, seedBuf);
            gl.bufferData(gl.ARRAY_BUFFER, seeds.subarray(0, n * 4), gl.STATIC_DRAW);
        }
    }
    fit();

    /** How high the swell is at a point on the level sea: the shader's sum,
     *  without its sets and its pinch. */
    function heightAt(x: number, z: number): number {
        let y = 0;
        for (const s of SUMS) {
            y += s.a * Math.exp(-z * s.out) * Math.cos((x * s.dx + z * s.dz) * s.k - t * s.w + s.ph);
        }
        return y * swell;
    }

    /** The water seen at (x, y) on screen, as [x, z] on the level sea; null
     *  for the sky. */
    function waterAt(x: number, y: number): [number, number] | null {
        const sx = x - w / 2;
        const sy = y - h * HORIZON;
        const c = Math.cos(lean);
        const s = Math.sin(lean);
        const rx = (sx * c - sy * s) / focal;
        const down = (sx * s + sy * c) / focal;
        let z = near;
        let over = EYE + bob - down * z - heightAt(rx * z, z);
        if (over < 0) return [rx * z, z];
        while (z < FAR * 0.6) {
            const step = z * 0.05;
            const next = EYE + bob - down * (z + step) - heightAt(rx * (z + step), z + step);
            if (next < 0) {
                z += (step * over) / (over - next);
                return [rx * z, z];
            }
            over = next;
            z += step;
        }
        return null;
    }

    function feel(s: Stroke, strength: number): void {
        if (!on || shown < 0.01 || Math.hypot(s.bx - wokenAt[0], s.by - wokenAt[1]) < WAKE_GAP_PX) return;
        const p = waterAt(s.bx, s.by);
        if (!p) return;
        wokenAt = [s.bx, s.by];
        wokenUntil = now + WAKE_S;
        // The stroke's way over the water: right, and out from the viewer.
        const c = Math.cos(lean);
        const d = Math.sin(lean);
        const v = Math.hypot(s.vx, s.vy) || 1;
        const way = [(s.vx * c - s.vy * d) / v, -(s.vx * d + s.vy * c) / v] as const;
        wakes.unshift({ x: p[0], z: p[1], at: now, strength: 0.35 + 0.65 * Math.sqrt(strength), way });
        wakes.length = Math.min(wakes.length, WAKES);
        wake();
    }

    function update(dt: number, ms: number): void {
        t += dt;
        now += dt;
        const ease = 1 - Math.exp(-dt / EASE_S);
        shown += (SHOWN[level]! * share - shown) * ease;
        swell += (SWELL[level]! * Math.sqrt(share) - swell) * ease;
        bright += (BRIGHT[level]! - bright) * ease;
        // The world's up is clockwise of the screen's by up(), and the horizon
        // is turned as far; the shader turns it the other way.
        lean += ((-up() * Math.PI) / 180 - lean) * (1 - Math.exp(-dt / TILT_S));
        if (ms - lampSeen > LAMP_LOOK_MS) {
            lampSeen = ms;
            lamp = gazed();
        }
        if (lamp) {
            const x = (lamp.x - w / 2) / focal;
            const y = Math.max(LAMP_LOW, (h * HORIZON - lamp.y) / focal);
            // One just brought out lights the water from where it is.
            const go = lampLit < 0.02 ? 1 : 1 - Math.exp(-dt / 0.12);
            lampX += (x - lampX) * go;
            lampY += (y - lampY) * go;
        }
        lampLit += ((lamp?.bright ?? 0) - lampLit) * (1 - Math.exp(-dt / LAMP_EASE_S));
        if (!lamp && lampLit < 0.004) lampLit = 0;
        // The viewer rides the swell a little, so near water never comes up
        // over the eye.
        let ride = 0.35 * heightAt(0, near * 2.4);
        rollers = rollers.filter((r) => ms < r.start + r.ms);
        for (let i = 0; i < 2; i++) {
            const r = rollers[i];
            if (!r) {
                rollerNow[i * 4 + 1] = 0;
                continue;
            }
            const f = (ms - r.start) / r.ms;
            // Even in the logarithm of the distance far off, and then at a
            // walk: it grows on the eye rather than leaping the last stretch.
            const z = (ROLLER_FROM + 8) * (1 - f / ROLLER_ARRIVES) ** 2 * (f < ROLLER_ARRIVES ? 1 : -1) * 0.9 + near * 1.2;
            const high = ROLLER_HEIGHT * smooth(f / 0.22) * (1 - smooth((f - ROLLER_ARRIVES) / (1 - ROLLER_ARRIVES)));
            rollerNow.set([z, high, ROLLER_LENGTH, r.seed], i * 4);
            ride += high * 0.55 * Math.exp(-(((z - near * 1.6) / 4) ** 2));
        }
        bob += (ride - bob) * (1 - Math.exp(-dt / 0.35));
    }

    function paint(): void {
        gl.clearColor(0, 0, 0, 0);
        gl.depthMask(true);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        const woken = now < wokenUntil;
        if (woken) {
            wakes.forEach((k, i) => {
                const strength = k.strength * Math.min(1, (WAKES - i) / WAKES_GOING);
                wakeNow.set([k.x, k.z, k.at, strength], i * 4);
                pushNow.set(k.way, i * 2);
            });
        }
        for (const o of both) {
            gl.useProgram(o.prog);
            gl.uniform1f(o.now, now);
            gl.uniform1f(o.wakes, woken ? 1 : 0);
            if (woken) {
                gl.uniform4fv(o.wake, wakeNow);
                gl.uniform2fv(o.push, pushNow);
            }
            gl.uniform1f(o.t, t);
            gl.uniform1f(o.swell, swell);
            gl.uniform4fv(o.roller, rollerNow);
            gl.uniform3f(o.eye, 0, EYE + bob, 0);
            gl.uniform2f(o.view, w, h * (1 - TOP));
            gl.uniform1f(o.focal, focal);
            gl.uniform1f(o.horizon, onCanvas(HORIZON));
            gl.uniform2f(o.lean, Math.cos(lean), Math.sin(lean));
            gl.uniform4f(o.lamp, lampX, lampY, lampLit, 0);
            // The sheet reaches the corners however far the phone is turned.
            const turned = (Math.cos(lean) * w) / 2 + Math.abs(Math.sin(lean)) * h * (1 - HORIZON);
            gl.uniform3f(o.span, near, FAR, o === onSheet ? (turned / focal) * MARGIN : across);
        }
        gl.useProgram(onSheet.prog);
        gl.disable(gl.BLEND);
        gl.bindBuffer(gl.ARRAY_BUFFER, gridBuf);
        gl.enableVertexAttribArray(onSheet.p);
        gl.vertexAttribPointer(onSheet.p, 2, gl.FLOAT, false, 0, 0);
        gl.drawElements(gl.TRIANGLES, faces.length, gl.UNSIGNED_SHORT, 0);

        gl.useProgram(onLight.prog);
        gl.enable(gl.BLEND);
        // Screen, so a crowd of lights nears white without clipping to it.
        gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE);
        gl.depthMask(false);
        gl.bindBuffer(gl.ARRAY_BUFFER, seedBuf);
        gl.enableVertexAttribArray(onLight.p);
        gl.vertexAttribPointer(onLight.p, 4, gl.FLOAT, false, 0, 0);
        gl.uniform1f(u.shown, shown);
        gl.uniform1f(u.bright, bright);
        gl.uniform1f(u.px, dpr);
        // The ones the level leaves dark are at the end: only a stirred sea
        // needs them.
        const lit = woken ? lights : Math.min(lights, Math.ceil(lights * Math.max(shown + 0.03, lampLit ? GLINTS : 0)));
        gl.uniform1f(u.glow, 1);
        gl.drawArrays(gl.POINTS, 0, Math.ceil(lit * GLOWS));
        gl.uniform1f(u.glow, 0);
        gl.drawArrays(gl.POINTS, 0, lit);
    }

    function frame(ms: number): void {
        raf = 0;
        if (!on) return;
        if (ms - last < FRAME_MS) {
            wake();
            return;
        }
        const dt = Math.min(0.1, Math.max(0, (ms - last) / 1000));
        last = ms;
        update(dt, ms);
        paint();
        if (level > 0) wake();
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

    return {
        set(lv, s) {
            canvas.classList.toggle('shown', lv > 0);
            if (lv > 0) {
                level = Math.min(lv, 4);
                share = clamp(s, 0, 1);
                if (!started) {
                    started = true;
                    shown = SHOWN[level]! * share;
                    swell = SWELL[level]!;
                    bright = BRIGHT[level]!;
                }
            }
            wake();
        },
        roller(ms) {
            rollers.push({ start: performance.now(), ms, seed: Math.random() * 20 });
            if (rollers.length > 2) rollers.shift();
            wake();
        },
        stop() {
            on = false;
            cancelAnimationFrame(raf);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('resize', onResize);
            unwatch();
            gl.getExtension('WEBGL_lose_context')?.loseContext();
            canvas.remove();
        },
    };
}
