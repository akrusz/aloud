/** "Same as last time" on the first setup step (ui/src/last-begun.ts). */
import { describe, expect, it } from 'vitest';
import { setupMark } from '../ui/src/last-begun.js';
import type { SessionSetup } from '../ui/src/settings.js';

const base = {
    meditationType: 'exploration',
    intention: '',
    focuses: ['body', 'emotions'],
    qualities: [],
    directiveness: 3,
    feltSensePace: 2,
    feltSenseCheckins: true,
    voice: 'a',
} as unknown as SessionSetup;
const mark = (patch: object): string => setupMark({ ...base, ...patch } as SessionSetup);

describe('setupMark', () => {
    it('is the same for the same choices, whatever order they were ticked in or voice speaks them', () => {
        expect(mark({ focuses: ['emotions', 'body'], voice: 'b' })).toBe(mark({}));
        expect(mark({ feltSensePace: 5 })).toBe(mark({}));
    });

    it('differs once a choice that makes the session does', () => {
        for (const patch of [{ directiveness: 4 }, { focuses: ['body'] }, { intention: 'rest' }, { meditationType: 'noting' }]) {
            expect(mark(patch)).not.toBe(mark({}));
        }
    });
});
