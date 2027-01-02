/**
 * Which particle kind the calendar picks for each theme (particle-kinds.ts),
 * the kinds each theme offers, and which way is up for the fire, the rain and
 * the candle (ember-stir.ts upAngle).
 */
import { describe, it, expect } from 'vitest';
import { deviceToScreen, upAngle } from '../ui/src/ember-stir.js';
import {
    PARTICLE_KINDS,
    kindsFor,
    parseChoice,
    resolveChoice,
    seasonalKind,
} from '../ui/src/particle-kinds.js';

const on = (y: number, m: number, d: number): Date => new Date(y, m - 1, d, 12);

describe('seasonalKind by day', () => {
    it('goes snow, petals, dandelion, leaves through the year', () => {
        expect(seasonalKind('day', on(2027, 1, 10))).toBe('snow');
        expect(seasonalKind('day', on(2027, 4, 10))).toBe('petals');
        expect(seasonalKind('day', on(2027, 7, 10))).toBe('dandelion');
        expect(seasonalKind('day', on(2027, 10, 10))).toBe('leaves');
        expect(seasonalKind('day', on(2027, 12, 1))).toBe('snow');
    });

    it('turns the seasons round south of the equator', () => {
        expect(seasonalKind('day', on(2027, 1, 10), 'Australia/Sydney')).toBe('dandelion');
        expect(seasonalKind('day', on(2027, 7, 10), 'America/Argentina/Buenos_Aires')).toBe('snow');
        expect(seasonalKind('day', on(2027, 10, 10), 'Pacific/Auckland')).toBe('petals');
    });
});

describe('seasonalKind by night', () => {
    it('has meteors at the Perseids and the Geminids', () => {
        expect(seasonalKind('night', on(2027, 8, 12))).toBe('meteors');
        expect(seasonalKind('night', on(2027, 12, 14))).toBe('meteors');
        expect(seasonalKind('night', on(2027, 8, 14))).toBe('waves');
    });

    it('has meteors at the smaller showers, the Quadrantids only in the north', () => {
        for (const [m, from, to] of [[4, 21, 23], [5, 5, 6], [10, 20, 22], [11, 16, 18]] as const) {
            for (const tz of ['', 'Australia/Sydney']) {
                expect(seasonalKind('night', on(2027, m, from - 1), tz)).not.toBe('meteors');
                expect(seasonalKind('night', on(2027, m, from), tz)).toBe('meteors');
                expect(seasonalKind('night', on(2027, m, to), tz)).toBe('meteors');
                expect(seasonalKind('night', on(2027, m, to + 1), tz)).not.toBe('meteors');
            }
        }
        expect(seasonalKind('night', on(2027, 1, 3))).toBe('meteors');
        expect(seasonalKind('night', on(2027, 1, 5))).toBe('embers');
        expect(seasonalKind('night', on(2027, 1, 3), 'Australia/Sydney')).toBe('fireflies');
    });

    it('has a meteor night for Apophis, in 2029 alone', () => {
        expect(seasonalKind('night', on(2029, 4, 13))).toBe('meteors');
        expect(seasonalKind('night', on(2028, 4, 13))).toBe('embers');
    });

    it('has lanterns from Lunar New Year to the Lantern Festival', () => {
        expect(seasonalKind('night', on(2027, 2, 5))).toBe('embers');
        expect(seasonalKind('night', on(2027, 2, 6))).toBe('lanterns');
        expect(seasonalKind('night', on(2027, 2, 21))).toBe('lanterns');
        expect(seasonalKind('night', on(2027, 2, 22))).toBe('embers');
    });

    it('has string lights in December, south too', () => {
        expect(seasonalKind('night', on(2026, 12, 19))).toBe('lights');
        expect(seasonalKind('night', on(2026, 12, 19), 'Australia/Sydney')).toBe('lights');
    });

    it('has aurora in March and September, south too, after the lanterns', () => {
        expect(seasonalKind('night', on(2027, 3, 10))).toBe('aurora');
        expect(seasonalKind('night', on(2027, 9, 20))).toBe('aurora');
        expect(seasonalKind('night', on(2027, 3, 10), 'Australia/Sydney')).toBe('aurora');
        expect(seasonalKind('night', on(2026, 3, 4))).toBe('lanterns');
        expect(seasonalKind('night', on(2026, 3, 5))).toBe('aurora');
    });

    it('has fireflies early in the summer, then the ocean', () => {
        expect(seasonalKind('night', on(2027, 6, 1))).toBe('fireflies');
        expect(seasonalKind('night', on(2027, 7, 15))).toBe('fireflies');
        expect(seasonalKind('night', on(2027, 7, 16))).toBe('waves');
        expect(seasonalKind('night', on(2027, 8, 31))).toBe('waves');
        expect(seasonalKind('night', on(2027, 9, 1))).toBe('aurora');
        expect(seasonalKind('night', on(2027, 1, 10), 'Australia/Sydney')).toBe('fireflies');
        expect(seasonalKind('night', on(2027, 2, 25), 'Australia/Sydney')).toBe('waves');
    });

    it('has embers the rest of the year', () => {
        expect(seasonalKind('night', on(2031, 1, 20))).toBe('embers');
        expect(seasonalKind('night', on(2027, 4, 1))).toBe('embers');
        expect(seasonalKind('night', on(2027, 7, 1), 'Australia/Perth')).toBe('embers');
    });
});

describe('the kinds each theme offers', () => {
    it('gives the dark theme its own kinds, then snow on the night sky', () => {
        const night = kindsFor('night').map((k) => k.id);
        expect(night.at(-1)).toBe('snow');
        expect(night).not.toContain('petals');
        expect(kindsFor('day').map((k) => k.id)).not.toContain('embers');
    });

    it('offers bubbles by day, and the calendar never picks them', () => {
        expect(kindsFor('day').map((k) => k.id)).toContain('bubbles');
        expect(kindsFor('night').map((k) => k.id)).not.toContain('bubbles');
        for (const tz of ['', 'Australia/Sydney']) {
            for (let d = 0; d < 366; d++) {
                expect(seasonalKind('day', new Date(2027, 0, 1 + d, 12), tz)).not.toBe('bubbles');
            }
        }
    });

    it('lists every kind on one theme or the other', () => {
        const offered = new Set([...kindsFor('day'), ...kindsFor('night')].map((k) => k.id));
        expect(offered.size).toBe(PARTICLE_KINDS.length);
    });

    it('takes a stored choice only for a theme that has the kind', () => {
        expect(parseChoice('rain', 'day')).toBe('rain');
        expect(parseChoice('rain', 'night')).toBe('season');
        expect(parseChoice('snow', 'night')).toBe('snow');
        expect(parseChoice('snowflakes', 'day')).toBe('season');
        expect(parseChoice(undefined, 'day')).toBe('season');
        expect(parseChoice('nonsense', 'night')).toBe('season');
    });

    it('resolves a fixed choice to itself and a seasonal one by the calendar', () => {
        expect(resolveChoice('rain', 'day', on(2027, 1, 10))).toBe('rain');
        expect(PARTICLE_KINDS.map((k) => k.id)).toContain(resolveChoice('season', 'night', on(2027, 3, 3)));
    });
});

describe('upAngle', () => {
    it('is 0 for a phone held upright, and leans against a turn', () => {
        // Upright: the reading points up the device, +9.8 on y.
        expect(upAngle(...deviceToScreen(0, 9.8, 0))).toBeCloseTo(0);
        // Turned 20 degrees clockwise: up on the screen is 20 degrees anticlockwise.
        const a = (20 * Math.PI) / 180;
        expect(upAngle(...deviceToScreen(-9.8 * Math.sin(a), 9.8 * Math.cos(a), 0))).toBeCloseTo(-20);
    });

    it('stops at 40 degrees, and is 0 for a phone lying flat', () => {
        expect(upAngle(...deviceToScreen(9.8, 0, 0))).toBe(40);
        expect(upAngle(...deviceToScreen(0.5, 0.5, 0))).toBe(0);
    });
});
