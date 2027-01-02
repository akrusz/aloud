/**
 * Ember particles - ambient background animation, of the kind the theme's
 * choice calls for (particle-kinds.ts): petals or embers as before, or snow,
 * rain, fireflies, meteors and the rest. Easter egg: four presses of +
 * at the top level unlock one more, with a burst, and + there bursts again
 * (two at once at most).
 *
 * Renders into a single fixed container at body level so particles persist
 * across view changes. The control is in the session views and in Settings'
 * selector (visuals-stage.ts). A moving pointer or a tilted phone stirs them (ember-stir.ts).
 * The near ones fly in a layer of their own that is in front of the gazed orb
 * or candle; what is in the sky rather than flying (stars, meteors, lights, the
 * rain, the sea) is in one behind (particle-sky.ts, particle-rain.ts).
 * Beside the rainbow orb they are a starfield instead: out of it in every
 * direction, drawn over it, growing and brightening as they come
 * (spawnStarEmber).
 */

import { markEggFound } from './eggs.js';
import { startStirring, stirLayer, stirOffset, stopStirring, trackEmber, watchUp } from './ember-stir.js';
import type { GazeObject } from './gaze-object.js';
import { gazeChoice, gazeObject, gazing, litCampfire, parseGaze, pickGaze, setGazeObject } from './gaze-object.js';
import { t } from './i18n.js';
import type { Aurora } from './particle-aurora.js';
import { startAurora } from './particle-aurora.js';
import type { CandleBurn } from './candle.js';
import type { FlightScene, Launch } from './particle-flights.js';
import {
    LANTERN_DEFS,
    blowBubbles,
    blowSeeds,
    fireflyWave,
    spawnBubble,
    spawnFly,
    spawnLantern,
    spawnLeaf,
    spawnSeed,
    spawnSnow,
} from './particle-flights.js';
import type { ParticleChoice, ParticleFamily, ParticleKind, ParticleKindId } from './particle-kinds.js';
import { parseChoice, particleKind, resolveChoice } from './particle-kinds.js';
import { closeParticlePicker, toggleParticlePicker } from './particle-picker.js';
import type { Rain } from './particle-rain.js';
import { startRain } from './particle-rain.js';
import type { Sky } from './particle-sky.js';
import { createSky } from './particle-sky.js';
import type { Lamp, Waves } from './particle-waves.js';
import { startWaves } from './particle-waves.js';

/** The level the control's flames go up to, and the one the easter egg adds. */
const EMBER_TOP_LEVEL = 3;
const EMBER_EGG_LEVEL = EMBER_TOP_LEVEL + 1;
/** Embers at level 1 at EMBER_REF_WIDTH, and what each level up multiplies
 *  them by: 3, 9, 27, and 81 for the egg. Other widths scale it
 *  (emberCount). */
const EMBER_BASE = 3;
const EMBER_STEP = 3;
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
/** Light's embers are petals (the CSS's .is-petal). */
const EMBER_COLORS_LIGHT: readonly string[] = ['#e71f75', '#ff6a8e', '#f47a2a', '#ffc21a'];
/** A petal's size runs this much of an ember's range over the same 2px: drawn
 *  about three times as wide, the biggest were too big. */
const PETAL_SIZE_SHARE = 0.7;
/** How steeply petals come down on the breeze, in degrees under level. */
const PETAL_FALL_MIN = 22;
const PETAL_FALL_MAX = 48;
/** How far off the screen a petal starts and ends. */
const PETAL_MARGIN_PX = 30;
/** Straight pieces a petal's swaying path is made of. */
const PETAL_STEPS = 16;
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
/** How far from the orb's middle a star ember may start, of its radius: they
 *  are drawn over the orb (.ember-container.over-orb), scattered across its
 *  face, and come out of it. */
const STAR_START_WITHIN = 0.6;
/** The least a star ember starts at, of its full size, and how far along it
 *  is fully lit: any smaller or later and most of the field is too faint to
 *  see. */
const STAR_MIN_SCALE = 0.3;
const STAR_LIT_BY = 0.4;

const STORAGE_KEY = 'aloud-embers';
const CAMPFIRE_KEY = 'aloud-campfire';
const CAMPFIRE_LEVEL = 2;

/** The egg flame's growth (0.4s, ember-block-grow) and time for a run of
 *  taps on + to stop (wireEmberControls). */
const EGG_SETTLE_MS = 1500;

/** How many bursts may fly at once; a press of + past that shakes. Each kind
 *  says how long its burst takes to clear (ParticleKind.burstMs). */
const MAX_BURSTS = 2;
const STAR_BURST_MS = 3500;
/** Particles nearer than this (0 far, 1 near) fly in front of the gazed orb or
 *  candle (frontLayer). */
const NEAR_DEPTH = 0.55;
/** How long the rain takes to stop once it is no longer wanted: the last drops
 *  land and their rings fade. */
const RAIN_OUT_MS = 2500;
/** A downpour's length. */
const DOWNPOUR_MS = 8000;
/** How long the aurora takes to go out once it is no longer wanted, and a
 *  substorm's length. */
const AURORA_OUT_MS = 2100;
const SUBSTORM_MS = 9000;
/** The aurora's stars, per ember at level 2: the same field at every level. */
const AURORA_STARS = 5;
/** How long the sea takes to go out once it is no longer wanted (.ember-waves
 *  in app-base.css), and its big wave's time. */
const WAVES_OUT_MS = 1900;
const ROLLER_MS = 11000;

/** One level of the ember control: the kind's icon (a flame for embers, two
 *  petals for petals), that grows a little with its level (sized there by
 *  data-level), outlined when off and filled when on. */
export function emberBlockHTML(level: number, extraClass = ''): string {
    const cls = ['ember-block', level <= 1 ? 'filled' : '', extraClass].filter(Boolean).join(' ');
    return (
        `<span class="${cls}" data-level="${level}">` +
        `<svg viewBox="0 0 24 24" aria-hidden="true">${controlKind().icon}</svg>` +
        `</span>`
    );
}

/** What the control sets now, for its chip: the campfire has an icon of its
 *  own there, or it would pass for embers. */
function controlChoice(): { icon: string; label: string } {
    const { icon, name } = litCampfire() ? gazeChoice('fire') : controlKind();
    return { icon, label: `${t('Choose visuals')}: ${t(name)}` };
}

/** The chip before the level that shows what is on and opens the kind picker
 *  (particle-picker.ts). */
function emberKindButtonHTML(): string {
    const { icon, label } = controlChoice();
    return (
        `<button class="ember-kind-btn" id="ember-kind" type="button" aria-haspopup="dialog" aria-expanded="false" title="${label}" aria-label="${label}">` +
        `<svg class="ember-kind-icon" viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>` +
        `<svg class="ember-kind-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>`
    );
}

/** The default level flames. */
function emberBlocksHTML(): string {
    return Array.from({ length: EMBER_TOP_LEVEL }, (_, i) => emberBlockHTML(i + 1)).join('');
}

/** The level control: the kind chip, and the flames between − and +. */
export function emberLevelHTML(): string {
    return `<div class="ember-level" role="group" title="${t('Visuals')}" aria-label="${t('Visuals')}">
        ${emberKindButtonHTML()}
        <button class="ember-btn" id="ember-minus" type="button">−</button>
        <div class="ember-blocks" id="ember-blocks">${emberBlocksHTML()}</div>
        <button class="ember-btn" id="ember-plus" type="button">+</button>
    </div>`;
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
export function emberCount(level: number, width: number, ref = refWidth, step = EMBER_STEP): number {
    if (level < 1) return 0;
    const base = EMBER_BASE * step ** (Math.min(level, EMBER_EGG_LEVEL) - 1);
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
/** The kind in flight, while a session is up. */
let flown: ParticleKindId | null = null;
/** Each theme's choice of kind, and where a new one is kept (the session
 *  views give the settings and a way to save them). */
let choices: Record<ParticleFamily, ParticleChoice> = { day: 'season', night: 'season' };
let saveSettings: ((patch: Partial<ParticleSettings>) => void) | null = null;
/** The way the breeze blows, all session: 1 to the right, -1 to the left;
 *  and the rain's slant with it. */
let breeze: 1 | -1 = 1;
let slant = 0;
/** When each burst in flight will have mostly cleared (performance.now()). */
let bursts: number[] = [];
let sky: Sky | null = null;
let rain: Rain | null = null;
let rainOut: ReturnType<typeof setTimeout> | null = null;
let aurora: Aurora | null = null;
let auroraOut: ReturnType<typeof setTimeout> | null = null;
let waves: Waves | null = null;
let wavesOut: ReturnType<typeof setTimeout> | null = null;
let up: ReturnType<typeof watchUp> | null = null;
/** The rainbow orb, while there is one: where the star embers come from. */
let rainbowOrb: HTMLElement | null = null;

/** The rainbow orb on screen. */
interface StarOrigin {
    x: number;
    y: number;
    radius: number;
}

/** How far from the orb's middle one ember starts: anywhere on the inner part
 *  of its face, spread evenly over it. */
function starStart(origin: StarOrigin): number {
    return origin.radius * STAR_START_WITHIN * Math.sqrt(Math.random());
}

function starOrigin(): StarOrigin | null {
    if (!rainbowOrb?.isConnected) return null;
    const r = rainbowOrb.getBoundingClientRect();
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

/** The share of the level the timer leaves. */
function shareLeft(): number {
    return ebbHeld ? 1 : ebbShare;
}

/** How a gazed candle stands by a countdown (candle.ts): the share of it left
 *  to burn, and whether it is lit. It is whole and lit with no countdown, goes
 *  out as the time is up, and is lit again, a stub, once the session has gone
 *  on for `linesPast` lines. */
export function candleBurn(remainingSec: number | null, totalSec: number, linesPast: number): CandleBurn {
    if (remainingSec === null || totalSec <= 0) return { left: 1, lit: true };
    if (remainingSec <= 0) return { left: 0, lit: linesPast > EMBER_RELIGHT_LINES };
    return { left: Math.min(1, remainingSec / totalSec), lit: true };
}

/** The candle, or the campfire, by the running session's countdown. */
export function candleNow(): CandleBurn {
    return candleBurn(ebbTimer?.remainingSec() ?? null, ebbTimer?.timerTotalSec() ?? 0, linesPastTime);
}

/** The kind that flies: the rainbow orb's stars, or the kind in flight. */
type Flying = ParticleKindId | 'stars';

function family(): ParticleFamily {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'day' : 'night';
}

/** The kind the theme's choice comes to today. */
function chosenKind(): ParticleKindId {
    const fam = family();
    return resolveChoice(choices[fam], fam);
}

function flying(): Flying {
    return state.rainbow ? 'stars' : (flown ?? chosenKind());
}

/** The kind whose icon the level control shows: flames while it feeds a
 *  campfire. */
function controlKind(): ParticleKind {
    return particleKind(litCampfire() ? 'embers' : (flown ?? chosenKind()));
}

function wantedEmbers(kind: Flying = flying()): number {
    const w = window.innerWidth;
    const k = kind === 'stars' ? null : particleKind(kind);
    const density = k ? k.density : 1;
    if (!density) return 0;
    const full = emberCount(state.level, w, refWidth, k?.step) * density;
    return state.level > 0 ? Math.round(full * shareLeft()) : 0;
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
    if (remaining === null || remaining > 0) return;
    // Counted while the embers are held too: the candle goes by it.
    if (++linesPastTime <= EMBER_RELIGHT_LINES || ebbHeld) return;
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

/** What the settings hold for the particles (AppSettings). */
export interface ParticleSettings {
    particlesDay: ParticleChoice;
    particlesNight: ParticleChoice;
    gazeObject: GazeObject;
}

export interface EmberMount {
    /** The session's clock: the embers go out over a timer's last stretch. */
    timer?: EmberTimer;
    settings?: ParticleSettings;
    /** Keep a choice made on the level control's picker. */
    save?(patch: Partial<ParticleSettings>): void;
}

/** Called by the session views and Settings' selector on mount. */
export function mountEmberContainer(opts: EmberMount = {}): void {
    const { timer, settings, save } = opts;
    if (settings) {
        choices = {
            day: parseChoice(settings.particlesDay, 'day'),
            night: parseChoice(settings.particlesNight, 'night'),
        };
        setGazeObject(parseGaze(settings.gazeObject));
    }
    saveSettings = save ?? null;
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
    breeze = Math.random() < 0.5 ? 1 : -1;
    slant = (breeze * (6 + Math.random() * 6) * Math.PI) / 180;
    bursts = [];
    flown = chosenKind();
    sky = createSky(skyLayer(containerEl!));
    up = watchUp();
    refreshBlocks();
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
    closeParticlePicker();
    stopRain(0);
    stopAurora(0);
    stopWaves(0);
    sky?.clear();
    sky = null;
    up?.stop();
    up = null;
    const el = existingContainer();
    el?.parentElement
        ?.querySelectorAll(':scope > .ember-under, :scope > .ember-front, :scope > .ember-sky')
        .forEach((layer) => layer.remove());
    if (el) el.remove();
    containerEl = null;
    flown = null;
    saveSettings = null;
}

/** Behind the particles: what is in the sky rather than flying. */
function skyLayer(container: HTMLElement): HTMLElement {
    let layer = container.parentElement?.querySelector<HTMLElement>(':scope > .ember-sky') ?? null;
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'ember-sky';
        layer.innerHTML = LANTERN_DEFS;
        container.before(layer);
    }
    return layer;
}

/** The near particles' layer, in front of the gazed orb or candle while
 *  gazing (.ember-front in app-base.css), with the rest otherwise. */
function frontLayer(container: HTMLElement): HTMLElement {
    let layer = container.parentElement?.querySelector<HTMLElement>(':scope > .ember-front') ?? null;
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'ember-front';
        container.after(layer);
        stirLayer(layer);
    }
    return layer;
}

function layerFor(z: number, container: HTMLElement): HTMLElement {
    return z > NEAR_DEPTH ? frontLayer(container) : container;
}

/** Every particle flying, in all its layers, that matches `selector`. */
function inFlight(selector: string): HTMLElement[] {
    const container = existingContainer();
    if (!container) return [];
    const parent = container.parentElement;
    const layers = [container, ...(parent ? parent.querySelectorAll<HTMLElement>(':scope > .ember-front, :scope > .ember-under') : [])];
    return layers.flatMap((layer) => [...layer.querySelectorAll<HTMLElement>(selector)]);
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
    const kind = flying();
    fitSky(kind, container);
    const live = inFlight(':scope > .ember:not([data-finishing]):not([data-burst])');
    const want = wantedEmbers(kind);
    if (want < live.length) {
        // The biggest first: a higher level's embers run bigger, so what is
        // left looks like the level come down to.
        live.sort((a, b) => parseFloat(b.style.width) - parseFloat(a.style.width));
        live.slice(0, live.length - want).forEach((el) => retireEmber(el, container));
    } else if (want > live.length) {
        container.classList.add('active');
        const palette = emberPalette();
        const origin = starOrigin();
        const sc = flightScene(container);
        for (let i = live.length; i < want; i++) {
            spawnEmber(kind, sc, container, palette, origin, stagger, [i - live.length, want - live.length]);
        }
        startStirring(container);
    }
    if (state.level === 0) {
        stopStirring();
        if (!container.querySelector('.ember')) container.classList.remove('active');
    }
}

/** What the kind puts in the sky, at the level and the timer's share: the
 *  night or winter sky under snow, the rain and its overcast, stars and
 *  meteors, string lights. */
function fitSky(kind: Flying, container: HTMLElement): void {
    const s = sky;
    if (!s) return;
    const level = state.level;
    const share = shareLeft();
    const w = window.innerWidth;
    const k = kind === 'stars' ? null : particleKind(kind);
    const atSea = kind === 'waves' && level > 0;
    s.nightSky((!!k?.nightSky || kind === 'aurora' || atSea) && family() === 'night');
    s.atSea(atSea);
    s.winterSky(!!k?.nightSky && family() === 'day');
    s.overcast(kind === 'rain' ? level : 0);
    if (kind === 'rain' && level > 0) {
        if (rainOut) clearTimeout(rainOut);
        rainOut = null;
        rain ??= startRain(skyLayer(container), slant, () => up?.angle() ?? 0);
        rain.set(level, share);
    } else if (rain && !rainOut) {
        stopRain(RAIN_OUT_MS);
    }
    const starry = kind === 'meteors' ? emberCount(level, w) * 5 : kind === 'aurora' || kind === 'waves' ? emberCount(2, w) * AURORA_STARS : 0;
    s.stars(level > 0 ? Math.round(starry * share) : 0);
    s.meteors(kind === 'meteors' ? level : 0, share);
    s.lights(kind === 'lights' ? level : 0, share);
    if (kind === 'aurora' && level > 0) {
        if (auroraOut) clearTimeout(auroraOut);
        auroraOut = null;
        aurora ??= startAurora(skyLayer(container), () => up?.angle() ?? 0);
        aurora.set(level, share);
    } else if (aurora && !auroraOut) {
        stopAurora(AURORA_OUT_MS);
    }
    if (kind === 'waves' && level > 0) {
        if (wavesOut) clearTimeout(wavesOut);
        wavesOut = null;
        waves ??= startWaves(skyLayer(container), () => up?.angle() ?? 0, gazedLight);
        waves.set(level, share);
    } else if (waves && !wavesOut) {
        stopWaves(WAVES_OUT_MS);
    }
}

/** Let the rain stop over `ms`, and take it down. */
function stopRain(ms: number): void {
    if (rainOut) clearTimeout(rainOut);
    rainOut = null;
    const r = rain;
    if (!r) return;
    if (!ms) {
        r.stop();
        rain = null;
        return;
    }
    r.set(0, 0);
    rainOut = setTimeout(() => {
        rainOut = null;
        r.stop();
        if (rain === r) rain = null;
    }, ms);
}

/** Let the aurora go out over `ms`, and take it down. */
function stopAurora(ms: number): void {
    if (auroraOut) clearTimeout(auroraOut);
    auroraOut = null;
    const a = aurora;
    if (!a) return;
    if (!ms) {
        a.stop();
        aurora = null;
        return;
    }
    a.set(0, 0);
    auroraOut = setTimeout(() => {
        auroraOut = null;
        a.stop();
        if (aurora === a) aurora = null;
    }, ms);
}

/** What is gazed at, as the sea's light: the orb, or a candle or campfire while
 *  it is lit. */
function gazedLight(): Lamp | null {
    const el = document.querySelector('.orb-kasina');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const bright = gazeObject() === 'orb' ? 1 : candleNow().lit ? 0.75 : 0;
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, bright };
}

/** Let the sea go out over `ms`, and take it down. */
function stopWaves(ms: number): void {
    if (wavesOut) clearTimeout(wavesOut);
    wavesOut = null;
    const v = waves;
    if (!v) return;
    if (!ms) {
        v.stop();
        waves = null;
        return;
    }
    v.set(0, 0);
    wavesOut = setTimeout(() => {
        wavesOut = null;
        v.stop();
        if (waves === v) waves = null;
    }, ms);
}

/** The scene the particle kinds' flights are made for (particle-flights.ts). */
function flightScene(container: HTMLElement): FlightScene {
    return {
        w: window.innerWidth,
        h: window.innerHeight,
        level: state.level,
        breeze,
        day: family() === 'day',
        launch: (p) => launch(p, container),
        place: (el, z) => {
            layerFor(z, container).appendChild(el);
        },
        all: inFlight,
        retire: (el) => retireEmber(el, container),
        later: (fn, ms) => {
            setTimeout(fn, ms);
        },
    };
}

/** Start a particle of the new kinds: its frames are its top-left on screen,
 *  and it rests 10px under the screen's bottom (.ember in app-base.css). */
function launch(p: Launch, container: HTMLElement): void {
    const base = window.innerHeight + 10 - p.height;
    if (p.burst) p.span.dataset['burst'] = '1';
    const anim = flier(p.span).animate(
        (p.line ?? p.frames).map((f) => ({
            offset: f.offset,
            opacity: f.opacity,
            transform: `translate(${f.x.toFixed(1)}px, ${(f.y - base).toFixed(1)}px)${f.tail ?? ''}`,
        })),
        p.timing
    );
    layerFor(p.z, container).appendChild(p.span);
    const pop = p.pop;
    anim.onfinish = () => {
        const done = p.burst || p.span.dataset['finishing'];
        if (pop && p.popsAtEnd && !done) {
            const end = p.frames[p.frames.length - 1]!;
            const [sx, sy] = stirOffset(p.span);
            pop(end.x + p.width / 2 + sx, end.y + p.height / 2 + sy);
        }
        p.span.remove();
        if (!done) fitEmbers(false);
    };
    // The stir takes the span as `height` square.
    const dx = (p.width - p.height) / 2;
    trackEmber(p.span, anim, {
        left: 0,
        size: p.height,
        path: p.frames.map((f) => [f.offset, f.x + dx, f.y - base, 0] as const),
        ...(pop && {
            touched: (x: number, y: number) => {
                anim.cancel();
                p.span.remove();
                pop(x, y);
                // Staggered: another rises from below in its own time, not
                // at once where it popped.
                if (!p.burst) fitEmbers();
            },
        }),
    });
}

/** The element whose animation is a particle's flight: the span in its box
 *  for the kinds of particle-flights.ts (`particle`), else the ember itself. */
function flier(el: HTMLElement): HTMLElement {
    return el.querySelector<HTMLElement>(':scope > .ember-fly') ?? el;
}

/** Burn one ember out where it is: its dot shrinks and dims on the way it
 *  was going, and then it is gone. */
function retireEmber(el: HTMLElement, container: HTMLElement): void {
    if (el.dataset['finishing']) return;
    el.dataset['finishing'] = '1';
    const dot = el.querySelector<HTMLElement>('.ember-dot');
    // One that has not set out yet is unseen.
    const waiting = flier(el).getAnimations()[0]?.effect?.getComputedTiming().progress == null;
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
    inFlight(':scope > .ember:not([data-burst])').forEach((el) => retireEmber(el, container));
}

function emberPalette(): readonly string[] {
    const kind = flying();
    return kind === 'stars' ? EMBER_COLORS_RAINBOW : kind === 'petals' ? EMBER_COLORS_LIGHT : EMBER_COLORS_DARK;
}

/** One ember's element, set somewhere along the bottom (`left` in percent),
 *  before it has a flight. The span flies; the dot inside it is what shows,
 *  so it can burn out (retireEmber) whatever the flight is doing to the span. */
function emberSpan(
    sizeRange: number,
    palette: readonly string[]
): { span: HTMLElement; size: number; left: number; z: number } {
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
    return { span, size, left, z: sizeRange ? (size - 2) / sizeRange : 0 };
}

function paintEmber(dot: HTMLElement, size: number, palette: readonly string[]): void {
    const color = palette[Math.floor(Math.random() * palette.length)]!;
    const glow = Math.round(3 + size);
    dot.style.background = color;
    const petal = palette === EMBER_COLORS_LIGHT;
    dot.classList.toggle('is-petal', petal);
    dot.classList.toggle('is-ember', !petal);
    if (petal) dot.style.setProperty('--turn', `${Math.round(Math.random() * 360)}deg`);
    dot.style.boxShadow = petal ? 'none' : `0 0 ${glow}px ${Math.round(size * 0.4)}px ${hexGlow(color)}`;
}

/** The theme changed, or a choice: what is in flight burns out and the kind
 *  now chosen sets out, unless it is the same; the rainbow's are the same on
 *  both themes. */
export function recolorEmbers(): void {
    if (!flown) return;
    const next = chosenKind();
    if (next === flown) return;
    flown = next;
    bursts = [];
    refreshBlocks();
    if (!state.rainbow) regenerateEmbers();
}

/** The level control's icons, colour and chip follow the kind. */
function refreshBlocks(): void {
    const k = controlKind();
    const lit = k.lit[family() === 'day' ? 0 : 1];
    document.querySelectorAll<HTMLElement>('.ember-blocks').forEach((blocks) => {
        blocks.style.setProperty('--ember-lit', lit);
        blocks.querySelectorAll('.ember-block svg').forEach((svg) => {
            svg.innerHTML = k.icon;
        });
    });
    const { icon, label } = controlChoice();
    document.querySelectorAll<HTMLElement>('.ember-kind-btn').forEach((btn) => {
        btn.style.setProperty('--ember-lit', lit);
        btn.title = label;
        btn.setAttribute('aria-label', label);
        btn.querySelector('.ember-kind-icon')!.innerHTML = icon;
    });
}

/** The translate that puts the middle of a `size` px ember on (x, y) from its
 *  resting place with `left: 0`: its left edge on the screen's, and 10px under
 *  the bottom (.ember in app-base.css). */
function offsetToPoint(x: number, y: number, size: number): [number, number] {
    return [x - size / 2, y - (window.innerHeight + 10 - size / 2)];
}

/** Start one particle of `kind` from its source: at once, or with `stagger`
 *  some time in the next EMBER_STAGGER_MS, so a batch does not leave as one
 *  line. `slot` is its place in the batch, [index, count]: sky lanterns,
 *  bubbles and dandelion seeds, slower than the stagger by far, spread theirs
 *  over a flight. */
function spawnEmber(
    kind: Flying,
    sc: FlightScene,
    container: HTMLElement,
    palette: readonly string[],
    origin: StarOrigin | null,
    stagger: boolean,
    slot: readonly [number, number] = [0, 1]
): void {
    const delay = stagger ? Math.random() * EMBER_STAGGER_MS : 0;
    if (origin) return spawnStarEmber(container, palette, origin, delay);
    switch (kind) {
        case 'stars':
        case 'embers':
            return spawnRisingEmber(container, palette, delay);
        case 'petals':
            return spawnPetal(container, palette, delay);
        case 'snow':
            return spawnSnow(sc, delay);
        case 'leaves':
            return spawnLeaf(sc, delay);
        case 'dandelion':
            return spawnSeed(sc, delay, stagger ? slot : null);
        case 'bubbles':
            return spawnBubble(sc, delay, stagger ? slot : null);
        case 'fireflies':
            return spawnFly(sc, delay);
        case 'lanterns':
            return spawnLantern(sc, delay, false, stagger ? slot : null);
        case 'meteors':
        case 'lights':
        case 'rain':
        case 'aurora':
        case 'waves':
            return;
    }
}

/** Where a petal comes onto a `w` x `h` screen, on a breeze blowing `way` and
 *  falling at `fall` radians under level, and how far it goes before it is off
 *  it again. `at` (0..1) picks the spot along the side the breeze comes from
 *  and then the top, each as long as it looks from the breeze, so petals cross
 *  every part of the screen alike. */
export function petalCourse(
    at: number,
    way: 1 | -1,
    fall: number,
    w: number,
    h: number
): { x: number; y: number; reach: number } {
    const side = h * Math.cos(fall);
    const top = w * Math.sin(fall);
    const along = at * (side + top);
    const fromLeft = along < side ? -PETAL_MARGIN_PX : ((along - side) / top) * w;
    const y = along < side ? (1 - along / side) * h : -PETAL_MARGIN_PX;
    const reach = Math.min(
        (w + PETAL_MARGIN_PX - fromLeft) / Math.cos(fall),
        (h + PETAL_MARGIN_PX - y) / Math.sin(fall)
    );
    return { x: way === 1 ? fromLeft : w - fromLeft, y, reach };
}

/**
 * One petal on the breeze: in over the side or the top, down across the screen
 * swaying a little, and off the far side or the foot, the same size all the
 * way. One flight each, then fitEmbers sends the next. In a `gust` (the egg's
 * burst) it goes by fast and no other follows.
 */
function spawnPetal(container: HTMLElement, palette: readonly string[], delay: number, gust = false): void {
    const range = EMBER_SIZE_RANGE[gust ? EMBER_EGG_LEVEL : state.level] ?? 0;
    const { span, size, z } = emberSpan(range * PETAL_SIZE_SHARE, palette);
    span.style.left = '0';
    if (gust) span.dataset['burst'] = '1';
    const h = window.innerHeight;
    const fall = ((PETAL_FALL_MIN + Math.random() * (PETAL_FALL_MAX - PETAL_FALL_MIN)) * Math.PI) / 180;
    const { x, y, reach } = petalCourse(Math.random(), breeze, fall, window.innerWidth, h);
    const [x0, y0] = offsetToPoint(x, y, size);
    // A screen's height in this long.
    const pace = gust ? 2 + Math.random() * 2 : 12 + Math.random() * 14;
    const dur = (reach / h) * pace;
    const sway = 8 + Math.random() * 16;
    const waves = Math.max(1, reach / (260 + Math.random() * 200));
    const phase = Math.random() * Math.PI * 2;
    const path = Array.from({ length: PETAL_STEPS + 1 }, (_, i): [number, number, number, number] => {
        const f = i / PETAL_STEPS;
        const off = sway * (Math.sin(phase + f * waves * Math.PI * 2) - Math.sin(phase));
        return [
            f,
            x0 + breeze * (Math.cos(fall) * reach * f + Math.sin(fall) * off),
            y0 + Math.sin(fall) * reach * f - Math.cos(fall) * off,
            0,
        ];
    });
    const anim = span.animate(
        path.map(([offset, px, py]) => ({
            transform: `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`,
            opacity: 0.75,
            offset,
        })),
        { duration: dur * 1000, delay }
    );
    layerFor(z, container).appendChild(span);
    anim.onfinish = () => {
        const done = gust || span.dataset['finishing'];
        span.remove();
        if (!done) fitEmbers(false);
    };
    trackEmber(span, anim, { left: 0, size, path });
}

/**
 * One ember of the rainbow orb's starfield: the rising flight turned inside
 * out. It starts unlit on the orb's face and comes out of it in its own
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
    const from = starStart(origin);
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
    const { span, size, left, z } = emberSpan(EMBER_SIZE_RANGE[state.level] ?? 0, palette);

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

    layerFor(z, container).appendChild(span);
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

/** Where the rainbow orb's burst is drawn: a layer of its own under the orb,
 *  beside the container, which is over it there (.ember-container.over-orb).
 *  A burst starts at the orb's middle fully lit, which looked wrong on its
 *  face, so it comes out from behind. */
function burstLayer(container: HTMLElement): HTMLElement {
    let layer = container.parentElement?.querySelector<HTMLElement>(':scope > .ember-under') ?? null;
    if (!layer) {
        layer = document.createElement('div');
        layer.className = 'ember-under';
        container.after(layer);
    }
    stirLayer(layer);
    return layer;
}

/** The kind's burst, unless two are flying already: then the control shakes
 *  (returns false). */
function burst(): boolean {
    const container = existingContainer();
    if (!container) return false;
    const now = performance.now();
    bursts = bursts.filter((end) => end > now);
    if (bursts.length >= MAX_BURSTS) return false;
    const kind = flying();
    bursts.push(now + (kind === 'stars' ? STAR_BURST_MS : particleKind(kind).burstMs));
    const sc = flightScene(container);
    const times = (n: number, fn: () => void): void => {
        for (let i = 0; i < n; i++) fn();
    };
    container.classList.add('active');
    switch (kind) {
        case 'stars':
        case 'petals':
        case 'embers':
            burstEmbers(100);
            break;
        case 'snow':
            times(130, () => spawnSnow(sc, 0, true));
            break;
        case 'rain':
            rain?.downpour(DOWNPOUR_MS);
            break;
        case 'leaves':
            times(60, () => spawnLeaf(sc, 0, true));
            break;
        case 'dandelion':
            blowSeeds(sc);
            break;
        case 'bubbles':
            blowBubbles(sc);
            break;
        case 'fireflies':
            fireflyWave(sc);
            break;
        case 'meteors':
            sky?.meteorShower(45);
            break;
        case 'lights':
            sky?.chase();
            break;
        case 'lanterns':
            times(30, () => spawnLantern(sc, 0, true));
            break;
        case 'aurora':
            aurora?.substorm(SUBSTORM_MS);
            break;
        case 'waves':
            waves?.roller(ROLLER_MS);
            break;
    }
    startStirring(container);
    return true;
}

/** A burst of embers that fly once and burn out: up from the bottom of the
 *  screen, or out from behind the rainbow orb while there is one. Petals come
 *  by in a gust. */
export function burstEmbers(count: number): void {
    const container = existingContainer();
    if (!container) return;
    const palette = emberPalette();
    const origin = starOrigin();
    const w = window.innerWidth;
    const h = window.innerHeight;
    container.classList.add('active');
    if (!origin && palette === EMBER_COLORS_LIGHT) {
        for (let i = 0; i < count; i++) spawnPetal(container, palette, Math.random() * 1500, true);
        startStirring(container);
        return;
    }
    const into = origin ? burstLayer(container) : container;

    for (let i = 0; i < count; i++) {
        const { span, size, left, z } = emberSpan(EMBER_SIZE_RANGE[EMBER_EGG_LEVEL]!, palette);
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

        (origin ? into : layerFor(z, container)).appendChild(span);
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
    const level = litCampfire() ? campfireLevel() : state.level;
    root.querySelectorAll<HTMLElement>('.ember-block').forEach((block, i) =>
        block.classList.toggle('filled', i < level)
    );
}

let fireLevel: number | null = null;
/** How much wood is on the campfire (campfire.ts), 0 for coals alone. It has a
 *  level of its own: while it is gazed at the control feeds it, and what flies
 *  stays as it was. */
export function campfireLevel(): number {
    if (fireLevel === null) {
        const saved = parseInt(localStorage.getItem(CAMPFIRE_KEY) ?? '', 10);
        fireLevel = Number.isNaN(saved) ? CAMPFIRE_LEVEL : Math.max(0, saved);
    }
    fireLevel = Math.min(fireLevel, levelCap());
    return fireLevel;
}

/** The level the control sets, and its burst: the campfire's while it is gazed
 *  at, the particles' otherwise. */
function controlLevel(): number {
    return litCampfire() ? campfireLevel() : state.level;
}

function setControlLevel(level: number): void {
    const campfire = litCampfire();
    if (!campfire) {
        setEmberLevel(level);
        saveLevel();
        return;
    }
    fireLevel = Math.max(0, Math.min(level, levelCap()));
    campfire.feed(fireLevel);
    fillBlocks();
    try {
        localStorage.setItem(CAMPFIRE_KEY, String(Math.min(fireLevel, EMBER_TOP_LEVEL)));
    } catch {
        /* ignore */
    }
}

function controlBurst(): boolean {
    const campfire = litCampfire();
    if (!campfire) return burst();
    campfire.flare();
    return true;
}

/** The control shows the campfire's flames while it is gazed at (kasina.ts). */
export function refreshLevelControl(): void {
    refreshBlocks();
    fillBlocks();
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
    bursts = [];
    document
        .querySelectorAll<HTMLElement>('.ember-blocks')
        .forEach((el) => el.classList.toggle('rainbow', state.rainbow));
    existingContainer()?.classList.toggle('over-orb', state.rainbow);
    regenerateEmbers();
}

/** Wire +/- buttons and the per-block click handler onto a freshly rendered
 *  ember-control widget. Scopes by element refs, so call once per view mount. */
export function wireEmberControls(root: ParentNode): void {
    const minus = root.querySelector<HTMLButtonElement>('#ember-minus');
    const plus = root.querySelector<HTMLButtonElement>('#ember-plus');
    const blocks = root.querySelector<HTMLElement>('#ember-blocks');
    const kindBtn = root.querySelector<HTMLButtonElement>('#ember-kind');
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
            setControlLevel(EMBER_EGG_LEVEL);
            controlBurst();
        }, 400);
    }

    minus.addEventListener('click', () => {
        if (!litCampfire()) holdEbb();
        setControlLevel(controlLevel() - 1);
    });

    plus.addEventListener('click', () => {
        if (!litCampfire()) holdEbb();
        if (controlLevel() < levelCap()) {
            setControlLevel(controlLevel() + 1);
            return;
        }
        if (state.eggUnlocked) {
            if (!controlBurst()) shakeBlocks();
            return;
        }
        shakeBlocks();
        const now = Date.now();
        eggClicks.push(now);
        eggClicks = eggClicks.filter((t) => now - t < 2500);
        if (eggClicks.length >= 4) {
            eggClicks = [];
            unlockEgg();
        }
    });

    blocks.addEventListener('click', (e) => {
        const block = (e.target as HTMLElement).closest<HTMLElement>('.ember-block');
        if (!block || Date.now() < flamesTakeTapsAt) return;
        const clicked = parseInt(block.dataset['level'] ?? '0', 10);
        if (!litCampfire()) holdEbb();
        setControlLevel(clicked === controlLevel() ? 0 : clicked);
    });

    kindBtn?.addEventListener('click', () => {
        const fam = family();
        toggleParticlePicker(kindBtn, {
            family: fam,
            choice: choices[fam],
            seasonal: particleKind(resolveChoice('season', fam)),
            gaze: gazing() ? gazeObject() : null,
            pick(choice) {
                choices[fam] = choice;
                saveSettings?.(fam === 'day' ? { particlesDay: choice } : { particlesNight: choice });
                recolorEmbers();
            },
            pickGaze(o) {
                pickGaze(o);
                saveSettings?.({ gazeObject: o });
            },
        });
    });

    // Reflect current state on the just-rendered blocks.
    blocks.classList.toggle('rainbow', state.rainbow);
    fillBlocks(blocks);
}
