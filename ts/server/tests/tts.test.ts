import { describe, it, expect, beforeEach } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { MAX_TTS_CHARS, type AuthResponse } from '../src/contract.js';
import { azureBilledChars, azureSsmlBody, synthesizeWithGoogle, synthesizeWithAzure, xmlAttrEscape } from '../src/providers/tts.js';
import { priceTtsChars } from '../src/pricing/meter.js';
import { billedCharsFor, previewRate } from '../src/routes/tts.js';
import { AZURE_LEAD_SILENCE_MP3 } from '../src/providers/mp3-lead-silence.js';
import { SENTENCE_MARKS, sentenceMarkTimes } from '../src/providers/mp3-marks.js';
import { CURATED_VOICES, resolveVoice } from '../src/providers/voice-catalog.js';
import { STORED_PREVIEW_RATE, previewClipFile } from '../src/providers/preview-clips.js';
import { concat, run } from './fake-mp3.js';

// MP3 bytes Google would return, base64-encoded as audioContent.
const FAKE_MP3 = new Uint8Array([0x49, 0x44, 0x33, 0x04]); // "ID3"
/** Voice ids built to break out of the SSML attribute: `"`, `<`, `>` and `&`. */
const CRAFTED_VOICES = [
    'en-US-AvaNeural">INJECTED</voice><voice name="en-US-AvaNeural',
    'en-US-AvaNeural"INJECTED',
    'en-US-Ava<INJECTED>Neural',
    'en-US-Ava&INJECTED;Neural',
];
/** Providers' own voice ids, one of each shape, two of them a curated voice's
 *  (Dahai's, Luna's) and none the default's: each speaks the default. */
const RAW_VOICE_IDS = [
    'en-US-Chirp3-HD-Achernar',
    'en-US-Neural2-C',
    'en-US-Standard-B',
    'en-US-Studio-O',
    'en-US-AvaNeural',
    'en-US-Andrew_DragonHDLatestNeural',
    'en-US-Harper:MAI-Voice-2.1',
    'zh-CN-Yunfan:DragonHDLatestNeural',
    'Luna:inworld-tts-2',
];
const HARPER_VOICE_TAG = '<voice name="en-US-Harper:MAI-Voice-2.1-Flash">';
let googleCalls: Array<{ url: string; body: any }> = [];
let azureCalls: Array<{ url: string; body: string; key: string | null }> = [];
let inworldCalls: Array<{ body: any; auth: string | null }> = [];
const realFetch = globalThis.fetch;

beforeEach(() => {
    googleCalls = [];
    azureCalls = [];
    inworldCalls = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('api.inworld.ai/tts/v1/voice')) {
            const headers = (init?.headers ?? {}) as Record<string, string>;
            inworldCalls.push({ body: JSON.parse(init?.body as string), auth: headers['authorization'] ?? null });
            return new Response(JSON.stringify({ audioContent: Buffer.from(FAKE_MP3).toString('base64') }), {
                status: 200,
            });
        }
        if (u.includes('texttospeech.googleapis.com')) {
            googleCalls.push({ url: u, body: JSON.parse(init?.body as string) });
            return new Response(
                JSON.stringify({ audioContent: Buffer.from(FAKE_MP3).toString('base64') }),
                { status: 200 }
            );
        }
        if (u.includes('.tts.speech.microsoft.com')) {
            const headers = (init?.headers ?? {}) as Record<string, string>;
            azureCalls.push({ url: u, body: String(init?.body), key: headers['Ocp-Apim-Subscription-Key'] ?? null });
            // Azure also returns raw audio bytes.
            return new Response(FAKE_MP3, { status: 200 });
        }
        return realFetch(url, init);
    }) as typeof fetch;
});

function app() {
    const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'tts-key', ALOUD_FREE_SIGNUP_CREDITS: '20' });
    return createApp(buildDeps(config));
}

async function devToken(a: ReturnType<typeof createApp>): Promise<string> {
    const res = await a.request('/cloud/v1/auth/dev', { method: 'POST' });
    return ((await res.json()) as AuthResponse).token;
}

describe('POST /cloud/v1/tts', () => {
    it('synthesizes MP3 via Google and reports cost in headers', async () => {
        const a = app();
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Breathe in.', voice: 'Phoenix', rate: 0.9 }),
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        const bytes = new Uint8Array(await res.arrayBuffer());
        expect(Array.from(bytes)).toEqual(Array.from(FAKE_MP3));

        // Cost rides in headers; ~0.0000066 credits for 11 chars — fractional.
        const charged = Number(res.headers.get('X-Credits-Charged'));
        expect(charged).toBeGreaterThan(0);
        expect(Number(res.headers.get('X-Credits-Remaining'))).toBeCloseTo(20 - charged, 6);

        // Forwarded the right voice + derived languageCode.
        expect(googleCalls).toHaveLength(1);
        const sent = googleCalls[0]!.body as {
            voice: { name: string; languageCode: string };
            audioConfig: { speakingRate: number };
        };
        expect(sent.voice.name).toBe('en-US-Chirp3-HD-Pulcherrima');
        expect(sent.voice.languageCode).toBe('en-US');
        expect(sent.audioConfig.speakingRate).toBe(0.9);
    });

    it('falls back to a configured provider for the default voice when the flagged default\'s key is missing', async () => {
        // app() configures only the Google key; the flagged default (Harper)
        // is Azure. A no-voice request must fall through the default chain to
        // a Google voice instead of 502ing.
        const a = app();
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi' }),
        });
        expect(res.status).toBe(200);
        expect(googleCalls).toHaveLength(1);
        const sent = googleCalls[0]!.body as { voice: { name: string } };
        expect(sent.voice.name).toBe('en-US-Chirp3-HD-Leda');
    });

    it('speaks the flagged default (Harper, softvoice intact) when its key is configured', async () => {
        const config = loadConfig({
            ALOUD_ENABLE_DEV_AUTH: '1',
            GOOGLE_TTS_API_KEY: 'tts-key',
            AZURE_SPEECH_KEY: 'az-key',
            ALOUD_FREE_SIGNUP_CREDITS: '20',
        });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Notice the breath moving in and out.' }),
        });
        expect(res.status).toBe(200);
        // Harper's lead goes first; this fake audio has no gap to cut at, so
        // after a second led take the text is spoken without it
        // (routes/tts.ts synthFor).
        expect(azureCalls).toHaveLength(3);
        const [led, again, plain] = azureCalls.map((call) => call.body);
        expect(again).toBe(led);
        expect(led).toContain('en-US-Harper:MAI-Voice-2.1-Flash');
        // The default path carries the curated voice's style, not a bare id.
        expect(led).toContain('<mstts:express-as style="softvoice">Okay. Notice the breath moving in and out.</mstts:express-as>');
        expect(plain).toContain('<mstts:express-as style="softvoice">Notice the breath moving in and out.</mstts:express-as>');
    });

    it('bills both Azure calls when the lead could not be cut off', async () => {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', AZURE_SPEECH_KEY: 'az-key', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Notice the breath moving in and out.', voice: 'Harper' }),
        });
        expect(res.status).toBe(200);
        const text = 'Notice the breath moving in and out.';
        const billed = 2 * azureBilledChars(`Okay. ${text}`, 1, 'softvoice') + azureBilledChars(text, 1, 'softvoice');
        const expected = priceTtsChars(billed, { provider: 'azure', voiceId: 'en-US-Harper:MAI-Voice-2.1-Flash' }).credits;
        expect(Number(res.headers.get('X-Credits-Charged'))).toBeCloseTo(expected, 10);
    });

    it('clamps an out-of-range speakingRate into Google\'s accepted band', async () => {
        const a = app();
        const token = await devToken(a);
        // A stray WPM-ish value that slipped through as a "multiplier".
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi', voice: 'Leda', rate: 50 }),
        });
        expect(res.status).toBe(200);
        const sent = googleCalls[0]!.body as { audioConfig: { speakingRate: number } };
        expect(sent.audioConfig.speakingRate).toBe(4); // clamped to the [0.25, 4.0] max
    });

    it("sends XR-7's pitch to Google and bills it at the Standard rate, and no pitch for any other voice", async () => {
        const a = app();
        const token = await devToken(a);
        const say = (voice: string) =>
            a.request('/cloud/v1/tts', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ text: 'Breathe in.', voice, rate: 0.875 }),
            });
        const xr7 = await say('XR-7');
        expect(xr7.status).toBe(200);
        expect((await say('Leda')).status).toBe(200);
        const [alien, leda] = googleCalls.map((c) => c.body);
        expect(alien.voice).toEqual({ languageCode: 'en-US', name: 'en-US-Standard-E' });
        expect(alien.audioConfig).toEqual({ audioEncoding: 'MP3', speakingRate: 0.875, pitch: -12 });
        expect(leda.audioConfig).toEqual({ audioEncoding: 'MP3', speakingRate: 0.875 });
        const standard = priceTtsChars('Breathe in.'.length, { provider: 'google', voiceId: 'en-US-Standard-E' });
        expect(standard.providerCostUsd).toBeCloseTo('Breathe in.'.length * (4 / 1_000_000), 12);
        expect(Number(xr7.headers.get('X-Credits-Charged'))).toBeCloseTo(standard.credits, 10);
    });

    it('requires auth', async () => {
        const res = await app().request('/cloud/v1/tts', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi' }),
        });
        expect(res.status).toBe(401);
    });

    it('400s on empty text', async () => {
        const a = app();
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: '   ' }),
        });
        expect(res.status).toBe(400);
    });

    it('400s over the char cap without spending or calling the provider', async () => {
        const a = app();
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'a'.repeat(MAX_TTS_CHARS + 1) }),
        });
        expect(res.status).toBe(400);
        expect(googleCalls).toHaveLength(0);
    });

    it('reports provider_error without a TTS key', async () => {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi' }),
        });
        expect(res.status).toBe(502);
    });
});

describe('POST /cloud/v1/tts/canned', () => {
    /** An app whose accounts start with ZERO credits — the case the canned
     *  endpoint exists for (the metered /tts 402s here). */
    function brokeApp() {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'tts-key', ALOUD_FREE_SIGNUP_CREDITS: '0' });
        return createApp(buildDeps(config));
    }

    it('voices the apology for a zero-balance account (no charge, no balance gate)', async () => {
        const a = brokeApp();
        const token = await devToken(a);

        // The metered path is closed at zero balance...
        const metered = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi', voice: 'Leda' }),
        });
        expect(metered.status).toBe(402);

        // ...but the canned apology still speaks.
        const res = await a.request('/cloud/v1/tts/canned', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ reason: 'insufficient_credits', voice: 'Leda' }),
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(FAKE_MP3));
        // No metering headers — it's free.
        expect(res.headers.get('X-Credits-Charged')).toBeNull();
    });

    it('synthesizes once per (reason, voice) and serves the cache thereafter', async () => {
        const a = brokeApp();
        const token = await devToken(a);
        const call = () =>
            a.request('/cloud/v1/tts/canned', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ reason: 'paused', voice: 'Leda' }),
            });
        await call();
        await call();
        // Cache is process-lifetime, so the prior test's insufficient_credits
        // synth may also be present; the key invariant is this voice+reason
        // synthesized at most once across the two calls above.
        const pausedCalls = googleCalls.filter(
            (c) => (c.body as { input: { text: string } }).input.text.includes('limit of free credit')
        );
        expect(pausedCalls).toHaveLength(1);
    });

    it('voices a plain out-of-credits line for a build that sells nothing', async () => {
        const a = brokeApp();
        const token = await devToken(a);
        const before = googleCalls.length;
        const res = await a.request('/cloud/v1/tts/canned', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ reason: 'insufficient_credits_plain', voice: 'Leda' }),
        });
        expect(res.status).toBe(200);
        const said = googleCalls
            .slice(before)
            .map((c) => (c.body as { input: { text: string } }).input.text);
        expect(said).toHaveLength(1);
        // The store apps may not point at a purchase, and have no local provider.
        expect(said[0]).not.toMatch(/add more|buy|purchase|local/i);
    });

    it('400s on an unknown reason, an inherited property name included', async () => {
        const a = brokeApp();
        const token = await devToken(a);
        for (const reason of ['whatever', 'toString', 'constructor', '__proto__']) {
            const res = await a.request('/cloud/v1/tts/canned', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ reason }),
            });
            expect(res.status, reason).toBe(400);
        }
        expect(googleCalls).toHaveLength(0);
    });

    it("speaks the default from one cached clip for a provider's own or a crafted voice id, and a curated name as itself", async () => {
        const config = loadConfig({
            ALOUD_ENABLE_DEV_AUTH: '1',
            GOOGLE_TTS_API_KEY: 'tts-key',
            AZURE_SPEECH_KEY: 'az-key',
            INWORLD_API_KEY: 'iw-key',
            ALOUD_FREE_SIGNUP_CREDITS: '0',
        });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const canned = (voice: string) =>
            a.request('/cloud/v1/tts/canned', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ reason: 'paused', voice }),
            });
        for (const voice of [...CRAFTED_VOICES, ...RAW_VOICE_IDS]) {
            expect((await canned(voice)).status, voice).toBe(200);
        }
        // "Apologies..." opens on a vowel, so Harper says it without a lead: one call.
        expect(azureCalls).toHaveLength(1);
        expect(azureCalls[0]!.body).toContain(HARPER_VOICE_TAG);
        expect(azureCalls[0]!.body).not.toContain('INJECTED');
        expect(googleCalls).toHaveLength(0);
        expect(inworldCalls).toHaveLength(0);

        expect((await canned('Davis')).status).toBe(200);
        expect(azureCalls).toHaveLength(2);
        expect(azureCalls[1]!.body).toContain('<voice name="en-US-DavisMultilingualNeural">');
        // A name the voice had before.
        expect((await canned('Yunfan')).status).toBe(200);
        expect(azureCalls).toHaveLength(3);
        expect(azureCalls[2]!.body).toContain('<voice name="zh-CN-Yunfan:DragonHDLatestNeural">');
    });

    it('requires auth', async () => {
        const res = await brokeApp().request('/cloud/v1/tts/canned', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ reason: 'paused' }),
        });
        expect(res.status).toBe(401);
    });
});

describe('GET /cloud/v1/tts/preview', () => {
    it('previews a curated voice with no auth and no charge', async () => {
        const a = app();
        // No Authorization header at all — the endpoint is public.
        const res = await a.request('/cloud/v1/tts/preview?voice=Leda');
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(FAKE_MP3));
        // Free: no metering headers.
        expect(res.headers.get('X-Credits-Charged')).toBeNull();
        // Spoke the server-owned phrase through Leda's Google id.
        expect(googleCalls).toHaveLength(1);
        const sent = googleCalls[0]!.body as {
            voice: { name: string };
            input: { text: string };
        };
        expect(sent.voice.name).toBe('en-US-Chirp3-HD-Leda');
        expect(sent.input.text).toContain('Welcome to aloud');
    });

    it('synthesizes once per voice, then serves the cache', async () => {
        const a = app();
        // Vega is used only here, so the per-test googleCalls reset means a cold
        // cache: first call synthesizes, second is served from PREVIEW_AUDIO.
        await a.request('/cloud/v1/tts/preview?voice=Vega');
        await a.request('/cloud/v1/tts/preview?voice=Vega');
        const vegaCalls = googleCalls.filter(
            (c) => (c.body as { voice: { name: string } }).voice.name === 'en-US-Neural2-F'
        );
        expect(vegaCalls).toHaveLength(1);
    });

    it('honors the speed slider, quantized, and caches per step', async () => {
        const a = app();
        const rateSent = () =>
            (googleCalls.at(-1)!.body as { audioConfig: { speakingRate: number } }).audioConfig.speakingRate;
        // The client sends WPM on the GET path. The default, 140 wpm, auditions
        // at the 0.875 a session sends, not rounded to neutral.
        await a.request('/cloud/v1/tts/preview?voice=Leda&rate=140');
        expect(rateSent()).toBe(0.875);
        // Off a slider stop it snaps to the nearest: 128 wpm to 130.
        await a.request('/cloud/v1/tts/preview?voice=Leda&rate=128');
        expect(rateSent()).toBe(130 / 160);
        // A multiplier is taken as-is, then snapped; a nearby value shares the clip.
        await a.request('/cloud/v1/tts/preview?voice=Leda&rate=1.3');
        expect(rateSent()).toBe(210 / 160);
        const before = googleCalls.length;
        await a.request('/cloud/v1/tts/preview?voice=Leda&rate=1.29');
        expect(googleCalls).toHaveLength(before);
        // Out of range clamps rather than 400s: a bad number is still a preview.
        await a.request('/cloud/v1/tts/preview?voice=Leda&rate=400');
        expect(rateSent()).toBe(1.5);
        expect(previewRate('240')).toBe(1.5);
        expect(previewRate(undefined)).toBe(1);
        expect(previewRate('abc')).toBe(1);
        expect(previewRate('0.1')).toBe(0.5);
    });

    it('speaks the Chinese line for lang=zh, from a voice flagged multilingual only', async () => {
        const a = createApp(
            buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'az-key' }))
        );
        expect((await a.request('/cloud/v1/tts/preview?voice=Serena&lang=zh')).status).toBe(200);
        expect(azureCalls).toHaveLength(1);
        expect(azureCalls[0]!.body).toContain('<voice name="en-US-Serena:DragonHDLatestNeural">');
        expect(azureCalls[0]!.body).toContain('欢迎来到');
        // Its own clip, not the Chinese one served back for English.
        await a.request('/cloud/v1/tts/preview?voice=Serena');
        expect(azureCalls).toHaveLength(2);
        expect(azureCalls[1]!.body).toContain('Welcome to aloud');
        // Rigel can't speak it, so it says the English line whatever is asked.
        await a.request('/cloud/v1/tts/preview?voice=Rigel&lang=zh');
        const sent = googleCalls.at(-1)!.body as { input: { text: string } };
        expect(sent.input.text).toContain('Welcome to aloud');
    });

    it("previews XR-7 at its pitch, in English whatever is asked", async () => {
        const a = app();
        expect((await a.request('/cloud/v1/tts/preview?voice=XR-7&rate=140&lang=zh')).status).toBe(200);
        const sent = googleCalls.at(-1)!.body as {
            voice: { name: string };
            input: { text: string };
            audioConfig: { speakingRate: number; pitch?: number };
        };
        expect(sent.voice.name).toBe('en-US-Standard-E');
        expect(sent.input.text).toContain('Welcome to aloud');
        expect(sent.audioConfig).toEqual({ audioEncoding: 'MP3', speakingRate: 0.875, pitch: -12 });
    });

    it('stores takes at the speed the app defaults to', () => {
        expect(previewRate('140')).toBe(STORED_PREVIEW_RATE);
    });

    it('400s on a non-curated voice (no free arbitrary synthesis)', async () => {
        const res = await app().request('/cloud/v1/tts/preview?voice=en-US-Chirp3-HD-Achernar');
        expect(res.status).toBe(400);
        expect(googleCalls).toHaveLength(0);
    });

    it('reports provider_error without a TTS key', async () => {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const a = createApp(buildDeps(config));
        const res = await a.request('/cloud/v1/tts/preview?voice=Leda');
        expect(res.status).toBe(502);
    });
});

describe('GET /cloud/v1/tts/preview: stored takes', () => {
    const TAKE = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x01]);
    const ZH_TAKE = new Uint8Array([0xff, 0xf3, 0x84, 0xc4, 0x00, 0x00, 0x02]);
    const fileOf = (name: string, lang: 'en' | 'zh') => previewClipFile(CURATED_VOICES.find((v) => v.name === name)!, lang)!;

    /** An app reading stored takes from a fresh directory holding `files`. */
    function storedApp(files: Record<string, Uint8Array | string>) {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-preview-'));
        for (const [name, data] of Object.entries(files)) writeFileSync(join(dir, name), data);
        const deps = buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'k', AZURE_SPEECH_KEY: 'az-key' }));
        deps.previewClipsDir = dir;
        return createApp(deps);
    }

    it("serves a house voice's stored take at the default speed, with no synthesis", async () => {
        const a = storedApp({ [fileOf('Harper', 'en')]: TAKE, [fileOf('Xiaoyue', 'zh')]: ZH_TAKE });
        const res = await a.request('/cloud/v1/tts/preview?voice=Harper&rate=140&lang=en');
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        expect(res.headers.get('cache-control')).toBe('public, max-age=300');
        expect(res.headers.get('x-preview-take')).toBe('stored');
        expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(TAKE));
        // The same speed sent as a multiplier, a step that snaps to it, and
        // any other: Harper's style makes every speed the same request.
        for (const rate of ['0.875', '139', '120']) {
            const again = await a.request(`/cloud/v1/tts/preview?voice=Harper&rate=${rate}`);
            expect(again.headers.get('x-preview-take')).toBe('stored');
        }
        const zh = await a.request('/cloud/v1/tts/preview?voice=Xiaoyue&rate=140&lang=zh');
        expect(Array.from(new Uint8Array(await zh.arrayBuffer()))).toEqual(Array.from(ZH_TAKE));
        expect(azureCalls).toHaveLength(0);
    });

    it('synthesizes live at another speed for a voice that takes one, in a language with no take, and for any other voice', async () => {
        const a = storedApp({ [fileOf('Dahai', 'en')]: TAKE, [fileOf('Xiaoyue', 'zh')]: ZH_TAKE });
        const live = async (query: string) => {
            const res = await a.request(`/cloud/v1/tts/preview?${query}`);
            expect(res.status).toBe(200);
            expect(res.headers.get('x-preview-take')).toBe('live');
        };
        // Dahai has no style, so his speed reaches the synthesis.
        await live('voice=Dahai&rate=120');
        // Xiaoyue is offered in Chinese only; asked for English she has no take.
        await live('voice=Xiaoyue&rate=140');
        // Not a house voice.
        await live('voice=Davis&rate=140');
        expect(azureCalls).toHaveLength(3);
        expect(azureCalls[0]!.body).toContain('zh-CN-Yunfan:DragonHDLatestNeural');
        expect(azureCalls[1]!.body).toContain('Welcome to aloud');
    });

    it('falls back to live synthesis when the stored take is missing, stale or unreadable', async () => {
        const a = storedApp({
            // Named for a voice as it once was: never served.
            'ethan-zh.00000000.mp3': TAKE,
            [fileOf('Dahai', 'en')]: 'version https://git-lfs.github.com/spec/v1\n',
            [fileOf('Dahai', 'zh')]: new Uint8Array(),
        });
        for (const query of ['voice=Ethan&rate=140&lang=zh', 'voice=Dahai&rate=140', 'voice=Dahai&rate=140&lang=zh']) {
            const res = await a.request(`/cloud/v1/tts/preview?${query}`);
            expect(res.status).toBe(200);
            expect(res.headers.get('x-preview-take')).toBe('live');
        }
        expect(azureCalls).toHaveLength(3);
        expect(azureCalls[0]!.body).toContain('欢迎来到');
        // The live take is cached as before.
        await a.request('/cloud/v1/tts/preview?voice=Dahai&rate=140');
        expect(azureCalls).toHaveLength(3);
    });

    it('still refuses a voice whose provider has no key, take or not', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-preview-'));
        writeFileSync(join(dir, fileOf('Harper', 'en')), TAKE);
        const deps = buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'k' }));
        deps.previewClipsDir = dir;
        const res = await createApp(deps).request('/cloud/v1/tts/preview?voice=Harper&rate=140');
        expect(res.status).toBe(502);
    });
});

describe('POST /cloud/v1/tts — Azure voices', () => {
    function azureApp(extra: Record<string, string> = {}) {
        const config = loadConfig({
            ALOUD_ENABLE_DEV_AUTH: '1',
            AZURE_SPEECH_KEY: 'az-key',
            ALOUD_FREE_SIGNUP_CREDITS: '20',
            ...extra,
        });
        return createApp(buildDeps(config));
    }

    it('routes a curated Azure voice to Azure with an SSML body', async () => {
        const a = azureApp({ AZURE_SPEECH_REGION: 'westus2' });
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Breathe in.', voice: 'Xiaoyue', rate: 0.9 }),
        });
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('audio/mpeg');
        // The clip rides behind the lead-silence frames (meditation-pal-tur5).
        const { AZURE_LEAD_SILENCE_MP3 } = await import('../src/providers/mp3-lead-silence.js');
        const body = new Uint8Array(await res.arrayBuffer());
        expect(Array.from(body.slice(0, AZURE_LEAD_SILENCE_MP3.length))).toEqual(Array.from(AZURE_LEAD_SILENCE_MP3));
        expect(Array.from(body.slice(AZURE_LEAD_SILENCE_MP3.length))).toEqual(Array.from(FAKE_MP3));

        expect(googleCalls).toHaveLength(0);
        expect(azureCalls).toHaveLength(1);
        const call = azureCalls[0]!;
        expect(call.url).toBe('https://westus2.tts.speech.microsoft.com/cognitiveservices/v1');
        expect(call.key).toBe('az-key');
        // SSML wrapper carries the voice, its locale, and the prosody rate.
        expect(call.body).toContain('<voice name="zh-CN-XiaoqiuNeural">');
        expect(call.body).toContain('xml:lang="zh-CN"');
        // MULTIPLIER form, never a percentage: Azure reads rate="90%" as +90%
        // (near-double speed), unlike Google's percent-of-normal - shipping
        // the percentage made every slowed session play ~2x fast.
        expect(call.body).toContain('<prosody rate="0.90">');
        expect(call.body).not.toMatch(/<prosody rate="[^"]*%/);
    });

    it("speaks the default for a provider's own or a crafted voice id, billed as the default", async () => {
        // Every provider configured, so an id could only reach Google or
        // Inworld by being spoken as itself.
        const a = azureApp({ GOOGLE_TTS_API_KEY: 'tts-key', INWORLD_API_KEY: 'iw-key' });
        const token = await devToken(a);
        const text = 'And rest.'; // opens on a vowel: Harper says it without a lead, in one call
        const speak = (voice: string) =>
            a.request('/cloud/v1/tts', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ text, voice }),
            });
        const voices = [...CRAFTED_VOICES, ...RAW_VOICE_IDS];
        const harper = priceTtsChars(azureBilledChars(text, 1, 'softvoice'), {
            provider: 'azure',
            voiceId: 'en-US-Harper:MAI-Voice-2.1-Flash',
        }).credits;
        for (const voice of voices) {
            const res = await speak(voice);
            expect(res.status, voice).toBe(200);
            expect(Number(res.headers.get('X-Credits-Charged')), voice).toBeCloseTo(harper, 10);
        }
        expect(googleCalls).toHaveLength(0);
        expect(inworldCalls).toHaveLength(0);
        expect(azureCalls).toHaveLength(voices.length);
        for (const { body } of azureCalls) {
            expect(body).toContain(HARPER_VOICE_TAG);
            expect(body).not.toContain('INJECTED');
            expect(body.match(/<voice /g)).toHaveLength(1);
        }

        // A name the voice had before is that voice, at its own rate.
        const yunfan = await speak('Yunfan');
        expect(yunfan.status).toBe(200);
        expect(azureCalls.at(-1)!.body).toContain('<voice name="zh-CN-Yunfan:DragonHDLatestNeural">');
        const dahai = priceTtsChars(azureBilledChars(text, 1), { provider: 'azure', voiceId: 'zh-CN-Yunfan:DragonHDLatestNeural' }).credits;
        expect(Number(yunfan.headers.get('X-Credits-Charged'))).toBeCloseTo(dahai, 10);
    });

    it('bills Azure BILLED chars: markup + double-counted CJK, at the Neural rate', async () => {
        const a = azureApp();
        const token = await devToken(a);
        const text = '吸气，呼气。'; // 6 CJK chars → 12 billed, no prosody wrapper at rate 1
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text, voice: 'Xiaoyue', rate: 1 }),
        });
        expect(res.status).toBe(200);
        const charged = Number(res.headers.get('X-Credits-Charged'));
        const expected = priceTtsChars(azureBilledChars(text, 1), {
            provider: 'azure',
            voiceId: 'zh-CN-XiaoqiuNeural',
        }).credits;
        expect(charged).toBeCloseTo(expected, 10);
        // The double-count is real: billed chars are exactly 2x the raw length here.
        expect(azureBilledChars(text, 1)).toBe(text.length * 2);
    });

    it('never sends prosody for a styled voice - the rate knob no-ops (Harper: softvoice)', async () => {
        const a = azureApp();
        const token = await devToken(a);
        // Deliberately non-neutral rate: on MAI-Voice-2 a <prosody> tag would
        // silently revert softvoice to the standard voice, so the style must
        // win over the requested rate (routes/tts.effectiveRate).
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Notice the breath moving in and out.', voice: 'Harper', rate: 1.2 }),
        });
        expect(res.status).toBe(200);
        // Two led takes, then the fallback without the lead (fake audio).
        expect(azureCalls).toHaveLength(3);
        for (const { body } of azureCalls) {
            expect(body).toContain('<mstts:express-as style="softvoice">');
            expect(body).not.toContain('<prosody');
        }
    });

    it('speaks an Inworld voice on the model its catalog id names, billed per character at that rate', async () => {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', INWORLD_API_KEY: 'iw-key', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const speak = (voice: string, text: string, rate?: number) =>
            a.request('/cloud/v1/tts', {
                method: 'POST',
                headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
                body: JSON.stringify({ text, voice, ...(rate !== undefined ? { rate } : {}) }),
            });

        const luna = await speak('Luna', 'Notice [softly] the breath.');
        expect(luna.status).toBe(200);
        // The lead silence is in front, as for Azure.
        const { AZURE_LEAD_SILENCE_MP3 } = await import('../src/providers/mp3-lead-silence.js');
        const audio = new Uint8Array(await luna.arrayBuffer());
        expect(audio.length).toBe(AZURE_LEAD_SILENCE_MP3.length + FAKE_MP3.length);
        expect(inworldCalls[0]!.auth).toBe('Basic iw-key');
        expect(inworldCalls[0]!.body).toMatchObject({ voiceId: 'Luna', modelId: 'inworld-tts-2' });
        // Square brackets would steer the voice instead of being spoken.
        expect(inworldCalls[0]!.body.text).toBe('Notice (softly) the breath.');
        expect(inworldCalls[0]!.body.instruction).toContain('meditation');
        // 27 chars at $25/1M, brackets and all (Inworld bills them).
        expect(Number(luna.headers.get('X-Credits-Charged'))).toBeCloseTo((27 * 25) / 1_000_000 / 0.05, 9);

        // Wren is a designed voice on the Flash model: $15/1M.
        const wren = await speak('Wren', 'Take a slow breath in.');
        expect(inworldCalls[1]!.body).toMatchObject({
            voiceId: 'keen-banjo-6800__design-voice-22273db5',
            modelId: 'inworld-tts-2-flash',
        });
        expect(Number(wren.headers.get('X-Credits-Charged'))).toBeCloseTo((22 * 15) / 1_000_000 / 0.05, 9);

        // The speed is speakingRate and nothing else: an instruction that also
        // asked for a slower voice compounded with it (26% on Luna at the
        // default session speed).
        await speak('Luna', 'And let it go.', 0.875);
        expect(inworldCalls[2]!.body.audioConfig.speakingRate).toBe(0.875);
        expect(inworldCalls[2]!.body.instruction).toBe(inworldCalls[0]!.body.instruction);
        expect(googleCalls).toHaveLength(0);
    });

    it('502s for an Azure voice when no Azure key is configured', async () => {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', GOOGLE_TTS_API_KEY: 'tts-key', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const a = createApp(buildDeps(config));
        const token = await devToken(a);
        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'hi', voice: 'Davis' }),
        });
        expect(res.status).toBe(502);
        expect(azureCalls).toHaveLength(0);
        expect(googleCalls).toHaveLength(0);
    });
});

describe('upstream timeout (meditation-pal-3sm6)', () => {
    it('sends a timeout signal and names the provider when it fires', async () => {
        // What fetch throws when an AbortSignal.timeout() fires; raising it
        // directly instead of waiting out the real 20s ceiling.
        const seen: AbortSignal[] = [];
        const timingOut = (async (_url: string, init?: RequestInit) => {
            seen.push(init!.signal!);
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }) as unknown as typeof fetch;
        await expect(synthesizeWithGoogle('hi', 'en-US-Neural2-F', 1, 'k', undefined, timingOut)).rejects.toThrow(
            /Google TTS timed out after 20s/
        );
        expect(seen[0]).toBeInstanceOf(AbortSignal);
        await expect(synthesizeWithAzure('hi', 'en-US-AvaNeural', 1, 'k', 'eastus', undefined, undefined, timingOut)).rejects.toThrow(
            /Azure TTS timed out/
        );
    });
});

describe('synthesizeWithGoogle', () => {
    it('sends a pitch only when given one, leaving every other request as it was', async () => {
        const bodies: string[] = [];
        const capture = (async (_url: string, init?: RequestInit) => {
            bodies.push(String(init?.body));
            return new Response(JSON.stringify({ audioContent: Buffer.from(FAKE_MP3).toString('base64') }), { status: 200 });
        }) as unknown as typeof fetch;
        await synthesizeWithGoogle('hi', 'en-US-Neural2-F', 0.875, 'k', undefined, capture);
        await synthesizeWithGoogle('hi', 'en-US-Standard-E', 0.875, 'k', -12, capture);
        expect(bodies[0]).toBe(
            '{"input":{"text":"hi"},"voice":{"languageCode":"en-US","name":"en-US-Neural2-F"},"audioConfig":{"audioEncoding":"MP3","speakingRate":0.875}}'
        );
        expect(bodies[1]).toBe(
            '{"input":{"text":"hi"},"voice":{"languageCode":"en-US","name":"en-US-Standard-E"},"audioConfig":{"audioEncoding":"MP3","speakingRate":0.875,"pitch":-12}}'
        );
    });
});

describe('xmlAttrEscape', () => {
    it('escapes every character that can end an attribute value or open markup', () => {
        expect(xmlAttrEscape(`a"b'c<d>e&f`)).toBe('a&quot;b&apos;c&lt;d&gt;e&amp;f');
        expect(xmlAttrEscape('en-US-Harper:MAI-Voice-2.1-Flash')).toBe('en-US-Harper:MAI-Voice-2.1-Flash');
    });

    it('keeps synthesizeWithAzure to one voice element whatever voice and style it is handed', async () => {
        const bodies: string[] = [];
        const capture = (async (_url: string, init?: RequestInit) => {
            bodies.push(String(init?.body));
            return new Response(FAKE_MP3, { status: 200 });
        }) as unknown as typeof fetch;
        await synthesizeWithAzure('hi', 'en"-US-Ava">X</voice><voice name="y', 1, 'k', 'eastus', 'soft"><audio src="z"/>', undefined, capture);
        expect(bodies[0]).toBe(
            '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" ' +
                'xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="en&quot;-US">' +
                '<voice name="en&quot;-US-Ava&quot;&gt;X&lt;/voice&gt;&lt;voice name=&quot;y">' +
                '<mstts:express-as style="soft&quot;&gt;&lt;audio src=&quot;z&quot;/&gt;">hi</mstts:express-as>' +
                '</voice></speak>'
        );
    });
});

describe('azureBilledChars', () => {
    it('bills XML escapes at their expanded length', () => {
        // "R&D" → "R&amp;D": 3 chars of text, 7 billed.
        expect(azureBilledChars('R&D', 1)).toBe(7);
    });

    it('leaves apostrophes and quotes as they are, at one character each', () => {
        expect(azureBilledChars(`I'll say "yes"`, 1)).toBe(14);
    });

    it('bills the prosody wrapper when rate is not 1', () => {
        const plain = azureBilledChars('hello', 1);
        const paced = azureBilledChars('hello', 0.9);
        expect(plain).toBe(5);
        expect(paced).toBe(5 + '<prosody rate="0.90">'.length + '</prosody>'.length);
    });
});

describe('a pitched Azure voice', () => {
    it('sends its semitones as a percentage beside the rate, or alone at rate 1', () => {
        expect(azureSsmlBody('hello', 0.9, undefined, -0.7).inner).toBe('<prosody rate="0.90" pitch="-4.0%">hello</prosody>');
        expect(azureSsmlBody('hello', 1, undefined, 12).inner).toBe('<prosody pitch="+100.0%">hello</prosody>');
    });

    it('is billed for the markup it sends', () => {
        const computer = resolveVoice('Computer');
        const sent = azureSsmlBody('Breathe in.', 0.875 * computer.paceBias!, undefined, computer.pitch).inner;
        expect(sent).toContain('pitch="-4.0%"');
        expect(billedCharsFor(computer, 'Breathe in.', 0.875)).toBe(sent.length);
    });
});

describe('POST /cloud/v1/tts — up-front cost gate', () => {
    it('refuses synthesis whose estimated cost exceeds the balance (no provider call)', async () => {
        // A dust balance passes a naive balance > 0 gate but can't fund a long
        // synthesis — the route must refuse before calling the provider.
        const config = loadConfig({
            ALOUD_ENABLE_DEV_AUTH: '1',
            GOOGLE_TTS_API_KEY: 'tts-key',
            ALOUD_FREE_SIGNUP_CREDITS: '0',
        });
        const deps = buildDeps(config);
        const a = createApp(deps);
        const token = await devToken(a);
        const accountId = (await deps.store.allAccounts())[0]!.id;
        await deps.ledger.grant(accountId, 0.000001, 'test dust');

        const res = await a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
            // Under MAX_TTS_CHARS (that's a separate 400) but far past a dust balance.
            body: JSON.stringify({ text: 'so long, and thanks for all the breaths. '.repeat(20), voice: 'Leda' }),
        });
        expect(res.status).toBe(402);
        const body = (await res.json()) as { error: { code: string } };
        expect(body.error.code).toBe('insufficient_credits');
        expect(googleCalls).toHaveLength(0); // refused BEFORE spending on the provider
    });
});

describe('POST /cloud/v1/tts — a whole reply, with marks', () => {
    const reply = 'Some joy, and room around it. Nothing needs to happen with that. Where is it in your body?';
    const marks = [reply.indexOf('Nothing'), reply.indexOf('Where')];
    // Ethan (no lead) as Azure renders it: a sentence, a pause at each end.
    const take = concat(run(40, 160), run(30, 120), run(45, 160), run(40, 120), run(35, 160), run(10, 120));

    function ethanApp(audio: Uint8Array) {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', AZURE_SPEECH_KEY: 'az-key', GOOGLE_TTS_API_KEY: 'g', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const inner = globalThis.fetch;
        globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
            if (!String(url).includes('.tts.speech.microsoft.com')) return inner(url, init);
            azureCalls.push({ url: String(url), body: String(init?.body), key: null });
            return new Response(audio, { status: 200 });
        }) as typeof fetch;
        return createApp(buildDeps(config));
    }

    async function speak(a: ReturnType<typeof createApp>, body: Record<string, unknown>) {
        return a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${await devToken(a)}`, 'content-type': 'application/json' },
            body: JSON.stringify(body),
        });
    }

    it('says where each marked sentence begins in the audio it returns, behind the lead silence', async () => {
        const a = ethanApp(take);
        const res = await speak(a, { text: reply, voice: 'Ethan', marks });
        expect(res.status).toBe(200);
        const body = new Uint8Array(await res.arrayBuffer());
        // The times are the finder's on the clip as sent: lead silence, gain and all.
        const expected = sentenceMarkTimes(body, reply, marks, resolveVoice('Ethan').gainDb)!;
        expect(expected).toHaveLength(2);
        expect(res.headers.get('X-Mark-Times')).toBe(expected.join(','));
        const pad = AZURE_LEAD_SILENCE_MP3.length / 288;
        expect(expected[0]).toBeCloseTo((pad + 70) * 0.024 - SENTENCE_MARKS.leadS, 2);
        // One request, one charge, for the whole reply: its tags once.
        expect(azureCalls).toHaveLength(1);
        const billed = priceTtsChars(azureBilledChars(reply, 1, 'softvoice'), { provider: 'azure', voiceId: 'en-US-Ethan:MAI-Voice-2.1-Flash' }).credits;
        expect(Number(res.headers.get('X-Credits-Charged'))).toBeCloseTo(billed, 10);
    });

    it('counts marks from the text as sent, before the route trims it', async () => {
        const res = await speak(ethanApp(take), { text: `  ${reply}`, voice: 'Ethan', marks: marks.map((m) => m + 2) });
        const plain = await speak(ethanApp(take), { text: reply, voice: 'Ethan', marks });
        expect(res.headers.get('X-Mark-Times')).toBe(plain.headers.get('X-Mark-Times'));
    });

    it('sends no times without marks, for marks it cannot use, or where they cannot be found', async () => {
        const a = ethanApp(take);
        for (const extra of [{}, { marks: [] }, { marks: 'x' }, { marks: [0, 5] }, { marks: ['3'] }]) {
            const res = await speak(a, { text: reply, voice: 'Ethan', ...extra });
            expect(res.status).toBe(200);
            expect(res.headers.get('X-Mark-Times')).toBeNull();
        }
        // One long burst: no pauses to find them in.
        const flat = await speak(ethanApp(run(120, 160)), { text: reply, voice: 'Ethan', marks });
        expect(flat.status).toBe(200);
        expect(flat.headers.get('X-Mark-Times')).toBeNull();
    });

    it('finds none for a voice other than Azure\'s, whose stream the finder was never measured on', async () => {
        const res = await speak(ethanApp(take), { text: reply, voice: 'Leda', marks });
        expect(res.status).toBe(200);
        expect(res.headers.get('X-Mark-Times')).toBeNull();
    });

    it('lets a browser read the times', async () => {
        const res = await ethanApp(take).request('/cloud/v1/tts', { method: 'OPTIONS', headers: { origin: 'https://example.com', 'access-control-request-method': 'POST' } });
        const plain = await speak(ethanApp(take), { text: reply, voice: 'Ethan', marks });
        expect(plain.headers.get('access-control-expose-headers') ?? res.headers.get('access-control-expose-headers')).toMatch(/X-Mark-Times/);
    });
});

describe('Azure lead silence (meditation-pal-tur5)', () => {
    it('prepends the silent frames and leaves the clip intact', async () => {
        const { AZURE_LEAD_SILENCE_MP3, withLeadSilence } = await import('../src/providers/mp3-lead-silence.js');
        expect(AZURE_LEAD_SILENCE_MP3.length).toBeGreaterThan(2000);
        // An MPEG-2 LSF frame sync, the same family Azure's 24kHz output uses.
        expect(AZURE_LEAD_SILENCE_MP3[0]).toBe(0xff);
        expect(AZURE_LEAD_SILENCE_MP3[1]! & 0xf0).toBe(0xf0);
        const clip = new Uint8Array([0xff, 0xf3, 1, 2, 3]);
        const out = withLeadSilence(clip);
        expect(out.length).toBe(AZURE_LEAD_SILENCE_MP3.length + clip.length);
        expect(Array.from(out.slice(-5))).toEqual([0xff, 0xf3, 1, 2, 3]);
    });
});

describe('TTS provider failures', () => {
    /** Azure answering every call with `status`, the way an ended trial does. */
    function failingAzure(status: number, body: string) {
        const config = loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', AZURE_SPEECH_KEY: 'az-key', ALOUD_FREE_SIGNUP_CREDITS: '20' });
        const deps = buildDeps(config);
        const inner = globalThis.fetch;
        globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) =>
            String(url).includes('.tts.speech.microsoft.com')
                ? new Response(body, { status })
                : inner(url, init)) as typeof fetch;
        return { deps, a: createApp(deps) };
    }

    it('says a voice whose provider refused our account is unavailable, and logs one throttled row', async () => {
        const { deps, a } = failingAzure(401, 'Access denied due to invalid subscription key');
        const res = await a.request('/cloud/v1/tts/preview?voice=Davis');
        expect(res.status).toBe(503);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('provider_unavailable');
        // A second failure inside the window folds into the next row's count.
        // (Not a house voice: Ethan's preview is a stored take at any speed.)
        expect((await a.request('/cloud/v1/tts/preview?voice=Ada (GB)')).status).toBe(503);
        const rows = await deps.store.incidentsSince(0);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ kind: 'tts_error', accountId: '', provider: 'azure', model: 'en-US-DavisMultilingualNeural' });
        expect(rows[0]!.detail).toMatch(/^preview: .*Azure TTS 401/);
    });

    it('keeps a transient upstream failure a retryable 502, on the metered route too', async () => {
        const { deps, a } = failingAzure(500, 'internal');
        const preview = await a.request('/cloud/v1/tts/preview?voice=Isla (AU)');
        expect(preview.status).toBe(502);
        expect((await deps.store.incidentsSince(0)).map((r) => r.kind)).toEqual(['tts_error']);

        const quota = failingAzure(429, 'Quota exceeded for the F0 tier');
        const metered = await quota.a.request('/cloud/v1/tts', {
            method: 'POST',
            headers: { authorization: `Bearer ${await devToken(quota.a)}`, 'content-type': 'application/json' },
            body: JSON.stringify({ text: 'Breathe.', voice: 'Davis' }),
        });
        // A 429 that names the quota is the account, not a burst.
        expect(metered.status).toBe(503);
        expect((await quota.deps.store.incidentsSince(0)).map((r) => r.kind)).toEqual(['tts_error']);
    });
});
