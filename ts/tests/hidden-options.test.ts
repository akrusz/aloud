/**
 * What the iOS app leaves out (ui/src/hidden-options.ts): the Inworld voices,
 * Grok speech recognition and the Kimi facilitator, on iPhone and iPad only.
 * Hidden means absent from what each list is built from, so a saved pick of
 * one runs as the language's default, and the consent sheet names the
 * companies that are left.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

let platform: 'ios' | 'android' | 'web' = 'ios';
vi.mock('../ui/src/is-desktop.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/is-desktop.js')>()),
    capacitorPlatform: () => platform,
    isCapacitor: () => platform !== 'web',
    isTauri: () => false,
}));

import {
    hiddenOptions,
    isHiddenModel,
    isHiddenStt,
    isHiddenVoice,
    optionalRecipients,
} from '../ui/src/hidden-options.js';
import {
    buildScoredVoiceList,
    effectiveVoice,
    fetchCloudVoices,
    isBlockedVoice,
    resolveParticipantVoices,
    type CloudVoice,
} from '../ui/src/voice-picker.js';
import { resolveSttChoice, sttEngineOptions } from '../ui/src/adapters/stt-picker.js';
import { defaultModelFor, fetchModels, followShortlist, offShortlist, sessionModel } from '../ui/src/model-picker.js';
import { setUiLang } from '../ui/src/i18n.js';
import type { NotingParticipantConfig } from '../ui/src/settings.js';

const KIMI = 'openrouter/moonshotai/kimi-k2';

const CATALOG: CloudVoice[] = [
    { name: 'Harper', gender: 'female', tier: 'premium', default: true },
    { name: 'Leda', gender: 'female', tier: 'premium' },
    { name: 'Xiaoyue', gender: 'female', tier: 'premium', multilingual: true, zhNative: true },
    { name: 'Luna', gender: 'female', tier: 'premium' },
    { name: 'Wren', gender: 'female', tier: 'value' },
    { name: 'Silas', gender: 'male', tier: 'premium' },
    { name: 'Clive (GB)', gender: 'male', tier: 'premium' },
];

const MODELS = {
    models: [
        { provider: 'anthropic', model: 'claude-opus-5-5', creditsPerHour: 3, default: true },
        { provider: 'openai', model: 'gpt-6-sol', creditsPerHour: 1, zhDefault: true },
        { provider: 'openrouter', model: 'moonshotai/kimi-k2', creditsPerHour: 0.5, expanded: true },
    ],
};

beforeEach(() => {
    vi.stubGlobal('navigator', { language: 'en-US' });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: unknown) =>
            String(url).includes('/me/models')
                ? new Response(JSON.stringify(MODELS))
                : new Response(JSON.stringify(CATALOG))
        )
    );
});
afterEach(() => {
    platform = 'ios';
    setUiLang('en');
    vi.unstubAllGlobals();
});

describe('the rule', () => {
    it('hides the Inworld voices, Grok and Kimi on iOS', () => {
        expect(hiddenOptions('ios')).toEqual({
            voices: ['Luna', 'Wren', 'Silas', 'Clive (GB)'],
            stt: ['aloud-grok'],
            models: [KIMI],
        });
        expect(isHiddenVoice('Luna', 'ios')).toBe(true);
        expect(isHiddenStt('aloud-grok', 'ios')).toBe(true);
        expect(isHiddenModel(KIMI, 'ios')).toBe(true);
        expect(isHiddenVoice('Harper', 'ios')).toBe(false);
    });

    it('hides nothing on Android, the web or the desktop app', () => {
        for (const p of ['android', 'web'] as const) {
            expect(hiddenOptions(p)).toEqual({ voices: [], stt: [], models: [] });
        }
    });
});

describe("the companies named for them follow it", () => {
    it('drops those reached only through what iOS hides', () => {
        expect(optionalRecipients('ios')).toEqual({
            direct: ['Anthropic', 'Google', 'Microsoft'],
            viaOpenRouter: ['Prime Intellect'],
        });
    });

    it('keeps every company elsewhere', () => {
        for (const p of ['android', 'web'] as const) {
            expect(optionalRecipients(p)).toEqual({
                direct: ['Anthropic', 'Google', 'Microsoft', 'Inworld', 'xAI'],
                viaOpenRouter: ['Prime Intellect', 'CoreWeave', 'Crusoe'],
            });
        }
    });
});

describe('voices on iOS', () => {
    it('are left out of the hosted catalog every picker reads', async () => {
        const names = (await fetchCloudVoices(true)).map((v) => v.name);
        expect(names).toEqual(['Harper', 'Leda', 'Xiaoyue']);
    });

    it('a saved Inworld pick speaks with the default, in English and Chinese', async () => {
        const hosted = await fetchCloudVoices(true);
        expect(effectiveVoice('aloud:Luna', buildScoredVoiceList(null, false, hosted, 'en'), 'en')).toBe('aloud:Harper');
        expect(effectiveVoice('aloud:Wren', buildScoredVoiceList(null, false, hosted, 'zh'), 'zh')).toBe('aloud:Xiaoyue');
        // Before the catalog has loaded, the id alone says so.
        expect(isBlockedVoice('aloud:Clive (GB)')).toBe(true);
        expect(effectiveVoice('aloud:Silas', [], 'en')).toBeNull();
    });

    it("moves a noting participant's Inworld voice onto the session's", () => {
        const participants = [{ type: 'ai', voice: 'aloud:Silas' }] as unknown as NotingParticipantConfig[];
        expect(resolveParticipantVoices(participants, 'aloud:Harper')).toBe(true);
        expect((participants[0] as { voice?: string }).voice).toBe('aloud:Harper');
    });

    it('stay offered on Android', async () => {
        platform = 'android';
        expect((await fetchCloudVoices(true)).map((v) => v.name)).toContain('Luna');
        expect(isBlockedVoice('aloud:Luna')).toBe(false);
    });
});

describe('speech recognition on iOS', () => {
    it('offers no Grok in Chinese, and GPT still', () => {
        const zh = sttEngineOptions(true, 'exploration', 'zh').map((o) => o.value);
        expect(zh).not.toContain('aloud-grok');
        expect(zh).toContain('aloud-gpt-transcribe');
    });

    it("runs a saved Grok pick as the mode's default", () => {
        setUiLang('zh');
        expect(resolveSttChoice('aloud-grok', true, 'exploration')).toBe('aloud-gpt-transcribe');
        expect(resolveSttChoice('aloud-grok', true, 'noting')).toBe('capacitor');
    });

    it('keeps Grok on Android', () => {
        platform = 'android';
        setUiLang('zh');
        expect(sttEngineOptions(true, 'exploration', 'zh').map((o) => o.value)).toContain('aloud-grok');
        expect(resolveSttChoice('aloud-grok', true, 'exploration')).toBe('aloud-grok');
    });
});

describe('models on iOS', () => {
    it('leaves Kimi out of the hosted list, and a saved Kimi pick goes to the default', async () => {
        const models = (await fetchModels('aloud'))!;
        expect(models.map((m) => m.value)).not.toContain(KIMI);
        const followed = followShortlist(KIMI, models, {
            offShortlist: (m) => offShortlist(m, false),
            keepOffShortlist: false,
            deliberate: new Set(),
            languageDefault: defaultModelFor(models, false),
        });
        expect(followed).toBe('');
    });

    it("runs a saved Kimi pick on the language's default at Begin", async () => {
        expect(await sessionModel('aloud', KIMI, false)).toBe('anthropic/claude-opus-5-5');
        expect(await sessionModel('aloud', KIMI, true)).toBe('openai/gpt-6-sol');
        expect(await sessionModel('aloud', 'openai/gpt-6-sol', false)).toBe('openai/gpt-6-sol');
        expect(await sessionModel('anthropic', 'claude-opus-5-5', false)).toBe('claude-opus-5-5');
    });
});
