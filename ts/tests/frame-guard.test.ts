/** ui/src/frame-guard.ts: when an effect is drawn lighter, and when it isn't. */
import { describe, expect, it } from 'vitest';
import { createFrameGuard } from '../ui/src/frame-guard.js';

/** Run `frames` of them, each as long as `gap` says for the look it has. */
function run(frames: number, gap: (light: boolean, i: number) => number, guard = createFrameGuard()): boolean[] {
    const out: boolean[] = [];
    for (let i = 0; i < frames; i++) out.push(guard.frame(gap(out.at(-1) ?? false, i)));
    return out;
}

describe('the frame guard', () => {
    it('leaves a device that keeps up alone, hiccups and all', () => {
        expect(run(5000, (_, i) => (i % 5 ? 16.7 : 50))).not.toContain(true);
        expect(run(5000, () => 8.3)).not.toContain(true);
    });

    it('waits out a slow spell', () => {
        expect(run(5000, (_, i) => (i > 1000 && i < 1100 ? 60 : 16.7))).not.toContain(true);
    });

    it('draws less where that helps, and stays there', () => {
        const out = run(5000, (light) => (light ? 17 : 40));
        expect(out.indexOf(true)).toBeLessThan(400);
        expect(out.slice(out.indexOf(true))).not.toContain(false);
    });

    it('draws less for a steady judder too', () => {
        expect(run(5000, (light, i) => (light || i % 3 ? 16.7 : 33.3)).at(-1)).toBe(true);
    });

    it('goes back to the full look where it doesn’t, and leaves it', () => {
        const out = run(5000, () => 33.3);
        expect(out).toContain(true);
        expect(out.slice(out.lastIndexOf(true) + 1).length).toBeGreaterThan(4000);
    });

    it('takes no notice of the time a page was away', () => {
        expect(run(5000, (_, i) => (i % 2 ? 4000 : 16.7))).not.toContain(true);
    });

    it('starts light when told the device needs it', () => {
        expect(run(10, () => 16.7, createFrameGuard(true))).not.toContain(false);
    });
});
