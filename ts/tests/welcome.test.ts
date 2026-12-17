/** Who the welcome is for (ui/src/welcome.ts). */
import { describe, expect, it } from 'vitest';
import { InMemoryKvStorage } from '../src/platform/index.js';
import { WELCOMED_KEY, welcomeDue } from '../ui/src/welcome.js';

describe('welcomeDue', () => {
    it('is once per device, and only for someone who has never begun a session', async () => {
        const kv = new InMemoryKvStorage();
        expect(await welcomeDue(false, kv)).toBe(false);
        expect(await welcomeDue(true, kv)).toBe(true);
        await kv.set(WELCOMED_KEY, '1');
        expect(await welcomeDue(true, kv)).toBe(false);
    });
});
