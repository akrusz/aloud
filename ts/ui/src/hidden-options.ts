/**
 * The aloud cloud options the iOS app leaves out, iPhone and iPad alike
 * (meditation-pal-pa59): fewer companies for the consent sheet to name.
 * Hidden means absent, not listed disabled: each list is filtered where it
 * enters the app (voice-picker.ts fetchCloudVoices, model-picker.ts
 * fetchModels, stt-picker.ts HOSTED_STT offeredIn), so no picker, Easy
 * Setup, spoken setup command or tour can reach one, and a saved pick of one
 * resolves as a pick gone from the catalog: to the language's default.
 *
 * The consent sheet names its companies from here (optionalRecipients), so
 * what is hidden and who the sheet names move together.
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

/**
 * The companies aloud cloud may send to beyond the two every facilitator
 * uses (OpenAI, TypeSafe), in the sheet's order. `only` lists the options
 * that are a company's only way in: hide them all and the sheet stops naming
 * it. Without `only`, a company stays named everywhere (Anthropic runs the
 * Claude models; Google and Microsoft speak the default voices; Prime
 * Intellect runs Hybrid's Parakeet).
 */
const OPTIONAL_RECIPIENTS: ReadonlyArray<{
    name: string;
    viaOpenRouter?: true;
    only?: Partial<HiddenOptions>;
}> = [
    { name: 'Anthropic' },
    { name: 'Google' },
    { name: 'Microsoft' },
    { name: 'Inworld', only: { voices: INWORLD_VOICES } },
    { name: 'xAI', only: { stt: [GROK_STT] } },
    { name: 'Prime Intellect', viaOpenRouter: true },
    { name: 'CoreWeave', viaOpenRouter: true, only: { models: [KIMI_MODEL] } },
    { name: 'Crusoe', viaOpenRouter: true, only: { models: [KIMI_MODEL] } },
];

/** Who the sheet names on `platform`: those reached directly, and those
 *  reached through OpenRouter. */
export function optionalRecipients(platform: OfferPlatform = capacitorPlatform()): {
    direct: string[];
    viaOpenRouter: string[];
} {
    const hidden = hiddenOptions(platform);
    const allHidden = (only: Partial<HiddenOptions>): boolean =>
        (Object.keys(only) as (keyof HiddenOptions)[]).every((kind) =>
            (only[kind] ?? []).every((option) => hidden[kind].includes(option))
        );
    const named = OPTIONAL_RECIPIENTS.filter((r) => !r.only || !allHidden(r.only));
    return {
        direct: named.filter((r) => !r.viaOpenRouter).map((r) => r.name),
        viaOpenRouter: named.filter((r) => r.viaOpenRouter).map((r) => r.name),
    };
}
