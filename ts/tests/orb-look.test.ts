import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOrbTaps } from '../ui/src/orb-look.js';

describe('taps on the orb while gazing', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    /** A tap, more at `gaps` ms apart, then a long wait. What they did, in order. */
    function tapped(...gaps: number[]): string[] {
        const did: string[] = [];
        const taps = createOrbTaps(
            () => did.push('look'),
            () => did.push('rainbow')
        );
        taps.tap();
        for (const gap of gaps) {
            vi.advanceTimersByTime(gap);
            taps.tap();
        }
        vi.advanceTimersByTime(5000);
        return did;
    }

    it('a single one changes the look', () => {
        expect(tapped()).toEqual(['look']);
    });

    it('two in their own time change it and change it back', () => {
        expect(tapped(2000)).toEqual(['look', 'look']);
    });

    it('two or three together do nothing', () => {
        expect(tapped(200)).toEqual([]);
        expect(tapped(200, 400)).toEqual([]);
    });

    it('four together are the rainbow and leave the look alone, however many follow', () => {
        expect(tapped(200, 400, 200)).toEqual(['rainbow']);
        expect(tapped(200, 200, 200, 200, 200)).toEqual(['rainbow']);
    });

    it('a single one shortly before four keeps what it did', () => {
        expect(tapped(700, 120, 120, 120)).toEqual(['look', 'rainbow']);
    });

    it('a single one still waiting is forgotten when gazing ends', () => {
        const look = vi.fn();
        const taps = createOrbTaps(look, vi.fn());
        taps.tap();
        taps.reset();
        vi.advanceTimersByTime(5000);
        expect(look).not.toHaveBeenCalled();
    });
});
