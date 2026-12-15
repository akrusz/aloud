/**
 * Where a setup card sits on the orb's sweep, gold to orange to pink
 * (app-base.css, the sweep's shared rule; dev-docs/style.md, "The sweep").
 * A card's stop is its --sweep-at: 0 gold, 0.5 orange, 1 pink.
 */

/** Card `i` of `count` in one run, spread evenly. */
export function sweepAt(i: number, count: number): number {
    return count > 1 ? i / (count - 1) : 0;
}

/** One run in reading order across groups of `counts` cards: each group's
 *  stops, the first card gold and the last pink. */
export function sweepRun(counts: readonly number[]): number[][] {
    const total = counts.reduce((sum, n) => sum + n, 0);
    let offset = 0;
    return counts.map((n) => {
        const stops = Array.from({ length: n }, (_, i) => sweepAt(offset + i, total));
        offset += n;
        return stops;
    });
}

/** A card's stop as attributes for its tag: --sweep-at, and on the card at
 *  the pink end, data-sweep-end, which softens its wash in light. */
export function sweepAttrs(at: number): string {
    return `style="--sweep-at: ${at}"${at === 1 ? ' data-sweep-end' : ''}`;
}

// ---- The "All of the above" egg (sweep-eggs.ts rankRun) --------------------

/** Stops by rank among the ticked: the ticked cards, in reading order, make
 *  one even run whatever their places; an unticked card has none. */
export function rankStops(ticked: readonly boolean[]): (number | null)[] {
    const count = ticked.filter(Boolean).length;
    let rank = 0;
    return ticked.map((on) => (on ? sweepAt(rank++, count) : null));
}

/** Where a card that sits at `at` is `ms` into the drift: along the run to
 *  one end and back (a triangle wave, so it never jumps from pink to gold), a
 *  whole there-and-back every `periodMs`, from `at` itself at 0. */
export function driftAt(at: number, ms: number, periodMs: number): number {
    const x = (((ms / periodMs + at / 2) % 1) + 1) % 1;
    return 1 - Math.abs(2 * x - 1);
}

/** Whether a tick has just brought in the last of `total` cards. */
export function fillsAll(ticked: boolean, count: number, total: number): boolean {
    return ticked && total > 0 && count === total;
}

/**
 * What a tick by hand does to the egg, `count` of `total` cards ticked after
 * it: 'on' when it brings in the last card on the plain form, 'off' when it
 * does so with the egg on (a hop marks it), 'settle' when the egg is on and
 * it takes out the last ticked card (nothing to hop: the colours just settle
 * back), and null for any other tick.
 */
export function rankSwitch(on: boolean, ticked: boolean, count: number, total: number): 'on' | 'off' | 'settle' | null {
    if (fillsAll(ticked, count, total)) return on ? 'off' : 'on';
    if (on && !ticked && count === 0) return 'settle';
    return null;
}
