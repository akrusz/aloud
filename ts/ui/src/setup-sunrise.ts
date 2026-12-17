/**
 * The sunrise on "Other Types" (setup-steps.ts `sunCards`) and the welcome:
 * the Play graphic's sun (assets/store/feature-graphic.svg), five flat bands
 * of the orb's colours and three thin rings, low over the bottom bar. It comes
 * up as the step opens and goes down as it is left, for a step where the
 * corner's Next or Begin takes its place; the first step has its own sun
 * (setup-hills.ts). While the app speaks on a phone, where this page has no orb, rings
 * leave it as they leave the orb. Decoration, hidden from screen readers: a
 * tap on the dome only says hello. dev-docs/style.md, "The sunrise".
 */

/** The Play graphic's units: its frame is 1024 wide and the sun's centre 480
 *  under its bottom edge, the horizon. */
const FRAME = 1024;
const DEPTH = 480;
/** The bands' outer radius, and the rings', each gap wider than the last. */
const DOME_R = 725;
const RINGS = [759, 819, 918] as const;

/** How far the dome stands above the horizon, as a share of the picture's
 *  width. */
export const DOME_RISE = (DOME_R - DEPTH) / FRAME;

/** Less room than this under the cards and there is no sun. */
export const MIN_ROOM = 48;
/** The dome's top keeps at least this far under the cards. */
const DOME_GAP = 12;
/** The share of its dome it keeps under the horizon. */
const LOW = 0.25;
/** This much wider than the screen, its sides past the edges, to a limit. */
const OVERHANG = 1.15;
const MAX_WIDTH = 760;
/** As long as the CSS's sunSet, and a little more. */
const SET_MS = 380;
/** Three of the CSS's 1.2s hello rings. */
const HELLO_MS = 3700;

export interface SunriseFit {
    /** The picture's width in px: the Play graphic's frame. */
    width: number;
    /** How far it sits lower than the Play graphic's horizon, in px. */
    sink: number;
    shown: boolean;
}

/**
 * The sun for `room` px between the last card and the horizon, on a screen
 * `viewport` px wide. Its width is the screen's alone, so it stays the same sun
 * from step to step, and a shallow room only sinks it further.
 */
export function fitSunrise(room: number, viewport: number): SunriseFit {
    if (room < MIN_ROOM || viewport <= 0) return { width: 0, sink: 0, shown: false };
    const width = Math.min(viewport * OVERHANG, MAX_WIDTH);
    const dome = DOME_RISE * width;
    const sink = Math.max(LOW * dome, dome - (room - DOME_GAP));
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

/** Where the page meets the bottom: the top of the phone layout's tab bar, or
 *  the window's foot where there is none across it (a wide screen, or a phone
 *  on its side, whose tabs stand up at the left). */
export function pageFloor(): number {
    const tabs = document.querySelector<HTMLElement>('.bottom-nav');
    const box = tabs?.getClientRects().length ? tabs.getBoundingClientRect() : null;
    return box && box.width > window.innerWidth / 2 ? box.top : window.innerHeight;
}

export interface SunriseHandle {
    /** Size it to the room the step leaves, as the step shows or anything
     *  changes size. */
    place(): void;
    /** The step is being left: down it goes. */
    set(): void;
}

/**
 * Wire the sunrise in `root`, rising from the page's floor. `cards` are those it
 * may stand under, and `showing` gives the ones that are up, or null on a step
 * without it.
 */
export function mountSunrise(root: HTMLElement, cards: readonly HTMLElement[], showing: () => HTMLElement | null): SunriseHandle | null {
    const sun = root.querySelector<HTMLElement>('.setup-sun');
    if (!sun) return null;
    let setTimer: ReturnType<typeof setTimeout> | undefined;
    // On opening the app it waits for the loading mark to fade (app.ts
    // retireBootMark), or the rise goes by behind it.
    if (document.getElementById('boot-mark')) sun.style.setProperty('--sun-wait', '350ms');

    function place(): void {
        const over = showing();
        if (!over) return;
        const horizon = pageFloor();
        const box = over.getBoundingClientRect();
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
        for (const el of cards) watch.observe(el);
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
