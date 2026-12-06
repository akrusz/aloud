/**
 * There is one orb on screen at a time: the top bar's, the session's breathing
 * one, or, while the setup screen shows its preset cards, the picked card's
 * mark. When its home changes the orb travels there. One ghost on <body>
 * flies from where it was to where it now lives, the destination kept hidden
 * (.orb-landing) until the ghost lands on it. What hides the place it left is
 * the app's own state (the cards hidden, a radio unchecked), never the flight.
 *
 * A Begin on the cards owes a flight instead: the session's orb is painted
 * seconds later, if at all, and the flight starts then (oweSessionFlight).
 */

export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** The two looks the orb wears: the top bar's (.orb) and a card's mark. */
export type OrbLook = 'nav' | 'mark';

/** Where the orb is seen, and as what. */
export interface OrbSpot {
    box: Box;
    opacity: number;
    /** 1 in the mark's look, 0 in the top bar's; between, mid-flight. */
    mark: number;
}

export type FlightKind = 'travel' | 'cross-fade' | 'fade-in' | 'fade-out' | 'none';

/** The long trips: a card and the top bar. */
export const TRAVEL_MS = 450;
/** One card's mark to another's. */
export const HOP_MS = 200;
/** Each half of a cross-fade. */
export const FADE_MS = 200;
const TRAVEL_EASING = 'cubic-bezier(0.4, 0, 0.2, 1)';

const LANDING = 'orb-landing';

/** Whether enough of `box` is in view to be seen leaving or arriving. */
export function inView(box: Box, view: { width: number; height: number }): boolean {
    if (box.width <= 0 || box.height <= 0) return false;
    const cx = box.left + box.width / 2;
    const cy = box.top + box.height / 2;
    return cx >= 0 && cx <= view.width && cy >= 0 && cy <= view.height;
}

/** How the orb gets from `from` to `to`: travel when both ends are in view,
 *  a fade at whichever end is, nothing when neither is. */
export function planFlight(
    from: Box | null,
    to: Box,
    view: { width: number; height: number },
    fade = false
): FlightKind {
    const fromSeen = from !== null && inView(from, view);
    const toSeen = inView(to, view);
    if (fromSeen && toSeen) return fade ? 'cross-fade' : 'travel';
    if (toSeen) return 'fade-in';
    if (fromSeen) return 'fade-out';
    return 'none';
}

/** The transform that lays a square ghost of `side`, anchored at the
 *  viewport's top left (transform-origin 0 0), over `box`. */
export function placeOn(box: Box, side: number): string {
    return `translate(${box.left}px, ${box.top}px) scale(${box.width / side}, ${box.height / side})`;
}

export interface FlightFrames {
    /** The ghost: where it is and how opaque. */
    ghost: Keyframe[];
    /** Its mark-look layer, over the top bar's look. */
    markLayer: Keyframe[];
    duration: number;
    easing: string;
}

/** The keyframes for a flight already planned. A cross-fade goes out where
 *  the orb was and comes in where it lands, back to back. */
export function flightFrames(
    kind: Exclude<FlightKind, 'none'>,
    from: OrbSpot | null,
    to: OrbSpot,
    side: number,
    ms: number
): FlightFrames {
    const at = (spot: OrbSpot, opacity = spot.opacity): Keyframe => ({
        transform: placeOn(spot.box, side),
        opacity,
    });
    if (kind === 'travel' && from) {
        return {
            ghost: [at(from), at(to)],
            markLayer: [{ opacity: from.mark }, { opacity: to.mark }],
            duration: ms,
            easing: TRAVEL_EASING,
        };
    }
    if (kind === 'fade-in' || !from) {
        return {
            ghost: [at(to, 0), at(to)],
            markLayer: [{ opacity: to.mark }, { opacity: to.mark }],
            duration: FADE_MS,
            easing: 'ease-out',
        };
    }
    if (kind === 'fade-out') {
        return {
            ghost: [at(from), at(from, 0)],
            markLayer: [{ opacity: from.mark }, { opacity: from.mark }],
            duration: FADE_MS,
            easing: 'ease-in',
        };
    }
    return {
        ghost: [
            { ...at(from), offset: 0 },
            { ...at(from, 0), offset: 0.5 },
            { ...at(to, 0), offset: 0.5 },
            { ...at(to), offset: 1 },
        ],
        markLayer: [
            { opacity: from.mark, offset: 0 },
            { opacity: from.mark, offset: 0.5 },
            { opacity: to.mark, offset: 0.5 },
            { opacity: to.mark, offset: 1 },
        ],
        duration: FADE_MS * 2,
        easing: 'ease-in-out',
    };
}

function boxOf(el: Element): Box {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/** Where `el` shows the orb now, or null when it has no box. */
export function spotOf(el: Element | null, look: OrbLook): OrbSpot | null {
    if (!el) return null;
    const box = boxOf(el);
    if (box.width === 0 || box.height === 0) return null;
    const opacity = Number(getComputedStyle(el).opacity);
    return { box, opacity: Number.isFinite(opacity) ? opacity : 1, mark: look === 'mark' ? 1 : 0 };
}

/** The top bar's orb, the idle one or the session's, whether shown or not. */
export function navOrb(): HTMLElement | null {
    return document.querySelector<HTMLElement>('#navCenter .orb-nav');
}

/** The top bar's orb where it is on screen now, or null when it is hidden or
 *  has not been painted (as the app boots). */
export function shownNavOrb(): OrbSpot | null {
    if (flight && flight.look === 'nav') return ghostSpot(flight);
    const orb = navOrb();
    if (!orb || getComputedStyle(orb).visibility === 'hidden') return null;
    return spotOf(orb, 'nav');
}

function reducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

interface Flight {
    ghost: HTMLElement;
    markLayer: HTMLElement;
    to: HTMLElement;
    look: OrbLook;
    anims: Animation[];
    frame: number;
    timer: ReturnType<typeof setTimeout> | undefined;
}

let flight: Flight | null = null;
const landedListeners: Array<() => void> = [];

/** Run `fn` each time a flight lands (orb-pulse.ts pays a ripple held for it). */
export function onOrbLanded(fn: () => void): void {
    landedListeners.push(fn);
}

/** `el` is hidden for a ghost that has yet to land on it. */
export function orbLanding(el: Element): boolean {
    return flight !== null && flight.to === el;
}

function ghostSpot(f: Flight): OrbSpot {
    return {
        box: boxOf(f.ghost),
        opacity: Number(getComputedStyle(f.ghost).opacity),
        mark: Number(getComputedStyle(f.markLayer).opacity),
    };
}

function makeGhost(): { ghost: HTMLElement; markLayer: HTMLElement } {
    const ghost = document.createElement('div');
    ghost.className = 'orb-flight';
    ghost.setAttribute('aria-hidden', 'true');
    const navLayer = document.createElement('span');
    navLayer.className = 'orb-flight-nav';
    const markLayer = document.createElement('span');
    markLayer.className = 'orb-flight-mark';
    ghost.append(navLayer, markLayer);
    return { ghost, markLayer };
}

function setSide(ghost: HTMLElement, side: number): void {
    ghost.style.setProperty('--orb-side', `${side}px`);
}

function stop(f: Flight): void {
    cancelAnimationFrame(f.frame);
    clearTimeout(f.timer);
    for (const anim of f.anims) anim.cancel();
    f.to.classList.remove(LANDING);
    f.ghost.remove();
}

function land(f: Flight): void {
    if (flight !== f) return;
    flight = null;
    stop(f);
    for (const fn of landedListeners) fn();
}

export interface FlyOptions {
    /** Default TRAVEL_MS. */
    ms?: number;
    /** Fade out and in instead of travelling. */
    fade?: boolean;
}

/**
 * Send the orb from `from` (where it was seen, read before the change hid it)
 * to `to`, which lands in the `look` given. A flight under way is replaced,
 * and the new one leaves from wherever its ghost has got to. `to` is measured
 * a frame later, once whatever the caller does next (a scroll, the rest of a
 * render) has settled. Under reduced motion there is no flight: the end state
 * shows at once.
 */
export function flyOrb(from: OrbSpot | null, to: HTMLElement | null, look: OrbLook, opts: FlyOptions = {}): void {
    const seen = flight ? ghostSpot(flight) : from;
    const start = seen && seen.box.width > 0 && seen.box.height > 0 ? seen : null;
    if (flight) {
        stop(flight);
        flight = null;
    }
    if (!to || reducedMotion()) return;

    const { ghost, markLayer } = makeGhost();
    if (start) {
        setSide(ghost, start.box.width);
        ghost.style.transform = placeOn(start.box, start.box.width);
        ghost.style.opacity = String(start.opacity);
        markLayer.style.opacity = String(start.mark);
    } else {
        ghost.style.opacity = '0';
    }
    document.body.append(ghost);
    to.classList.add(LANDING);

    const f: Flight = { ghost, markLayer, to, look, anims: [], frame: 0, timer: undefined };
    flight = f;
    f.frame = requestAnimationFrame(() => {
        if (flight !== f) return;
        const dest = spotOf(f.to, look);
        const view = { width: window.innerWidth, height: window.innerHeight };
        const kind = dest && f.to.isConnected ? planFlight(start?.box ?? null, dest.box, view, opts.fade) : 'none';
        if (!dest || kind === 'none') {
            land(f);
            return;
        }
        const side = Math.max(start?.box.width ?? 0, dest.box.width);
        setSide(ghost, side);
        const frames = flightFrames(kind, start, dest, side, opts.ms ?? TRAVEL_MS);
        const timing: KeyframeAnimationOptions = { duration: frames.duration, easing: frames.easing, fill: 'forwards' };
        const move = ghost.animate(frames.ghost, timing);
        f.anims = [move, markLayer.animate(frames.markLayer, timing)];
        move.onfinish = () => land(f);
        // A hidden tab never finishes the animation; the orb still lands.
        f.timer = setTimeout(() => land(f), frames.duration + 1000);
    });
}

// ---- A Begin on the cards (views/setup.ts beginFromSetup) -------------------

let owed: { from: HTMLElement; spot: OrbSpot | null } | null = null;

function clearOwed(): void {
    owed = null;
    delete document.documentElement.dataset['orbOwed'];
}

/**
 * The orb is to leave the mark `from` for the session's orb, once that is
 * painted. Until then the top bar shows no orb ([data-orb-owed]): in the gap
 * between the cards going and the session's orb arriving, the setup view's
 * idle orb would blink in and out.
 */
export function oweSessionFlight(from: HTMLElement): void {
    owed = { from, spot: spotOf(from, 'mark') };
    document.documentElement.dataset['orbOwed'] = '';
}

/** The begin is over, the session up or not. A flight still owed means the
 *  session's orb never came: with the cards still showing the orb never left
 *  their mark, and otherwise it goes to the top bar's orb. */
export function settleOwedFlight(): void {
    if (!owed) return;
    const { from, spot } = owed;
    clearOwed();
    if (from.isConnected && getComputedStyle(from).visibility !== 'hidden' && spotOf(from, 'mark')) return;
    flyOrb(spot, navOrb(), 'nav');
}

/** Leaving the setup view for another: nothing more is owed. */
export function dropOwedFlight(): void {
    if (owed) clearOwed();
}

/** Call after painting an orb into the top bar (orb-pulse.ts navOrbPainted). */
export function orbPainted(): void {
    // The orb a ghost is bound for was painted over: the new one waits instead.
    if (flight && flight.look === 'nav' && !flight.to.isConnected) {
        const next = navOrb();
        if (next) {
            next.classList.add(LANDING);
            flight.to = next;
        }
    }
    if (!owed) return;
    const to = document.querySelector<HTMLElement>('#navCenter #orb');
    if (!to) return;
    // Noting paints its orb before it replaces the setup screen.
    const from = (owed.from.isConnected ? spotOf(owed.from, 'mark') : null) ?? owed.spot;
    clearOwed();
    flyOrb(from, to, 'nav');
}
