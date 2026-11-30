/**
 * The house voices' stored preview takes: GET /cloud/v1/tts/preview serves
 * one of these, heard and approved once, in place of a take synthesized per
 * process, for the one combination each covers (a house voice, a language
 * the picker offers it in, at the app's default speed). Rendered and checked
 * by scripts/render-voice-clips.ts (`scripts/voice/render-clips.sh`,
 * `scripts/voice/check-clips.sh`).
 *
 * The files live in ts/server/preview-clips/, which the server's deploy image
 * copies (ts/ui/ is not in its build context). Each is named by a hash of
 * what shapes the take, so a changed phrase or voice names a file that isn't
 * there and the route synthesizes live until the preview is rendered again.
 */

import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { PREVIEW_PHRASE, PREVIEW_PHRASE_ZH, type CuratedVoice } from './voice-catalog.js';

export const PREVIEW_CLIPS_DIR = resolve(import.meta.dirname, '..', '..', 'preview-clips');

export type PreviewLang = 'en' | 'zh';

/** The speed a stored take is synthesized at and served for: the app's
 *  default of 140 wpm (ui app-settings.ts defaultTtsRate) as the route's
 *  previewRate snaps it. Keep in sync. */
export const STORED_PREVIEW_RATE = 140 / 160;

export function previewPhrase(lang: PreviewLang): string {
    return lang === 'zh' ? PREVIEW_PHRASE_ZH : PREVIEW_PHRASE;
}

/** The languages a house voice's preview is stored in, those the picker
 *  offers it in: English unless it is `only` zh, Chinese when it is
 *  `multilingual` (the route speaks zh for no other). None for any other
 *  voice. */
export function storedPreviewLangs(voice: CuratedVoice): PreviewLang[] {
    if (!voice.house) return [];
    return [...(voice.only === 'zh' ? [] : ['en' as const]), ...(voice.multilingual ? ['zh' as const] : [])];
}

/** The stored take's file name, relative to PREVIEW_CLIPS_DIR, or null when
 *  this voice and language have none. The hash leaves out gainDb: the take
 *  is levelled to its own loudness target when rendered (sessionLufs, which
 *  is in), so the voice's gain never reaches it. */
export function previewClipFile(voice: CuratedVoice, lang: PreviewLang): string | null {
    if (!storedPreviewLangs(voice).includes(lang)) return null;
    const hash = createHash('sha256')
        .update(
            JSON.stringify([
                previewPhrase(lang),
                voice.provider,
                voice.providerVoiceId,
                voice.style ?? '',
                voice.paceBias ?? 1,
                voice.lead ?? '',
                voice.sessionLufs ?? null,
                STORED_PREVIEW_RATE,
            ])
        )
        .digest('hex')
        .slice(0, 8);
    const slug = voice.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return `${slug}-${lang}.${hash}.mp3`;
}
