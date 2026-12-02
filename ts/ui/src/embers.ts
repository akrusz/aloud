/**
 * Ember particles - ambient background animation. Easter egg: four presses of +
 * at the top level unlock one more, with a 100-particle burst.
 *
 * Renders into a single fixed container at body level so particles persist
 * across view changes. Controls live in views that expose them - currently only
 * the session view. A moving pointer or a tilted phone stirs them (ember-stir.ts).
 * While the orb is gazed at they come up out of its face, in front of it
 * (spawnGazeEmber), and beside the rainbow orb they are a starfield instead:
 * out from behind it in every direction, growing and brightening as they come
 * (spawnStarEmber).
 */

import { markEggFound } from './eggs.js';
import { startStirring, stopStirring, trackEmber } from './ember-stir.js';

/** The level the control's flames go up to, and the one the easter egg adds. */
const EMBER_TOP_LEVEL = 3;
const EMBER_EGG_LEVEL = EMBER_TOP_LEVEL + 1;
/** Embers at level 1 at EMBER_REF_WIDTH, and what each level up multiplies
 *  them by (2.83): 3, 8, 24, and 68 for the egg. Other widths scale it
 *  (emberCount). */
const EMBER_BASE = 3;
const EMBER_STEP = 2 * Math.SQRT2;
/** How far over 2px an ember's size may run, per level. */
const EMBER_SIZE_RANGE: readonly number[] = [0, 2, 4.25, 6.5, 8];
/** The width the counts are for: the desktop window as it is usually sized
 *  (about 1140 CSS px wide; it opens at 1000). */
const EMBER_REF_WIDTH = 1100;
/** The most and least the width scales a count by: a phone keeps half of
 *  them, and a very wide window stops at 1.6x. */
const EMBER_SCALE_MIN = 0.5;
const EMBER_SCALE_MAX = 1.6;
/** How long a resize has to rest before the count follows it. */
const EMBER_RESIZE_SETTLE_MS = 300;
/** A timer's last stretch, over which the embers go out one by one: this
 *  long, or this share of a short countdown. */
const EMBER_EBB_SEC = 120;
const EMBER_EBB_MAX_SHARE = 0.25;
const EMBER_EBB_POLL_MS = 2000;
/** New embers all set out within this long, and one no longer wanted burns
 *  out in this long where it is, so a change shows in seconds. They waited up
 *  to a whole flight (30s) to start, and finished the one they were on. */
const EMBER_STAGGER_MS = 4000;
const EMBER_BURNOUT_MS = 2500;
/** The last ember starts burning out this long before a timer ends (the
 *  burn-out and a poll), so the screen is still when the time is up. */
const EMBER_LAST_OUT_SEC = 5;
/** Past this many lines from the meditator after the time is up, the session
 *  is plainly going on and the embers come back. */
const EMBER_RELIGHT_LINES = 2;
const EMBER_COLORS_DARK: readonly string[] = ['#e8a840', '#d4873a', '#c07830', '#e0a038', '#cc8030'];
const EMBER_COLORS_LIGHT: readonly string[] = ['#fed025', '#f6b818', '#fcc430', '#f0a80e', '#f8c020'];
const EMBER_COLORS_RAINBOW: readonly string[] = [
    '#f798ba', '#f4ac8f', '#f5e38f', '#9ce6ca', '#90ddf0', '#bba8f0', '#e892d5',
];
const EMBER_SHRINK_RATE = 0.3; // px/s
/** A star ember flies on past the screen's edge by this much, so its glow is
 *  off screen too before it goes. */
const STAR_OVERSHOOT_PX = 40;
/** A star ember is already under way as it starts, and gathers speed as it
 *  comes, the way a starfield does. */
const STAR_EASING = 'cubic-bezier(0.4, 0.15, 0.85, 0.65)';
/** Where a star ember starts, of the orb's radius from its middle: just
 *  inside the rim, so it is out from behind the orb within moments. Started
 *  at the middle, a third of the field was hidden at any time. */
const STAR_START_RADIUS = 0.8;
/** The least a star ember starts at, of its full size, and how far along it
 *  is fully lit: any smaller or later and most of the field is too faint to
 *  see. */
const STAR_MIN_SCALE = 0.3;
const STAR_LIT_BY = 0.4;
/** An ember out of the gazing orb starts within this much of its radius, and
 *  leaves within this wide a fan about straight up. */
const GAZE_START_RADIUS = 0.6;
const GAZE_FAN = (140 * Math.PI) / 180;
const GAZE_Z_INDEX = '151';
/** What it glows as it leaves, and for how many times the fade-in. */
const GAZE_HOT = '#fffdf2';
const GAZE_COOL_SPAN = 4;
const GAZE_SETTLE_MS = 700;

const STORAGE_KEY = 'aloud-embers';

/** The egg flame's growth (0.4s, ember-block-grow) and time for a run of
 *  taps on + to stop (wireEmberControls). */
const EGG_SETTLE_MS = 1500;

/** Flame outline (Lucide "flame", ISC) for the level control. */
const FLAME_PATH =
    'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z';

/** One level of the ember control: a flame that grows a little with its level
 *  (sized in CSS by data-level), outlined when off and filled when on. */
export function emberBlockHTML(level: number, extraClass = ''): string {
    const cls = ['ember-block', level <= 1 ? 'filled' : '', extraClass].filter(Boolean).join(' ');
    return (
        `<span class="${cls}" data-level="${level}">` +
        `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${FLAME_PATH}"></path></svg>` +
        `</span>`
    );
}

/** The default level flames, for the views' templates. */
export function emberBlocksHTML(): string {
    return Array.from({ length: EMBER_TOP_LEVEL }, (_, i) => emberBlockHTML(i + 1)).join('');
}

/** `?emberRef=<px>` in a dev build stands in for EMBER_REF_WIDTH, to compare
 *  densities. Read as the module loads: the router strips the query off the
 *  URL on its first replaceState. */
const refWidth: number = (() => {
    if (!import.meta.env.DEV || typeof location === 'undefined') return EMBER_REF_WIDTH;
    const px = Number(new URLSearchParams(location.search).get('emberRef'));
    return px > 0 ? px : EMBER_REF_WIDTH;
})();

/** How many embers a level puts on a screen `width` px wide. */
export function emberCount(level: number, width: number, ref = refWidth): number {
    if (level < 1) return 0;
    const base = EMBER_BASE * EMBER_STEP ** (Math.min(level, EMBER_EGG_LEVEL) - 1);
    const scale = Math.min(EMBER_SCALE_MAX, Math.max(EMBER_SCALE_MIN, width / ref));
    return Math.max(1, Math.round(base * scale));
}

/** As much of a session's countdown as the embers follow (SessionClock). */
export interface EmberTimer {
    remainingSec(): number | null;
    timerTotalSec(): number;
}

/** The share of a level's embers still flying with `remainingSec` to go of a
 *  `totalSec` countdown: all of them until its last stretch, none from a few
 *  seconds before the end, and none after it. */
export function emberEbbShare(remainingSec: number | null, totalSec: number): number {
    if (remainingSec === null) return 1;
    const stretch = Math.min(EMBER_EBB_SEC, totalSec * EMBER_EBB_MAX_SHARE);
    if (stretch <= 0) return 1;
    const lastOut = Math.min(EMBER_LAST_OUT_SEC, stretch / 2);
    return Math.min(1, Math.max(0, (remainingSec - lastOut) / (stretch - lastOut)));
}

/** How far a ray from (x, y) at `angle` runs before it leaves a `w` x `h`
 *  screen; 0 from a point already off it. */
export function exitDistance(x: number, y: number, angle: number, w: number, h: number): number {
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const tx = dx > 0 ? (w - x) / dx : dx < 0 ? -x / dx : Infinity;
    const ty = dy > 0 ? (h - y) / dy : dy < 0 ? -y / dy : Infinity;
    return Math.max(0, Math.min(tx, ty));
}

interface EmberState {
    level: number;
    /** Whether the easter egg's level has been unlocked this session
     *  (mountEmberContainer starts each one without it). */
    eggUnlocked: boolean;
    /** Whether the orb is in rainbow mode (changes the palette and the
     *  flight). */
    rainbow: boolean;
}

const state: EmberState = {
    level: 1,
    eggUnlocked: false,
    rainbow: false,
};

let containerEl: HTMLElement | null = null;
let levelLoaded = false;
/** The rainbow orb, while there is one: where the star embers come from. */
let rainbowOrb: HTMLElement | null = null;

/** The rainbow orb on screen. */
interface StarOrigin {
    x: number;
    y: number;
    radius: number;
}

function starOrigin(): StarOrigin | null {
    if (!rainbowOrb?.isConnected) return null;
    const r = rainbowOrb.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: r.width / 2 };
}

/** The gazing orb, while there is one and it is not the rainbow: the embers
 *  come up out of its face, in front of it. */
let gazeOrb: HTMLElement | null = null;
let gazeSettle: ReturnType<typeof setTimeout> | null = null;

function gazeOrigin(): StarOrigin | null {
    if (!gazeOrb?.isConnected || state.rainbow) return null;
    const r = gazeOrb.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: r.width / 2 };
}

/** The share of the level's embers the session's timer leaves flying
 *  (emberEbbShare), and whether the meditator has taken them back: a press on
 *  the control or "embers on" while they are going out holds them at the level
 *  until that countdown is extended, replaced or cancelled. */
let ebbShare = 1;
let ebbHeld = false;
let ebbTimer: EmberTimer | null = null;
let ebbPoll: ReturnType<typeof setInterval> | null = null;
let linesPastTime = 0;

function wantedEmbers(): number {
    const full = emberCount(state.level, window.innerWidth);
    return ebbHeld ? full : Math.round(full * ebbShare);
}

function setEbbShare(share: number): void {
    if (share >= 1) {
        ebbHeld = false;
        linesPastTime = 0;
    }
    if (share === ebbShare) return;
    ebbShare = share;
    fitEmbers();
}

function holdEbb(): void {
    if (ebbShare < 1) ebbHeld = true;
}

/** The meditator said a line (the views call this as they log it). */
export function emberLineSpoken(): void {
    const remaining = ebbTimer?.remainingSec() ?? null;
    if (remaining === null || remaining > 0 || ebbHeld) return;
    if (++linesPastTime <= EMBER_RELIGHT_LINES) return;
    holdEbb();
    fitEmbers();
}

function hexGlow(hex: string): string {
    return (
        'rgba(' +
        parseInt(hex.slice(1, 3), 16) +
        ',' +
        parseInt(hex.slice(3, 5), 16) +
        ',' +
        parseInt(hex.slice(5, 7), 16) +
        ',0.4)'
    );
}

/**
 * Resolve the ember container. Embers are session-only: mountEmberContainer()
 * creates it lazily, and once the session view tears it down regenerateEmbers /
 * burstEmbers become no-ops.
 */
function existingContainer(): HTMLElement | null {
    if (containerEl && document.body.contains(containerEl)) return containerEl;
    containerEl = document.querySelector<HTMLElement>('.ember-container');
    return containerEl;
}

/** Called by the session view on mount. With the session's clock, the embers
 *  go out over a timer's last stretch. */
export function mountEmberContainer(timer?: EmberTimer): void {
    // The session/noting views render their own `.ember-container`; reuse it
    // when present, otherwise create one at body level.
    if (!existingContainer()) {
        const el = document.createElement('div');
        el.className = 'ember-container';
        document.body.appendChild(el);
        containerEl = el;
    }
    if (!levelLoaded) {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (saved !== null) {
            const parsed = parseInt(saved, 10);
            if (!Number.isNaN(parsed)) state.level = parsed;
        }
        levelLoaded = true;
    }
    // A new or resumed session draws the default flames again, so the level
    // comes back down with them: left at the egg's, the particles outran the
    // control.
    state.eggUnlocked = false;
    state.level = Math.min(state.level, EMBER_TOP_LEVEL);
    // Always generate, never early-return on an existing container: the views
    // always render one in their template, so bailing meant embers never started
    // on a fresh session until the user nudged the level (meditation-pal-q7bg).
    ebbShare = 1;
    ebbHeld = false;
    linesPastTime = 0;
    ebbTimer = timer ?? null;
    setEmberLevel(state.level);
    window.addEventListener('resize', onResize, { passive: true });
    if (ebbPoll) clearInterval(ebbPoll);
    ebbPoll = timer
        ? setInterval(
              () => setEbbShare(emberEbbShare(timer.remainingSec(), timer.timerTotalSec())),
              EMBER_EBB_POLL_MS
          )
        : null;
}

/** Session view unmount - clears particles + container. */
export function unmountEmberContainer(): void {
    window.removeEventListener('resize', onResize);
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = null;
    if (ebbPoll) clearInterval(ebbPoll);
    ebbPoll = null;
    ebbTimer = null;
    stopStirring();
    const el = existingContainer();
    if (el) el.remove();
    containerEl = null;
    gazeOrb = null;
    if (gazeSettle) clearTimeout(gazeSettle);
    gazeSettle = null;
}

let resizeTimer: ReturnType<typeof setTimeout> | null = null;
function onResize(): void {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        resizeTimer = null;
        fitEmbers();
    }, EMBER_RESIZE_SETTLE_MS);
}

/**
 * Bring the embers in flight to the count the level, the width and the
 * timer's ebb call for, starting or burning out only the difference: the rest
 * fly on (their `left` is a percentage, so they spread with a resized window
 * on their own). New ones set out from the source, the bottom of the screen
 * or the orb, within EMBER_STAGGER_MS; without `stagger`, at once.
 */
function fitEmbers(stagger = true): void {
    const container = existingContainer();
    if (!container) return;
    // Over the gazing orb (.orb-kasina is 150) while they come out of it.
    container.style.zIndex = gazeOrigin() ? GAZE_Z_INDEX : '';
    const live = [
        ...container.querySelectorAll<HTMLElement>('.ember:not([data-finishing]):not([data-burst])'),
    ];
    const want = wantedEmbers();
    if (want < live.length) {
        // The biggest first: a higher level's embers run bigger, so what is
        // left looks like the level come down to.
        live.sort((a, b) => parseFloat(b.style.width) - parseFloat(a.style.width));
        live.slice(0, live.length - want).forEach((el) => retireEmber(el, container));
    } else if (want > live.length) {
        container.classList.add('active');
        const palette = emberPalette();
        const origin = starOrigin();
        const gaze = gazeOrigin();
        for (let i = live.length; i < want; i++) spawnEmber(container, palette, origin, stagger, gaze);
        startStirring(container);
    }
    if (state.level === 0) {
        stopStirring();
        if (!container.querySelector('.ember')) container.classList.remove('active');
    }
}

/** Burn one ember out where it is: its dot shrinks and dims on the way it
 *  was going, and then it is gone. */
function retireEmber(el: HTMLElement, container: HTMLElement): void {
    if (el.dataset['finishing']) return;
    el.dataset['finishing'] = '1';
    const dot = el.firstElementChild as HTMLElement | null;
    // One that has not set out yet is unseen.
    const waiting = el.getAnimations()[0]?.effect?.getComputedTiming().progress == null;
    const gone = (): void => {
        el.remove();
        if (state.level === 0 && !container.querySelector('.ember')) {
            container.classList.remove('active');
        }
    };
    if (!dot || waiting) {
        gone();
        return;
    }
    dot.animate(
        [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0)' },
        ],
        { duration: EMBER_BURNOUT_MS, easing: 'ease-in', fill: 'forwards' }
    ).onfinish = gone;
}

function gracefullyEndEmbers(): void {
    const container = existingContainer();
    if (!container) return;
    container
        .querySelectorAll<HTMLElement>('.ember:not([data-burst])')
        .forEach((el) => retireEmber(el, container));
}

function emberPalette(): readonly string[] {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    return state.rainbow ? EMBER_COLORS_RAINBOW : isLight ? EMBER_COLORS_LIGHT : EMBER_COLORS_DARK;
}

/** One ember's element, set somewhere along the bottom (`left` in percent),
 *  before it has a flight. The span flies; the dot inside it is what shows,
 *  so it can burn out (retireEmber) whatever the flight is doing to the span. */
function emberSpan(
    sizeRange: number,
    palette: readonly string[]
): { span: HTMLElement; size: number; left: number } {
    const span = document.createElement('span');
    span.className = 'ember';
    const dot = document.createElement('span');
    dot.className = 'ember-dot';
    span.appendChild(dot);
    const size = 2 + Math.random() * sizeRange;
    paintEmber(dot, size, palette);
    const left = 5 + Math.random() * 90;
    span.style.left = `${left}%`;
    span.style.width = `${size}px`;
    span.style.height = `${size}px`;
    return { span, size, left };
}

function paintEmber(dot: HTMLElement, size: number, palette: readonly string[]): void {
    const color = palette[Math.floor(Math.random() * palette.length)]!;
    const glow = Math.round(3 + size);
    dot.style.background = color;
    dot.style.boxShadow = `0 0 ${glow}px ${Math.round(size * 0.4)}px ${hexGlow(color)}`;
}

/** The theme changed: the embers in flight take the new palette as they are. */
export function recolorEmbers(): void {
    const palette = emberPalette();
    existingContainer()
        ?.querySelectorAll<HTMLElement>('.ember')
        .forEach((el) => {
            const dot = el.firstElementChild as HTMLElement | null;
            if (dot) paintEmber(dot, parseFloat(el.style.width), palette);
        });
}

/** The translate that puts the middle of a `size` px ember on (x, y) from its
 *  resting place with `left: 0`: its left edge on the screen's, and 10px under
 *  the bottom (.ember in app-base.css). */
function offsetToPoint(x: number, y: number, size: number): [number, number] {
    return [x - size / 2, y - (window.innerHeight + 10 - size / 2)];
}

/** Start one ember from its source: at once, or with `stagger` some time in
 *  the next EMBER_STAGGER_MS, so a batch does not leave as one line. */
function spawnEmber(
    container: HTMLElement,
    palette: readonly string[],
    origin: StarOrigin | null,
    stagger: boolean,
    gaze: StarOrigin | null = null
): void {
    const delay = stagger ? Math.random() * EMBER_STAGGER_MS : 0;
    if (origin) spawnStarEmber(container, palette, origin, delay);
    else if (gaze) spawnGazeEmber(container, palette, gaze, delay);
    else spawnRisingEmber(container, palette, delay);
}

/**
 * One ember out of the gazing orb: it lights on the orb's face, in front of
 * it, and rises from there the way a spark leaves a fire, fanned to either
 * side, shrinking and dimming at the rising embers' pace. One flight each,
 * like the star embers, so the next leaves from wherever the orb is by then.
 */
function spawnGazeEmber(
    container: HTMLElement,
    palette: readonly string[],
    origin: StarOrigin,
    delay: number
): void {
    const { span, size } = emberSpan(EMBER_SIZE_RANGE[state.level] ?? 0, palette);
    span.style.left = '0';
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Evenly over a disc inside the face.
    const at = Math.random() * Math.PI * 2;
    const out = origin.radius * GAZE_START_RADIUS * Math.sqrt(Math.random());
    const sx = origin.x + Math.cos(at) * out;
    const sy = origin.y + Math.sin(at) * out;
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * GAZE_FAN;
    const reach = exitDistance(sx, sy, angle, w, h) + STAR_OVERSHOOT_PX;
    const dur = Math.max(4, (reach / (0.95 * h)) * (10 + Math.random() * 20));
    const endScale = Math.max(0, 1 - (EMBER_SHRINK_RATE * dur) / size).toFixed(3);
    // Lit while it is still on the face.
    const litBy = Math.min(0.2, (origin.radius * 0.35) / reach);
    const [x0, y0] = offsetToPoint(sx, sy, size);
    const x1 = x0 + Math.cos(angle) * reach;
    const y1 = y0 + Math.sin(angle) * reach;

    const anim = span.animate(
        [
            { transform: `translate(${x0}px, ${y0}px) scale(0.5)`, opacity: 0 },
            { opacity: 0.9, offset: litBy },
            { transform: `translate(${x1}px, ${y1}px) scale(${endScale})`, opacity: 0 },
        ],
        { duration: dur * 1000, delay, easing: 'linear' }
    );
    // White-hot on the face, where its own amber would show as a dark speck,
    // and cooled to its colour by the time it is clear of the orb.
    const dot = span.firstElementChild as HTMLElement;
    const glow = Math.round(3 + size);
    dot.animate(
        [
            { background: GAZE_HOT, boxShadow: `0 0 ${glow + 2}px ${Math.round(size * 0.6)}px ${hexGlow(GAZE_HOT)}` },
            { background: GAZE_HOT, boxShadow: `0 0 ${glow + 2}px ${Math.round(size * 0.6)}px ${hexGlow(GAZE_HOT)}`, offset: 0.4 },
            { background: dot.style.background, boxShadow: dot.style.boxShadow },
        ],
        { duration: dur * 1000 * litBy * GAZE_COOL_SPAN, delay, fill: 'backwards' }
    );
    container.appendChild(span);
    anim.onfinish = () => {
        const retired = span.dataset['finishing'];
        span.remove();
        if (!retired) fitEmbers(false);
    };
    trackEmber(span, anim, {
        left: 0,
        size,
        path: [
            [0, x0, y0, 0],
            [1, x1, y1, 0],
        ],
    });
}

/**
 * One ember of the rainbow orb's starfield: the rising flight turned inside
 * out. It starts unlit just inside the orb's rim and comes out in its own
 * direction at the rising embers' pace, growing and brightening until it is
 * past the edge of the screen. One flight each, and the next sets out from
 * wherever the orb is by then (it can be dragged).
 */
function spawnStarEmber(
    container: HTMLElement,
    palette: readonly string[],
    origin: StarOrigin,
    delay: number
): void {
    const { span, size } = emberSpan(EMBER_SIZE_RANGE[state.level] ?? 0, palette);
    span.style.left = '0';
    const w = window.innerWidth;
    const h = window.innerHeight;
    const angle = Math.random() * Math.PI * 2;
    const from = origin.radius * STAR_START_RADIUS;
    const reach = Math.max(
        from + STAR_OVERSHOOT_PX,
        exitDistance(origin.x, origin.y, angle, w, h) + STAR_OVERSHOOT_PX
    );
    // The rising flight's 95vh in 10-30s.
    const dur = ((reach - from) / (0.95 * h)) * (10 + Math.random() * 20);
    const startScale = Math.max(STAR_MIN_SCALE, 1 - (EMBER_SHRINK_RATE * dur) / size).toFixed(3);
    const [cx, cy] = offsetToPoint(origin.x, origin.y, size);
    const x0 = cx + Math.cos(angle) * from;
    const y0 = cy + Math.sin(angle) * from;
    const x1 = cx + Math.cos(angle) * reach;
    const y1 = cy + Math.sin(angle) * reach;

    const anim = span.animate(
        [
            { transform: `translate(${x0}px, ${y0}px) scale(${startScale})`, opacity: 0 },
            { opacity: 0.7, offset: STAR_LIT_BY },
            { transform: `translate(${x1}px, ${y1}px) scale(1)`, opacity: 0.7 },
        ],
        { duration: dur * 1000, delay, easing: STAR_EASING }
    );
    container.appendChild(span);
    // Unless it was retired meanwhile, the count is one short now and
    // fitEmbers sends the next out from the orb.
    anim.onfinish = () => {
        const retired = span.dataset['finishing'];
        span.remove();
        if (!retired) fitEmbers(false);
    };
    // Linear between keyframes: the easing is already in the progress the
    // stir reads.
    trackEmber(span, anim, {
        left: 0,
        size,
        path: [
            [0, x0, y0, 0],
            [1, x1, y1, 0],
        ],
    });
}

function spawnRisingEmber(container: HTMLElement, palette: readonly string[], delay: number): void {
    const { span, size, left } = emberSpan(EMBER_SIZE_RANGE[state.level] ?? 0, palette);

    const dur = 10 + Math.random() * 20; // 10-30s for speed variety
    const drift = Math.round(-30 + Math.random() * 60);
    const endScale = Math.max(0, 1 - (EMBER_SHRINK_RATE * dur) / size).toFixed(3);

    const anim = span.animate(
        [
            { transform: 'translateY(0) translateX(0) scale(1)', opacity: 0, offset: 0 },
            {
                transform: `translateY(-5vh) translateX(${Math.round(drift * 0.06)}px) scale(0.97)`,
                opacity: 0.7,
                offset: 0.06,
            },
            {
                transform: `translateY(-95vh) translateX(${drift}px) scale(${endScale})`,
                opacity: 0,
                offset: 1.0,
            },
        ],
        {
            duration: dur * 1000,
            delay,
            iterations: Infinity,
            easing: 'linear',
        }
    );

    container.appendChild(span);
    // The same keyframes, for the stir to find the ember without reading layout.
    trackEmber(span, anim, {
        left: left / 100,
        size,
        path: [
            [0, 0, 0, 0],
            [0.06, Math.round(drift * 0.06), 0, -5],
            [1, drift, 0, -95],
        ],
        // Under 2% opacity on the fade in (to 0.7 by 0.06) and the fade out
        // (to 0 at the end): a pushed ember's offset comes off there unseen.
        quiet: [0.06 * (0.02 / 0.7), 1 - 0.94 * (0.02 / 0.7)],
    });
}

/** A change of mode: every ember burns out, and a new field sets out from
 *  the new source. */
function regenerateEmbers(): void {
    gracefullyEndEmbers();
    fitEmbers();
}

/** A burst of embers that fly once and burn out: up from the bottom of the
 *  screen, or out of the gazing orb while there is one (from behind it when
 *  it is the rainbow). */
export function burstEmbers(count: number): void {
    const container = existingContainer();
    if (!container) return;
    const palette = emberPalette();
    const origin = starOrigin() ?? gazeOrigin();
    const w = window.innerWidth;
    const h = window.innerHeight;
    container.classList.add('active');

    for (let i = 0; i < count; i++) {
        const { span, size, left } = emberSpan(EMBER_SIZE_RANGE[EMBER_EGG_LEVEL]!, palette);
        span.dataset['burst'] = '1';

        const dur = 2 + Math.random() * 3;
        // Where it starts, as a translate from its resting place, and how far
        // it goes from there: 40-100% of the way up the screen, or of the way
        // from the orb to the screen's edge.
        const far = 0.4 + Math.random() * 0.6;
        let startX = 0;
        let startY = 0;
        let driftX: number;
        let driftY: number;
        if (origin) {
            span.style.left = '0';
            [startX, startY] = offsetToPoint(origin.x, origin.y, size);
            const angle = Math.random() * Math.PI * 2;
            const reach = far * exitDistance(origin.x, origin.y, angle, w, h);
            driftX = Math.cos(angle) * reach;
            driftY = Math.sin(angle) * reach;
        } else {
            driftX = -60 + Math.random() * 120;
            driftY = -h * far;
        }
        const at = (f: number): [number, number] => [startX + driftX * f, startY + driftY * f];
        const [midX, midY] = at(0.3);
        const [endX, endY] = at(1);

        const anim = span.animate(
            [
                { transform: `translate(${startX}px,${startY}px) scale(1)`, opacity: 0.9, offset: 0 },
                { transform: `translate(${midX}px,${midY}px) scale(0.8)`, opacity: 0.7, offset: 0.3 },
                { transform: `translate(${endX}px,${endY}px) scale(0)`, opacity: 0, offset: 1.0 },
            ],
            {
                duration: dur * 1000,
                delay: Math.random() * 400,
                easing: 'ease-out',
                fill: 'forwards',
            }
        );

        container.appendChild(span);
        anim.onfinish = () => span.remove();
        // Linear between keyframes: the effect's ease-out is already in the
        // progress the stir reads.
        trackEmber(span, anim, {
            left: origin ? 0 : left / 100,
            size,
            path: [
                [0, startX, startY, 0],
                [0.3, midX, midY, 0],
                [1, endX, endY, 0],
            ],
        });
    }
    startStirring(container);
}

function levelCap(): number {
    return state.eggUnlocked ? EMBER_EGG_LEVEL : EMBER_TOP_LEVEL;
}

/** Light the flames up to the level, in whichever view shows them. */
function fillBlocks(root: ParentNode = document): void {
    root.querySelectorAll<HTMLElement>('.ember-block').forEach((block, i) =>
        block.classList.toggle('filled', i < state.level)
    );
}

export function setEmberLevel(level: number): void {
    state.level = Math.max(0, Math.min(level, levelCap()));
    fillBlocks();
    fitEmbers();
}

/** Keep the level for the next session. The egg's is never kept. */
function saveLevel(): void {
    try {
        localStorage.setItem(STORAGE_KEY, String(Math.min(state.level, EMBER_TOP_LEVEL)));
    } catch {
        /* ignore */
    }
}

/** Embers on or off as a whole (the spoken command). On comes back at the
 *  level they last had, and the choice is saved like a press of +/-. */
let levelBeforeOff = 1;
export function setEmbersOn(on: boolean): void {
    // Asked for while the timer has them going out: they come back.
    const ebbed = on && ebbShare < 1 && !ebbHeld;
    holdEbb();
    if (on === state.level > 0) {
        if (ebbed) fitEmbers();
        return;
    }
    if (!on) levelBeforeOff = state.level;
    setEmberLevel(on ? Math.max(1, levelBeforeOff) : 0);
    saveLevel();
}

export function getEmberLevel(): number {
    return state.level;
}

/** The orb went rainbow (pass it) or back (null): the embers take its palette
 *  and fly as its starfield. */
export function setRainbow(orb: HTMLElement | null): void {
    rainbowOrb = orb;
    state.rainbow = orb !== null;
    document
        .querySelectorAll<HTMLElement>('.ember-blocks')
        .forEach((el) => el.classList.toggle('rainbow', state.rainbow));
    regenerateEmbers();
}

/** Gazing began on this orb, or ended (null): the embers come out of it, or
 *  go back to rising from the bottom of the screen. The orb glides to the
 *  middle first (kasina.ts, 600ms), so the new field waits for it. */
export function setGazeOrb(orb: HTMLElement | null): void {
    gazeOrb = orb;
    if (gazeSettle) clearTimeout(gazeSettle);
    gazeSettle = null;
    if (orb) {
        gazeSettle = setTimeout(() => {
            gazeSettle = null;
            regenerateEmbers();
        }, GAZE_SETTLE_MS);
    } else {
        regenerateEmbers();
    }
}

/** Wire +/- buttons and the per-block click handler onto a freshly rendered
 *  ember-control widget. Scopes by element refs, so call once per view mount. */
export function wireEmberControls(root: ParentNode): void {
    const minus = root.querySelector<HTMLButtonElement>('#ember-minus');
    const plus = root.querySelector<HTMLButtonElement>('#ember-plus');
    const blocks = root.querySelector<HTMLElement>('#ember-blocks');
    if (!minus || !plus || !blocks) return;

    let eggClicks: number[] = [];
    // The egg's flame grows in where + was, pushing + along: a finger still
    // tapping + lands on the new flame, and a tap on the lit top flame turns
    // the embers off. Taps on the flames wait until this time.
    let flamesTakeTapsAt = 0;

    function shakeBlocks(): void {
        blocks!.classList.remove('shake');
        // eslint-disable-next-line @typescript-eslint/no-unused-expressions
        blocks!.offsetHeight; // reflow to restart animation
        blocks!.classList.add('shake');
    }

    const eggBlock = (): HTMLElement | null =>
        blocks.querySelector<HTMLElement>(`[data-level="${EMBER_EGG_LEVEL}"]`);

    function unlockEgg(): void {
        state.eggUnlocked = true;
        markEggFound('fire');
        flamesTakeTapsAt = Date.now() + EGG_SETTLE_MS;
        if (!eggBlock()) {
            blocks!.insertAdjacentHTML('beforeend', emberBlockHTML(EMBER_EGG_LEVEL, 'growing'));
        }
        setTimeout(() => {
            eggBlock()?.classList.remove('growing');
            setEmberLevel(EMBER_EGG_LEVEL);
            saveLevel();
            burstEmbers(100);
        }, 400);
    }

    minus.addEventListener('click', () => {
        holdEbb();
        setEmberLevel(state.level - 1);
        saveLevel();
    });

    plus.addEventListener('click', () => {
        holdEbb();
        if (state.level < levelCap()) {
            setEmberLevel(state.level + 1);
            saveLevel();
            return;
        }
        if (!state.eggUnlocked) {
            shakeBlocks();
            const now = Date.now();
            eggClicks.push(now);
            eggClicks = eggClicks.filter((t) => now - t < 2500);
            if (eggClicks.length >= 4) {
                eggClicks = [];
                unlockEgg();
            }
        }
    });

    blocks.addEventListener('click', (e) => {
        const block = (e.target as HTMLElement).closest<HTMLElement>('.ember-block');
        if (!block || Date.now() < flamesTakeTapsAt) return;
        const clicked = parseInt(block.dataset['level'] ?? '0', 10);
        holdEbb();
        setEmberLevel(clicked === state.level ? 0 : clicked);
        saveLevel();
    });

    // Reflect current state on the just-rendered blocks.
    blocks.classList.toggle('rainbow', state.rainbow);
    fillBlocks(blocks);
}
