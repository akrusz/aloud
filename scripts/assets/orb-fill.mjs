#!/usr/bin/env node
/**
 * The orb's fill: flat bands drawn as latitudes of a sphere seen from the
 * front, measured from the light. Prints the custom properties that
 * ts/ui/src/app-base.css and docs/css/style.css hold copies of:
 *
 *   --orb-fill           nine bands, for a big orb
 *   --orb-fill-small     five, for one of a few dozen pixels
 *   --orb-fill-tiny      three, for a bead
 *   --orb-rainbow-bands  the rainbow egg's nine, in the same shapes
 *   --orb-fill-smooth    } the smooth looks while gazing: the old gradients'
 *   --orb-rainbow-smooth } colours laid round the same sphere, in fine steps
 *
 * A small orb has fewer bands so it never blurs into a gradient; the magenta
 * begins at the same angle in all of them.
 *
 *   node scripts/assets/orb-fill.mjs [--light 17] [--reach 82] [--widths 1.2]
 *   node scripts/assets/orb-fill.mjs --bands 5 --svg     # one bare SVG
 *
 * --light   how far off centre the light is, in degrees round the sphere
 *           (toward the upper left)
 * --reach   the angle from the light at which the last band, the magenta,
 *           begins. Its widest point comes out 1 - sin(reach - light) radii.
 * --widths  1 for bands of equal angle; under 1 widens those at the edge,
 *           over 1 those at the light
 */

const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? fallback : Number(args[i + 1]);
};
const LIGHT = flag('light', 17);
const REACH = flag('reach', 82);
const WIDTHS = flag('widths', 1.2);

/** From the light out. */
const COLORS = ['#fff4c0', '#fbf3a6', '#f8f289', '#f7e766', '#f5db37', '#fbc613', '#fba715', '#f18123', '#e71f75'];
/** Which of them a smaller orb keeps, by how many bands it has. */
const RAINBOW = ['#f798ba', '#f5a4a1', '#f5b68f', '#f5d58f', '#dbe5a4', '#a4e6c6', '#96e1de', '#97d7f0', '#b2b7f0'];
const KEPT = { 9: [0, 1, 2, 3, 4, 5, 6, 7, 8], 5: [0, 2, 4, 6, 8], 3: [2, 6, 8] };
const R = 50;
/** Past the rim, so no band's own edge is drawn along it: the clip cuts them all. */
const OUT = 60;
const rad = (d) => (d * Math.PI) / 180;
const n = (v) => String(Number(v.toFixed(2)));

/** What is seen of the sphere within `a` of a pole tilted `th` toward +x. */
function region(th, a) {
    const cx = Math.sin(th) * Math.cos(a) * R;
    const rx = Math.sin(a) * Math.cos(th) * R;
    const ry = Math.sin(a) * R;
    // The whole latitude faces the viewer: an ellipse.
    if (a + th <= Math.PI / 2) {
        return `M${n(cx - rx)},0A${n(rx)},${n(ry)} 0 1 0 ${n(cx + rx)},0A${n(rx)},${n(ry)} 0 1 0 ${n(cx - rx)},0Z`;
    }
    // It goes behind the rim on the light's side: its far arc, closed round
    // that side outside the rim.
    const t0 = Math.acos(Math.max(-1, Math.min(1, 1 / (Math.tan(a) * Math.tan(th)))));
    const x = cx + rx * Math.cos(t0);
    const y = ry * Math.sin(t0);
    const k = OUT / Math.hypot(x, y);
    const farLarge = t0 < Math.PI / 2 ? 1 : 0;
    const rimLarge = Math.atan2(y, x) > Math.PI / 2 ? 1 : 0;
    return (
        `M${n(x)},${n(y)}A${n(rx)},${n(ry)} 0 ${farLarge} 1 ${n(x)},${n(-y)}` +
        `L${n(x * k)},${n(-y * k)}A${OUT},${OUT} 0 ${rimLarge} 1 ${n(x * k)},${n(y * k)}Z`
    );
}

function orbSVG(count, palette = COLORS) {
    const th = rad(LIGHT);
    const colors = KEPT[count].map((i) => palette[i]);
    const inner = count - 1;
    let bands = '';
    for (let k = inner; k >= 1; k--) {
        bands += `<path fill="${colors[k - 1]}" d="${region(th, rad(REACH) * Math.pow(k / inner, WIDTHS))}"/>`;
    }
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100">` +
        `<clipPath id="o"><circle r="50"/></clipPath>` +
        `<g clip-path="url(#o)" transform="rotate(-135)"><rect x="-60" y="-60" width="120" height="120" fill="${colors[inner]}"/>${bands}</g></svg>`
    );
}

/** The angle from the light at band edge `u`: 0 at the light, 8 where the
 *  magenta begins, and on past it at the last band's pace. */
function angleAt(u) {
    const reach = rad(REACH);
    return u <= 8 ? reach * Math.pow(u / 8, WIDTHS) : reach + ((u - 8) * reach * WIDTHS) / 8;
}

const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255);
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
const toGamma = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
function toOklab(c) {
    const [r, g, b] = hex(c).map(toLinear);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function fromOklab([L, A, B]) {
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
    const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
    const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s].map((v) => Math.min(1, Math.max(0, toGamma(v))));
}
/** The value at `u` of stops [[u, value], ...], straight between neighbours. */
function along(stops, u, mix) {
    if (u <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
        if (u <= stops[i][0]) return mix(stops[i - 1][1], stops[i][1], (u - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
    }
    return stops[stops.length - 1][1];
}
const mixNumber = (a, b, t) => a + (b - a) * t;
const mixLab = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/** A gradient round the sphere in `STEPS` fine bands. `stops` are [u, colour]
 *  in band edges (see angleAt); `white` and `black` are [u, alpha] stops laid
 *  over it, the rainbow's highlight and its shade at the rim. */
const STEPS = 48;
function smoothSVG(stops, white = [[0, 0]], black = [[0, 0]]) {
    const th = rad(LIGHT);
    const lab = stops.map(([u, c]) => [u, toOklab(c)]);
    const far = Math.PI / 2 + th;
    const edgeOf = (a) => {
        // angleAt, turned round.
        const reach = rad(REACH);
        return a <= reach ? 8 * Math.pow(a / reach, 1 / WIDTHS) : 8 + ((a - reach) * 8) / (reach * WIDTHS);
    };
    const colorAt = (a) => {
        const u = edgeOf(a);
        const [r, g, b] = fromOklab(along(lab, u, mixLab));
        const w = along(white, u, mixNumber);
        const k = along(black, u, mixNumber);
        return '#' + [r, g, b].map((v) => Math.round(((v + (1 - v) * w) * (1 - k)) * 255).toString(16).padStart(2, '0')).join('');
    };
    let bands = '';
    for (let i = STEPS - 1; i >= 1; i--) {
        bands += `<path fill="${colorAt((far * (i - 0.5)) / STEPS)}" d="${region(th, (far * i) / STEPS)}"/>`;
    }
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100">` +
        `<clipPath id="o"><circle r="50"/></clipPath>` +
        `<g clip-path="url(#o)" transform="rotate(-135)"><rect x="-60" y="-60" width="120" height="120" fill="${colorAt((far * (STEPS - 0.5)) / STEPS)}"/>${bands}</g></svg>`
    );
}

/** The smooth looks' stops, placed where the old flat gradients had them
 *  against the bands' edges (a band was 8.39% of that gradient). */
const SMOOTH = [[0, '#fff4c0'], [2.15, '#f8f288'], [4.53, '#f5d820'], [5.84, '#ffb805'], [7.75, '#ed7326'], [8.46, '#e71f75']];
const RAINBOW_SMOOTH = [[0, '#f798ba'], [1.67, '#f4ac8f'], [3.46, '#f5e38f'], [5.13, '#9ce6ca'], [6.79, '#90ddf0'], [8.46, '#bba8f0'], [10.25, '#e892d5'], [11.92, '#f798ba']];
const RAINBOW_WHITE = [[0, 0.45], [3.1, 0]];
const RAINBOW_BLACK = [[5.84, 0], [7.75, 0.1], [8.46, 0.24], [9.06, 0.42]];

const cssValue = (svg) =>
    `url("data:image/svg+xml,${svg.replace(/"/g, "'").replace(/#/g, '%23').replace(/</g, '%3C').replace(/>/g, '%3E')}") center / 100% 100% no-repeat`;

if (args.includes('--svg')) {
    console.log(orbSVG(flag('bands', 9)));
} else {
    console.log(`--orb-fill: ${cssValue(orbSVG(9))};`);
    console.log(`--orb-fill-small: ${cssValue(orbSVG(5))};`);
    console.log(`--orb-fill-tiny: ${cssValue(orbSVG(3))};`);
    console.log(`--orb-rainbow-bands: ${cssValue(orbSVG(9, RAINBOW))};`);
    console.log(`--orb-fill-smooth: ${cssValue(smoothSVG(SMOOTH))};`);
    console.log(`--orb-rainbow-smooth: ${cssValue(smoothSVG(RAINBOW_SMOOTH, RAINBOW_WHITE, RAINBOW_BLACK))};`);
}
