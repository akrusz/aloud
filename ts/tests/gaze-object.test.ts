/**
 * What a stored "Gaze at" comes to (gaze-object.ts): the campfire only where
 * the device can draw it, so nobody is left gazing at nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

async function on(gl: unknown): Promise<typeof import('../ui/src/gaze-object.js')> {
    vi.resetModules();
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => gl }) });
    return import('../ui/src/gaze-object.js');
}
const glWith = (...extensions: string[]): unknown => ({
    getExtension: (name: string) => (extensions.includes(name) ? {} : null),
});

afterEach(() => vi.unstubAllGlobals());

describe('what can be gazed at', () => {
    it('has the campfire where WebGL2 can draw to half-float textures', async () => {
        for (const ext of ['EXT_color_buffer_float', 'EXT_color_buffer_half_float']) {
            const g = await on(glWith(ext));
            expect(g.gazeChoices().map((c) => c.id)).toEqual(['orb', 'candle', 'fire']);
            expect(g.parseGaze('fire')).toBe('fire');
        }
    });

    it('leaves it out elsewhere, and shows the orb to who had picked it', async () => {
        for (const gl of [null, glWith()]) {
            const g = await on(gl);
            expect(g.gazeChoices().map((c) => c.id)).toEqual(['orb', 'candle']);
            expect(g.parseGaze('fire')).toBe('orb');
            expect(g.parseGaze('candle')).toBe('candle');
        }
    });

    it('is the orb for anything it does not know', async () => {
        const g = await on(null);
        expect(g.parseGaze(undefined)).toBe('orb');
        expect(g.parseGaze('lava lamp')).toBe('orb');
    });
});
