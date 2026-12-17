import { describe, it, expect } from 'vitest';
import { createDragShake, orbSpotIn } from '../ui/src/kasina.js';

describe('a dragged orb in a viewport that changes size', () => {
    const SIZE = 140;

    it('stays where it was while the viewport does', () => {
        // Left 100, top 500 in a 400 x 800 portrait screen.
        const share = { x: 170 / 400, y: 570 / 800 };
        expect(orbSpotIn(share, SIZE, 400, 800)).toEqual([100, 500]);
    });

    it('keeps its share of the screen when a phone is turned on its side', () => {
        const [left, top] = orbSpotIn({ x: 0.5, y: 0.75 }, SIZE, 800, 400);
        expect(left).toBe(330);
        expect(top).toBe(230);
    });

    it('is brought wholly on screen from a spot near an edge', () => {
        // Low in portrait: three quarters down a short landscape screen would
        // put its bottom past the edge.
        const [left, top] = orbSpotIn({ x: 0.98, y: 0.95 }, SIZE, 800, 360);
        expect(left).toBe(800 - SIZE);
        expect(top).toBe(360 - SIZE);
        expect(orbSpotIn({ x: 0.02, y: 0.01 }, SIZE, 800, 360)).toEqual([0, 0]);
    });
});

describe('shaking the dragged orb', () => {
    /** Drag back and forth along x: `strokes` strokes of `px` each, `ms` per
     *  stroke, sampled at 60 Hz. Returns how many shakes it made. */
    function wag(px: number, ms: number, strokes: number, startAt = 0): number {
        const shake = createDragShake();
        let fired = 0;
        const steps = Math.max(1, Math.round(ms / (1000 / 60)));
        for (let s = 0; s < strokes; s++) {
            for (let i = 1; i <= steps; i++) {
                const along = (px * i) / steps;
                const x = s % 2 === 0 ? along : px - along;
                if (shake.feed(200 + x, 300, startAt + s * ms + (i * ms) / steps)) fired++;
            }
        }
        return fired;
    }

    it('takes a quick shake', () => {
        expect(wag(60, 120, 5)).toBe(1);
    });

    it('takes an easy, wide one just the same', () => {
        expect(wag(160, 450, 5)).toBe(1);
    });

    it('is not a slow sway, nor moving it about with a few changes of mind', () => {
        expect(wag(160, 900, 8)).toBe(0);
        expect(wag(120, 300, 4)).toBe(0);
    });

    it('is not a drag in one direction, nor one that overshoots and comes back', () => {
        expect(wag(300, 600, 1)).toBe(0);
        expect(wag(300, 600, 2)).toBe(0);
    });

    it('is not the tremor of a finger holding it still', () => {
        expect(wag(8, 50, 40)).toBe(0);
    });

    it('is not two turns too far apart in time', () => {
        expect(wag(160, 3200, 5)).toBe(0);
    });

    it('starts afresh with each drag', () => {
        const shake = createDragShake();
        let fired = false;
        const stroke = (from: number, to: number, t: number): void => {
            for (let i = 0; i <= 10; i++) fired ||= shake.feed(from + ((to - from) * i) / 10, 0, t + i * 10);
        };
        for (let n = 0; n < 4; n++) stroke(n % 2 ? 60 : 0, n % 2 ? 0 : 60, n * 110);
        shake.reset();
        stroke(0, 60, 440);
        stroke(60, 0, 550);
        expect(fired).toBe(false);
    });
});
