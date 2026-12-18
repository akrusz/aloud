/**
 * A first session's setup (ui/src/first-sit.ts): the setup as it stands,
 * marked, on a copy, so the flag never reaches the setup that gets saved; in
 * a mode with a facilitator to talk to.
 */
import { describe, it, expect } from 'vitest';

import {
    INTROS_HEARD_KEY,
    firstSitFromSteps,
    forgetHeardIntros,
    introToPlay,
    markIntroHeard,
    type IntroStores,
} from '../ui/src/first-sit.js';
import { defaultSetup, type SessionSetup } from '../ui/src/settings.js';
import { SESSION_INTROS } from '../src/facilitation/session-intros.js';
import { SETUP_PRESETS, setupPresetChanges } from '../src/facilitation/setup-presets.js';
import type { SessionState } from '../src/facilitation/session.js';
import { InMemoryKvStorage, type SessionStoreApi } from '../src/platform/index.js';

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

describe('firstSitFromSteps', () => {
    it('is the setup as it stands, guidance included, marked a first session', () => {
        expect(firstSitFromSteps(edited)).toEqual({ ...edited, firstSit: true });
    });

    it('leaves the setup it was built from unmarked', () => {
        firstSitFromSteps(edited);
        expect(edited.firstSit).toBeUndefined();
    });

    it('marks felt sense too, and leaves a noting circle as it is', () => {
        expect(firstSitFromSteps({ ...edited, meditationType: 'felt_sense' }).firstSit).toBe(true);
        const noting: SessionSetup = { ...edited, meditationType: 'noting' };
        expect(firstSitFromSteps(noting)).toBe(noting);
    });
});

/**
 * The first session of each mode or preset with an introduction of its own
 * (core session-intros.ts): which one a setup has, heard once per device,
 * seeded once from saved history for the modes, and played again after the
 * tips reset.
 */
describe('introductions', () => {
    const presetSetup = (id: string): SessionSetup => {
        const preset = SETUP_PRESETS.find((p) => p.id === id)!;
        const changes = setupPresetChanges(preset);
        return {
            ...edited,
            meditationType: changes.mode,
            focuses: changes.focuses ?? edited.focuses,
            qualities: changes.qualities ?? edited.qualities,
            directiveness: changes.guidance ?? edited.directiveness,
        };
    };

    function stores(saved: Array<{ meditationType?: string }> = []): IntroStores & { loads: () => number } {
        let loads = 0;
        const sessions: SessionStoreApi = {
            list: async () => saved.map((_, i) => `s${i}`),
            load: async (id) => {
                loads++;
                return saved[Number(id.slice(1))] as SessionState;
            },
            save: async () => {},
            delete: async () => {},
        };
        return { kv: new InMemoryKvStorage(), sessions, loads: () => loads };
    }

    it('names a mode or a preset by each key, in both languages', () => {
        const kinds = new Set<string>(['felt_sense', 'outcome_chain', ...SETUP_PRESETS.map((p) => p.id)]);
        for (const [kind, lines] of Object.entries(SESSION_INTROS)) {
            expect(kinds.has(kind), kind).toBe(true);
            expect(lines.en.trim(), kind).not.toBe('');
            expect(lines['zh-CN'].trim(), kind).not.toBe('');
        }
    });

    it('is the preset the setup matches, however it got there, and none for Freeform or a mix of its own', async () => {
        for (const id of ['unwind', 'pleasant', 'kindness', 'parts-work']) {
            expect(await introToPlay(presetSetup(id), stores())).toBe(id);
        }
        expect(await introToPlay(presetSetup('freeform'), stores())).toBeNull();
        expect(await introToPlay({ ...presetSetup('unwind'), directiveness: 3 }, stores())).toBeNull();
        expect(await introToPlay(edited, stores())).toBeNull();
    });

    it("is the mode's own in a staged mode, and none for noting, whatever the exploration fields say", async () => {
        expect(await introToPlay({ ...presetSetup('unwind'), meditationType: 'felt_sense' }, stores())).toBe('felt_sense');
        expect(await introToPlay({ ...presetSetup('unwind'), meditationType: 'outcome_chain' }, stores())).toBe('outcome_chain');
        expect(await introToPlay({ ...edited, meditationType: 'noting' }, stores())).toBeNull();
    });

    it('is heard once per device', async () => {
        const s = stores();
        const unwind = presetSetup('unwind');
        expect(await introToPlay(unwind, s)).toBe('unwind');
        await markIntroHeard('unwind', s.kv);
        await markIntroHeard('unwind', s.kv);
        expect(await introToPlay(unwind, s)).toBeNull();
        expect(await introToPlay(presetSetup('kindness'), s)).toBe('kindness');
        expect(JSON.parse((await s.kv.get(INTROS_HEARD_KEY))!)).toEqual(['unwind']);
    });

    it('counts a mode as heard where history holds a session of it, reading history once', async () => {
        const s = stores([{ meditationType: 'exploration' }, { meditationType: 'felt_sense' }, { meditationType: 'outcome_chain' }, {}]);
        expect(await introToPlay({ ...edited, meditationType: 'felt_sense' }, s)).toBeNull();
        expect(await introToPlay({ ...edited, meditationType: 'outcome_chain' }, s)).toBeNull();
        expect(await introToPlay(presetSetup('unwind'), s)).toBe('unwind');
        expect(s.loads()).toBe(4);
    });

    it('plays every one again after the tips reset, history or not', async () => {
        const s = stores([{ meditationType: 'felt_sense' }]);
        const feltSense = { ...edited, meditationType: 'felt_sense' as const };
        expect(await introToPlay(feltSense, s)).toBeNull();
        await markIntroHeard('unwind', s.kv);
        await forgetHeardIntros(s.kv);
        expect(await introToPlay(feltSense, s)).toBe('felt_sense');
        expect(await introToPlay(presetSetup('unwind'), s)).toBe('unwind');
    });

    it('writes nothing on a reset before any session had one', async () => {
        const s = stores();
        await forgetHeardIntros(s.kv);
        expect(await s.kv.keys()).toEqual([]);
    });

    it('plays nothing when the history cannot be read, and tries again next time', async () => {
        const s = stores();
        s.sessions.list = async () => {
            throw new Error('offline');
        };
        expect(await introToPlay(presetSetup('unwind'), s)).toBeNull();
        expect(await s.kv.get(INTROS_HEARD_KEY)).toBeNull();
    });
});
