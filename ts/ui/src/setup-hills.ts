/**
 * Exploration's first step (setup-steps.ts): three paper hills with the sun
 * behind them, each hill a choice. Dark has stars, light has the ☁ art's
 * clouds without its outline. Full width, from the heading down to the bottom
 * bar, the sky taking what height the hills leave; with large text the hills
 * keep their words and the page scrolls. The sky is decoration, hidden from
 * screen readers: while the app speaks on a phone, where this page has no orb,
 * a ring leaves the sun, and a tap on it says hello, as on the sunrise
 * (setup-sunrise.ts). dev-docs/style.md, "The hills".
 */

import cloudArt from './assets/aloud-cloud.svg?raw';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { pageFloor } from './setup-sunrise.js';

export interface Hill {
    /** The step it goes to. */
    to: string;
    name: string;
    line: string;
}

/** A hill's outline: two sines over the picture's width, around BASE. */
export interface Ridge {
    a1: number;
    p1: number;
    a2: number;
    p2: number;
}

const WIDTH = 390;
/** The outline's box, in the CSS's --ridge, and the hill's own top in it. */
const BOX = 100;
const BASE = 50;
/** The hill fills down past the bottom of any screen; the scene cuts it off. */
const DEEP = 4000;
const RIDGES: readonly Ridge[] = [
    { a1: 26, p1: 2.6, a2: 6, p2: 0 },
    { a1: 22, p1: 5.6, a2: 7, p2: 2 },
    { a1: 24, p1: 3.0, a2: 6, p2: 1 },
];
const W1 = 3.4 / WIDTH;
const W2 = 7.5 / WIDTH;

/** The outline as curves with its own slope at each end, so it stays smooth
 *  stretched across a wide screen. */
export function ridgePath(r: Ridge, pieces = 12): string {
    const y = (x: number): number => BASE + r.a1 * Math.sin(x * W1 + r.p1) + r.a2 * Math.sin(x * W2 + r.p2);
    const slope = (x: number): number => r.a1 * W1 * Math.cos(x * W1 + r.p1) + r.a2 * W2 * Math.cos(x * W2 + r.p2);
    const n = (v: number): string => v.toFixed(1);
    const dx = WIDTH / pieces;
    let d = `M0,${n(y(0))}`;
    for (let i = 0; i < pieces; i++) {
        const a = i * dx;
        const b = a + dx;
        d += ` C${n(a + dx / 3)},${n(y(a) + (slope(a) * dx) / 3)} ${n(b - dx / 3)},${n(y(b) - (slope(b) * dx) / 3)} ${n(b)},${n(y(b))}`;
    }
    return `${d} V${DEEP} H0 Z`;
}

/** The ☁ art's white and its shadow, without the outline under them. */
const CLOUD = [...cloudArt.matchAll(/<path fill="#[0-9a-f]{6}" d="[^"]+"\/>/g)].map((m) => m[0]).join('');

/** Stars as [left %, top %, size px]. */
const STARS: ReadonlyArray<readonly [number, number, number]> = [
    [10, 20, 3], [24, 46, 4], [15, 74, 3], [35, 26, 3], [6, 58, 3.5], [29, 84, 3], [90, 12, 3.5], [44, 8, 3],
];

function skyHTML(): string {
    const stars = STARS.map(([x, y, d]) => `<i class="hills-star" style="left:${x}%;top:${y}%;width:${d}px;height:${d}px"></i>`).join('');
    const cloud = (n: number): string => `<svg class="hills-cloud hills-cloud-${n}" viewBox="150 -665 940 615"><g transform="scale(1,-1)">${CLOUD}</g></svg>`;
    return `
        <div class="hills-sky" aria-hidden="true">
            ${stars}
            <div class="hills-sun"><i></i><i></i><i class="hills-voice"></i><b></b></div>
            ${cloud(1)}${cloud(2)}
        </div>`;
}

/** The small picture's ridges, back to front: the first falls away under the
 *  sun, the second rises at the right, the third at the left. */
const MINI_RIDGES: readonly Ridge[] = [
    { a1: 26, p1: 3.67, a2: 5, p2: 1 },
    { a1: 24, p1: 2.1, a2: 6, p2: 0 },
    { a1: 18, p1: 4.0, a2: 5, p2: 2 },
];
/** Each ridge's place in the picture, [down, squash]: the outline's BASE
 *  lands at down + squash * BASE. */
const MINI_PLACES: ReadonlyArray<readonly [number, number]> = [
    [30, 0.42],
    [50, 0.34],
    [72, 0.3],
];
const MINI_H = 96;
const MINI_SUN = { x: 286, y: 46, r: 24 };
/** The orb's nine bands from the light out (app-base.css, --orb-fill), how
 *  far off centre the light is and how wide a band is, in radii. Here the
 *  light is at the left, as the big sun has it. */
const ORB_BANDS = ['#fff4c0', '#fbf3a6', '#f8f289', '#f7e766', '#f5db37', '#fbc613', '#fba715', '#f18123', '#e71f75'];
const ORB_LIGHT = 0.15;
const ORB_BAND = 0.1312;
const MINI_STARS: ReadonlyArray<readonly [number, number, number]> = [
    [30, 16, 1.4], [86, 34, 1.8], [146, 12, 1.4], [196, 30, 1.2], [232, 10, 1.5], [366, 14, 1.6],
];

/**
 * The hills in small, for the top of a card (the Settings tour's first): the
 * sun behind the first ridge and two more in front, under stars in dark and a
 * cloud in light. Decoration, hidden from screen readers; the colours are the
 * hills' (app-base.css, .mini-hills).
 */
export function miniHillsHTML(): string {
    const { x, y, r } = MINI_SUN;
    const circle = (cls: string, k: number): string => `<circle class="${cls}" cx="${x}" cy="${y}" r="${(r * k).toFixed(2)}"/>`;
    const stars = MINI_STARS.map(([sx, sy, sr]) => `<circle class="mini-hills-star" cx="${sx}" cy="${sy}" r="${sr}"/>`).join('');
    const cloud = `<svg class="mini-hills-cloud" x="40" y="6" width="60" height="39" viewBox="150 -665 940 615"><g transform="scale(1,-1)">${CLOUD}</g></svg>`;
    const sun =
        circle('mini-hills-ring mini-hills-ring-outer', 1.32) +
        circle('mini-hills-ring mini-hills-ring-inner', 1.16) +
        `<clipPath id="mini-hills-sun"><circle cx="${x}" cy="${y}" r="${r}"/></clipPath><g clip-path="url(#mini-hills-sun)">` +
        `<circle cx="${x}" cy="${y}" r="${r}" fill="${ORB_BANDS[8]}"/>` +
        ORB_BANDS.slice(0, 8)
            .map((fill, i) => `<circle cx="${(x - r * ORB_LIGHT).toFixed(2)}" cy="${y}" r="${(r * ORB_BAND * (i + 1)).toFixed(2)}" fill="${fill}"/>`)
            .reverse()
            .join('') +
        '</g>';
    const ridges = MINI_RIDGES.map((ridge, i) => {
        const [down, squash] = MINI_PLACES[i]!;
        return `<path class="mini-hills-ridge-${i + 1}" transform="translate(0 ${down}) scale(1 ${squash})" d="${ridgePath(ridge)}"/>`;
    }).join('');
    return `<svg class="mini-hills" viewBox="0 0 ${WIDTH} ${MINI_H}" aria-hidden="true" focusable="false"><rect class="mini-hills-sky" width="${WIDTH}" height="${MINI_H}"/>${stars}${cloud}${sun}${ridges}</svg>`;
}

export function hillsHTML(hills: readonly Hill[]): string {
    const buttons = hills.map(
        (hill, i) => `
        <button type="button" class="hill" data-go="${hill.to}">
            <svg class="hill-shape" viewBox="0 0 ${WIDTH} ${BOX}" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path d="${ridgePath(RIDGES[i % RIDGES.length]!)}"></path></svg>
            <span class="hill-text">
                <span class="hill-name">${escapeHtml(t(hill.name))}</span>
                <span class="hill-line">${escapeHtml(t(hill.line))}</span>
            </span>
        </button>`
    );
    return `
    <div class="setup-hills" data-on="start">${skyHTML()}${buttons.join('')}
    </div>`;
}

/** Three of the CSS's 1.2s hello rings. */
const HELLO_MS = 3700;

export interface HillsHandle {
    /** Fit it between the heading and the bottom bar, as the step shows or
     *  anything changes size. */
    place(): void;
}

/** Wire the hills in `root`. */
export function mountHills(root: HTMLElement): HillsHandle | null {
    const scene = root.querySelector<HTMLElement>('.setup-hills');
    const heading = root.querySelector<HTMLElement>('.setup-step-head[data-on="start"]');
    if (!scene) return null;

    function place(): void {
        if (scene!.getClientRects().length === 0) return;
        // Not its box on screen, which is still moving as the page arrives.
        let top = 0;
        for (let el: Element | null = scene; el instanceof HTMLElement; el = el.offsetParent) top += el.offsetTop;
        scene!.style.setProperty('--hills-w', `${document.documentElement.clientWidth}px`);
        scene!.style.setProperty('--hills-h', `${Math.max(0, Math.floor(pageFloor() - top))}px`);
    }

    let helloTimer: ReturnType<typeof setTimeout> | undefined;
    const sun = scene.querySelector<HTMLElement>('.hills-sun');
    sun?.addEventListener('click', () => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        clearTimeout(helloTimer);
        sun.classList.remove('is-hello');
        void sun.offsetWidth;
        sun.classList.add('is-hello');
        helloTimer = setTimeout(() => sun.classList.remove('is-hello'), HELLO_MS);
    });

    if ('ResizeObserver' in window) {
        const watch = new ResizeObserver(() => place());
        watch.observe(document.documentElement);
        const tabs = document.querySelector('.bottom-nav');
        if (tabs) watch.observe(tabs);
        if (heading) watch.observe(heading);
    }
    window.addEventListener('resize', place);

    return { place };
}
