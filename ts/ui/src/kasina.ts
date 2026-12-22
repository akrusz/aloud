/**
 * Kasina gazing mode, shared by the exploration and noting session views. The
 * orb leaves the nav to become a 140px center gaze object, 154px on a wide screen (.orb-kasina),
 * draggable anywhere, with a shake or 4 quick clicks toggling the rainbow easter
 * egg, and 2 the orb's bands (orb-look.ts). The orb can be a candle or a
 * campfire instead (gaze-object.ts), which a tap breathes on.
 * Otherwise it is a bare disc, which
 * the app's voice doesn't move; a click, or the end of a drag, sends one ring
 * out of it, and a phone tilted carries it a few px (orb-drift.ts). Clicking outside (or re-toggling) exits. Forces dark theme while
 * gazing.
 *
 * The window/document listeners (drag, outside-click) outlive the view's own
 * elements, so they must be removed on teardown or they leak across sessions.
 * The caller's AbortSignal (one per view, aborted in endSession) covers them all.
 */

import { mountCampfire } from './campfire.js';
import { mountCandle } from './candle.js';
import { markEggFound } from './eggs.js';
import { campfireLevel, candleNow, refreshLevelControl, setRainbow } from './embers.js';
import type { GazeObject } from './gaze-object.js';
import { gazeObject, onGazeObject, provideGazing, setLitCampfire } from './gaze-object.js';
import { floatOrb } from './orb-drift.js';
import { createOrbTaps, toggleOrbLook } from './orb-look.js';

export interface KasinaOptions {
    /** The breathing orb (id="orb"), nav-anchored at rest. */
    orb: HTMLElement;
    /** The session view's root container - used to find `.session-container`. */
    root: ParentNode;
    /** The hidden checkbox that toggles kasina mode (id="kasina-toggle"). */
    toggle: HTMLInputElement;
    /** Aborted on view teardown - detaches all document-level listeners. */
    signal: AbortSignal;
}

/**
 * Where a dragged orb goes in a viewport of another size, as its left and top
 * in px: its centre keeps its share of the width and height, and all of it
 * stays on screen. A dragged orb is placed in px, so a phone turned on its
 * side (or a window resized) would otherwise leave it where the old viewport
 * had it, part or all of it past the new edge.
 */
export function orbSpotIn(
    share: { x: number; y: number },
    size: number,
    width: number,
    height: number
): [number, number] {
    const fit = (centre: number, span: number): number =>
        Math.max(0, Math.min(span - size, centre - size / 2));
    return [fit(share.x * width, width), fit(share.y * height, height)];
}

/** How long the orb takes between its two looks and how long the rings that
 *  leave it last, each a little past its animation (orbBloom, orbBloomRing
 *  and .orb-ring-2's delay in app-base.css), and one turn of the rainbow's hue
 *  (rainbowRotate there). */
const LOOK_SHIFT_MS = 1050;
const LOOK_RINGS_MS = 2900;
const RAINBOW_TURN_MS = 3000;
/** A little past .orb-gaze-ring's animation. */
const GAZE_RING_MS = 1500;

/** A press that stays within this of where it landed is a tap, not a drag. */
const DRAG_SLOP_PX = 10;

/** A shake of the dragged orb: how far each stroke has to go (px), how many
 *  times it has to turn back, and how long the whole of it may take. A turn
 *  counts once the pointer has come that far back, so a wide shake is one as
 *  much as a tight one, and moving the orb about with a change of mind on the
 *  way is not. */
export const ORB_SHAKE_STROKE_PX = 40;
export const ORB_SHAKE_TURNS = 4;
export const ORB_SHAKE_WINDOW_MS = 2000;

export interface DragShake {
    /** Feed one pointer position (px, ms); returns whether it completes a shake. */
    feed(x: number, y: number, t: number): boolean;
    reset(): void;
}

export function createDragShake(): DragShake {
    /** Where the stroke under way began, and the furthest it has got. */
    let from: [number, number] | null = null;
    let far: [number, number] = [0, 0];
    let turns: number[] = [];
    return {
        feed(x, y, t) {
            if (!from) {
                from = [x, y];
                far = [x, y];
                return false;
            }
            const reach = Math.hypot(far[0] - from[0], far[1] - from[1]);
            if (Math.hypot(x - from[0], y - from[1]) >= reach) {
                far = [x, y];
                return false;
            }
            if (Math.hypot(x - far[0], y - far[1]) < ORB_SHAKE_STROKE_PX) return false;
            if (reach >= ORB_SHAKE_STROKE_PX) turns.push(t);
            from = far;
            far = [x, y];
            turns = turns.filter((at) => t - at <= ORB_SHAKE_WINDOW_MS);
            if (turns.length < ORB_SHAKE_TURNS) return false;
            turns = [];
            return true;
        },
        reset() {
            from = null;
            turns = [];
        },
    };
}

export function initKasinaMode(opts: KasinaOptions): void {
    const { orb, root, toggle, signal } = opts;
    const sessionContainer = root.querySelector<HTMLElement>('.session-container');
    const docOpts = { signal };

    let orbDragStartX = 0;
    let orbDragStartY = 0;
    /** Where the press under way landed. */
    let pressX = 0;
    let pressY = 0;
    const shake = createDragShake();
    let orbRainbow = false;
    let prevTheme: string | null = null;
    let orbDragging = false;
    let orbMoved = false;
    /** A dragged orb's centre as a share of the viewport; null while it sits
     *  in the middle, where CSS keeps it. */
    let orbShare: { x: number; y: number } | null = null;
    let rainbowCooldownUntil = 0;

    let shiftTimer: ReturnType<typeof setTimeout> | null = null;
    let ringTimer: ReturnType<typeof setTimeout> | null = null;

    /** Ends a change of look under way (shiftLook), leaving the orb in the
     *  look it was changing to. Its rings play on unless told otherwise. */
    function settleLook(ringsToo = false): void {
        if (shiftTimer) clearTimeout(shiftTimer);
        shiftTimer = null;
        orb.classList.remove('orb-to-rainbow', 'orb-from-rainbow');
        orb.style.removeProperty('--orb-hue-at');
        orb.classList.toggle('orb-rainbow', orbRainbow && toggle.checked);
        if (ringsToo) clearRings();
    }

    function clearRings(): void {
        if (ringTimer) clearTimeout(ringTimer);
        ringTimer = null;
        orb.querySelectorAll('.orb-ring').forEach((ring) => ring.remove());
    }

    /** Change the orb's look to match `orbRainbow` (the orb-to-rainbow,
     *  orb-from-rainbow and orb-ring rules in app-base.css). The rainbow is
     *  the layer on top both ways: its class goes on only once it has bloomed
     *  in, and comes off at once on the way back, where the layer holds the
     *  hue the rotation had reached. Two rings in the colours that are leaving
     *  go out from the rim. */
    function shiftLook(): void {
        // Read before anything takes the rainbow's class, and its animation, off.
        const turning = orb.getAnimations?.().find((a) => (a as CSSAnimation).animationName === 'rainbowRotate');
        const at = ((Number(turning?.currentTime) || 0) % RAINBOW_TURN_MS) / RAINBOW_TURN_MS;
        const hue = `${(at * 360).toFixed(1)}deg`;
        settleLook(true);
        orb.classList.remove('orb-rainbow');
        if (orbRainbow) {
            orb.classList.add('orb-to-rainbow');
        } else {
            orb.style.setProperty('--orb-hue-at', hue);
            orb.classList.add('orb-from-rainbow');
        }
        for (const n of [1, 2]) {
            const ring = document.createElement('span');
            ring.className = `orb-ring orb-ring-${n} orb-ring-${orbRainbow ? 'warm' : 'rainbow'}`;
            if (!orbRainbow) ring.style.filter = `hue-rotate(${hue})`;
            orb.append(ring);
        }
        shiftTimer = setTimeout(settleLook, LOOK_SHIFT_MS);
        ringTimer = setTimeout(clearRings, LOOK_RINGS_MS);
    }

    function toggleRainbow(now: number): void {
        if (standin) return;
        if (rainbowCooldownUntil && now < rainbowCooldownUntil) return;
        orbRainbow = !orbRainbow;
        shiftLook();
        setRainbow(orbRainbow ? orb : null);
        if (orbRainbow) markEggFound('orb');
        rainbowCooldownUntil = now + 2000;
    }

    /** One ring out from the rim, under a tap or as a drag lets go. */
    function sendRing(): void {
        const ring = document.createElement('span');
        ring.className = 'orb-gaze-ring';
        orb.append(ring);
        setTimeout(() => ring.remove(), GAZE_RING_MS);
    }

    function tapped(): void {
        if (standin) {
            standin.puff();
            return;
        }
        sendRing();
        taps.tap();
    }

    /** What stands in the orb's place, if not the orb itself. */
    let standin: { puff(): void; stop(): void } | null = null;
    let shown: GazeObject = 'orb';
    function show(o: GazeObject): void {
        if (o === shown) return;
        standin?.stop();
        standin = null;
        setLitCampfire(null);
        orb.classList.remove('orb-candle', 'orb-fire');
        shown = o;
        if (o !== 'orb' && orbRainbow) {
            rainbowCooldownUntil = 0;
            toggleRainbow(Date.now());
        }
        if (o === 'candle') {
            orb.classList.add('orb-candle');
            standin = mountCandle(orb, candleNow);
        } else if (o === 'fire') {
            const fire = mountCampfire(orb, campfireLevel(), candleNow, relight);
            if (fire) orb.classList.add('orb-fire');
            else shown = 'orb';
            standin = fire;
            setLitCampfire(fire);
        }
        refreshLevelControl();
    }
    /** The device took the fire's drawing away: light another. */
    function relight(): void {
        setTimeout(() => {
            if (shown !== 'fire') return;
            show('orb');
            show('fire');
        }, 300);
    }
    const stopFollowing = onGazeObject((o) => {
        if (!toggle.checked) return;
        show(o);
        orb.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: 'ease-out' });
    });
    const stopProviding = provideGazing((on) => {
        if (toggle.checked === on) return;
        toggle.checked = on;
        toggle.dispatchEvent(new Event('change'));
    });

    /** Two taps: bands to smooth or back, the old look fading out over the
     *  new one. The rainbow is in the same look as the orb, so going to it and
     *  back never changes that. */
    function toggleBands(): void {
        if (!toggle.checked || shiftTimer || standin) return;
        const { backgroundImage, boxShadow } = getComputedStyle(orb);
        toggleOrbLook();
        fadeOut(backgroundImage, boxShadow, 450);
    }

    /** Lay a look the orb has just left over the one it has now, going. */
    function fadeOut(fill: string, glow: string, ms: number): void {
        const old = document.createElement('span');
        old.className = 'orb-look-fade';
        old.style.background = fill;
        old.style.boxShadow = glow;
        orb.append(old);
        old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in-out' }).onfinish = () =>
            old.remove();
    }

    const taps = createOrbTaps(toggleBands, () => toggleRainbow(Date.now()));
    let stopFloating: (() => void) | null = null;
    signal.addEventListener('abort', () => {
        taps.reset();
        stopFloating?.();
        stopFollowing();
        stopProviding();
        show('orb');
    });

    // Grow-on-hover/press affordance for the nav orb (.orb-grown,
    // app-base.css). Latched: once a grow/shrink transition starts, intent
    // changes only record the desired state; it's re-applied when the latch
    // expires. Without this a flickering :active on touch (tiny finger moves)
    // reverses the scale transition mid-flight and the orb jitters.
    const GROW_LATCH_MS = 260; // just past the 0.25s scale transition
    let growDesired = false;
    let growLatched = false;
    function applyGrow(): void {
        if (growLatched) return;
        const want = growDesired && !toggle.checked;
        if (orb.classList.contains('orb-grown') === want) return;
        orb.classList.toggle('orb-grown', want);
        growLatched = true;
        setTimeout(() => {
            growLatched = false;
            applyGrow();
        }, GROW_LATCH_MS);
    }
    function setGrow(desired: boolean): void {
        growDesired = desired;
        applyGrow();
    }
    // Mouse hover grows; touch grows on press (finger down, not yet released).
    // pointerenter fires on touch too, so gate it to mouse - a tap shouldn't
    // leave a sticky grown orb behind.
    orb.addEventListener('pointerenter', (e) => {
        if (e.pointerType === 'mouse') setGrow(true);
    });
    orb.addEventListener('pointerdown', () => setGrow(true));
    orb.addEventListener('pointerleave', () => setGrow(false));
    orb.addEventListener('pointerup', () => setGrow(false));
    orb.addEventListener('pointercancel', () => setGrow(false));

    // Nav orb click enters kasina; while gazing, each click sends a ring, 2
    // quick ones toggle the bands and 4 the rainbow.
    // The click that ends a drag is suppressed.
    orb.addEventListener('click', (e) => {
        if (orbMoved) {
            orbMoved = false;
            return;
        }
        if (!toggle.checked && !orbDragging) {
            e.stopPropagation();
            toggle.checked = true;
            toggle.dispatchEvent(new Event('change'));
            return;
        }
        if (toggle.checked) tapped();
    });

    // FLIP animation: snapshot the orb's position/appearance either side of the
    // layout change, then animate the delta so it glides between nav and center.
    toggle.addEventListener('change', () => {
        taps.reset();
        const cs = getComputedStyle(orb);
        const startOpacity = cs.opacity;
        const startFilter = cs.filter;
        const startBoxShadow = cs.boxShadow;
        const startBackground = cs.background;
        const startFill = cs.backgroundImage;
        const fromRainbow = orbRainbow;

        const first = orb.getBoundingClientRect();
        orb.style.animation = 'none';

        if (toggle.checked) {
            // Drop the hover/press growth (after `first` is measured, so the
            // FLIP starts from the true grown rect) - a lingering .orb-grown
            // would pop the orb large when it returns to the nav on exit.
            growDesired = false;
            orb.classList.remove('orb-grown', 'orb-breathing', 'orb-nav');
            orb.classList.add('orb-kasina');
            show(gazeObject());
            document.body.appendChild(orb);
            stopFloating = floatOrb(orb, () => orbDragging);
            sessionContainer?.classList.add('kasina-active');
            const currentTheme = document.documentElement.getAttribute('data-theme');
            if (currentTheme !== 'dark') {
                prevTheme = currentTheme;
                document.documentElement.setAttribute('data-theme', 'dark');
            }
        } else {
            stopFloating?.();
            stopFloating = null;
            show('orb');
            orb.classList.remove('orb-kasina', 'orb-rainbow');
            orb.querySelectorAll('.orb-look-fade, .orb-gaze-ring').forEach((old) => old.remove());
            const wasRainbow = orbRainbow;
            orbRainbow = false;
            settleLook(true);
            if (wasRainbow) setRainbow(null);
            orb.classList.add('orb-breathing', 'orb-nav');
            orbShare = null;
            orb.style.left = '';
            orb.style.top = '';
            orb.style.inset = '';
            orb.style.margin = '';
            orb.style.cursor = '';
            document.querySelector('.nav-session-info')?.prepend(orb);
            sessionContainer?.classList.remove('kasina-active');
            if (prevTheme) {
                document.documentElement.setAttribute('data-theme', prevTheme);
                prevTheme = null;
            }
        }

        orb.style.animation = '';
        const cs2 = getComputedStyle(orb);
        const endOpacity = cs2.opacity;
        const endFilter = cs2.filter;
        const endBoxShadow = cs2.boxShadow;
        const endBackground = cs2.background;
        const endMatrix = cs2.transform;
        let endScale = 1;
        if (endMatrix && endMatrix !== 'none') {
            const m = endMatrix.match(/matrix\(([^,]+)/);
            if (m) endScale = parseFloat(m[1]!);
        }
        orb.style.animation = 'none';

        const last = orb.getBoundingClientRect();
        const dx = first.left + first.width / 2 - (last.left + last.width / 2);
        const dy = first.top + first.height / 2 - (last.top + last.height / 2);
        const scale = first.width / last.width;

        // Between the smooth look and the top bar's bands the fills cross-fade:
        // one gradient can't turn into the other, and would switch midway.
        const crossFade = !fromRainbow && startFill !== cs2.backgroundImage;
        if (crossFade) fadeOut(startFill, 'none', 600);

        const anim = orb.animate(
            [
                {
                    transform: `translate(${dx}px, ${dy}px) scale(${scale})`,
                    opacity: startOpacity,
                    filter: startFilter,
                    boxShadow: startBoxShadow,
                    background: crossFade ? endBackground : startBackground,
                },
                {
                    transform: `translate(0, 0) scale(${endScale})`,
                    opacity: endOpacity,
                    filter: endFilter,
                    boxShadow: endBoxShadow,
                    background: endBackground,
                },
            ],
            { duration: 600, easing: 'ease-in-out', fill: 'forwards' }
        );
        anim.onfinish = () => {
            orb.style.animation = '';
            requestAnimationFrame(() => anim.cancel());
        };
    });

    function startOrbDrag(clientX: number, clientY: number): void {
        if (!toggle.checked) return;
        orbDragging = true;
        orbMoved = false;
        pressX = clientX;
        pressY = clientY;
        // Placed by its centre: the rect is the pulse's size at this moment,
        // and its corner would move the orb a little at every press.
        const rect = orb.getBoundingClientRect();
        const left = rect.left + (rect.width - orb.offsetWidth) / 2;
        const top = rect.top + (rect.height - orb.offsetHeight) / 2;
        orb.style.inset = 'auto';
        orb.style.margin = '0';
        orb.style.left = `${left}px`;
        orb.style.top = `${top}px`;
        orb.style.cursor = 'grabbing';
        orbDragStartX = clientX - left;
        orbDragStartY = clientY - top;
        shake.reset();
    }

    function moveOrbDrag(clientX: number, clientY: number): void {
        if (!orbDragging) return;
        if (!orbMoved && Math.hypot(clientX - pressX, clientY - pressY) < DRAG_SLOP_PX) return;
        orbMoved = true;
        orb.style.left = `${clientX - orbDragStartX}px`;
        orb.style.top = `${clientY - orbDragStartY}px`;

        if (shake.feed(clientX, clientY, Date.now())) toggleRainbow(Date.now());
    }

    function endOrbDrag(): void {
        if (!orbDragging) return;
        orbDragging = false;
        if (orbMoved && !standin) sendRing();
        orb.style.cursor = '';
        // A press alone puts it in px too (startOrbDrag).
        const rect = orb.getBoundingClientRect();
        orbShare = {
            x: (rect.left + rect.width / 2) / window.innerWidth,
            y: (rect.top + rect.height / 2) / window.innerHeight,
        };
    }

    window.addEventListener(
        'resize',
        () => {
            if (!toggle.checked || !orbShare || orbDragging) return;
            const [left, top] = orbSpotIn(orbShare, orb.offsetWidth, window.innerWidth, window.innerHeight);
            orb.style.left = `${left}px`;
            orb.style.top = `${top}px`;
        },
        docOpts
    );

    orb.addEventListener('mousedown', (e) => {
        if (!toggle.checked) return;
        e.preventDefault();
        startOrbDrag(e.clientX, e.clientY);
    });
    document.addEventListener('mousemove', (e) => moveOrbDrag(e.clientX, e.clientY), docOpts);
    document.addEventListener('mouseup', endOrbDrag, docOpts);

    orb.addEventListener(
        'touchstart',
        (e) => {
            if (!toggle.checked) return;
            e.preventDefault();
            const t = e.touches[0];
            if (t) startOrbDrag(t.clientX, t.clientY);
        },
        { passive: false }
    );
    document.addEventListener(
        'touchmove',
        (e) => {
            if (orbDragging && e.touches[0])
                moveOrbDrag(e.touches[0].clientX, e.touches[0].clientY);
        },
        docOpts
    );
    document.addEventListener(
        'touchend',
        () => {
            // touchstart's preventDefault means no click follows a touch, so
            // its tap is counted here and there is no click to suppress.
            if (orbDragging && !orbMoved) tapped();
            endOrbDrag();
            orbMoved = false;
        },
        docOpts
    );

    // Click outside the orb (and a margin round it) exits kasina.
    document.addEventListener(
        'click',
        (e) => {
            if (!toggle.checked || orbDragging) return;
            if (orbMoved) {
                orbMoved = false;
                return;
            }
            const target = e.target as HTMLElement;
            if (target.closest('.input-area, .input-controls, .nav, .session-ended-overlay, .particle-picker')) return;
            // The candle's stick and the campfire reach past the orb's box.
            if (orb.contains(target)) return;
            const rect = orb.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            const ddx = e.clientX - cx;
            const ddy = e.clientY - cy;
            if (Math.sqrt(ddx * ddx + ddy * ddy) < 110) return;
            toggle.checked = false;
            toggle.dispatchEvent(new Event('change'));
        },
        docOpts
    );
}
