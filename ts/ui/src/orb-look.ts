/**
 * The orb comes in flat bands, or smooth: the gradient unbroken, with a soft
 * glow. A single tap on the orb while gazing at it (kasina.ts) goes from one to
 * the other. The pick is kept for every orb in the app and mentioned nowhere,
 * and it is not one of the eggs. app-base.css draws the smooth one from
 * html[data-orb-look].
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
    /** Forget the taps so far, a single one still waiting included. */
    reset(): void;
}

/**
 * Tells a single tap from a run of four. The run counts at its fourth tap, and
 * any more on the end of it do nothing. A single tap has to wait to see that no
 * other follows, so two or three together do nothing either.
 */
export function createOrbTaps(onSingle: () => void, onRun: () => void): OrbTaps {
    let count = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    return {
        tap() {
            clearTimeout(timer);
            count++;
            if (count === ORB_RUN_TAPS) onRun();
            timer = setTimeout(() => {
                const single = count === 1;
                count = 0;
                if (single) onSingle();
            }, ORB_TAP_GAP_MS);
        },
        reset() {
            clearTimeout(timer);
            count = 0;
        },
    };
}
