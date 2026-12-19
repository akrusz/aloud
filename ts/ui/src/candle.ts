/**
 * A candle to gaze at in the orb's place: a taper in a brass chamberstick, lit
 * only by its flame. The stick is drawn twice, as a dark shape near the colour
 * of the night (--candle-dark) and in its lit colours under a mask that fades
 * with distance from the flame, never to nothing. The flame flickers, leans and shivers in a
 * draft now and then, leans away from a pointer swept past it, and on a phone
 * keeps to the world's up.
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

/** The chamberstick: a ring to carry it by, a dish, a socket, the taper. As a
 *  dark shape (`dark`), or in its lit colours. */
function stickShapes(dark: boolean): string {
    const ring = `<ellipse class="candle-hl" cx="97" cy="143" rx="11" ry="12.5" stroke-width="4.4" ${dark ? '' : 'fill="none" stroke="url(#candle-hdl)"'}/>`;
    const thumb = `<path d="M84 136.5c3-3.2 8.6-4 12-2.2" ${dark ? 'class="candle-hl" stroke-width="3"' : 'fill="none" stroke="url(#candle-hdl)" stroke-width="3" stroke-linecap="round"'}/>`;
    const band = `<path d="M-80 150L-80 155.5A80 17 0 0 0 80 155.5L80 150A80 17 0 0 1 -80 150Z" ${dark ? '' : 'fill="url(#candle-band)"'}/>`;
    const top = `<ellipse cx="0" cy="150" rx="80" ry="17" ${dark ? '' : 'fill="url(#candle-dish)"'}/>`;
    const sock = `<path d="M-12.5 126L-12.5 137Q-12.5 144.5 -21 147L21 147Q12.5 144.5 12.5 137L12.5 126Z" ${dark ? '' : 'fill="url(#candle-brass)"'}/>`;
    const lip = `<ellipse cx="0" cy="125" rx="23" ry="5" ${dark ? '' : 'fill="url(#candle-brass)"'}/>`;
    const taper = 'M-14 27L-15.4 126A15.4 3.3 0 0 0 15.4 126L14 27Z';
    const wax = `<path d="${taper}" ${dark ? '' : 'fill="url(#candle-wax)"'}/>`;
    if (dark) return ring + thumb + band + top + sock + lip + wax;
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
        wax +
        `<path d="${taper}" fill="url(#candle-waxv)"/>` +
        `<path d="${taper}" fill="url(#candle-waxd)"/>` +
        `<path d="M-23 125A23 5 0 0 0 23 125L16.6 125A16.6 3.4 0 0 1 -16.6 125Z" fill="url(#candle-brass)"/>` +
        `<path d="M-21 123.4A23 5 0 0 1 21 123.4" fill="none" stroke="#ffe4a6" stroke-opacity=".8" stroke-width="1.1"/>` +
        `<path d="M-13.6 28.5C-15 32 -15.3 41 -14.8 47.5C-14.5 50.8 -12.2 50.8 -12.2 47L-12.4 30Z" fill="#f2dfb6"/>` +
        `<ellipse cx="0" cy="27" rx="14" ry="3.2" fill="url(#candle-pool)"/>` +
        `<ellipse cx="0" cy="27" rx="14" ry="3.2" fill="none" stroke="#fff1d0" stroke-width=".8"/>`
    );
}

const CANDLE_HTML = `<div class="candle">
  <div class="candle-glow"></div>
  <svg class="candle-stick candle-dark" viewBox="-120 0 240 200" aria-hidden="true"><g>${stickShapes(true)}</g></svg>
  <svg class="candle-stick candle-lit" viewBox="-120 0 240 200" aria-hidden="true">
    <defs>
      <radialGradient id="candle-light" cx="0" cy="-8" r="235" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"/><stop offset=".18" stop-color="#fff"/><stop offset=".45" stop-color="#cdcdcd"/><stop offset=".68" stop-color="#959595"/><stop offset=".85" stop-color="#666"/><stop offset="1" stop-color="#484848"/></radialGradient>
      <mask id="candle-mask" maskUnits="userSpaceOnUse" x="-120" y="0" width="240" height="200"><rect x="-120" y="0" width="240" height="200" fill="url(#candle-light)"/></mask>
      <linearGradient id="candle-wax"><stop offset="0" stop-color="#5e4224"/><stop offset=".17" stop-color="#b99666"/><stop offset=".38" stop-color="#ecd6a8"/><stop offset=".5" stop-color="#f4e2bc"/><stop offset=".68" stop-color="#dcc08e"/><stop offset=".86" stop-color="#9c7748"/><stop offset="1" stop-color="#4e341a"/></linearGradient>
      <linearGradient id="candle-waxv" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe0a4" stop-opacity=".85"/><stop offset=".22" stop-color="#ffcf8a" stop-opacity=".35"/><stop offset=".5" stop-color="#ffc070" stop-opacity="0"/></linearGradient>
      <linearGradient id="candle-waxd" x1="0" y1="0" x2="0" y2="1"><stop offset=".18" stop-color="#120a03" stop-opacity="0"/><stop offset=".55" stop-color="#120a03" stop-opacity=".38"/><stop offset="1" stop-color="#0e0802" stop-opacity=".72"/></linearGradient>
      <radialGradient id="candle-pool" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#fff8e2"/><stop offset=".6" stop-color="#ffe9b8"/><stop offset="1" stop-color="#efcf92"/></radialGradient>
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
  <div class="candle-flame"><svg viewBox="-30 -74 60 96" aria-hidden="true">
    <defs>
      <radialGradient id="candle-fo" cx="0" cy="-16" r="40" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffc35a" stop-opacity=".75"/><stop offset=".55" stop-color="#ff9a30" stop-opacity=".28"/><stop offset="1" stop-color="#ff7a20" stop-opacity="0"/></radialGradient>
      <radialGradient id="candle-fg" cx="0" cy="-14" fx="0" fy="-8" r="34" gradientTransform="translate(0 -14) scale(.62 1) translate(0 14)" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fffcec"/><stop offset=".34" stop-color="#fff2b8"/><stop offset=".58" stop-color="#ffd86a"/><stop offset=".78" stop-color="#ffaa38"/><stop offset=".92" stop-color="#ff7c1e" stop-opacity=".55"/><stop offset="1" stop-color="#ff6010" stop-opacity="0"/></radialGradient>
      <radialGradient id="candle-fd" cx="0" cy="12" r="11" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#1c1430" stop-opacity=".78"/><stop offset=".55" stop-color="#2a2a6a" stop-opacity=".45"/><stop offset="1" stop-color="#3040a0" stop-opacity="0"/></radialGradient>
      <filter id="candle-blur" x="-60%" y="-40%" width="220%" height="180%"><feGaussianBlur stdDeviation="3.5"/></filter>
      <filter id="candle-soft" x="-30%" y="-20%" width="160%" height="140%"><feGaussianBlur stdDeviation=".7"/></filter>
    </defs>
    <path d="M0-70C5-54 14-32 14-12C14 6 8 20 0 20C-8 20-14 6-14-12C-14-32-5-54 0-70Z" fill="url(#candle-fo)" filter="url(#candle-blur)"/>
    <path d="M0-62C3-50 10-30 10.5-12C11 4 6 16 0 16C-6 16-11 4-10.5-12C-10-30-3-50 0-62Z" fill="url(#candle-fg)" filter="url(#candle-soft)"/>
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
export function mountCandle(host: HTMLElement): Candle {
    host.insertAdjacentHTML('beforeend', CANDLE_HTML);
    const root = host.lastElementChild as HTMLElement;
    const flame = root.querySelector<HTMLElement>('.candle-flame')!;
    const glow = root.querySelector<HTMLElement>('.candle-glow')!;
    const lit = root.querySelector<SVGElement>('.candle-lit')!;
    const n = noise1d();
    const up = watchUp();
    let draft = 0;
    let tilt = 0;
    let tiltV = 0;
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
        // Tilted, the flame swings back to the world's up, past it a little.
        tiltV += (-(tilt - up.angle()) * 38 - tiltV * 6.5) * dt;
        tilt += tiltV * dt;
        const pull = Math.min(1, Math.abs(dr) / DRAFT_MAX);
        const sy = 1 + 0.05 * a + gy - 0.08 * pull;
        const sx = 1 - 0.03 * a - gy * 0.5;
        flame.style.transform = `rotate(${tilt.toFixed(2)}deg) translateX(${(0.7 * b + dr * 0.12).toFixed(2)}px) skewX(${(2.4 * b + gs - dr).toFixed(2)}deg) scale(${sx.toFixed(3)},${sy.toFixed(3)})`;
        glow.style.opacity = (0.84 + 0.12 * a + gy - 0.12 * pull).toFixed(3);
        lit.style.opacity = clamp(0.9 + 0.1 * a + gy - 0.1 * pull, 0.5, 1).toFixed(3);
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
