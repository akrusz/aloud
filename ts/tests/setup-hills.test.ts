/**
 * Exploration's hills (ui/src/setup-hills.ts): what each says and where it
 * goes, and the art's shape. How it fits a screen is checked by eye.
 */
import { describe, expect, it } from 'vitest';
import { hillsHTML, ridgePath } from '../ui/src/setup-hills.js';

const html = hillsHTML([
    { to: 'presets', name: 'Presets', line: 'Our favorite combinations, ready to start' },
    { to: 'types', name: 'Other Types', line: 'Felt Sense, Noting and more' },
]);

describe('the hills', () => {
    it('are a button each, named, to its step', () => {
        expect([...html.matchAll(/class="hill" data-go="(\w+)"/g)].map((m) => m[1])).toEqual(['presets', 'types']);
        expect(html).toContain('Other Types');
        expect(html).toContain('Felt Sense, Noting and more');
    });

    it('hide the sky from screen readers, its clouds without their outline', () => {
        expect(html).toContain('class="hills-sky" aria-hidden="true"');
        expect(html).toContain('#ffffff');
        expect(html).not.toContain('url(#outline)');
    });

    it('run edge to edge in curves that meet', () => {
        const d = ridgePath({ a1: 20, p1: 0, a2: 5, p2: 1 }, 4);
        expect(d).toMatch(/^M0,/);
        expect(d.match(/C/g)).toHaveLength(4);
        expect(d).toContain(' 390.0,');
    });
});
