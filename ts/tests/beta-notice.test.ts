/**
 * What's Underneath?'s one-time beta notice (ui/src/beta-notice.ts): when it
 * is due, and its words. Showing it over the setup screen, once, is DOM and
 * is checked by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const dev = vi.hoisted(() => ({ on: true }));
vi.mock('../ui/src/dev-mode.js', () => ({ isDevMode: () => dev.on }));
vi.stubEnv('DEV', false);

import { betaInfoHTML, betaNoticeDue, betaNoticeHTML, betaNoticeKey, betaPageNoteHTML } from '../ui/src/beta-notice.js';
import { setUiLang } from '../ui/src/i18n.js';

afterEach(() => {
    setUiLang('en');
    dev.on = true;
});

function store(seen: Record<string, string> = {}) {
    const m = new Map(Object.entries(seen));
    return { get: async (k: string) => m.get(k) ?? null, set: async (k: string, v: string) => void m.set(k, v) };
}

describe('when it is due', () => {
    it("once per device, for What's Underneath? alone", async () => {
        expect(await betaNoticeDue('outcome_chain', store())).toBe(true);
        expect(await betaNoticeDue('outcome_chain', store({ [betaNoticeKey('outcome_chain')]: '1' }))).toBe(false);
        for (const mode of ['exploration', 'felt_sense', 'noting']) expect(await betaNoticeDue(mode, store())).toBe(false);
    });

    it('never where the build does not offer the mode', async () => {
        dev.on = false;
        expect(await betaNoticeDue('outcome_chain', store())).toBe(false);
    });
});

describe('its words', () => {
    it('a title, then the caution', () => {
        expect(betaNoticeHTML('outcome_chain')).toBe(
            '<strong>What&#39;s Underneath? is in beta</strong>\n\n' + 'We have run some evaluations on it, but please proceed with care.'
        );
    });

    it("keeps the practices to try first for the mode's page, named as the setup names them", () => {
        expect(betaPageNoteHTML('outcome_chain')).toBe(
            'This mode benefits from experience with other practices like Exploration (especially with Parts &amp; inner world) and Felt Sense, so we recommend trying those first.'
        );
        expect(betaPageNoteHTML('felt_sense')).toBe('');
    });

    it('is in Chinese in a Chinese app', () => {
        setUiLang('zh');
        const html = betaNoticeHTML('outcome_chain');
        expect(html).toContain('“底下是什么？”还在测试阶段');
        expect(html.replace(/<[^>]+>/g, '')).not.toMatch(/[A-Za-z]{4,}/);
        expect(betaPageNoteHTML('outcome_chain')).toContain('内在部分与内心世界');
    });
});

describe('the info text', () => {
    it("holds the notice's two sentences as one paragraph", () => {
        expect(betaInfoHTML('outcome_chain')).toBe(
            'We have run some evaluations on it, but please proceed with care. This mode benefits from experience with other practices like Exploration (especially with Parts &amp; inner world) and Felt Sense, so we recommend trying those first.'
        );
        setUiLang('zh');
        expect(betaInfoHTML('outcome_chain')).toMatch(/谨慎使用。如果/);
        expect(betaInfoHTML('exploration')).toBe('');
    });
});
