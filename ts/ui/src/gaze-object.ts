/**
 * What kasina gazing puts in the middle of the screen: the orb, or a candle on
 * a chamberstick (candle.ts). The session views set it from the settings, the
 * level control's picker changes it, and kasina.ts follows.
 */

export type GazeObject = 'orb' | 'candle';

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
