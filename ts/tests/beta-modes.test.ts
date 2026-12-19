/**
 * The beta-mode gate (ui/src/beta-modes.ts): a release build without
 * developer mode never offers What's Underneath?, and a setup stored with it
 * reads as exploration while what is stored stays as it was.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const local = new Map<string, string>();

vi.mock('../ui/src/is-desktop.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../ui/src/is-desktop.js')>();
    return { ...actual, isCapacitor: () => false, isTauri: () => false };
});

(globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k),
    clear: () => local.clear(),
    key: (i: number) => Array.from(local.keys())[i] ?? null,
    get length() {
        return local.size;
    },
} as Storage;

import { betaModesEnabled, isOfferedMode, offeredMode } from '../ui/src/beta-modes.js';
import { setDevMode } from '../ui/src/dev-mode.js';
import { loadSetup } from '../ui/src/settings.js';
import { cardsHTML, liveName, stepHeadsHTML } from '../ui/src/setup-steps.js';
import { setUiLang } from '../ui/src/i18n.js';

const STORED_SETUP = 'aloud:preview:setup';

beforeEach(() => {
    local.clear();
    vi.stubEnv('DEV', false);
});

afterEach(() => {
    vi.unstubAllEnvs();
    setUiLang('en');
});

describe('beta modes, gate off (a release build, developer mode off)', () => {
    it('is off', () => {
        expect(betaModesEnabled()).toBe(false);
        expect(isOfferedMode('outcome_chain')).toBe(false);
        expect(isOfferedMode('felt_sense')).toBe(true);
        expect(offeredMode('outcome_chain')).toBe('exploration');
    });

    it('offers no card, no step and no mention on the hill', () => {
        const cards = cardsHTML();
        expect(cards).not.toContain('outcome_chain');
        expect(cards).toContain('Felt Sense and Noting');
        expect(cards).not.toContain('Felt Sense, Noting and more');
        expect(stepHeadsHTML(false)).not.toContain('data-on="outcome_chain"');
    });

    it('reads a stored outcome_chain as exploration, and leaves what is stored alone', async () => {
        const stored = JSON.stringify({
            meditationType: 'outcome_chain',
            intentionByMode: { outcome_chain: 'snapping', exploration: 'breath' },
        });
        local.set(STORED_SETUP, stored);
        const setup = await loadSetup();
        expect(setup.meditationType).toBe('exploration');
        expect(setup.intention).toBe('breath');
        expect(local.get(STORED_SETUP)).toBe(stored);
    });
});

describe('beta modes, gate on', () => {
    it('is on in a dev build', () => {
        vi.stubEnv('DEV', true);
        expect(betaModesEnabled()).toBe(true);
        expect(cardsHTML()).toContain('data-go="outcome_chain"');
    });

    it('is on with developer mode, and the card, step and stored pick come back', async () => {
        setDevMode(true);
        expect(betaModesEnabled()).toBe(true);
        const cards = cardsHTML();
        expect(cards).toContain('data-go="outcome_chain"');
        expect(cards).toContain('Felt Sense, Noting and more');
        expect(stepHeadsHTML(false)).toContain('data-on="outcome_chain"');
        local.set(STORED_SETUP, JSON.stringify({ meditationType: 'outcome_chain' }));
        expect((await loadSetup()).meditationType).toBe('outcome_chain');
    });
});

describe("What's Underneath? is labelled beta where it is offered", () => {
    const tag = '<span class="beta-tag">(beta)</span>';

    it('on its card and its step\'s heading, in a span apart from the name', () => {
        vi.stubEnv('DEV', true);
        expect(cardsHTML()).toContain(`<span class="step-card-name">What&#39;s Underneath? ${tag}</span>`);
        expect(stepHeadsHTML(false)).toContain(`<h1 tabindex="-1">What&#39;s Underneath? ${tag}</h1>`);
        // Felt Sense and Noting are not beta.
        expect(cardsHTML().match(/beta-tag/g)).toHaveLength(1);
        expect(stepHeadsHTML(false).match(/beta-tag/g)).toHaveLength(1);
    });

    it('not in the name "Begin now" says', () => {
        expect(liveName({ mode: 'outcome_chain', selected: null, preset: false, same: false })).toBe("What's Underneath?");
    });

    it('in Chinese brackets, with no space before them', () => {
        vi.stubEnv('DEV', true);
        setUiLang('zh');
        expect(cardsHTML()).toContain('底下是什么？<span class="beta-tag">（测试版）</span>');
    });
});
