/** The one-time notice on the setup steps (ui/src/setup-steps-notice.ts). */
import { describe, expect, it } from 'vitest';
import { stepsNoticeDue } from '../ui/src/setup-steps-notice.js';

function store(entries: Record<string, string> = {}) {
    const map = new Map(Object.entries(entries));
    return {
        get: async (k: string) => map.get(k) ?? null,
        set: async (k: string, v: string) => void map.set(k, v),
    };
}

describe('stepsNoticeDue', () => {
    it('is due for someone who has begun sessions, none of them from the steps', async () => {
        expect(await stepsNoticeDue(false, null, store())).toBe(true);
    });

    it('is not due on a first run, after a session begun from the steps, or once shown', async () => {
        expect(await stepsNoticeDue(true, null, store())).toBe(false);
        expect(await stepsNoticeDue(false, '["noting"]', store())).toBe(false);
        expect(await stepsNoticeDue(false, null, store({ 'aloud-setup-steps-notice': '1' }))).toBe(false);
    });
});
