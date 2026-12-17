/**
 * The orb you gaze at (kasina.ts) comes in flat bands, like every other orb, or
 * smooth: the gradient unbroken, with a soft glow. Two quick taps on it go from
 * one to the other. The pick is kept and mentioned nowhere, and it is not one of
 * the eggs. app-base.css draws the smooth one from html[data-orb-look].
 */

const KEY = 'aloud:orbLook';

/** Put the kept look on the page, before an orb is painted. */
export function initOrbLook(): void {
    try {
        if (localStorage.getItem(KEY) === 'smooth') document.documentElement.dataset['orbLook'] = 'smooth';
    } catch {
        /* storage unavailable: the bands */
    }
}

export function toggleOrbLook(): void {
    const root = document.documentElement;
    const smooth = root.dataset['orbLook'] !== 'smooth';
    if (smooth) root.dataset['orbLook'] = 'smooth';
    else delete root.dataset['orbLook'];
    try {
        if (smooth) localStorage.setItem(KEY, 'smooth');
        else localStorage.removeItem(KEY);
    } catch {
        /* storage unavailable: it lasts until the page goes */
    }
}

/** Taps each no further than this from the last belong together. */
export const ORB_TAP_GAP_MS = 450;
/** This many together are a run. */
export const ORB_RUN_TAPS = 4;

export interface OrbTaps {
    tap(): void;
    /** Forget the taps so far, two still waiting included. */
    reset(): void;
}

/**
 * Tells two taps together from a run of four. The run counts at its fourth tap,
 * and any more on the end of it do nothing. Two have to wait to see that no
 * other follows, so three together do nothing, and neither does one.
 */
export function createOrbTaps(onPair: () => void, onRun: () => void): OrbTaps {
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
        tap() {
            clearTimeout(timer);
            count++;
            if (count === ORB_RUN_TAPS) onRun();
            timer = setTimeout(() => {
                const pair = count === 2;
                count = 0;
                if (pair) onPair();
            }, ORB_TAP_GAP_MS);
        },
        reset() {
            clearTimeout(timer);
            count = 0;
        },
    };
}
