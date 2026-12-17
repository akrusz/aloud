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

    it('one by itself changes nothing, and nor do two in their own time', () => {
        expect(tapped()).toEqual([]);
        expect(tapped(2000)).toEqual([]);
    });

    it('two together change the look, and two more change it back', () => {
        expect(tapped(200)).toEqual(['look']);
        expect(tapped(200, 2000, 200)).toEqual(['look', 'look']);
    });

    it('three together do nothing', () => {
        expect(tapped(200, 400)).toEqual([]);
    });

    it('four together are the rainbow and leave the look alone, however many follow', () => {
        expect(tapped(200, 400, 200)).toEqual(['rainbow']);
        expect(tapped(200, 200, 200, 200, 200)).toEqual(['rainbow']);
    });

    it('two still waiting are forgotten when gazing ends', () => {
        const look = vi.fn();
        const taps = createOrbTaps(look, vi.fn());
        taps.tap();
        taps.tap();
        taps.reset();
        vi.advanceTimersByTime(5000);
        expect(look).not.toHaveBeenCalled();
    });
});
