/**
 * Two easter eggs on the setup form's sweep cards (eggs.ts): "Noting full
 * house", a hop down the noting circle when its fourth participant is added,
 * and "All of the above", ticking the ninth Focus/Vibe card, which turns the
 * Exploration form's colours over to rank among the ticked (sweep.ts
 * rankStops) and sets them drifting, until all nine are ticked again or the
 * last ticked one is taken out (sweep.ts rankSwitch). Neither changes what the
 * setup is. Nothing here is kept: a fresh render starts plain.
 */

import { driftAt, rankStops, rankSwitch } from './sweep.js';

/** One card's hop (app-base.css .sweep-hop, sweepHop). */
const HOP_MS = 340;
/** Between one card's hop and the next. */
const HOP_STAGGER_MS = 60;
/** A whole there-and-back of the drift. */
const DRIFT_PERIOD_MS = 8000;
/** How fast a card's place on the run settles after a tick moves it. */
const GLIDE_MS = 300;

function reducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A hop down `cards` in order. Nothing under reduced motion. */
export function sweepWave(cards: readonly HTMLElement[]): void {
    if (cards.length === 0 || reducedMotion()) return;
    cards.forEach((card, i) => {
        card.classList.remove('sweep-hop');
        card.style.setProperty('--hop-delay', `${i * HOP_STAGGER_MS}ms`);
    });
    // Reflow, so a hop still on a card starts again.
    void cards[0]!.offsetWidth;
    for (const card of cards) card.classList.add('sweep-hop');
    setTimeout(
        () => {
            for (const card of cards) card.classList.remove('sweep-hop');
        },
        (cards.length - 1) * HOP_STAGGER_MS + HOP_MS + 50
    );
}

export interface RankRun {
    /** Re-read the ticks: a tick, a preset or a voice command moved them. */
    refresh(): void;
    /** A tick by the person, which can turn the egg on or off (sweep.ts
     *  rankSwitch); says what it did, or null. */
    ticked(checked: boolean): 'on' | 'off' | 'settle' | null;
    /** The form is going: stop drifting. */
    stop(): void;
}

/** The "All of the above" egg on the Exploration form's cards in `panel`. */
export function rankRun(panel: HTMLElement): RankRun {
    const cards = [...panel.querySelectorAll<HTMLElement>('.modifier-toggle')];
    const boxes = cards.map((card) => card.querySelector<HTMLInputElement>('input'));
    // Each card's own stop, to go back to.
    const home = cards.map((card) => card.style.getPropertyValue('--sweep-at'));
    let on = false;
    let frame = 0;
    let started = 0;
    let last = 0;
    // Where each card is on the run now, gliding toward its rank's stop.
    let place: (number | null)[] = cards.map(() => null);
    let target: (number | null)[] = place;

    const ticks = (): boolean[] => boxes.map((box) => box?.checked === true);

    function paint(now: number): void {
        const glide = 1 - Math.exp(-(now - last) / GLIDE_MS);
        last = now;
        cards.forEach((card, i) => {
            const to = target[i] ?? null;
            if (to === null) {
                place[i] = null;
                return;
            }
            const from = place[i] ?? to;
            const at = from + (to - from) * glide;
            place[i] = at;
            card.style.setProperty('--sweep-at', driftAt(at, now - started, DRIFT_PERIOD_MS).toFixed(4));
        });
    }

    function loop(now: number): void {
        if (!on || !panel.isConnected) {
            frame = 0;
            return;
        }
        paint(now);
        frame = requestAnimationFrame(loop);
    }

    function refresh(): void {
        if (!on) return;
        target = rankStops(ticks());
        if (reducedMotion()) {
            cards.forEach((card, i) => {
                const to = target[i];
                if (to !== null && to !== undefined) card.style.setProperty('--sweep-at', String(to));
            });
            return;
        }
        if (!frame && panel.isConnected) {
            last = performance.now();
            frame = requestAnimationFrame(loop);
        }
    }

    function setOn(next: boolean, hop = true): void {
        on = next;
        panel.classList.toggle('rank-run', on);
        if (hop) sweepWave(cards);
        if (on) {
            started = performance.now();
            place = cards.map(() => null);
            refresh();
            return;
        }
        cancelAnimationFrame(frame);
        frame = 0;
        cards.forEach((card, i) => card.style.setProperty('--sweep-at', home[i] ?? '0'));
    }

    return {
        refresh,
        ticked(checked) {
            const change = rankSwitch(on, checked, ticks().filter(Boolean).length, cards.length);
            if (change === null) refresh();
            else setOn(change === 'on', change !== 'settle');
            return change;
        },
        stop() {
            on = false;
            cancelAnimationFrame(frame);
            frame = 0;
        },
    };
}
