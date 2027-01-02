/**
 * Two easter eggs on the setup form's sweep cards (eggs.ts): "A murder of
 * crows", everyone in the noting circle set to the crow, who hop and caw in
 * turn, and "All of the above", ticking every vibe at a quick pace, which makes a
 * vibraphone of them: a run up the six, then each card a bar that sounds at
 * every tick and untick, until they are left alone for a moment. Neither
 * changes what the setup is. Nothing here is kept: a fresh render starts plain.
 */

import { markEggFound } from './eggs.js';
import type { NotingParticipantConfig } from './settings.js';
import { playCrows, playVibe, playVibesRun } from './sound-player.js';

/** One card's hop (app-base.css .sweep-hop, sweepHop). */
const HOP_MS = 340;
/** Between one card's hop and the next, and between the notes of the run
 *  (RUN_STEP_S in scripts/render-egg-sounds.mjs). */
const HOP_STAGGER_MS = 70;
/** Between one crow's hop and caw and the next's (CAW_STEP_S there). */
const CAW_STAGGER_MS = 280;
/** Two crows are only a pair. */
const MURDER = 3;
/** The hatching sound comes in over the run's ring. */
const HATCH_AFTER_RUN_MS = 900;
/** This many of the vibes ticked within this long is play; slower is someone
 *  choosing them. Not all six: a fresh setup has some ticked already. */
const VIBES_QUICK = 4;
const VIBES_WITHIN_MS = 5000;
/** The bars go quiet once none has been struck for this long, so that whoever
 *  goes back to choosing does it in silence. */
const VIBES_REST_MS = 4000;

function reducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The end of each card's hop, put off when it hops again before it. */
const landings = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>();

/** A hop down `cards` in order. Nothing under reduced motion. */
export function sweepWave(cards: readonly HTMLElement[], staggerMs = HOP_STAGGER_MS): void {
    if (cards.length === 0 || reducedMotion()) return;
    cards.forEach((card, i) => {
        card.classList.remove('sweep-hop');
        card.style.setProperty('--hop-delay', `${i * staggerMs}ms`);
        clearTimeout(landings.get(card));
        landings.set(
            card,
            setTimeout(() => card.classList.remove('sweep-hop'), i * staggerMs + HOP_MS + 50)
        );
    });
    // Reflow, so a hop still on a card starts again.
    void cards[0]!.offsetWidth;
    for (const card of cards) card.classList.add('sweep-hop');
}

/** The "A murder of crows" egg, for when a participant has just been given a
 *  sound: nothing unless the whole circle, whose cards are `rows`, is crows. */
export function crowJoined(circle: readonly NotingParticipantConfig[], rows: readonly HTMLElement[]): void {
    if (circle.length < MURDER || !circle.every((p) => p.type === 'sound' && p.sound === 'crow')) return;
    sweepWave(rows, CAW_STAGGER_MS);
    void markEggFound('crows', playCrows(circle.length).done);
}

export interface VibesEgg {
    /** A card ticked or unticked by the person, and only by them: a voice
     *  command, a preset or a restored setup is not playing. */
    struck(card: HTMLElement): void;
}

/** The "All of the above" egg on the vibe cards, in order. */
export function vibesEgg(cards: readonly HTMLElement[]): VibesEgg {
    /** When each card was last ticked, and when the bars go quiet. */
    const tickedAt = new Map<HTMLElement, number>();
    let quietAt = 0;
    const ticked = (card: HTMLElement): boolean => card.querySelector<HTMLInputElement>('input')?.checked === true;
    return {
        struck(card) {
            const now = Date.now();
            if (ticked(card)) tickedAt.set(card, now);
            else tickedAt.delete(card);
            if (now < quietAt) {
                quietAt = now + VIBES_REST_MS;
                playVibe(cards.indexOf(card));
                sweepWave([card]);
                return;
            }
            const quick = [...tickedAt.values()].filter((at) => now - at <= VIBES_WITHIN_MS).length;
            if (quick < VIBES_QUICK || !cards.every(ticked)) return;
            quietAt = now + VIBES_REST_MS;
            playVibesRun();
            sweepWave(cards);
            void markEggFound('vibes', new Promise((resolve) => setTimeout(resolve, HATCH_AFTER_RUN_MS)));
        },
    };
}
