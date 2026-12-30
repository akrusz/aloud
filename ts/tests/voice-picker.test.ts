import { describe, it, expect, vi, afterEach } from 'vitest';

const sale = vi.hoisted(() => ({ channel: 'web' as 'web' | 'none' }));
vi.mock('../ui/src/purchase-channel.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/purchase-channel.js')>()),
    purchaseChannel: () => sale.channel,
}));

import {
    bestFreeVoice,
    buildScoredVoiceList,
    defaultVoicePick,
    downloadPercent,
    downloadVoiceModel,
    effectiveVoice,
    fetchCloudVoices,
    invalidateCloudVoicesCache,
    invalidateServerVoicesCache,
    isBlockedVoice,
    isOrphanedHostedVoice,
    prefixedVoiceId,
    previewErrorMessage,
    renamedHostedVoice,
    resolveParticipantVoices,
    sessionVoice,
    voiceLabel,
    type ScoredVoice,
} from '../ui/src/voice-picker.js';
import { browserVoices, browserVoicesSettled } from '../ui/src/voices.js';
import type { NotingParticipantConfig } from '../ui/src/settings.js';
import { setUiLang } from '../ui/src/i18n.js';

afterEach(() => {
    vi.unstubAllGlobals();
    setUiLang('en');
    sale.channel = 'web';
});

/** An AI noting participant on `voice`. */
const participant = (voice: string | null): NotingParticipantConfig => ({
    type: 'llm',
    voice,
    reactive: 'low',
    timing: 'adaptive',
    fixedDelaySec: 4,
});
/** A participant's stored voice; undefined for a sound. */
const voiceOf = (p: NotingParticipantConfig): string | null | undefined => (p.type === 'sound' ? undefined : p.voice);

describe('voiceLabel', () => {
    it('shows a zh house voice by the name its lines say, in the zh UI only', () => {
        expect(voiceLabel('Dahai')).toBe('Dahai');
        setUiLang('zh');
        expect(voiceLabel('Dahai')).toBe('大海');
        expect(voiceLabel('Xiaoyue')).toBe('小月');
        expect(voiceLabel('Serena')).toBe('Serena');
        expect(voiceLabel('Harper')).toBe('Harper');
        expect(voiceLabel('')).toBe('');
    });
});

/** A Response whose body streams the given NDJSON lines as UTF-8 chunks. */
function ndjsonResponse(lines: string[], chunking: 'whole' | 'split' = 'whole'): Response {
    const enc = new TextEncoder();
    const payload = lines.map((l) => l + '\n').join('');
    const chunks =
        chunking === 'whole'
            ? [enc.encode(payload)]
            : // Split mid-line to exercise the buffer-reassembly path.
              [enc.encode(payload.slice(0, 7)), enc.encode(payload.slice(7))];
    const body = new ReadableStream<Uint8Array>({
        start(controller) {
            for (const c of chunks) controller.enqueue(c);
            controller.close();
        },
    });
    return new Response(body, { status: 200 });
}

describe('prefixedVoiceId', () => {
    it('prefixes by engine', () => {
        expect(prefixedVoiceId('aloud', 'Leda')).toBe('aloud:Leda');
        expect(prefixedVoiceId('browser', 'Samantha')).toBe('browser:Samantha');
        expect(prefixedVoiceId('macos', 'Ava')).toBe('server:Ava'); // default
        expect(prefixedVoiceId(undefined, 'X')).toBe('server:X');
    });
});

describe('buildScoredVoiceList with hosted voices', () => {
    it('floats curated hosted voices into Recommended with a gender note', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        // No speechSynthesis in this env → browser voices empty; no server voices.
        const scored = buildScoredVoiceList(null, false, [
            { name: 'Phoenix', gender: 'androgynous' },
            { name: 'Leda', gender: 'female' },
        ]);
        expect(scored).toHaveLength(2);
        const pul = scored.find((v) => v.name === 'Phoenix')!;
        expect(pul.engine).toBe('aloud');
        expect(pul.recommended).toBe(true);
        expect(pul.score).toBe(3);
        expect(pul.note).toBe('androgynous');
    });

    it('keeps Chirp3-HD (premium) in Best but drops Neural2 (value) into Very Good', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(null, false, [
            { name: 'Leda', gender: 'female', tier: 'premium' },
            { name: 'Vega', gender: 'female', tier: 'value' },
        ]);
        const leda = scored.find((v) => v.name === 'Leda')!;
        expect(leda.recommended).toBe(true); // Chirp3-HD → Best
        const vega = scored.find((v) => v.name === 'Vega')!;
        expect(vega.recommended).toBeFalsy(); // Neural2 → not Best…
        expect(vega.score).toBe(4); // …it lands in the Very Good tier
    });

    it('lists a `good` hosted voice under Good, a rung below value and never in Best', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(null, false, [
            { name: 'Computer', gender: 'female', tier: 'value', good: true },
            { name: 'Vega', gender: 'female', tier: 'value' },
        ]);
        expect(scored.map((v) => [v.name, v.score])).toEqual([['Vega', 4], ['Computer', 3]]);
        expect(scored[1]!.recommended).toBeUndefined();
    });

    it('sinks the Easter-egg voice below every other, hosted, system or browser, never in Best', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [{ name: 'Zelda', lang: 'en-US', localService: true, voiceURI: 'Zelda' }],
        });
        const scored = buildScoredVoiceList(
            [{ name: 'Zarvox', lang: 'en_US', engine: 'macos' }],
            true,
            [
                { name: 'XR-7', gender: 'androgynous', tier: 'premium', novelty: true },
                { name: 'Harper', gender: 'female', tier: 'premium', default: true },
                { name: 'Vega', gender: 'female', tier: 'value' },
            ]
        );
        // Zarvox and Zelda score 0 and sort after it by name, but not by place.
        expect(scored.map((v) => v.name)).toEqual(['Vega', 'Harper', 'Zarvox', 'Zelda', 'XR-7']);
        const xr7 = scored.at(-1)!;
        expect(xr7).toMatchObject({ engine: 'aloud', score: 0, novelty: true });
        expect(xr7.recommended).toBeUndefined();
        expect(xr7.hostedDefault).toBeUndefined();
    });

    it('defaults to no hosted voices (availability-driven) when none are passed', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(null, false);
        expect(scored.filter((v) => v.engine === 'aloud')).toHaveLength(0);
    });

    it('carries the shared model basename through for multi-speaker voices', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [
                {
                    name: 'Libritts p3922 (F)',
                    lang: 'en_US',
                    engine: 'piper',
                    needs_download: true,
                    model: 'en_US-libritts-high',
                },
                {
                    name: 'Libritts p4356 (F)',
                    lang: 'en_US',
                    engine: 'piper',
                    needs_download: true,
                    model: 'en_US-libritts-high',
                },
            ],
            false
        );
        // Both speakers expose the same model, so the UI can group/lock them.
        expect(scored.map((v) => v.model)).toEqual(['en_US-libritts-high', 'en_US-libritts-high']);
    });
});

describe('downloadPercent', () => {
    it('uses per-file total while downloading the main model', () => {
        expect(downloadPercent({ completed: 30, total: 60, file: 'x.onnx' })).toBe(50);
    });
    it('pins to 100 once cumulative bytes exceed the tiny json file total', () => {
        // completed (whole onnx) > total (json content-length) → clamp to 100.
        expect(downloadPercent({ completed: 60_000_000, total: 20_000, file: 'x.onnx.json' })).toBe(
            100
        );
    });
    it('returns 0 when no size is known yet', () => {
        expect(downloadPercent({ completed: 0, total: 0, file: '' })).toBe(0);
    });
});

describe('downloadVoiceModel', () => {
    it('reports progress and resolves on done', async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            ndjsonResponse([
                JSON.stringify({ status: 'downloading', total: 100, completed: 50, file: 'a.onnx' }),
                JSON.stringify({ status: 'downloading', total: 100, completed: 100, file: 'a.onnx' }),
                JSON.stringify({ status: 'done' }),
            ])
        );
        vi.stubGlobal('fetch', fetchMock);

        const progress: number[] = [];
        await downloadVoiceModel('en_US-lessac-medium', 'piper', (p) => progress.push(p.completed));

        expect(progress).toEqual([50, 100]);
        const [, init] = fetchMock.mock.calls[0]!;
        expect(JSON.parse((init as RequestInit).body as string)).toEqual({
            voice: 'en_US-lessac-medium',
            engine: 'piper',
        });
    });

    it('reassembles progress lines split across stream chunks', async () => {
        const fetchMock = vi.fn().mockResolvedValue(
            ndjsonResponse(
                [
                    JSON.stringify({ status: 'downloading', total: 8, completed: 8, file: 'a' }),
                    JSON.stringify({ status: 'done' }),
                ],
                'split'
            )
        );
        vi.stubGlobal('fetch', fetchMock);
        const seen: number[] = [];
        await downloadVoiceModel('v', 'piper', (p) => seen.push(p.completed));
        expect(seen).toEqual([8]);
    });

    it('rejects on an error line', async () => {
        const fetchMock = vi
            .fn()
            .mockResolvedValue(ndjsonResponse([JSON.stringify({ status: 'error', error: 'boom' })]));
        vi.stubGlobal('fetch', fetchMock);
        await expect(downloadVoiceModel('v', 'piper')).rejects.toThrow('boom');
    });

    it('rejects on a non-ok response', async () => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
        await expect(downloadVoiceModel('v', 'piper')).rejects.toThrow('500');
    });
});

describe('Best tier is reserved for hosted + browser cloud (not macOS/Piper)', () => {
    it('does not promote server-recommended macOS Premium / Piper into Best', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [
                { name: 'Ava (Premium)', lang: 'en-US', engine: 'macos', recommended: true },
                { name: 'Libritts p3922 (F)', lang: 'en-US', engine: 'piper', recommended: true },
            ],
            false
        );
        const ava = scored.find((v) => v.name === 'Ava (Premium)')!;
        expect(ava.score).toBe(3); // Good tier…
        expect(ava.recommended).toBeFalsy(); // …and NOT Best
        const piper = scored.find((v) => v.name.startsWith('Libritts'))!;
        expect(piper.score).toBe(3); // Good tier, alongside
        expect(piper.recommended).toBeFalsy();
    });

    it('keeps ElevenLabs in the Quality tier (score 2) without a quality keyword', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [{ name: 'Rachel', lang: 'en-US', engine: 'elevenlabs' }],
            false
        );
        expect(scored.find((v) => v.name === 'Rachel')!.score).toBe(2);
    });

    it('tags Apple browser voices as macOS (display only) and floats Edge cloud into Best', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [
                {
                    name: 'Samantha',
                    lang: 'en-US',
                    localService: true,
                    voiceURI: 'com.apple.voice.compact.en-US.Samantha',
                },
                {
                    name: 'Microsoft Aria Online (Natural) - English (United States)',
                    lang: 'en-US',
                    localService: false,
                    voiceURI: 'Microsoft Aria Online (Natural) - English (United States)',
                },
            ],
        });
        const scored = buildScoredVoiceList(null, true);
        const sam = scored.find((v) => v.name === 'Samantha')!;
        expect(sam.engine).toBe('browser'); // playback still routes to speechSynthesis
        expect(sam.displayEngine).toBe('macos'); // …but the badge reads macOS
        expect(sam.recommended).toBeFalsy(); // local → not Best
        const aria = scored.find((v) => v.name.startsWith('Microsoft Aria'))!;
        expect(aria.recommended).toBe(true); // Edge cloud → Best
        expect(aria.displayEngine).toBeUndefined();
    });

    it("drops Chrome's Google cloud voices into Very Good, not Best", () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [
                { name: 'Google US English', lang: 'en-US', localService: false, voiceURI: 'Google US English' },
            ],
        });
        const goog = buildScoredVoiceList(null, true).find((v) => v.name === 'Google US English')!;
        expect(goog.recommended).toBeFalsy();
        expect(goog.score).toBe(4);
    });
});

describe('macOS voices in Firefox on a Mac are off (meditation-pal-cdzu)', () => {
    const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:143.0) Gecko/20100101 Firefox/143.0';
    const CHROME_MAC =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    const FIREFOX_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:143.0) Gecko/20100101 Firefox/143.0';
    const harper = { name: 'Harper', gender: 'female' as const, tier: 'premium' as const, default: true };

    function browser(userAgent: string, platform = 'MacIntel'): void {
        vi.stubGlobal('navigator', { language: 'en-US', platform, userAgent });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [
                { name: 'Samantha', lang: 'en-US', localService: true, voiceURI: 'urn:moz-tts:osx:Samantha' },
                { name: 'Ava (Premium)', lang: 'en-US', localService: true, voiceURI: 'urn:moz-tts:osx:Ava' },
            ],
        });
    }

    it('lists none of them, anywhere a voice is listed', async () => {
        browser(FIREFOX_MAC);
        const scored = buildScoredVoiceList([{ name: 'Tom', lang: 'en-US', engine: 'macos' }], true, [harper]);
        expect(scored.map((v) => v.name)).toEqual(['Harper', 'Tom']);
        expect(buildScoredVoiceList(null, true)).toEqual([]);
        expect(browserVoices()).toEqual([]);
        expect(await browserVoicesSettled()).toEqual([]);
        expect(isBlockedVoice('browser:Samantha')).toBe(true);
        expect(isBlockedVoice('aloud:Harper')).toBe(false);
        expect(isBlockedVoice('server:Tom')).toBe(false);
        expect(isBlockedVoice(null)).toBe(false);
    });

    it('leaves them alone in Chrome on a Mac and in Firefox elsewhere', () => {
        for (const [ua, platform] of [
            [CHROME_MAC, 'MacIntel'],
            [FIREFOX_WIN, 'Win32'],
        ] as const) {
            browser(ua, platform);
            const scored = buildScoredVoiceList(null, true);
            expect(scored.map((v) => v.name).sort()).toEqual(['Ava (Premium)', 'Samantha']);
            expect(browserVoices().map((v) => v.name).sort()).toEqual(['Ava (Premium)', 'Samantha']);
            expect(isBlockedVoice('browser:Samantha')).toBe(false);
            expect(effectiveVoice('browser:Samantha', scored, 'en')).toBe('browser:Samantha');
            expect(defaultVoicePick(scored)?.engine).toBe('browser');
            expect(bestFreeVoice(scored)?.engine).toBe('browser');
        }
    });

    it('resolves a stored pick of one to the default, as though nothing were picked', () => {
        browser(FIREFOX_MAC);
        const scored = buildScoredVoiceList(null, true, [harper]);
        expect(effectiveVoice('browser:Samantha', scored, 'en')).toBe('aloud:Harper');
        expect(effectiveVoice('browser:Samantha', scored, 'en')).toBe(effectiveVoice(null, scored, 'en'));
        expect(bestFreeVoice(scored)).toBeNull();
        // Nothing else to speak with: none, never the stored pick itself.
        expect(effectiveVoice('browser:Samantha', [], 'en')).toBeNull();
    });

    it("moves a noting participant on one to the session's voice, before any catalog", () => {
        browser(FIREFOX_MAC);
        const ps: NotingParticipantConfig[] = [
            participant('browser:Samantha'),
            participant('aloud:Leda'),
            participant(null),
            { type: 'sound', sound: 'crow', timing: 'adaptive', fixedDelaySec: 4 },
        ];
        expect(resolveParticipantVoices(ps, 'aloud:Harper')).toBe(true);
        expect(ps.map(voiceOf)).toEqual(['aloud:Harper', 'aloud:Leda', null, undefined]);
        expect(resolveParticipantVoices(ps, 'aloud:Harper')).toBe(false);
        // With no session voice to take, none: it speaks in the session's.
        const lone = [participant('browser:Samantha')];
        expect(resolveParticipantVoices(lone, null)).toBe(true);
        expect(lone.map(voiceOf)).toEqual([null]);

        browser(CHROME_MAC);
        const kept = [participant('browser:Samantha')];
        expect(resolveParticipantVoices(kept, 'aloud:Harper', buildScoredVoiceList(null, true, [harper]))).toBe(false);
        expect(kept.map(voiceOf)).toEqual(['browser:Samantha']);
    });

    it('resolves one at a session start, over the catalog it loads', async () => {
        browser(FIREFOX_MAC);
        invalidateServerVoicesCache();
        invalidateCloudVoicesCache();
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string) =>
                /\/cloud\/v1\/voices/.test(String(url))
                    ? new Response(JSON.stringify([harper]), { status: 200 })
                    : new Response('', { status: 404 })
            )
        );
        expect(await sessionVoice('browser:Samantha', 'en')).toBe('aloud:Harper');
        expect(await sessionVoice('aloud:Harper', 'en')).toBe('aloud:Harper');
        invalidateCloudVoicesCache();
    });
});

describe('previewErrorMessage', () => {
    it('gives a browser-voice-specific hint for a speechSynthesis failure', () => {
        // The Microsoft "Online (Natural)" case: BrowserTtsEngine rejects with
        // "speechSynthesis synthesis-failed" when a remote voice won't render.
        const msg = previewErrorMessage(new Error('speechSynthesis synthesis-failed'));
        expect(msg).toMatch(/Online/i);
        expect(msg).toMatch(/another voice|aloud cloud/i);
    });

    it('maps hosted credit/auth failures to their own lines', () => {
        expect(previewErrorMessage(new Error('TTS endpoint 402'))).toMatch(/credit/i);
        expect(previewErrorMessage(new Error('TTS endpoint 401'))).toMatch(/sign in/i);
    });

    it('asks no one to add credits in a build that sells nothing', () => {
        expect(previewErrorMessage(new Error('TTS endpoint 402'))).toMatch(/Add credits/);
        sale.channel = 'none';
        // The start gate's line in the store builds (cloud-gate.ts).
        expect(previewErrorMessage(new Error('TTS endpoint 402'))).toBe("You're out of clouds");
        expect(previewErrorMessage(new Error('insufficient credits'))).toBe("You're out of clouds");
        setUiLang('zh');
        expect(previewErrorMessage(new Error('TTS endpoint 402'))).toBe('你的云朵用完了');
    });

    it('blames the service, not the connection, when the server answered', () => {
        // Field report: a 5xx from /tts/preview read as "check your connection"
        // to someone whose connection was fine.
        const server = previewErrorMessage(new Error('TTS endpoint 502: TTS upstream error'));
        expect(server).toMatch(/voice service/i);
        expect(server).toMatch(/502/);
        expect(server).not.toMatch(/connection/i);
        const client = previewErrorMessage(new Error('TTS endpoint 400: unknown preview voice'));
        expect(client).toMatch(/400/);
        expect(client).toMatch(/another voice/i);
        expect(previewErrorMessage(new Error('TTS endpoint 429'))).toMatch(/wait a moment/i);
        expect(previewErrorMessage(new Error('aloud cloud TTS timed out.'))).toMatch(/too long/i);
    });

    it('calls a voice whose provider refused our account unavailable, not a hiccup', () => {
        const msg = previewErrorMessage(
            new Error('TTS endpoint 503: {"error":{"code":"provider_unavailable","message":"this voice is unavailable right now"}}')
        );
        expect(msg).toMatch(/isn't available/);
        expect(msg).toMatch(/another voice/i);
        expect(msg).not.toMatch(/try again in a moment/i);
    });

    it('falls back to a generic line for an unknown failure', () => {
        const msg = previewErrorMessage(new Error('something odd'));
        expect(msg).toMatch(/Couldn't play/i);
    });
});

describe('buildScoredVoiceList session language (c3a0.6)', () => {
    it('marks non-multilingual voices langMismatch in a zh session, sinks them, keeps multilingual clean', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [{ name: 'Samantha', lang: 'en-US', engine: 'macos' }],
            false,
            [
                { name: 'Leda', gender: 'female', tier: 'premium' },
                { name: 'Davis', gender: 'male', tier: 'premium', multilingual: true },
            ],
            'zh'
        );
        const leda = scored.find((v) => v.name === 'Leda')!;
        const davis = scored.find((v) => v.name === 'Davis')!;
        const sam = scored.find((v) => v.name === 'Samantha')!;
        expect(leda.langMismatch).toBe(true);
        expect(davis.langMismatch).toBeUndefined();
        expect(sam.langMismatch).toBe(true);
        // Within the shared Best/recommended group, the speaking voice leads.
        expect(scored.indexOf(davis)).toBeLessThan(scored.indexOf(leda));
    });

    it('includes session-language voices the en/navigator filter would drop', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [
                { name: 'Tingting', lang: 'zh_CN', engine: 'macos' },
                { name: 'Samantha', lang: 'en-US', engine: 'macos' },
            ],
            false,
            [],
            'zh'
        );
        const ting = scored.find((v) => v.name === 'Tingting')!;
        expect(ting).toBeDefined();
        expect(ting.langMismatch).toBeUndefined();
        // And an en session still drops it (unchanged behavior).
        const en = buildScoredVoiceList(
            [{ name: 'Tingting', lang: 'zh_CN', engine: 'macos' }],
            false,
            []
        );
        expect(en.find((v) => v.name === 'Tingting')).toBeUndefined();
    });

    it('surfaces zhNative voices above merely-multilingual tier-mates in zh, not in en', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const hosted = [
            { name: 'Harper', gender: 'female' as const, tier: 'premium' as const, multilingual: true },
            { name: 'Serena', gender: 'female' as const, tier: 'premium' as const, multilingual: true, zhNative: true },
        ];
        const zh = buildScoredVoiceList([], false, hosted, 'zh');
        expect(zh.find((v) => v.name === 'Serena')?.zhNative).toBe(true);
        expect(zh.findIndex((v) => v.name === 'Serena')).toBeLessThan(zh.findIndex((v) => v.name === 'Harper'));
        // en keeps the alphabetical order - nativeness is a zh-session concern.
        const en = buildScoredVoiceList([], false, hosted);
        expect(en.findIndex((v) => v.name === 'Harper')).toBeLessThan(en.findIndex((v) => v.name === 'Serena'));
    });

    it('marks nothing in an en session', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [{ name: 'Samantha', lang: 'en-US', engine: 'macos' }],
            false,
            [{ name: 'Leda', gender: 'female', tier: 'premium' }]
        );
        expect(scored.every((v) => !v.langMismatch)).toBe(true);
    });
});

function googleVoices(...names: string[]) {
    return names.map((name) => ({
        name,
        lang: name.includes('UK') ? 'en-GB' : 'en-US',
        localService: false,
        voiceURI: name,
    }));
}

/** Stand-in for any ranking that tops the list with `name`. */
function rankedFirst(scored: ScoredVoice[], name: string): ScoredVoice[] {
    return [scored.find((v) => v.name === name)!, ...scored.filter((v) => v.name !== name)];
}

describe('bestFreeVoice (the start gate\'s way past a hosted voice)', () => {
    const hosted = [{ name: 'Ada (GB)', gender: 'female' as const }];

    it('skips hosted, ElevenLabs and not-yet-downloaded Piper voices', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [
                { name: 'Rachel', lang: 'en-US', engine: 'elevenlabs' },
                { name: 'Libritts p3922 (F)', lang: 'en-US', engine: 'piper', needs_download: true },
                { name: 'Samantha', lang: 'en-US', engine: 'macos' },
            ],
            false,
            hosted
        );
        expect(scored[0]!.engine).toBe('aloud'); // what a fresh install lands on
        expect(bestFreeVoice(scored)?.name).toBe('Samantha');
    });

    it('takes a downloaded Piper voice', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [{ name: 'Libritts p3922 (F)', lang: 'en-US', engine: 'piper', needs_download: true, downloaded: true }],
            false,
            hosted
        );
        expect(bestFreeVoice(scored)?.engine).toBe('piper');
    });

    it('prefers a voice that speaks the session language over a better-ranked one that does not', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [
                { name: 'Ava (Premium)', lang: 'en-US', engine: 'macos' },
                { name: 'Tingting', lang: 'zh-CN', engine: 'macos' },
            ],
            false,
            [],
            'zh'
        );
        expect(scored[0]!.name).toBe('Ava (Premium)');
        expect(bestFreeVoice(scored)?.name).toBe('Tingting');
    });

    it('is null when every voice is hosted (the Android WebView has no others)', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        expect(bestFreeVoice(buildScoredVoiceList(null, false, hosted))).toBeNull();
    });

    it('lands on Google UK English Female when it would take another Google voice', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => googleVoices('Google UK English Female', 'Google US English'),
        });
        const scored = rankedFirst(buildScoredVoiceList(null, true, hosted), 'Google US English');
        expect(bestFreeVoice(scored)?.name).toBe('Google UK English Female');
    });

    it("takes Chrome's Google voice over an installed Apple Premium one", () => {
        vi.stubGlobal('navigator', { language: 'en-US', platform: 'MacIntel' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [
                { name: 'Ava (Premium)', voiceURI: 'Ava (Premium)', lang: 'en-US', localService: true },
                ...googleVoices('Google UK English Female'),
            ],
        });
        expect(bestFreeVoice(buildScoredVoiceList(null, true, hosted))?.name).toBe('Google UK English Female');
    });
});

describe('defaultVoicePick (a setup with no voice picked)', () => {
    it('swaps a Google pick for Google UK English Female', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', {
            getVoices: () => googleVoices('Google UK English Female', 'Google US English'),
        });
        const scored = rankedFirst(buildScoredVoiceList(null, true), 'Google US English');
        expect(defaultVoicePick(scored)?.name).toBe('Google UK English Female');
    });

    it('keeps a Google pick when UK English Female is missing or off-language', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', { getVoices: () => googleVoices('Google US English') });
        expect(defaultVoicePick(buildScoredVoiceList(null, true))?.name).toBe('Google US English');

        vi.stubGlobal('speechSynthesis', {
            getVoices: () => [
                ...googleVoices('Google UK English Female'),
                { name: 'Google 普通话（中国大陆）', lang: 'zh-CN', localService: false, voiceURI: 'zh' },
            ],
        });
        const zh = rankedFirst(buildScoredVoiceList(null, true, [], 'zh'), 'Google 普通话（中国大陆）');
        expect(defaultVoicePick(zh)?.name).toBe('Google 普通话（中国大陆）');
    });

    it("lands on the server's default hosted voice, not the top-ranked one", () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', { getVoices: () => googleVoices('Google UK English Female') });
        const scored = buildScoredVoiceList(null, true, [
            { name: 'Ada (GB)', gender: 'female', tier: 'value', multilingual: true },
            { name: 'Harper', gender: 'female', tier: 'premium', multilingual: true, default: true },
            { name: 'Serena', gender: 'female', tier: 'premium', multilingual: true, zhNative: true },
        ]);
        expect(scored[0]!.name).not.toBe('Harper');
        expect(defaultVoicePick(scored)?.name).toBe('Harper');
    });

    it('takes a zh-native hosted voice in a zh session', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            null,
            false,
            [
                { name: 'Harper', gender: 'female', tier: 'premium', multilingual: true, default: true },
                { name: 'Serena', gender: 'female', tier: 'premium', multilingual: true, zhNative: true },
            ],
            'zh'
        );
        expect(defaultVoicePick(scored, 'zh')?.name).toBe('Serena');
    });

    it('skips a hosted default that cannot speak the session language', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const scored = buildScoredVoiceList(
            [{ name: 'Tingting', lang: 'zh-CN', engine: 'macos' }],
            false,
            [{ name: 'Leda', gender: 'female', tier: 'premium', default: true }],
            'zh'
        );
        expect(defaultVoicePick(scored, 'zh')?.name).toBe('Tingting');
    });

    it('never lands on the Easter-egg voice, even with no default flagged', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const alien = { name: 'XR-7', gender: 'androgynous' as const, tier: 'value' as const, novelty: true };
        expect(defaultVoicePick(buildScoredVoiceList(null, false, [alien]))).toBeNull();
        expect(effectiveVoice(null, buildScoredVoiceList(null, false, [alien]), 'en')).toBeNull();
        const withLeda = buildScoredVoiceList(null, false, [alien, { name: 'Leda', gender: 'female', tier: 'premium' }]);
        expect(defaultVoicePick(withLeda)?.name).toBe('Leda');
        expect(defaultVoicePick(rankedFirst(withLeda, 'XR-7'))?.name).toBe('Leda');
        // English only: a zh session's swaps and pickers pass it over.
        const zh = buildScoredVoiceList(null, false, [alien], 'zh');
        expect(zh[0]!.langMismatch).toBe(true);
    });

    it('leaves a non-Google pick alone', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        vi.stubGlobal('speechSynthesis', { getVoices: () => googleVoices('Google UK English Female') });
        const scored = rankedFirst(buildScoredVoiceList(null, true, [{ name: 'Harper', gender: 'female' }]), 'Harper');
        expect(defaultVoicePick(scored)?.name).toBe('Harper');
    });
});

describe('fetchCloudVoices', () => {
    it('asks for the voices of the UI language and the Easter-egg voice', async () => {
        const fetchMock = vi.fn().mockResolvedValue(new Response('[]', { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
        await fetchCloudVoices(true);
        expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/voices\?lang=en&novelty=1$/);
    });
});

describe('isOrphanedHostedVoice (a hosted pick the catalog dropped)', () => {
    const hosted = (name: string): ScoredVoice => ({ name, lang: 'en-US', score: 3, engine: 'aloud' });
    const local: ScoredVoice = { name: 'Samantha', lang: 'en-US', score: 1, engine: 'browser' };

    it('is true for a hosted name the loaded catalog lacks', () => {
        expect(isOrphanedHostedVoice('aloud:Pulcherrima', [hosted('Phoenix'), hosted('Harper'), local])).toBe(true);
    });

    it('is false for a listed hosted voice', () => {
        expect(isOrphanedHostedVoice('aloud:Phoenix', [hosted('Phoenix'), local])).toBe(false);
    });

    it('is false while no hosted voice has loaded, so an offline launch keeps the pick', () => {
        expect(isOrphanedHostedVoice('aloud:Phoenix', [local])).toBe(false);
        expect(isOrphanedHostedVoice('aloud:Phoenix', [])).toBe(false);
    });

    it('leaves local picks and no pick alone', () => {
        const voices = [hosted('Harper')];
        expect(isOrphanedHostedVoice('browser:Samantha', voices)).toBe(false);
        expect(isOrphanedHostedVoice('server:en_US-lessac-medium', voices)).toBe(false);
        expect(isOrphanedHostedVoice(null, voices)).toBe(false);
        // A browser voice that shares a retired hosted name is not hosted.
        expect(isOrphanedHostedVoice('browser:Pulcherrima', voices)).toBe(false);
    });
});

describe('renamedHostedVoice (a hosted pick under a name the voice dropped)', () => {
    const voices: ScoredVoice[] = [
        { name: 'Harper', lang: 'en-US', score: 3, engine: 'aloud' },
        { name: 'Dahai', lang: 'en-US', score: 3, engine: 'aloud', formerly: ['Yunfan'] },
        { name: 'Yunfan', lang: 'zh-CN', score: 1, engine: 'browser' },
    ];

    it('moves the pick to the name the voice has now', () => {
        expect(renamedHostedVoice('aloud:Yunfan', voices)).toBe('aloud:Dahai');
        vi.stubGlobal('navigator', { language: 'en-US' });
        const listed = buildScoredVoiceList([], false, [{ name: 'Dahai', formerly: ['Yunfan'], gender: 'male', tier: 'premium' }]);
        expect(renamedHostedVoice('aloud:Yunfan', listed)).toBe('aloud:Dahai');
    });

    it('leaves a current hosted name, a local voice and no pick alone', () => {
        expect(renamedHostedVoice('aloud:Dahai', voices)).toBeNull();
        expect(renamedHostedVoice('aloud:Harper', voices)).toBeNull();
        expect(renamedHostedVoice('browser:Yunfan', voices)).toBeNull();
        expect(renamedHostedVoice(null, voices)).toBeNull();
    });
});

describe('effectiveVoice (what a stored pick, or none, speaks with)', () => {
    const voices: ScoredVoice[] = [
        { name: 'Harper', lang: 'en-US', score: 3, engine: 'aloud', hostedDefault: true },
        { name: 'Xiaoyue', lang: 'en-US', score: 3, engine: 'aloud', zhNative: true },
        { name: 'Dahai', lang: 'en-US', score: 3, engine: 'aloud', formerly: ['Yunfan'] },
        { name: 'Samantha', lang: 'en-US', score: 1, engine: 'browser' },
    ];

    it('resolves none picked to the default, per language', () => {
        expect(effectiveVoice(null, voices, 'en')).toBe('aloud:Harper');
        expect(effectiveVoice(null, voices, 'zh')).toBe('aloud:Xiaoyue');
        expect(effectiveVoice('aloud:', voices, 'en')).toBe('aloud:Harper');
    });

    it('follows the default when it changes', () => {
        const later = voices.map((v) => ({ ...v, hostedDefault: v.name === 'Dahai' }));
        expect(effectiveVoice(null, later, 'en')).toBe('aloud:Dahai');
    });

    it('keeps a pick, a renamed one under its new name', () => {
        expect(effectiveVoice('browser:Samantha', voices, 'en')).toBe('browser:Samantha');
        expect(effectiveVoice('aloud:Harper', voices, 'en')).toBe('aloud:Harper');
        expect(effectiveVoice('aloud:Yunfan', voices, 'en')).toBe('aloud:Dahai');
    });

    it('moves a hosted pick that is gone to the default', () => {
        expect(effectiveVoice('aloud:Pulcherrima', voices, 'en')).toBe('aloud:Harper');
    });

    it('moves a Piper pick whose model is gone to the default, and back once it is downloaded', () => {
        const lessac = (downloaded: boolean): ScoredVoice => ({
            name: 'en_US-lessac-medium',
            lang: 'en_US',
            score: 3,
            engine: 'piper',
            needsDownload: true,
            ...(downloaded ? { downloaded } : {}),
        });
        expect(effectiveVoice('server:en_US-lessac-medium', [...voices, lessac(false)], 'en')).toBe('aloud:Harper');
        expect(effectiveVoice('server:en_US-lessac-medium', [...voices, lessac(true)], 'en')).toBe(
            'server:en_US-lessac-medium'
        );
    });

    it('keeps a local pick the catalog does not list: it may be loading, or filtered by language', () => {
        expect(effectiveVoice('browser:Karen', voices, 'en')).toBe('browser:Karen');
        expect(effectiveVoice('server:en_US-lessac-medium', voices, 'en')).toBe('server:en_US-lessac-medium');
    });

    it('leaves the stored value alone with no voices to judge by', () => {
        expect(effectiveVoice('aloud:Pulcherrima', [], 'en')).toBe('aloud:Pulcherrima');
        expect(effectiveVoice(null, [], 'en')).toBeNull();
    });
});

describe('resolveParticipantVoices (a noting participant on a voice that cannot speak)', () => {
    const voices: ScoredVoice[] = [
        { name: 'Harper', lang: 'en-US', score: 3, engine: 'aloud', hostedDefault: true },
        { name: 'Dahai', lang: 'en-US', score: 3, engine: 'aloud', formerly: ['Yunfan'] },
        { name: 'en_US-lessac-medium', lang: 'en_US', score: 3, engine: 'piper', needsDownload: true },
        { name: 'en_US-amy-medium', lang: 'en_US', score: 3, engine: 'piper', needsDownload: true, downloaded: true },
        { name: 'Samantha', lang: 'en-US', score: 1, engine: 'browser' },
    ];

    it("moves one whose hosted voice is gone or whose Piper model is not on disk to the session's voice", () => {
        const ps = [
            participant('aloud:Pulcherrima'),
            participant('server:en_US-lessac-medium'),
            participant('aloud:Yunfan'),
            participant('server:en_US-amy-medium'),
            participant('browser:Samantha'),
            participant('aloud:Harper'),
            participant(null),
        ];
        expect(resolveParticipantVoices(ps, 'browser:Samantha', voices)).toBe(true);
        expect(ps.map(voiceOf)).toEqual([
            'browser:Samantha',
            'browser:Samantha',
            'aloud:Dahai', // renamed: follows the voice
            'server:en_US-amy-medium',
            'browser:Samantha',
            'aloud:Harper',
            null,
        ]);
    });

    it('judges nothing it needs a catalog for while none has loaded', () => {
        const ps = [participant('aloud:Pulcherrima'), participant('server:en_US-lessac-medium')];
        expect(resolveParticipantVoices(ps, 'aloud:Harper')).toBe(false);
        expect(ps.map(voiceOf)).toEqual(['aloud:Pulcherrima', 'server:en_US-lessac-medium']);
    });
});
