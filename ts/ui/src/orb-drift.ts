/**
 * The gazed orb floats: a phone tilted or moved carries it a few px the way
 * the embers go (ember-stir.ts, the same reading of the motion), and it comes
 * back to its place. It writes the CSS `translate` property, which composes
 * with the orb's pulse and its drag. Like the embers' it asks no permission,
 * so Android gets it and iOS nothing yet; under reduced motion it stays put.
 */

import { createSlosh, deviceToScreen, motionPull, screenAngle } from './ember-stir.js';

/** Px/s of orb speed per m/s of change in the pull: a 10 degree tilt takes it
 *  about 5 px, a 20 degree one nearly all the way. */
export const DRIFT_GAIN = 210;
/** How firmly it is drawn back, 1/s: higher brings it home sooner. It is
 *  damped to come back without swinging past. */
export const DRIFT_RETURN = 4;
/** The furthest it shows from its place, px, however hard the phone moves. */
export const DRIFT_MAX = 10;

/** Nearer and slower than this (px, px/s), it is home. */
const REST_PX = 0.05;
const REST_SPEED = 0.5;
/** Longest physics step, s. */
const MAX_STEP = 0.05;

export interface Drift {
    /** Add to its speed, px/s. */
    push(dvx: number, dvy: number): void;
    /** Move it on `dt` s. Where it shows, in px off its place, or null once
     *  it is home and still. */
    step(dt: number): [number, number] | null;
}

export function createDrift(): Drift {
    let x = 0;
    let y = 0;
    let vx = 0;
    let vy = 0;
    return {
        push(dvx, dvy) {
            vx += dvx;
            vy += dvy;
        },
        step(dt) {
            const w = DRIFT_RETURN;
            vx += (-w * w * x - 2 * w * vx) * dt;
            vy += (-w * w * y - 2 * w * vy) * dt;
            x += vx * dt;
            y += vy * dt;
            const far = Math.hypot(x, y);
            if (far < REST_PX && Math.hypot(vx, vy) < REST_SPEED) {
                x = y = vx = vy = 0;
                return null;
            }
            if (far === 0) return [0, 0];
            const shown = DRIFT_MAX * Math.tanh(far / DRIFT_MAX);
            return [(x * shown) / far, (y * shown) / far];
        },
    };
}

/** Let `orb` float with the phone until the returned function is called,
 *  which puts it back. `held` says when a finger has it. */
export function floatOrb(orb: HTMLElement, held: () => boolean): () => void {
    const still = (): void => {};
    if (typeof DeviceMotionEvent === 'undefined' || !window.matchMedia('(pointer: coarse)').matches) return still;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return still;
    const drift = createDrift();
    const slosh = createSlosh();
    let lastMotion = 0;
    let lastFrame = 0;
    let raf = 0;

    function frame(now: number): void {
        raf = 0;
        const dt = lastFrame ? Math.min(MAX_STEP, (now - lastFrame) / 1000) : 1 / 60;
        lastFrame = now;
        const at = drift.step(dt);
        if (!at) {
            lastFrame = 0;
            orb.style.translate = '';
            return;
        }
        orb.style.translate = `${at[0].toFixed(2)}px ${at[1].toFixed(2)}px`;
        raf = requestAnimationFrame(frame);
    }

    function onMotion(e: DeviceMotionEvent): void {
        const r = motionPull(e);
        if (!r) return;
        const dt = lastMotion ? Math.min(0.1, Math.max(0, (e.timeStamp - lastMotion) / 1000)) : 0;
        lastMotion = e.timeStamp;
        const [px, py] = slosh.feed(dt, r[0], r[1]);
        if ((px === 0 && py === 0) || dt === 0 || held()) return;
        const [sx, sy] = deviceToScreen(px, py, screenAngle());
        drift.push(-sx * DRIFT_GAIN * dt, -sy * DRIFT_GAIN * dt);
        if (!raf) raf = requestAnimationFrame(frame);
    }

    window.addEventListener('devicemotion', onMotion, { passive: true });
    return () => {
        window.removeEventListener('devicemotion', onMotion);
        if (raf) cancelAnimationFrame(raf);
        orb.style.translate = '';
    };
}
