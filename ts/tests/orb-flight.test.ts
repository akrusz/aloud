/**
 * The orb's flight between its homes (ui/src/orb-flight.ts): how a trip is
 * chosen from what is in view, the transform that lays the ghost over a box,
 * the keyframes each kind of trip runs, and, on a stand-in DOM, what a Begin
 * from the cards owes and the ripple a landing pays.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    FADE_MS,
    flightFrames,
    inView,
    placeOn,
    planFlight,
    type Box,
    type OrbSpot,
} from '../ui/src/orb-flight.js';

const view = { width: 390, height: 844 };
const mark: Box = { left: 27, top: 235, width: 16, height: 16 };
const nav: Box = { left: 312, top: 44, width: 48, height: 48 };
const spot = (box: Box, opacity: number, look: 0 | 1): OrbSpot => ({ box, opacity, mark: look });

describe('inView', () => {
    it('counts a box whose middle is on screen', () => {
        expect(inView(mark, view)).toBe(true);
        expect(inView({ ...mark, top: -6 }, view)).toBe(true);
    });

    it('does not count one scrolled away, or one with no size', () => {
        expect(inView({ ...mark, top: -227 }, view)).toBe(false);
        expect(inView({ ...mark, top: 900 }, view)).toBe(false);
        expect(inView({ ...mark, width: 0, height: 0 }, view)).toBe(false);
    });
});

describe('planFlight', () => {
    it('travels when both ends are in view', () => {
        expect(planFlight(mark, nav, view)).toBe('travel');
    });

    it('cross-fades instead when asked to', () => {
        expect(planFlight(mark, nav, view, true)).toBe('cross-fade');
    });

    it('fades in where it lands when where it was is unknown or off screen', () => {
        expect(planFlight(null, nav, view)).toBe('fade-in');
        expect(planFlight({ ...mark, top: -227 }, nav, view)).toBe('fade-in');
    });

    it('fades out where it was when where it lands is off screen', () => {
        expect(planFlight(nav, { ...mark, top: 1200 }, view)).toBe('fade-out');
    });

    it('does nothing when neither end is in view', () => {
        expect(planFlight(null, { ...mark, top: 1200 }, view)).toBe('none');
    });
});

describe('placeOn', () => {
    it('moves the ghost to the box and scales its side to the box', () => {
        expect(placeOn(mark, 48)).toBe(`translate(27px, 235px) scale(${16 / 48}, ${16 / 48})`);
        expect(placeOn(nav, 48)).toBe('translate(312px, 44px) scale(1, 1)');
    });
});

describe('flightFrames', () => {
    const from = spot(mark, 1, 1);
    const to = spot(nav, 0.6, 0);

    it('travels from one spot to the other, the look and opacity going with it', () => {
        const f = flightFrames('travel', from, to, 48, 450);
        expect(f.duration).toBe(450);
        expect(f.ghost).toEqual([
            { transform: placeOn(mark, 48), opacity: 1 },
            { transform: placeOn(nav, 48), opacity: 0.6 },
        ]);
        expect(f.markLayer).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    });

    it('fades in at the landing spot, in its look, when there is no start', () => {
        const f = flightFrames('fade-in', null, to, 48, 450);
        expect(f.duration).toBe(FADE_MS);
        expect(f.ghost).toEqual([
            { transform: placeOn(nav, 48), opacity: 0 },
            { transform: placeOn(nav, 48), opacity: 0.6 },
        ]);
        expect(f.markLayer).toEqual([{ opacity: 0 }, { opacity: 0 }]);
    });

    it('fades out where it was', () => {
        const f = flightFrames('fade-out', from, to, 48, 450);
        expect(f.ghost.map((k) => k['transform'])).toEqual([placeOn(mark, 48), placeOn(mark, 48)]);
        expect(f.ghost.map((k) => k['opacity'])).toEqual([1, 0]);
    });

    it('cross-fades out there and in here, back to back, jumping only while unseen', () => {
        const f = flightFrames('cross-fade', from, to, 48, 450);
        expect(f.duration).toBe(FADE_MS * 2);
        expect(f.ghost).toEqual([
            { transform: placeOn(mark, 48), opacity: 1, offset: 0 },
            { transform: placeOn(mark, 48), opacity: 0, offset: 0.5 },
            { transform: placeOn(nav, 48), opacity: 0, offset: 0.5 },
            { transform: placeOn(nav, 48), opacity: 0.6, offset: 1 },
        ]);
        expect(f.markLayer.map((k) => k['opacity'])).toEqual([1, 1, 0, 0]);
    });
});

/** Just enough DOM for a flight: elements that keep classes, a ghost whose
 *  animation finishes when told, and frames run by hand. */
function fakeDom() {
    const frames: Array<() => void> = [];
    const finishes: Array<() => void> = [];
    const el = (box: Box = { left: 0, top: 0, width: 0, height: 0 }) => {
        const classes = new Set<string>();
        const node = {
            isConnected: true,
            style: { setProperty: () => {}, transform: '', opacity: '' },
            classList: {
                add: (c: string) => void classes.add(c),
                remove: (c: string) => void classes.delete(c),
                contains: (c: string) => classes.has(c),
            },
            has: (c: string) => classes.has(c),
            getBoundingClientRect: () => box,
            setAttribute: () => {},
            append: () => {},
            remove: () => {},
            className: '',
            animate: () => {
                const anim = { cancel: () => {}, onfinish: null as null | (() => void) };
                finishes.push(() => anim.onfinish?.());
                return anim;
            },
        };
        return node;
    };
    const sessionOrb = el(nav);
    return {
        frames,
        finishes,
        sessionOrb,
        mark: el(mark),
        globals: {
            document: {
                createElement: () => el(),
                body: { append: () => {} },
                documentElement: { dataset: {} as Record<string, string> },
                querySelector: () => sessionOrb,
            },
            window: { matchMedia: () => ({ matches: false }), innerWidth: 390, innerHeight: 844 },
            getComputedStyle: () => ({ opacity: '1', visibility: 'visible' }),
            requestAnimationFrame: (fn: () => void) => frames.push(fn),
            cancelAnimationFrame: () => {},
        },
    };
}

describe('a Begin from the cards', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    async function setUp() {
        vi.useFakeTimers();
        vi.resetModules();
        const dom = fakeDom();
        for (const [k, v] of Object.entries(dom.globals)) vi.stubGlobal(k, v);
        const flight = await import('../ui/src/orb-flight.js');
        const pulse = await import('../ui/src/orb-pulse.js');
        const owing = (): boolean => dom.globals.document.documentElement.dataset['orbOwed'] !== undefined;
        return { dom, flight, pulse, owing };
    }

    it("flies once the session's orb is painted, and a ripple due mid-flight plays as it lands", async () => {
        const { dom, flight, pulse, owing } = await setUp();
        flight.oweSessionFlight(dom.mark as unknown as HTMLElement);
        expect(owing()).toBe(true);
        pulse.navOrbPainted();
        expect(owing()).toBe(false);
        expect(dom.sessionOrb.has('orb-landing')).toBe(true);
        dom.frames.shift()?.();
        pulse.pulseNavOrb('session');
        expect(dom.sessionOrb.has('orb-ripple')).toBe(false);
        dom.finishes[0]?.();
        expect(dom.sessionOrb.has('orb-landing')).toBe(false);
        expect(dom.sessionOrb.has('orb-ripple')).toBe(true);
    });

    it('lands on its own when the animation never finishes (a hidden tab)', async () => {
        const { dom, flight, pulse } = await setUp();
        flight.oweSessionFlight(dom.mark as unknown as HTMLElement);
        pulse.navOrbPainted();
        dom.frames.shift()?.();
        vi.advanceTimersByTime(2000);
        expect(dom.sessionOrb.has('orb-landing')).toBe(false);
    });

    it('owes nothing once turned back with the cards still showing', async () => {
        const { dom, flight, owing } = await setUp();
        flight.oweSessionFlight(dom.mark as unknown as HTMLElement);
        flight.settleOwedFlight();
        expect(owing()).toBe(false);
        expect(dom.sessionOrb.has('orb-landing')).toBe(false);
        expect(dom.frames).toHaveLength(0);
    });
});
