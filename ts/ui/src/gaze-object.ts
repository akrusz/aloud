/**
 * What gazing puts in the middle of the screen: the orb, a candle on a
 * chamberstick (candle.ts) or a campfire (campfire.ts). The session views set
 * it from the settings, the level control's picker changes it and starts or
 * stops the gazing, and kasina.ts follows.
 */

import type { Campfire } from './campfire.js';

export type GazeObject = 'orb' | 'candle' | 'fire';

export interface GazeChoice {
    id: GazeObject;
    /** English, through t(). */
    name: string;
    /** Its picker icon (24 viewBox): `.f` paths fill. */
    icon: string;
}

const GAZE_CHOICES: readonly GazeChoice[] = [
    {
        id: 'orb',
        name: 'Orb',
        icon: '<circle cx="12" cy="12" r="9"/><circle class="f" cx="12" cy="12" r="4.5"/>',
    },
    {
        id: 'candle',
        name: 'Candle',
        icon: '<path class="f" d="M12 2.5c1.7 2.1 2.5 3.5 2.5 4.7a2.5 2.5 0 0 1-5 0c0-1.2.8-2.6 2.5-4.7z"/><path d="M9.5 12h5v9h-5zM5 21h14"/>',
    },
    {
        id: 'fire',
        name: 'Campfire',
        icon: '<path class="f" d="M12 2c.6 2.7 4.5 4.6 4.5 8.6a4.5 4.5 0 0 1-9 0c0-1.7.8-2.7 1.7-3.7.3 1.1.8 1.7 1.4 2C10.4 6.5 10.9 4 12 2z"/><path d="M3.5 16.5l17 4.5M20.5 16.5l-17 4.5"/>',
    },
];

let drawsFire: boolean | null = null;
/** Whether this device can draw the campfire: WebGL2 with half-float textures. */
function canDrawFire(): boolean {
    if (drawsFire === null) {
        const gl = document.createElement('canvas').getContext('webgl2');
        drawsFire = !!gl && !!(gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float'));
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
    }
    return drawsFire;
}

/** What can be gazed at on this device. */
export function gazeChoices(): GazeChoice[] {
    return GAZE_CHOICES.filter((c) => c.id !== 'fire' || canDrawFire());
}

export function gazeChoice(o: GazeObject): GazeChoice {
    return GAZE_CHOICES.find((c) => c.id === o)!;
}

/** A stored choice, or the orb for one this device doesn't offer. */
export function parseGaze(raw: unknown): GazeObject {
    if (raw === 'candle') return raw;
    return raw === 'fire' && canDrawFire() ? raw : 'orb';
}

let object: GazeObject = 'orb';
const listeners = new Set<(o: GazeObject) => void>();

export function gazeObject(): GazeObject {
    return object;
}

export function setGazeObject(o: GazeObject): void {
    if (o === object) return;
    object = o;
    listeners.forEach((fn) => fn(o));
}

/** Follow changes until the returned function is called. */
export function onGazeObject(fn: (o: GazeObject) => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** Whether the meditator is gazing now (kasina.ts puts the orb there). */
export function gazing(): boolean {
    return document.querySelector('.orb-kasina') !== null;
}

let switchGazing: ((on: boolean) => void) | null = null;
/** kasina.ts hands over how to start and stop gazing, until the returned
 *  function is called. */
export function provideGazing(fn: (on: boolean) => void): () => void {
    switchGazing = fn;
    return () => {
        if (switchGazing === fn) switchGazing = null;
    };
}

/** Whether a view here can gaze at all: a session can, Settings can't. */
export function canGaze(): boolean {
    return switchGazing !== null;
}

/** Gaze at this, or stop if it is what is gazed at now. */
export function pickGaze(o: GazeObject): void {
    if (gazing() && o === object) {
        switchGazing?.(false);
        return;
    }
    setGazeObject(o);
    switchGazing?.(true);
}

let burning: Campfire | null = null;
/** The campfire being gazed at, if one is: the level control feeds it. */
export function litCampfire(): Campfire | null {
    return burning;
}

export function setLitCampfire(c: Campfire | null): void {
    burning = c;
}
