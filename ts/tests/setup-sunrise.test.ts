/**
 * The first step's sunrise (ui/src/setup-sunrise.ts): how big it is for the
 * room under the cards, and where it sits. The motion is CSS and is checked
 * by eye.
 */
import { describe, expect, it } from 'vitest';
import { ART_RISE, DOME_RISE, fitSunrise, MIN_ROOM, sunriseHTML } from '../ui/src/setup-sunrise.js';

describe('the sunrise for the room it has', () => {
    it('is not there without room for it', () => {
        expect(fitSunrise(MIN_ROOM - 1, 390).shown).toBe(false);
        expect(fitSunrise(-40, 390).shown).toBe(false);
        expect(fitSunrise(MIN_ROOM, 390).shown).toBe(true);
    });

    it('spans a phone at least, and fills a deeper room up to a little past its edges', () => {
        expect(fitSunrise(90, 375).width).toBe(375);
        const deep = fitSunrise(240, 390);
        expect(deep.width).toBeGreaterThan(390);
        expect(deep.width * ART_RISE).toBeLessThanOrEqual(240);
        expect(fitSunrise(900, 390).width).toBe(Math.round(390 * 1.3));
    });

    it('stays modest on a wide screen', () => {
        expect(fitSunrise(150, 1100).width).toBe(480);
        expect(fitSunrise(2000, 1440).width).toBe(760);
    });

    it('sinks where the room is shallower than its dome, its top kept off the cards', () => {
        const { width, sink } = fitSunrise(60, 390);
        expect(sink).toBeGreaterThan(0);
        expect(width * DOME_RISE - sink).toBeLessThanOrEqual(60 - 12 + 1);
        expect(fitSunrise(240, 390).sink).toBe(0);
    });
});

describe('the picture', () => {
    it('is hidden from screen readers and holds the five bands and three rings', () => {
        const html = sunriseHTML();
        expect(html).toContain('aria-hidden="true"');
        expect(html.match(/class="sun-band"/g)).toHaveLength(5);
        expect(html.match(/class="sun-ring sun-ring-\d"/g)).toHaveLength(3);
    });
});
