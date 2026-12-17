/**
 * The sunrise (ui/src/setup-sunrise.ts): how big it is for the
 * room under the cards, and where it sits. The motion is CSS and is checked
 * by eye.
 */
import { describe, expect, it } from 'vitest';
import { DOME_RISE, fitSunrise, MIN_ROOM, sunriseHTML } from '../ui/src/setup-sunrise.js';

describe('the sunrise for the room it has', () => {
    it('is not there without room for it', () => {
        expect(fitSunrise(MIN_ROOM - 1, 390).shown).toBe(false);
        expect(fitSunrise(-40, 390).shown).toBe(false);
        expect(fitSunrise(MIN_ROOM, 390).shown).toBe(true);
    });

    it('takes its width from the screen alone, so it is one sun from step to step', () => {
        expect(fitSunrise(90, 390).width).toBe(fitSunrise(400, 390).width);
        expect(fitSunrise(240, 390).width).toBeGreaterThan(390);
        expect(fitSunrise(2000, 1440).width).toBe(760);
    });

    it('stands low, and sinks further in a shallow room, its top kept off the cards', () => {
        const roomy = fitSunrise(240, 390);
        expect(roomy.sink).toBe(Math.round(roomy.width * DOME_RISE * 0.25));
        const { width, sink } = fitSunrise(60, 390);
        expect(sink).toBeGreaterThan(roomy.sink);
        expect(width * DOME_RISE - sink).toBeLessThanOrEqual(60 - 12 + 1);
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
