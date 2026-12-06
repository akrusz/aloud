/**
 * A first session's setup (ui/src/first-sit.ts): the setup as it stands,
 * marked, on a copy, so the flag never reaches the setup that gets saved; in
 * a mode with a facilitator to talk to.
 */
import { describe, it, expect } from 'vitest';

import { firstSitFromCards } from '../ui/src/first-sit.js';
import { defaultSetup, type SessionSetup } from '../ui/src/settings.js';

const edited: SessionSetup = {
    ...defaultSetup,
    intention: 'the job decision',
    intentionByMode: { exploration: 'the job decision' },
    focuses: ['inner_parts'],
    qualities: [],
    directiveness: 1,
    provider: 'aloud',
    model: 'anthropic/some-model',
    voice: 'aloud:Harper',
    language: 'zh',
};

describe('firstSitFromCards', () => {
    it('is the setup as it stands, guidance included, marked a first session', () => {
        expect(firstSitFromCards(edited)).toEqual({ ...edited, firstSit: true });
    });

    it('leaves the setup it was built from unmarked', () => {
        firstSitFromCards(edited);
        expect(edited.firstSit).toBeUndefined();
    });

    it('marks felt sense too, and leaves a noting circle as it is', () => {
        expect(firstSitFromCards({ ...edited, meditationType: 'felt_sense' }).firstSit).toBe(true);
        const noting: SessionSetup = { ...edited, meditationType: 'noting' };
        expect(firstSitFromCards(noting)).toBe(noting);
    });
});
