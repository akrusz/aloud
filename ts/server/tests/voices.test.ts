import { describe, it, expect } from 'vitest';
import { NOVELTY_VOICE_NOTE } from '@aloud/core/facilitation';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { resolveVoice, defaultVoice, CURATED_VOICES, type TtsProvider } from '../src/providers/voice-catalog.js';
import type { CloudVoice } from '../src/contract.js';

describe('voice catalog', () => {
    it('resolves a curated short name to its (provider, voiceId)', () => {
        expect(resolveVoice('Leda')).toEqual({ provider: 'google', voiceId: 'en-US-Chirp3-HD-Leda' });
        // An Inworld id carries its model after the colon.
        expect(resolveVoice('Luna')).toEqual({ provider: 'inworld', voiceId: 'Luna:inworld-tts-2' });
    });

    it('resolves no voice to the default, the curated voice whole', () => {
        const d = defaultVoice();
        // The default path carries the curated voice's style/paceBias (Harper's
        // softvoice would otherwise silently drop on no-voice requests).
        expect(resolveVoice(undefined)).toEqual({
            provider: d.provider,
            voiceId: d.providerVoiceId,
            ...(d.style ? { style: d.style } : {}),
            ...(d.paceBias ? { paceBias: d.paceBias } : {}),
            ...(d.gainDb ? { gainDb: d.gainDb } : {}),
            ...(d.lead ? { lead: d.lead } : {}),
        });
        expect(d.default).toBe(true);
    });

    it("resolves a provider's own voice id of every shape to the default, a curated voice's included", () => {
        const fallback = resolveVoice(undefined);
        for (const voice of [
            'en-US-Chirp3-HD-Charon',
            'en-US-Neural2-C',
            'en-US-Standard-B',
            'en-US-Studio-O',
            'en-US-SaraNeural',
            'zh-CN-XiaochenNeural',
            'en-US-AvaMultilingualNeural',
            'en-US-Andrew_DragonHDLatestNeural',
            'en-US-Harper:MAI-Voice-2.1',
            'en-AU-Isla:MAI-Voice-2.1-Flash',
            ...CURATED_VOICES.map((v) => v.providerVoiceId),
        ]) {
            expect(resolveVoice(voice), voice).toEqual(fallback);
        }
        // With Google alone the default is Leda, whatever provider the id names.
        const google = new Set<TtsProvider>(['google']);
        expect(resolveVoice('en-US-SaraNeural', google)).toEqual(resolveVoice('Leda'));
        expect(resolveVoice('en-US-Chirp3-HD-Charon', google)).toEqual(resolveVoice('Leda'));
    });

    it('resolves a crafted voice, or any other value, to the default', () => {
        const fallback = resolveVoice(undefined);
        for (const voice of [
            'en-US-AvaNeural">INJECTED</voice><voice name="en-US-AvaNeural',
            'en-US-Ava"Neural',
            "en-US-Ava'Neural",
            'en-US-Ava<Neural',
            'en-US-AvaNeural>',
            'en-US-Ava&amp;Neural',
            'en-US-Ava Neural',
            'en-US-AvaNeural\n',
            'en-us-AvaNeural',
            'Luna:inworld-tts-2',
            `en-US-${'A'.repeat(60)}Neural`,
        ]) {
            expect(resolveVoice(voice), voice).toEqual(fallback);
        }
        // A JSON body can carry any type, and a one-item array stringifies to the name it holds.
        expect(resolveVoice(['Leda'] as unknown as string)).toEqual(fallback);
        expect(resolveVoice(['Yunfan'] as unknown as string)).toEqual(fallback);
        expect(resolveVoice(42 as unknown as string)).toEqual(fallback);
    });

    it('resolves a removed curated short name to the default', () => {
        // Mira was removed 2026-09-01; a stored pick must keep speaking.
        expect(resolveVoice('Mira').voiceId).toBe(defaultVoice().providerVoiceId);
    });

    it('marks one voice as the zh default, since a client takes the first it finds', () => {
        expect(CURATED_VOICES.filter((v) => v.zhNative).map((v) => v.name)).toEqual(['Xiaoyue']);
    });

    it('still answers to a renamed voice\'s old name, which clients have stored', () => {
        expect(resolveVoice('Yunfan')).toEqual(resolveVoice('Dahai'));
        expect(resolveVoice('Yunfan').voiceId).toBe('zh-CN-Yunfan:DragonHDLatestNeural');
    });

    it('defaultVoice falls through its chain to a provider with a key', () => {
        const flagged = defaultVoice();
        // Full availability: the flagged default wins.
        expect(defaultVoice(new Set(['google', 'inworld', 'azure'])).name).toBe(flagged.name);
        // Flagged provider missing: next chain entry on a configured provider.
        expect(defaultVoice(new Set(['google'])).provider).toBe('google');
        expect(defaultVoice(new Set(['inworld'])).name).toBe('Luna');
        // Nothing configured: still returns the flagged default (the route's
        // synthFor null-check turns it into provider_error).
        expect(defaultVoice(new Set()).name).toBe(flagged.name);
    });

    it('resolves the Easter-egg voice by name, pitch included, and never falls back to it', () => {
        expect(resolveVoice('XR-7')).toEqual({ provider: 'google', voiceId: 'en-US-Standard-E', pitch: -12, gainDb: -1.5 });
        const providers: TtsProvider[] = ['google', 'azure', 'inworld'];
        // Every set of configured providers, the empty one included.
        for (let mask = 0; mask < 1 << providers.length; mask++) {
            const available = new Set(providers.filter((_, i) => mask & (1 << i)));
            expect(defaultVoice(available).novelty, [...available].join(',')).toBeUndefined();
            expect(resolveVoice(undefined, available).voiceId).not.toBe('en-US-Standard-E');
            expect(resolveVoice('Mira', available).voiceId).not.toBe('en-US-Standard-E');
        }
        expect(defaultVoice().novelty).toBeUndefined();
    });

    it('has a female and a male house voice per language, for the voiced tour', () => {
        for (const lang of ['en', 'zh'] as const) {
            const house = CURATED_VOICES.filter((v) => v.house === lang);
            expect(house.map((v) => v.gender).sort()).toEqual(['female', 'male']);
        }
    });
});

describe('GET /cloud/v1/voices', () => {
    // Without ?novelty=1, as every client older than the parameter asks.
    const namesFor = (p: string) => CURATED_VOICES.filter((v) => v.provider === p && !v.novelty).map((v) => v.name);

    it('lists a provider\'s voices only when its key is set (Google only)', async () => {
        const app = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k' })));
        const res = await app.request('/cloud/v1/voices');
        expect(res.status).toBe(200);
        const voices = (await res.json()) as CloudVoice[];
        expect(voices.map((v) => v.name)).toEqual(namesFor('google'));
        // Azure voices stay hidden without AZURE_SPEECH_KEY.
        expect(voices.some((v) => v.name === 'Harper')).toBe(false);
        expect(voices.every((v) => 'gender' in v)).toBe(true);
    });

    it('lists every curated voice when all provider keys are set', async () => {
        const app = createApp(
            buildDeps(
                loadConfig({
                    GOOGLE_TTS_API_KEY: 'k',
                    AZURE_SPEECH_KEY: 'k3',
                    INWORLD_API_KEY: 'k4',
                })
            )
        );
        const voices = (await (await app.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(voices.map((v) => v.name)).toEqual(CURATED_VOICES.filter((v) => !v.only && !v.novelty).map((v) => v.name));
        // A voice for one language is listed to a client asking in it.
        expect(voices.some((v) => v.name === 'Xiaoyue')).toBe(false);
        const zh = (await (await app.request('/cloud/v1/voices?lang=zh')).json()) as CloudVoice[];
        expect(zh.map((v) => v.name)).toEqual(CURATED_VOICES.filter((v) => !v.novelty).map((v) => v.name));
    });

    it('lists the Easter-egg voice only to a client that asks for it, flagged and never the default', async () => {
        const all = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'k3', INWORLD_API_KEY: 'k4' })));
        const plain = (await (await all.request('/cloud/v1/voices?lang=en')).json()) as CloudVoice[];
        expect(plain.some((v) => v.name === 'XR-7')).toBe(false);
        expect(plain.some((v) => 'novelty' in v)).toBe(false);

        const asked = (await (await all.request('/cloud/v1/voices?lang=en&novelty=1')).json()) as CloudVoice[];
        expect(asked.map((v) => v.name)).toEqual(CURATED_VOICES.filter((v) => !v.only).map((v) => v.name));
        const xr7 = asked.find((v) => v.name === 'XR-7')!;
        expect(xr7).toMatchObject({ novelty: true, gender: 'androgynous', tier: 'value', promptNote: NOVELTY_VOICE_NOTE });
        // English only, so a zh session marks it as the wrong language.
        expect(xr7.multilingual).toBeUndefined();
        expect(xr7.default).toBeUndefined();
        expect(asked.filter((v) => v.novelty).map((v) => v.name)).toEqual(['XR-7']);

        // With Google alone the default follows the chain to Leda, not to it.
        const googleOnly = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k' })));
        const gv = (await (await googleOnly.request('/cloud/v1/voices?novelty=1')).json()) as CloudVoice[];
        expect(gv.at(-1)!.name).toBe('XR-7');
        expect(gv.filter((v) => v.default).map((v) => v.name)).toEqual(['Leda']);
    });

    it('sends a `good` voice as value plus a flag, since an older client lists an unknown tier as the best', async () => {
        const app = createApp(buildDeps(loadConfig({ AZURE_SPEECH_KEY: 'k3' })));
        const voices = (await (await app.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(CURATED_VOICES.find((v) => v.name === 'Computer')!.tier).toBe('good');
        expect(voices.find((v) => v.name === 'Computer')).toMatchObject({ tier: 'value', good: true });
        expect(voices.filter((v) => v.good).map((v) => v.name)).toEqual(['Computer']);
    });

    it("lists a renamed voice's old names, so a client can move a stored pick", async () => {
        const app = createApp(buildDeps(loadConfig({ AZURE_SPEECH_KEY: 'k3' })));
        const voices = (await (await app.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(voices.find((v) => v.name === 'Dahai')!.formerly).toEqual(['Yunfan']);
        expect(voices.find((v) => v.name === 'Harper')!.formerly).toBeUndefined();
    });

    it('hides the Inworld voices without its key, as for every provider', async () => {
        const app = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'k3' })));
        const voices = (await (await app.request('/cloud/v1/voices')).json()) as CloudVoice[];
        for (const name of namesFor('inworld')) expect(voices.map((v) => v.name)).not.toContain(name);
    });

    it('carries a cost tier + credits/hr so the picker can show relative cost', async () => {
        const app = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k' })));
        const voices = (await (await app.request('/cloud/v1/voices')).json()) as CloudVoice[];
        const leda = voices.find((v) => v.name === 'Leda')!; // premium (Chirp3-HD)
        const vega = voices.find((v) => v.name === 'Vega')!; // value (Neural2)
        expect(leda.tier).toBe('premium');
        expect(vega.tier).toBe('value');
        // The value voice must read as cheaper (lower credits/hr) than premium.
        expect(vega.creditsPerHourTypical).toBeGreaterThan(0);
        expect(vega.creditsPerHourTypical).toBeLessThan(leda.creditsPerHourTypical);
    });

    it('flags the effective default and carries per-voice prompt notes', async () => {
        const all = createApp(
            buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'k3' }))
        );
        const voices = (await (await all.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(voices.filter((v) => v.default).map((v) => v.name)).toEqual([defaultVoice().name]);
        // Harper's Azure "Right" bug: the note the client folds into the prompt.
        expect(voices.find((v) => v.name === 'Harper')!.promptNote).toMatch(/"Right"/);
        expect(voices.find((v) => v.name === 'Leda')!.promptNote).toBeUndefined();

        // Without the flagged default's key, the default flag follows the chain.
        const googleOnly = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k' })));
        const gv = (await (await googleOnly.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(gv.filter((v) => v.default).map((v) => v.name)).toEqual(['Leda']);
    });

    it('asks for whole replies from the styled voices measured for it, and from no other', async () => {
        const all = createApp(buildDeps(loadConfig({ GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'k3', INWORLD_API_KEY: 'k4' })));
        const voices = (await (await all.request('/cloud/v1/voices')).json()) as CloudVoice[];
        expect(voices.filter((v) => v.wholeReply).map((v) => v.name).sort()).toEqual(['Ethan', 'Harper']);
        // Absent, not false, on the rest: an older client never sees the field either way.
        expect('wholeReply' in voices.find((v) => v.name === 'Leda')!).toBe(false);
        // Only a styled voice pays tags a request, so only one can save by it.
        for (const v of CURATED_VOICES.filter((c) => c.wholeReply)) expect(v.style, v.name).toBeTruthy();
    });

    it('is empty when TTS is not configured', async () => {
        const app = createApp(buildDeps(loadConfig({})));
        const res = await app.request('/cloud/v1/voices');
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual([]);
    });
});
