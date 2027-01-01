/**
 * A session keeps the screen on (wakelock.ts) while nobody looks at it. On a
 * phone or tablet running on battery, go black after a few minutes without a
 * touch, and come back at the next one.
 *
 * Black is a cover over the page, which on an OLED panel is the pixels off. The
 * phone apps also drop the brightness (ScreenDimPlugin.java / .swift), for the
 * LCD panels where black is still a lit backlight.
 *
 * Only where the device says it is discharging: the Battery Status API, or in
 * the iOS app, whose WebKit has none, the plugin. Neither (iOS browsers,
 * Firefox) means we cannot tell, and a screen that blacks out on a charger is a
 * surprise that saves nothing.
 */

import { capacitorPlatform, isCapacitor } from './is-desktop.js';
import { t } from './i18n.js';
import { trackOverlay } from './overlay-stack.js';

export const DIM_AFTER_MS = 3 * 60_000;
/** How long the hint shows at full brightness, for whoever is looking as the
 *  black comes up, before the brightness drops under it. */
export const HINT_MS = 5000;
/** How often the hint sets off for a new spot, so no OLED pixels stay lit for
 *  a whole sit. Matches its transform transition in app-base.css. */
export const DRIFT_MS = 60_000;
/** How far it wanders from the middle either way, as a share of the screen. */
const DRIFT_X = 0.15;
const DRIFT_Y = 0.2;

interface BatteryLike {
    charging: boolean;
    addEventListener(type: 'chargingchange', listener: () => void): void;
}

/** The iOS plugin's reading. No `charging`: iOS can't say. */
interface BatteryReading {
    charging?: boolean;
}

interface ScreenDimPlugin {
    setDimmed(options: { dimmed: boolean }): Promise<void>;
    /** iOS only, as is the event: Android's WebView has getBattery. */
    battery(): Promise<BatteryReading>;
    addListener(event: 'batteryChange', listener: (reading: BatteryReading) => void): Promise<unknown>;
}

let active = false;
let onBattery = false;
let installed = false;
let cover: HTMLElement | null = null;
let untrackCover: (() => void) | null = null;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let hintTimer: ReturnType<typeof setTimeout> | null = null;
let driftTimer: ReturnType<typeof setInterval> | null = null;

// Wrapped in an object: a Capacitor plugin proxy answers every property read,
// `then` included, so a promise resolved WITH one calls a native method named
// "then" and never settles.
let pluginLoad: Promise<{ plugin: ScreenDimPlugin }> | null = null;
let nativeWanted = false;

function loadPlugin(): Promise<{ plugin: ScreenDimPlugin }> {
    pluginLoad ??= import('@capacitor/core').then((core) => ({
        plugin: core.registerPlugin<ScreenDimPlugin>('ScreenDim'),
    }));
    return pluginLoad;
}

async function setNativeDim(dimmed: boolean): Promise<void> {
    if (!isCapacitor()) return;
    nativeWanted = dimmed;
    try {
        const { plugin } = await loadPlugin();
        // The latest ask, not this call's: a tap can brighten during the import.
        await plugin.setDimmed({ dimmed: nativeWanted });
        // Grey that read fine a moment ago is lost at 1% brightness: lift it.
        cover?.classList.toggle('backlight-down', nativeWanted);
    } catch {
        // The cover works without it.
    }
}

function arm(): void {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (!active || !onBattery || cover) return;
    idleTimer = setTimeout(dim, DIM_AFTER_MS);
}

function dim(): void {
    idleTimer = null;
    if (!active || !onBattery || cover || document.visibilityState !== 'visible') return;
    // Kasina gazing (kasina.ts) is the one part of a session that is looked at.
    if (document.querySelector('.kasina-active')) {
        arm();
        return;
    }
    const el = document.createElement('div');
    el.className = 'screen-dim';
    el.setAttribute('role', 'button');
    const hint = document.createElement('span');
    hint.className = 'screen-dim-hint';
    hint.textContent = t('Screen dimmed, tap to brighten');
    el.appendChild(hint);
    // click, not pointerdown: the cover has to outlive the whole tap, or its
    // second half hits whatever button was underneath.
    el.addEventListener('click', brighten);
    document.body.appendChild(el);
    cover = el;
    // Android's back wakes it like a tap, rather than acting unseen beneath.
    untrackCover = trackOverlay(el, brighten);
    // Lay it out transparent first, or there is nothing to fade from.
    void el.offsetWidth;
    el.classList.add('visible');
    hintTimer = setTimeout(() => {
        hintTimer = null;
        void setNativeDim(true);
    }, HINT_MS);
    driftTimer = setInterval(() => {
        // Never past the edge: on a narrow phone the line is most of the width.
        const w = el.clientWidth;
        const h = el.clientHeight;
        const maxX = Math.min(w * DRIFT_X, Math.max(0, (w - hint.offsetWidth) / 2));
        const maxY = Math.min(h * DRIFT_Y, Math.max(0, (h - hint.offsetHeight) / 2));
        const x = (Math.random() * 2 - 1) * maxX;
        const y = (Math.random() * 2 - 1) * maxY;
        hint.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }, DRIFT_MS);
}

function brighten(): void {
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = null;
    if (driftTimer) clearInterval(driftTimer);
    driftTimer = null;
    if (cover) {
        cover.remove();
        cover = null;
        untrackCover?.();
        untrackCover = null;
        void setNativeDim(false);
    }
    arm();
}

function install(): void {
    if (installed) return;
    installed = true;
    window.addEventListener('pointerdown', () => arm(), { capture: true, passive: true });
    window.addEventListener('keydown', () => (cover ? brighten() : arm()), { capture: true });
    // Back from a lock or another app: someone is looking at it.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') brighten();
    });
    // Android's WebView sends no visibilitychange across a lock, only this.
    // Without it the count ran on from before the lock, and the screen went
    // black moments after the unlock.
    if (isCapacitor()) {
        void import('@capacitor/app')
            .then(({ App }) =>
                App.addListener('appStateChange', ({ isActive }) => {
                    if (isActive) brighten();
                })
            )
            .catch(() => {});
    }
    void watchBattery((charging) => {
        onBattery = !charging;
        brighten();
    }).catch(() => {});
}

/** Calls back with the state now and on every change; never, where it can't be read. */
async function watchBattery(onChange: (charging: boolean) => void): Promise<void> {
    if (capacitorPlatform() === 'ios') {
        const { plugin } = await loadPlugin();
        const heard = ({ charging }: BatteryReading): void => onChange(charging ?? true);
        await plugin.addListener('batteryChange', heard);
        heard(await plugin.battery());
        return;
    }
    const nav = navigator as unknown as { getBattery?: () => Promise<BatteryLike> };
    const battery = await nav.getBattery?.();
    if (!battery) return;
    battery.addEventListener('chargingchange', () => onChange(battery.charging));
    onChange(battery.charging);
}

/** Session start (wakelock.ts). A no-op off touch devices: a laptop on battery
 *  has its own display sleep, and its screen is what the user is working at. */
export function startScreenDim(): void {
    if (active) return;
    if (typeof matchMedia !== 'function' || !matchMedia('(pointer: coarse)').matches) return;
    active = true;
    install();
    arm();
}

/** Session end: light the screen and stop counting. */
export function stopScreenDim(): void {
    if (!active) return;
    active = false;
    brighten();
}
