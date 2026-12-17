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

export interface Hill {
    /** The step it goes to. */
    to: string;
    name: string;
    line: string;
}

/** A hill's outline: two sines over the picture's width, around BASE. */
interface Ridge {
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
            <div class="hills-sun"><i></i><i></i><i></i><i class="hills-voice"></i><b></b></div>
            ${cloud(1)}${cloud(2)}
        </div>`;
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

/** Wire the hills in `root`, down to the phone layout's tab bar, else `footer`. */
export function mountHills(root: HTMLElement, footer: HTMLElement): HillsHandle | null {
    const scene = root.querySelector<HTMLElement>('.setup-hills');
    const heading = root.querySelector<HTMLElement>('.setup-step-head[data-on="start"]');
    if (!scene) return null;

    function place(): void {
        if (scene!.getClientRects().length === 0) return;
        const tabs = document.querySelector<HTMLElement>('.bottom-nav');
        const tabsBox = tabs?.getClientRects().length ? tabs.getBoundingClientRect() : null;
        // On a phone on its side the tabs stand up at the left, under nothing.
        const upright = tabsBox !== null && tabsBox.width < window.innerWidth / 2;
        const floor = upright ? window.innerHeight : (tabsBox ?? footer.getBoundingClientRect()).top;
        const top = scene!.getBoundingClientRect().top + window.scrollY;
        scene!.style.setProperty('--hills-w', `${document.documentElement.clientWidth}px`);
        scene!.style.setProperty('--hills-h', `${Math.max(0, Math.ceil(floor - top))}px`);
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
        watch.observe(footer);
        const tabs = document.querySelector('.bottom-nav');
        if (tabs) watch.observe(tabs);
        if (heading) watch.observe(heading);
    }
    window.addEventListener('resize', place);

    return { place };
}
