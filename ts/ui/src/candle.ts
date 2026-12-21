/**
 * A candle to gaze at in the orb's place: a taper in a brass chamberstick, lit
 * only by its flame. The stick is drawn twice, as a dark shape near the colour
 * of the night (--candle-dark) and in its lit colours under a mask that fades
 * with distance from the flame, never to nothing. The flame flickers, leans and shivers in a
 * draft now and then, leans away from a pointer swept past it, and on a phone
 * leans softly toward the world's up. With a session timer it burns down as the
 * time goes and goes out at the end.
 */

import { watchStrokes, watchUp } from './ember-stir.js';

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const TAU = Math.PI * 2;

/** How near (px) a pointer has to pass the flame to move it, and the most it
 *  leans, degrees. */
const DRAFT_REACH = 260;
const DRAFT_MAX = 26;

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
  <svg class="candle-stick candle-lit" viewBox="-120 0 240 200" aria-hidden="true">
    <defs>
      <radialGradient id="candle-light" cx="0" cy="-8" r="235" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset=".18" stop-color="#fff"/><stop offset=".45" stop-color="#e2e2e2"/><stop offset=".68" stop-color="#bdbdbd"/><stop offset=".85" stop-color="#989898"/><stop offset="1" stop-color="#747474"/></radialGradient>
      <clipPath id="candle-socket"><path d="M-40-20H40V126A40 4 0 0 1-40 126Z"/></clipPath>
      <mask id="candle-mask" maskUnits="userSpaceOnUse" x="-120" y="0" width="240" height="200"><rect x="-120" y="0" width="240" height="200" fill="url(#candle-light)"/></mask>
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
    <g mask="url(#candle-mask)">${stickShapes(false)}</g>
  </svg>
  <div class="candle-smoke"></div>
  <div class="candle-flame"><svg viewBox="-30 -74 60 96" aria-hidden="true">
    <defs>
      <radialGradient id="candle-fo" cx="0" cy="-16" r="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffc35a" stop-opacity=".75"/><stop offset=".55" stop-color="#ff9a30" stop-opacity=".28"/><stop offset="1" stop-color="#ff7a20" stop-opacity="0"/></radialGradient>
      <radialGradient id="candle-fg" cx="0" cy="-14" fx="0" fy="-8" r="54" gradientTransform="translate(0 -14) scale(.32 1) translate(0 14)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fffdf2"/><stop offset=".3" stop-color="#fff6cc"/><stop offset=".52" stop-color="#ffe184"/><stop offset=".72" stop-color="#ffbd4a"/><stop offset=".88" stop-color="#ff9630" stop-opacity=".85"/><stop offset="1" stop-color="#ff7a1c" stop-opacity=".25"/></radialGradient>
      <radialGradient id="candle-fd" cx="0" cy="12" r="11" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1c1430" stop-opacity=".78"/><stop offset=".55" stop-color="#2a2a6a" stop-opacity=".45"/><stop offset="1" stop-color="#3040a0" stop-opacity="0"/></radialGradient>
      <filter id="candle-blur" x="-60%" y="-40%" width="220%" height="180%"><feGaussianBlur stdDeviation="3.5"/></filter>
      <filter id="candle-soft" x="-30%" y="-20%" width="160%" height="140%"><feGaussianBlur stdDeviation=".7"/></filter>
    </defs>
    <path d="M0-70C5-54 14-32 14-12C14 6 8 20 0 20C-8 20-14 6-14-12C-14-32-5-54 0-70Z" fill="url(#candle-fo)" filter="url(#candle-blur)"/>
    <path d="M0-68C2-54 10-32 10.5-12C11 4 6 16 0 16C-6 16-11 4-10.5-12C-10-32-2-54 0-68Z" fill="url(#candle-fg)" filter="url(#candle-soft)"/>
    <ellipse cx="0" cy="10" rx="7.5" ry="10" fill="url(#candle-fd)"/>
    <path d="M-7.5 9C-6 16.5 6 16.5 7.5 9" fill="none" stroke="#5f86ff" stroke-opacity=".75" stroke-width="2" stroke-linecap="round" filter="url(#candle-soft)"/>
  </svg></div>
  <svg class="candle-wick" viewBox="0 0 8 20" aria-hidden="true"><path d="M3 20Q3 13 3.6 9Q4.2 5.5 6 3.6" stroke="#22150d" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="6" cy="3.6" r="1.2" fill="#ff8a30"/></svg>
</div>`;

export interface Candle {
    /** A breath on the flame, as from a tap. */
    puff(): void;
    stop(): void;
}

/** Smooth noise from a table of random values, for the flicker. */
function noise1d(): (t: number) => number {
    const g = Array.from({ length: 256 }, () => R() * 2 - 1);
    return (t) => {
        const i = Math.floor(t);
        const f = t - i;
        const u = f * f * (3 - 2 * f);
        return g[i & 255]! * (1 - u) + g[(i + 1) & 255]! * u;
    };
}

/** Light a candle in `host`, its flame over the host's middle. */
export function mountCandle(host: HTMLElement, burnNow: () => CandleBurn = () => ({ left: 1, lit: true })): Candle {
    host.insertAdjacentHTML('beforeend', CANDLE_HTML);
    const root = host.lastElementChild as HTMLElement;
    const flame = root.querySelector<HTMLElement>('.candle-flame')!;
    const glow = root.querySelector<HTMLElement>('.candle-glow')!;
    const lit = root.querySelector<SVGElement>('.candle-lit')!;
    const table = root.querySelector<HTMLElement>('.candle-table')!;
    const smoke = root.querySelector<HTMLElement>('.candle-smoke')!;
    const taper = root.querySelectorAll<SVGElement>('.candle-burning');
    const light = root.querySelector<SVGElement>('#candle-light')!;
    const n = noise1d();
    let burn = burnNow();
    let burnRead = performance.now();
    let down = (1 - burn.left) * BURN_PX;
    let downDrawn = NaN;
    /** How lit it is, 1 to 0. */
    let fire = burn.lit ? 1 : 0;
    const up = watchUp();
    let draft = 0;
    let tilt = 0;
    let tiltV = 0;
    let lean = 0;
    let gust: { at: number; side: number; s: number } | null = null;
    let nextGust = performance.now() + rr(6000, 14000);
    let last = performance.now();
    let raf = 0;

    // A pointer swept past the flame is a draft: it leans the way the air
    // was pushed.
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
        const w = (1 - d / DRAFT_REACH) ** 2;
        draft = clamp(draft + (s.vx / 1500) * 16 * w * Math.sqrt(strength), -DRAFT_MAX, DRAFT_MAX);
    });

    function frame(now: number): void {
        raf = requestAnimationFrame(frame);
        const t = now / 1000;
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
            light.setAttribute('gradientTransform', `translate(0 ${down.toFixed(1)})`);
        }
        fire += ((burn.lit ? 1 : 0) - fire) * (1 - Math.exp(-dt / LIGHT_EASE_S));
        if (Math.abs(fire - (burn.lit ? 1 : 0)) < 0.004) fire = burn.lit ? 1 : 0;
        const a = n(t * 1.3) + 0.5 * n(t * 3.1 + 20);
        const b = n(t * 0.7 + 50) + 0.4 * n(t * 2.3 + 90);
        // A draft now and then: the flame leans and shivers, and settles.
        if (!gust && now > nextGust) gust = { at: now, side: R() < 0.5 ? -1 : 1, s: rr(0.6, 1) };
        let gs = 0;
        let gy = 0;
        if (gust) {
            const u = (now - gust.at) / 1000;
            const e = Math.exp(-u / 0.7);
            gs = gust.side * gust.s * 9 * e * Math.sin((TAU * u) / 0.42 + 0.6);
            gy = -0.08 * gust.s * e;
            if (u > 3) {
                gust = null;
                nextGust = now + rr(7000, 18000);
            }
        }
        draft *= Math.exp(-dt / 0.55);
        const dr = draft * (1 + 0.25 * n(t * 9 + 7));
        // Tilted, the flame drifts back toward the world's up.
        lean += (up.angle() * TILT_SHARE - lean) * (1 - Math.exp(-dt / TILT_SMOOTH_S));
        tiltV += (-(tilt - lean) * TILT_PULL - tiltV * TILT_DRAG) * dt;
        tilt += tiltV * dt;
        const pull = Math.min(1, Math.abs(dr) / DRAFT_MAX);
        const sy = 1 + 0.05 * a + gy - 0.08 * pull;
        const sx = 1 - 0.03 * a - gy * 0.5;
        flame.style.transform = `rotate(${tilt.toFixed(2)}deg) translateX(${(0.7 * b + dr * 0.12).toFixed(2)}px) skewX(${(2.4 * b + gs - dr).toFixed(2)}deg) scale(${(sx * (0.3 + 0.7 * fire)).toFixed(3)},${(sy * (0.2 + 0.8 * fire)).toFixed(3)})`;
        flame.style.opacity = Math.min(1, fire * 1.6).toFixed(3);
        table.style.opacity = fire.toFixed(3);
        glow.style.opacity = (fire * (0.84 + 0.12 * a + gy - 0.12 * pull)).toFixed(3);
        lit.style.opacity = (fire * clamp(0.9 + 0.1 * a + gy - 0.1 * pull, 0.5, 1)).toFixed(3);
    }
    raf = requestAnimationFrame(frame);

    return {
        puff() {
            gust = { at: performance.now(), side: R() < 0.5 ? -1 : 1, s: rr(0.7, 1) };
        },
        stop() {
            cancelAnimationFrame(raf);
            stopStrokes();
            up.stop();
            root.remove();
        },
    };
}
