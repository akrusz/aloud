/**
 * Ember particles - ambient background animation. Easter egg: four presses of +
 * at the top level unlock one more, with a 100-particle burst.
 *
 * Renders into a single fixed container at body level so particles persist
 * across view changes. Controls live in views that expose them - currently only
 * the session view. A moving pointer or a shaken phone stirs them (ember-stir.ts).
 */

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
const EMBER_COLORS_DARK: readonly string[] = ['#e8a840', '#d4873a', '#c07830', '#e0a038', '#cc8030'];
const EMBER_COLORS_LIGHT: readonly string[] = ['#fed025', '#f6b818', '#fcc430', '#f0a80e', '#f8c020'];
const EMBER_COLORS_RAINBOW: readonly string[] = [
    '#f798ba', '#f4ac8f', '#f5e38f', '#9ce6ca', '#90ddf0', '#bba8f0', '#e892d5',
];
const EMBER_SHRINK_RATE = 0.3; // px/s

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

interface EmberState {
    level: number;
    /** Whether the easter egg's level has been unlocked this session
     *  (mountEmberContainer starts each one without it). */
    eggUnlocked: boolean;
    /** Whether the orb is in rainbow mode (changes the palette). */
    rainbow: boolean;
}

const state: EmberState = {
    level: 1,
    eggUnlocked: false,
    rainbow: false,
};

let containerEl: HTMLElement | null = null;
let levelLoaded = false;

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

/** Called by the session view on mount. */
export function mountEmberContainer(): void {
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
    setEmberLevel(state.level);
    window.addEventListener('resize', onResize, { passive: true });
}

/** Session view unmount - clears particles + container. */
export function unmountEmberContainer(): void {
    window.removeEventListener('resize', onResize);
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = null;
    stopStirring();
    const el = existingContainer();
    if (el) el.remove();
    containerEl = null;
}

let resizeTimer: ReturnType<typeof setTimeout> | null = null;
function onResize(): void {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        resizeTimer = null;
        fitEmbersToWidth();
    }, EMBER_RESIZE_SETTLE_MS);
}

/** After a resize, start or retire the few embers the new width calls for,
 *  leaving the rest in flight: their `left` is a percentage, so they spread
 *  with the window on their own. */
function fitEmbersToWidth(): void {
    const container = existingContainer();
    if (!container || state.level === 0) return;
    const live = [
        ...container.querySelectorAll<HTMLElement>('.ember:not([data-finishing]):not([data-burst])'),
    ];
    const want = emberCount(state.level, window.innerWidth);
    if (want < live.length) {
        // One still waiting for its first flight is unseen and can just go;
        // retired, it would fly once more.
        const waiting = (el: HTMLElement): boolean =>
            el.getAnimations()[0]?.effect?.getComputedTiming().progress == null;
        live.sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
        live.slice(0, live.length - want).forEach((el) =>
            waiting(el) ? el.remove() : retireEmber(el, container)
        );
        return;
    }
    const palette = emberPalette();
    for (let i = live.length; i < want; i++) spawnEmber(container, palette);
}

/** Let one ember finish the flight it is on, then go. */
function retireEmber(el: HTMLElement, container: HTMLElement): void {
    if (el.dataset['finishing']) return;
    el.dataset['finishing'] = '1';
    const anims = el.getAnimations();
    if (anims.length === 0) {
        el.remove();
        return;
    }
    const a = anims[0]!;
    try {
        const timing = a.effect!.getTiming();
        const dur = Number(timing.duration);
        const delay = timing.delay ?? 0;
        const currentTime = Number(a.currentTime ?? 0);
        const elapsed = currentTime - delay;
        const iters = elapsed < 0 ? 1 : Math.floor(elapsed / dur) + 1;
        a.effect!.updateTiming({ iterations: iters });
        a.onfinish = () => {
            el.remove();
            if (state.level === 0 && !container.querySelector('.ember')) {
                container.classList.remove('active');
            }
        };
    } catch {
        el.remove();
    }
}

function gracefullyEndEmbers(): void {
    const container = existingContainer();
    if (!container) return;
    container.querySelectorAll<HTMLElement>('.ember').forEach((el) => retireEmber(el, container));
}

function emberPalette(): readonly string[] {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    return state.rainbow ? EMBER_COLORS_RAINBOW : isLight ? EMBER_COLORS_LIGHT : EMBER_COLORS_DARK;
}

/** One ember's element, sized, colored and set somewhere along the bottom
 *  (`left` in percent), before it has a flight. */
function emberSpan(
    sizeRange: number,
    palette: readonly string[]
): { span: HTMLElement; size: number; left: number } {
    const span = document.createElement('span');
    span.className = 'ember';
    const size = 2 + Math.random() * sizeRange;
    const color = palette[Math.floor(Math.random() * palette.length)]!;
    const glow = Math.round(3 + size);
    const left = 5 + Math.random() * 90;
    span.style.left = `${left}%`;
    span.style.width = `${size}px`;
    span.style.height = `${size}px`;
    span.style.background = color;
    span.style.boxShadow = `0 0 ${glow}px ${Math.round(size * 0.4)}px ${hexGlow(color)}`;
    return { span, size, left };
}

function spawnEmber(container: HTMLElement, palette: readonly string[]): void {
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
            delay: Math.random() * dur * 1000,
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

export function regenerateEmbers(): void {
    const container = existingContainer();
    if (!container) return; // no session view mounted
    gracefullyEndEmbers();
    if (state.level === 0) {
        stopStirring();
        if (!container.querySelector('.ember')) container.classList.remove('active');
        return;
    }
    container.classList.add('active');
    const count = emberCount(state.level, window.innerWidth);
    const palette = emberPalette();
    for (let i = 0; i < count; i++) spawnEmber(container, palette);
    startStirring(container);
}

export function burstEmbers(count: number): void {
    const container = existingContainer();
    if (!container) return;
    const palette = emberPalette();
    container.classList.add('active');

    for (let i = 0; i < count; i++) {
        const { span, size, left } = emberSpan(EMBER_SIZE_RANGE[EMBER_EGG_LEVEL]!, palette);
        span.dataset['burst'] = '1';

        const dur = 2 + Math.random() * 3;
        const driftX = -60 + Math.random() * 120;
        const driftY = -(window.innerHeight * 0.4) - Math.random() * (window.innerHeight * 0.6);

        const anim = span.animate(
            [
                { transform: 'translate(0,0) scale(1)', opacity: 0.9, offset: 0 },
                {
                    transform: `translate(${driftX * 0.3}px,${driftY * 0.3}px) scale(0.8)`,
                    opacity: 0.7,
                    offset: 0.3,
                },
                {
                    transform: `translate(${driftX}px,${driftY}px) scale(0)`,
                    opacity: 0,
                    offset: 1.0,
                },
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
            left: left / 100,
            size,
            path: [
                [0, 0, 0, 0],
                [0.3, driftX * 0.3, driftY * 0.3, 0],
                [1, driftX, driftY, 0],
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
    regenerateEmbers();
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
    if (on === state.level > 0) return;
    if (!on) levelBeforeOff = state.level;
    setEmberLevel(on ? Math.max(1, levelBeforeOff) : 0);
    saveLevel();
}

export function getEmberLevel(): number {
    return state.level;
}

export function setRainbow(rainbow: boolean): void {
    state.rainbow = rainbow;
    document
        .querySelectorAll<HTMLElement>('.ember-blocks')
        .forEach((el) => el.classList.toggle('rainbow', rainbow));
    regenerateEmbers();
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
        setEmberLevel(state.level - 1);
        saveLevel();
    });

    plus.addEventListener('click', () => {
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
        setEmberLevel(clicked === state.level ? 0 : clicked);
        saveLevel();
    });

    // Reflect current state on the just-rendered blocks.
    blocks.classList.toggle('rainbow', state.rainbow);
    fillBlocks(blocks);
}
