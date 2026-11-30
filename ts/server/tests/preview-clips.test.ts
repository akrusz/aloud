import { describe, it, expect } from 'vitest';
import { CURATED_VOICES, type CuratedVoice } from '../src/providers/voice-catalog.js';
import { previewClipFile, storedPreviewLangs } from '../src/providers/preview-clips.js';
import { planClips, emptyManifest, type ClipManifest, type HouseVoice } from '../scripts/voice-clips/plan.js';

const voice = (name: string): CuratedVoice => CURATED_VOICES.find((v) => v.name === name)!;

describe('stored voice previews', () => {
    it('cover each house voice in every language the picker offers it in, and no other voice', () => {
        expect(storedPreviewLangs(voice('Harper'))).toEqual(['en', 'zh']);
        expect(storedPreviewLangs(voice('Ethan'))).toEqual(['en', 'zh']);
        expect(storedPreviewLangs(voice('Dahai'))).toEqual(['en', 'zh']);
        expect(storedPreviewLangs(voice('Xiaoyue'))).toEqual(['zh']);
        expect(storedPreviewLangs(voice('Leda'))).toEqual([]);
        expect(previewClipFile(voice('Xiaoyue'), 'en')).toBeNull();
        expect(previewClipFile(voice('Davis'), 'en')).toBeNull();
    });

    it('name a new file when anything that shapes the take changes, but not for the gain', () => {
        const harper = voice('Harper');
        const file = previewClipFile(harper, 'en')!;
        expect(file).toMatch(/^harper-en\.[0-9a-f]{8}\.mp3$/);
        expect(previewClipFile(harper, 'zh')).not.toBe(file);
        for (const change of [
            { lead: 'Hm.' },
            { style: 'empathetic' },
            { providerVoiceId: 'en-US-Harper:MAI-Voice-3' },
            { sessionLufs: -24 },
            { paceBias: 1.1 },
        ]) {
            expect(previewClipFile({ ...harper, ...change }, 'en')).not.toBe(file);
        }
        // The take is levelled to its own target, so the gain never reaches it.
        expect(previewClipFile({ ...harper, gainDb: 0 }, 'en')).toBe(file);
    });

    it('plan as setup lines do, leaving out a language a voice has no preview in', () => {
        const xiaoyue: HouseVoice = { name: 'Xiaoyue', language: 'zh', gender: 'female', providerVoiceId: 'zh-CN-XiaoqiuNeural' };
        const lang = (id: string) => (id === 'preview-zh' ? 'zh' : 'en');
        const fileFor = (v: HouseVoice, id: string) => previewClipFile(voice(v.name), lang(id));
        const file = previewClipFile(voice('Xiaoyue'), 'zh')!;
        const manifest: ClipManifest = emptyManifest();
        manifest.voices['Xiaoyue'] = {
            language: 'zh',
            gender: 'female',
            fixedPace: false,
            clips: { 'preview-zh': { file: 'xiaoyue-zh.00000000.mp3', text: 'Line.' } },
        };
        const text = () => 'Line.';
        const plan = planClips([xiaoyue], ['preview-en', 'preview-zh'], text, manifest, () => true, fileFor);
        expect(plan.map((t) => [t.lineId, t.status, t.why, t.file])).toEqual([['preview-zh', 'stale', 'voice changed', file]]);
    });
});
