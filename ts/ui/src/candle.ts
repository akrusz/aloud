/**
 * A candle to gaze at in the orb's place: a taper in a brass chamberstick, lit
 * only by its flame. The stick is drawn twice, as a dark shape near the colour
 * of the night (--candle-dark) and in its lit colours under a mask that fades
 * with distance from the flame, never to nothing (.candle-lit). The flame
 * (candle-flame.ts) wavers, bends in a draft now and then and in the wake of a
 * pointer swept past it, and on a phone leans softly toward the world's up.
 * With a session timer it burns down as the time goes and goes out at the end.
 */

import type { Flame } from './candle-flame.js';
import { ROOT_Y, createFlame } from './candle-flame.js';
import { watchStrokes, watchUp } from './ember-stir.js';

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** How near (px) a pointer has to pass the flame to move it, the share of its
 *  speed the air takes on, and how soon it does, 1/s right at the flame. */
const DRAFT_REACH = 260;
const DRAFT_SHARE = 0.22;
const DRAFT_GRIP = 16;
/** The room's own draft now and then, and a breath from a tap: their air,
 *  px/s, and how long they blow, s. */
const GUST_AIR = 110;
const PUFF_AIR = 260;
const GUST_S = 0.35;
/** Shortest time between drawings, ms: every other frame of a 60 Hz screen in
 *  calm air, where nothing moves fast enough to show it, and never more than 60
 *  a second. A frame costs about the same whatever is drawn in it, so this is
 *  what the candle takes from the battery. */
const CALM_MS = 30;
const STIRRED_MS = 14;
/** The flame's swing on a tilted phone that is no longer calm, degrees/s. */
const CALM_TILT = 3;
/** How soon the light in the room follows the flame, s: a flicker of the whole
 *  glow is what distracts. */
const GLOW_SMOOTH_S = 0.14;

/** How much of a phone's tilt the flame leans by: all of it looked jumpy in
 *  the hand. */
const TILT_SHARE = 0.75;
/** How long a tilt takes to reach the flame, s. The reading has the hand's
 *  jolts in it as well as gravity, and this evens them out. */
const TILT_SMOOTH_S = 0.22;
/** The flame's swing after it: the pull back, 1/s², and the drag, 1/s. */
const TILT_PULL = 20;
const TILT_DRAG = 6.8;

/** How the candle stands by a session's timer: the share of it left (1 to 0,
 *  a stub) and whether it is lit. */
export interface CandleBurn {
    left: number;
    lit: boolean;
}

/** How far the flame comes down from a whole candle to its stub, px. */
const BURN_PX = 76;
/** How often the timer is read, ms; how soon the height follows a changed
 *  timer, s; and how long the flame takes to go out or catch, s. */
const BURN_POLL_MS = 500;
const BURN_EASE_S = 1.2;
const LIGHT_EASE_S = 0.6;

/** What comes down as it burns, cut off where it goes into the socket. */
const burning = (inner: string): string =>
    `<g clip-path="url(#candle-socket)"><g class="candle-burning">${inner}</g></g>`;

/** The chamberstick: a ring to carry it by, a dish, a socket, the taper. As a
 *  dark shape (`dark`), or in its lit colours. */
function stickShapes(dark: boolean): string {
    const ring = `<ellipse class="candle-hl" cx="89" cy="143" rx="11" ry="12.5" stroke-width="4.4" ${dark ? '' : 'fill="none" stroke="url(#candle-hdl)"'}/>`;
    const thumb = `<path d="M76 136.5c3-3.2 8.6-4 12-2.2" ${dark ? 'class="candle-hl" stroke-width="3"' : 'fill="none" stroke="url(#candle-hdl)" stroke-width="3" stroke-linecap="round"'}/>`;
    const band = `<path d="M-80 150L-80 155.5A80 17 0 0 0 80 155.5L80 150A80 17 0 0 1 -80 150Z" ${dark ? '' : 'fill="url(#candle-band)"'}/>`;
    const top = `<ellipse cx="0" cy="150" rx="80" ry="17" ${dark ? '' : 'fill="url(#candle-dish)"'}/>`;
    const sock = `<path d="M-12.5 126L-12.5 137Q-12.5 144.5 -21 147L21 147Q12.5 144.5 12.5 137L12.5 126Z" ${dark ? '' : 'fill="url(#candle-brass)"'}/>`;
    const lip = `<ellipse cx="0" cy="125" rx="23" ry="5" ${dark ? '' : 'fill="url(#candle-brass)"'}/>`;
    const taper = 'M-14 27L-15.4 126A15.4 3.3 0 0 0 15.4 126L14 27Z';
    const wax = `<path d="${taper}" ${dark ? '' : 'fill="url(#candle-wax)"'}/>`;
    if (dark) return ring + thumb + band + top + sock + lip + burning(wax);
    const waxShapes =
        wax +
        `<path d="${taper}" fill="url(#candle-waxv)"/>` +
        `<path d="${taper}" fill="url(#candle-waxd)"/>` +
        `<path d="${taper}" fill="url(#candle-waxs)"/>` +
        // Two runs of wax, each ending in a bead with a glint.
        `<path d="M-13.9 27.5C-15.2 33 -15.4 47 -15.6 57C-15.8 62.6 -10.6 62.8 -10.9 57C-11.1 49 -9.6 39 -7.6 29.5Z" fill="url(#candle-run)"/>` +
        `<path d="M7.4 29.6C9.4 33 9.7 37 9.6 41C9.5 45 13.4 45 13.5 41C13.6 36 14 32 13.9 27.6Z" fill="url(#candle-run)"/>` +
        `<path d="M-13.9 55C-13.9 57.5 -13.2 58.8 -12.4 59.2" fill="none" stroke="#fff6dc" stroke-opacity=".7" stroke-width=".9" stroke-linecap="round"/>` +
        // The melted well: a soft rim, higher at the back, round a clear pool.
        `<path d="M-14 27C-14 24 -7 22.9 0 23.1C7 22.9 14 24 14 27C14 29.4 7 30.6 0 30.4C-7 30.6 -14 29.4 -14 27Z" fill="#ffe7b4"/>` +
        `<ellipse cx="0" cy="27" rx="11.2" ry="2.5" fill="url(#candle-pool)"/>` +
        `<path d="M-9.6 25.8A11.2 2.5 0 0 1 9.6 25.8" fill="none" stroke="#b9772c" stroke-opacity=".55" stroke-width=".7"/>`;
    return (
        ring +
        thumb +
        band +
        top +
        `<ellipse cx="0" cy="151.6" rx="68.5" ry="13.4" fill="url(#candle-bowl)"/>` +
        `<path d="M-80 150A80 17 0 0 1 80 150" fill="none" stroke="url(#candle-rim)" stroke-width="1.6"/>` +
        `<path d="M-68.5 151.6A68.5 13.4 0 0 0 68.5 151.6" fill="none" stroke="#e0b060" stroke-opacity=".45" stroke-width="1"/>` +
        `<ellipse cx="0" cy="160.5" rx="17" ry="2.6" fill="url(#candle-refl)"/>` +
        `<ellipse cx="0" cy="147.5" rx="23" ry="4.4" fill="#120a02" fill-opacity=".55"/>` +
        sock +
        lip +
        `<ellipse cx="0" cy="125" rx="16.6" ry="3.4" fill="#1d1206"/>` +
        `<path d="M-21 123.4A23 5 0 0 1 21 123.4" fill="none" stroke="#ffe4a6" stroke-opacity=".8" stroke-width="1.1"/>` +
        burning(waxShapes) +
        `<path d="M-23 125A23 5 0 0 0 23 125L16.6 125A16.6 3.4 0 0 1 -16.6 125Z" fill="url(#candle-brass)"/>`
    );
}

const CANDLE_HTML = `<div class="candle">
  <div class="candle-glow"></div>
  <div class="candle-table"></div>
  <svg class="candle-stick candle-dark" viewBox="-120 0 240 200" aria-hidden="true"><g>${stickShapes(true)}</g></svg>
  <div class="candle-lit"><svg class="candle-stick" viewBox="-120 0 240 200" aria-hidden="true">
    <defs>
      <clipPath id="candle-socket"><path d="M-40-20H40V126A40 4 0 0 1-40 126Z"/></clipPath>
      <linearGradient id="candle-wax"><stop offset="0" stop-color="#6a3f18"/><stop offset=".17" stop-color="#c08a4a"/><stop offset=".38" stop-color="#efc986"/><stop offset=".5" stop-color="#f7d898"/><stop offset=".68" stop-color="#dfb26c"/><stop offset=".86" stop-color="#a06c32"/><stop offset="1" stop-color="#54300f"/></linearGradient>
      <linearGradient id="candle-waxv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe0a4" stop-opacity=".85"/><stop offset=".22" stop-color="#ffcf8a" stop-opacity=".35"/><stop offset=".5" stop-color="#ffc070" stop-opacity="0"/></linearGradient>
      <linearGradient id="candle-waxd" x1="0" y1="0" x2="0" y2="1"><stop offset=".18" stop-color="#3a1a06" stop-opacity="0"/><stop offset=".55" stop-color="#3a1a06" stop-opacity=".45"/><stop offset="1" stop-color="#1a0b03" stop-opacity=".78"/></linearGradient>
      <radialGradient id="candle-waxs" cx="0" cy="26" r="46" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffb04e" stop-opacity=".8"/><stop offset=".4" stop-color="#ff9238" stop-opacity=".42"/><stop offset="1" stop-color="#f07a24" stop-opacity="0"/></radialGradient>
      <linearGradient id="candle-run" x1="0" y1="27" x2="0" y2="62" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffe7b4"/><stop offset=".5" stop-color="#f6cf90"/><stop offset="1" stop-color="#d9a864"/></linearGradient>
      <radialGradient id="candle-pool" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#fffbe8"/><stop offset=".45" stop-color="#ffe19a"/><stop offset="1" stop-color="#eda84e"/></radialGradient>
      <linearGradient id="candle-brass"><stop offset="0" stop-color="#241605"/><stop offset=".15" stop-color="#6b4a1c"/><stop offset=".33" stop-color="#c99a46"/><stop offset=".43" stop-color="#ffe6a6"/><stop offset=".53" stop-color="#d7a64f"/><stop offset=".74" stop-color="#8a6224"/><stop offset=".9" stop-color="#3a250c"/><stop offset="1" stop-color="#1a1004"/></linearGradient>
      <radialGradient id="candle-dish" cx="0" cy="150" r="80" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 150) scale(1 .21) translate(0 -150)"><stop offset="0" stop-color="#f0c46c"/><stop offset=".4" stop-color="#c3913a"/><stop offset=".75" stop-color="#7c5620"/><stop offset="1" stop-color="#3a250c"/></radialGradient>
      <radialGradient id="candle-bowl" cx="0" cy="149" r="68.5" gradientUnits="userSpaceOnUse" gradientTransform="translate(0 149) scale(1 .2) translate(0 -149)"><stop offset="0" stop-color="#e2b55e"/><stop offset=".45" stop-color="#a8792e"/><stop offset=".85" stop-color="#5e3f15"/><stop offset="1" stop-color="#3e290c"/></radialGradient>
      <linearGradient id="candle-rim"><stop offset="0" stop-color="#ffd98a" stop-opacity="0"/><stop offset=".5" stop-color="#ffe2a0"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></linearGradient>
      <linearGradient id="candle-band" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a87b32"/><stop offset=".6" stop-color="#5a3c14"/><stop offset="1" stop-color="#2a1a06"/></linearGradient>
      <linearGradient id="candle-hdl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e4b866"/><stop offset=".55" stop-color="#7a5520"/><stop offset="1" stop-color="#2a1a06"/></linearGradient>
      <radialGradient id="candle-refl" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff2c4"/><stop offset=".5" stop-color="#ffd27a" stop-opacity=".6"/><stop offset="1" stop-color="#ffb24a" stop-opacity="0"/></radialGradient>
    </defs>
    <g>${stickShapes(false)}</g>
  </svg></div>
  <div class="candle-smoke"></div>
  <div class="candle-flame"><svg class="candle-halo" viewBox="-30 -74 60 96" aria-hidden="true">
    <defs>
      <radialGradient id="candle-fo" cx="0" cy="-16" r="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffc35a" stop-opacity=".75"/><stop offset=".55" stop-color="#ff9a30" stop-opacity=".28"/><stop offset="1" stop-color="#ff7a20" stop-opacity="0"/></radialGradient>
      <filter id="candle-blur" x="-60%" y="-40%" width="220%" height="180%"><feGaussianBlur stdDeviation="3.5"/></filter>
    </defs>
    <path d="M0-70C5-54 14-32 14-12C14 6 8 20 0 20C-8 20-14 6-14-12C-14-32-5-54 0-70Z" fill="url(#candle-fo)" filter="url(#candle-blur)"/>
  </svg><canvas></canvas></div>
  <svg class="candle-wick" viewBox="0 0 8 20" aria-hidden="true"><path d="M3 20Q3 13 3.6 9Q4.2 5.5 6 3.6" stroke="#22150d" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="6" cy="3.6" r="1.2" fill="#ff8a30"/></svg>
</div>`;

/** The canvas the flame is drawn on, px: room for it to lean, its root at
 *  (PAD_X, ROOT_AT). */
const PAD_X = 64;
const ROOT_AT = 96;
const PAD_Y = 104;

/** How wide each layer of the flame is, and its opacity. */
const SOFT_EDGE = [[1.17, 0.1], [1.12, 0.15], [1.07, 0.22], [1.02, 0.35], [0.96, 1]] as const;

/** Draws the flame's body: a canvas costs far less a frame than an svg with a
 *  blur in it. The halo round it is a picture that is only leaned. */
function flamePainter(canvas: HTMLCanvasElement): (body: Flame) => void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = PAD_X * 2 * dpr;
    canvas.height = PAD_Y * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return () => {};
    // Made for still air, in a space squeezed to the flame's width.
    const fill = ctx.createRadialGradient(0, 6, 0, 0, 0, 54);
    fill.addColorStop(0, '#fffdf2');
    fill.addColorStop(0.3, '#fff6cc');
    fill.addColorStop(0.52, '#ffe184');
    fill.addColorStop(0.72, '#ffbd4a');
    fill.addColorStop(0.88, 'rgba(255, 150, 48, 0.85)');
    fill.addColorStop(1, 'rgba(255, 122, 28, 0.25)');
    const dark = ctx.createRadialGradient(0, 12, 0, 0, 12, 11);
    dark.addColorStop(0, 'rgba(28, 20, 48, 0.78)');
    dark.addColorStop(0.55, 'rgba(42, 42, 106, 0.45)');
    dark.addColorStop(1, 'rgba(48, 64, 160, 0)');
    ctx.lineCap = 'round';

    return (body) => {
        const home = (): void => ctx.setTransform(dpr, 0, 0, dpr, PAD_X * dpr, (ROOT_AT - ROOT_Y) * dpr);
        home();
        ctx.clearRect(-PAD_X, ROOT_Y - ROOT_AT, PAD_X * 2, PAD_Y);
        const { slant, tall } = body.lean();
        // Again and again, wider and fainter first: a soft edge.
        for (const [grow, alpha] of SOFT_EDGE) {
            home();
            ctx.beginPath();
            body.trace(ctx, grow);
            ctx.transform(1, 0, slant, tall, -slant * ROOT_Y, ROOT_Y * (1 - tall));
            ctx.transform(0.32, 0, 0, 1, 0, -14);
            ctx.globalAlpha = alpha;
            ctx.fillStyle = fill;
            ctx.fill();
        }
        // The dark round the wick, and the blue under it.
        home();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.ellipse(0, 10, 7.5, 10, 0, 0, Math.PI * 2);
        ctx.fillStyle = dark;
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(-7.5, 9);
        ctx.bezierCurveTo(-6, 16.5, 6, 16.5, 7.5, 9);
        for (const [width, alpha] of [[3, 0.25], [1.6, 0.6]] as const) {
            ctx.lineWidth = width;
            ctx.strokeStyle = `rgba(95, 134, 255, ${alpha})`;
            ctx.stroke();
        }
    };
}

export interface Candle {
    /** A breath on the flame, as from a tap. */
    puff(): void;
    stop(): void;
}

/** Light a candle in `host`, its flame over the host's middle. */
export function mountCandle(host: HTMLElement, burnNow: () => CandleBurn = () => ({ left: 1, lit: true })): Candle {
    host.insertAdjacentHTML('beforeend', CANDLE_HTML);
    const root = host.lastElementChild as HTMLElement;
    const flame = root.querySelector<HTMLElement>('.candle-flame')!;
    const glow = root.querySelector<HTMLElement>('.candle-glow')!;
    const lit = root.querySelector<HTMLElement>('.candle-lit')!;
    const table = root.querySelector<HTMLElement>('.candle-table')!;
    const smoke = root.querySelector<HTMLElement>('.candle-smoke')!;
    const taper = root.querySelectorAll<SVGElement>('.candle-burning');
    const halo = root.querySelector<SVGElement>('.candle-halo')!;
    const paint = flamePainter(flame.querySelector('canvas')!);
    const body = createFlame();
    let burn = burnNow();
    let burnRead = performance.now();
    let down = (1 - burn.left) * BURN_PX;
    let downDrawn = NaN;
    /** How lit it is, 1 to 0. */
    let fire = burn.lit ? 1 : 0;
    const up = watchUp();
    let bright = 1;
    let sway = 0;
    let tilt = 0;
    let tiltV = 0;
    let lean = 0;
    let gust: { until: number; air: number } | null = null;
    let nextGust = performance.now() + rr(6000, 14000);
    let last = performance.now();
    let raf = 0;

    // A pointer swept past the flame takes the air along with it.
    const stopStrokes = watchStrokes((s, strength) => {
        const r = flame.getBoundingClientRect();
        const fx = r.left + r.width / 2;
        const fy = r.top + r.height * 0.55;
        const dx = s.bx - s.ax;
        const dy = s.by - s.ay;
        const len2 = dx * dx + dy * dy;
        const along = len2 > 0 ? clamp(((fx - s.ax) * dx + (fy - s.ay) * dy) / len2, 0, 1) : 0;
        const d = Math.hypot(fx - s.ax - along * dx, fy - s.ay - along * dy);
        if (d > DRAFT_REACH) return;
        const grip = 1 - Math.exp(-DRAFT_GRIP * (1 - d / DRAFT_REACH) ** 2 * Math.sqrt(strength) * s.dt);
        body.blow(s.vx * DRAFT_SHARE, grip);
        body.press(clamp(s.vy / 1500, -1, 1) * grip);
    });

    function frame(now: number): void {
        raf = requestAnimationFrame(frame);
        const calm = !gust && body.calm() && Math.abs(tiltV) < CALM_TILT;
        if (now - last < (calm ? CALM_MS : STIRRED_MS)) return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (now - burnRead > BURN_POLL_MS) {
            burnRead = now;
            const was = burn.lit;
            burn = burnNow();
            root.classList.toggle('is-out', !burn.lit);
            if (was && !burn.lit) {
                smoke.animate(
                    [
                        { opacity: 0, transform: 'translateY(0) scale(0.6, 0.3)' },
                        { offset: 0.25, opacity: 0.5 },
                        { opacity: 0, transform: 'translateY(-46px) scale(1.7, 1.3)' },
                    ],
                    { duration: 5000, delay: 500, easing: 'ease-out' }
                );
            }
        }
        down += ((1 - burn.left) * BURN_PX - down) * (1 - Math.exp(-dt / BURN_EASE_S));
        // Redrawn a tenth of a pixel at a time: every few seconds.
        if (!(Math.abs(down - downDrawn) < 0.1)) {
            downDrawn = down;
            root.style.setProperty('--burnt', `${down.toFixed(1)}px`);
            taper.forEach((g) => g.setAttribute('transform', `translate(0 ${down.toFixed(1)})`));
        }
        fire += ((burn.lit ? 1 : 0) - fire) * (1 - Math.exp(-dt / LIGHT_EASE_S));
        if (Math.abs(fire - (burn.lit ? 1 : 0)) < 0.004) fire = burn.lit ? 1 : 0;
        if (!gust && now > nextGust) gust = { until: now + GUST_S * 1000, air: (R() < 0.5 ? -1 : 1) * GUST_AIR * rr(0.6, 1) };
        if (gust) {
            body.blow(gust.air, 1 - Math.exp(-dt / 0.12));
            if (now > gust.until) {
                gust = null;
                nextGust = now + rr(7000, 18000);
            }
        }
        body.step(dt);
        // Tilted, the flame drifts back toward the world's up.
        lean += (up.angle() * TILT_SHARE - lean) * (1 - Math.exp(-dt / TILT_SMOOTH_S));
        tiltV += (-(tilt - lean) * TILT_PULL - tiltV * TILT_DRAG) * dt;
        tilt += tiltV * dt;
        flame.style.transform = `rotate(${tilt.toFixed(2)}deg) scale(${(0.3 + 0.7 * fire).toFixed(3)},${(0.2 + 0.8 * fire).toFixed(3)})`;
        flame.style.opacity = Math.min(1, fire * 1.6).toFixed(3);
        if (fire > 0) {
            paint(body);
            const { slant, tall } = body.lean();
            halo.style.transform = `matrix(1, 0, ${slant.toFixed(3)}, ${tall.toFixed(3)}, 0, 0)`;
        }
        const soon = 1 - Math.exp(-dt / GLOW_SMOOTH_S);
        bright += (body.height() - 0.1 * body.blown() - bright) * soon;
        sway += (body.at(0.6)[0] - sway) * soon;
        table.style.opacity = fire.toFixed(3);
        glow.style.opacity = (fire * clamp(0.84 + 0.9 * (bright - 1), 0.5, 1)).toFixed(2);
        glow.style.transform = `translateX(${Math.round(sway * 0.6)}px)`;
        lit.style.opacity = (fire * clamp(0.92 + 0.6 * (bright - 1), 0.6, 1)).toFixed(2);
    }
    raf = requestAnimationFrame(frame);

    return {
        puff() {
            gust = { until: performance.now() + GUST_S * 1000, air: (R() < 0.5 ? -1 : 1) * PUFF_AIR * rr(0.7, 1) };
        },
        stop() {
            cancelAnimationFrame(raf);
            stopStrokes();
            up.stop();
            root.remove();
        },
    };
}
