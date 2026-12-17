/**
 * The first step's sunrise (setup-steps.ts): the Play graphic's sun
 * (assets/store/feature-graphic.svg), five flat bands of the orb's colours
 * and three thin rings, rising from behind the bottom bar into the room the
 * cards leave. It comes up as the step opens and goes down as the step is
 * left; while the app speaks on a phone, where this page has no orb, rings
 * leave it as they leave the orb. Decoration, hidden from screen readers: a
 * tap on the dome only says hello. dev-docs/style.md, "The sunrise".
 */

/** The Play graphic's units: its frame is 1024 wide and the sun's centre 480
 *  under its bottom edge, the horizon. */
const FRAME = 1024;
const DEPTH = 480;
/** The bands' outer radius, and the rings'. */
const DOME_R = 725;
const RINGS = [749, 850, 918] as const;

/** How far the dome stands above the horizon, and the rings' top, as shares
 *  of the picture's width. */
export const DOME_RISE = (DOME_R - DEPTH) / FRAME;
export const ART_RISE = (RINGS[2] - DEPTH) / FRAME;

/** Less room than this under the cards and there is no sun. */
export const MIN_ROOM = 48;
/** The rings' top keeps this far under the cards, where there is room. */
const RING_GAP = 24;
/** The dome's top keeps at least this far under the cards. */
const DOME_GAP = 12;
/** The widest the picture gets: a bigger screen gets a bigger sun, to here. */
const MAX_WIDTH = 760;
/** On a narrow screen it may be this much wider than the screen, its sides
 *  past the edges. */
const MAX_OVERHANG = 1.3;
/** It is never narrower than the screen, or than this on a wide one. */
const MIN_WIDTH = 480;
/** As long as the CSS's sunSet, and a little more. */
const SET_MS = 380;
/** Three of the CSS's 1.2s hello rings. */
const HELLO_MS = 3700;

export interface SunriseFit {
    /** The picture's width in px: the Play graphic's frame. */
    width: number;
    /** How far it sits lower than the Play graphic's horizon, in px, where
     *  the room is shallower than its dome. */
    sink: number;
    shown: boolean;
}

/**
 * The sun for `room` px between the last card and the horizon, on a screen
 * `viewport` px wide. As wide as the screen at least, wider into a deeper
 * room so it fills it, and sunk where the room is too shallow for its dome.
 */
export function fitSunrise(room: number, viewport: number): SunriseFit {
    if (room < MIN_ROOM || viewport <= 0) return { width: 0, sink: 0, shown: false };
    const least = Math.min(viewport, MIN_WIDTH);
    const most = Math.max(least, Math.min(viewport * MAX_OVERHANG, MAX_WIDTH));
    const width = Math.min(most, Math.max(least, (room - RING_GAP) / ART_RISE));
    const sink = Math.max(0, DOME_RISE * width - (room - DOME_GAP));
    return { width: Math.round(width), sink: Math.round(sink), shown: true };
}

/** The picture: the rings, and the dome's five bands from the outside in, each
 *  a box of its own so its motion is the compositor's. */
export function sunriseHTML(): string {
    const rings = RINGS.map((r, i) => `<i class="sun-ring sun-ring-${i + 1}" style="--r: ${r}"></i>`).join('');
    const bands = [DOME_R, 694, 663, 632, 601].map((r, i) => `<i class="sun-band" style="--r: ${r}; --i: ${i}"></i>`).join('');
    return `
    <div class="setup-sun" aria-hidden="true">
        <div class="sun-art">
            ${rings}<i class="sun-ring sun-voice" style="--r: ${DOME_R}"></i>${bands}
        </div>
    </div>`;
}

export interface SunriseHandle {
    /** Size it to the room the step leaves, as the step shows or anything
     *  changes size. */
    place(): void;
    /** The step is being left: down it goes. */
    set(): void;
}

/**
 * Wire the sunrise in `root`, under `cards`, over the bottom bar (the phone
 * layout's tab bar, else `footer`). `showing` says whether the first step is up.
 */
export function mountSunrise(root: HTMLElement, cards: HTMLElement, footer: HTMLElement, showing: () => boolean): SunriseHandle | null {
    const sun = root.querySelector<HTMLElement>('.setup-sun');
    if (!sun) return null;
    let setTimer: ReturnType<typeof setTimeout> | undefined;
    // On opening the app it waits for the loading mark to fade (app.ts
    // retireBootMark), or the rise goes by behind it.
    if (document.getElementById('boot-mark')) sun.style.setProperty('--sun-wait', '350ms');

    function place(): void {
        if (!showing()) return;
        const tabs = document.querySelector<HTMLElement>('.bottom-nav');
        const bar = tabs && tabs.getClientRects().length > 0 ? tabs : footer;
        const horizon = bar.getBoundingClientRect().top;
        const box = cards.getBoundingClientRect();
        const fit = fitSunrise(horizon - box.bottom, document.documentElement.clientWidth);
        sun!.classList.toggle('is-cramped', !fit.shown);
        sun!.style.setProperty('--sun-top', `${Math.round(box.top)}px`);
        sun!.style.setProperty('--sun-horizon', `${Math.round(window.innerHeight - horizon)}px`);
        sun!.style.setProperty('--sun-w', `${fit.width}px`);
        sun!.style.setProperty('--sun-sink', `${fit.sink}px`);
    }

    // A tap on the dome says hello back, as the orb does to the signature
    // sound. Nothing tells of it; it is there for whoever taps.
    let helloTimer: ReturnType<typeof setTimeout> | undefined;
    sun.querySelector('.sun-band')?.addEventListener('click', () => {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        clearTimeout(helloTimer);
        sun.classList.remove('is-hello');
        void sun.offsetWidth;
        sun.classList.add('is-hello');
        helloTimer = setTimeout(() => sun.classList.remove('is-hello'), HELLO_MS);
    });

    if ('ResizeObserver' in window) {
        // The sun's own box is the window above the bar, so it sees the
        // window change; the cards', what they hold.
        const watch = new ResizeObserver(() => place());
        watch.observe(sun);
        watch.observe(cards);
    }

    return {
        place,
        set() {
            sun.style.removeProperty('--sun-wait');
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            clearTimeout(setTimer);
            sun.classList.add('is-setting');
            setTimer = setTimeout(() => sun.classList.remove('is-setting'), SET_MS);
        },
    };
}
