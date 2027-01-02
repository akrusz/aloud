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
