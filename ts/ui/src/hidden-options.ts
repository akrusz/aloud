/**
 * The aloud cloud options the iOS app leaves out, iPhone and iPad alike
 * (meditation-pal-pa59): fewer companies for the consent sheet to name.
 * Hidden means absent, not listed disabled: each list is filtered where it
 * enters the app (voice-picker.ts fetchCloudVoices, model-picker.ts
 * fetchModels, stt-picker.ts HOSTED_STT offeredIn), so no picker, Easy
 * Setup, spoken setup command or tour can reach one, and a saved pick of one
 * resolves as a pick gone from the catalog: to the language's default.
 *
 * The iOS consent sheet's list of companies assumes these are hidden: offer
 * one again and its company goes back on the sheet (cloud-consent.ts
 * SHEET_SENDS_IOS).
 */

import { capacitorPlatform } from './is-desktop.js';

/** Inworld's voices, by their catalog names (server voice-catalog.ts). */
const INWORLD_VOICES = ['Luna', 'Wren', 'Silas', 'Clive (GB)'] as const;
/** Grok speech recognition (stt-picker.ts HOSTED_STT). */
const GROK_STT = 'aloud-grok';
/** The Kimi facilitator, as the model picker's value (provider/model). */
const KIMI_MODEL = 'openrouter/moonshotai/kimi-k2';

export interface HiddenOptions {
    /** Hosted voice names. */
    voices: readonly string[];
    /** Hosted STT choices. */
    stt: readonly string[];
    /** Hosted models, as `provider/model`. */
    models: readonly string[];
}

const IOS_HIDDEN: HiddenOptions = { voices: INWORLD_VOICES, stt: [GROK_STT], models: [KIMI_MODEL] };
const NOTHING_HIDDEN: HiddenOptions = { voices: [], stt: [], models: [] };

export type OfferPlatform = ReturnType<typeof capacitorPlatform>;

export function hiddenOptions(platform: OfferPlatform = capacitorPlatform()): HiddenOptions {
    return platform === 'ios' ? IOS_HIDDEN : NOTHING_HIDDEN;
}

export function isHiddenVoice(name: string, platform?: OfferPlatform): boolean {
    return hiddenOptions(platform).voices.includes(name);
}

export function isHiddenStt(choice: string, platform?: OfferPlatform): boolean {
    return hiddenOptions(platform).stt.includes(choice);
}

export function isHiddenModel(value: string, platform?: OfferPlatform): boolean {
    return hiddenOptions(platform).models.includes(value);
}
