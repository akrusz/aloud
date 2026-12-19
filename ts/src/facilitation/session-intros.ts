/**
 * What a kind of session is about, said the first time this device begins
 * one: felt sense, and each preset on the setup screen
 * (setup-presets.ts) but Freeform. An exploration of the person's own making
 * has none, and noting's opener says what it is every time
 * (NOTING_STATIC_OPENER). Spoken ahead of the opener, before FIRST_SESSION_INTRO in a first
 * session (prompts.ts), and never on a resume. Which one a session is, and
 * whether this device has heard it, is ui/src/first-sit.ts.
 *
 * The English is Alex's wording; the 中文 is translated from it.
 * Except outcome_chain's, a draft Alex has not read (meditation-pal-alyj).
 * A reword here is the whole edit: the opener prompt quotes whatever was
 * spoken (buildOpenerPrompt's `intro`). The keys are mode ids and preset ids,
 * so a renamed preset needs its key renamed here too.
 */

import type { SessionLanguage } from './language.js';
import { matchSetupPreset, type SetupPresetState } from './setup-presets.js';

export const SESSION_INTROS = {
    felt_sense: {
        en:
            "This is a process where we'll walk through six steps that are designed to help you listen inward and get to the root of something that's weighing on you. " +
            "You might be able to feel your body's response in a useful or surprising way.",
        'zh-CN':
            '在这个过程里，我们会一起走过六个步骤，帮助你向内倾听，找到压在你心上的那件事的根源。你也许会感觉到，身体给出有用的、或者出乎意料的回应。',
    },
    outcome_chain: {
        en:
            "This is a process for working with something in yourself you'd like to change, like a reaction or a habit. " +
            "We'll find the part of yourself that's behind it - then ask what it wants, and keep asking until we get to what's underneath.",
        'zh-CN':
            '这个过程用来处理你身上想要改变的某样东西，比如一种反应，或者一个习惯。我们会先找到它背后的那个部分，然后问它想要什么，再一直问下去，直到看见底下是什么。',
    },
    unwind: {
        en:
            "In this session, we'll stay with the sensations in your body and let them be as they are. Just say what you feel, as it happens. " +
            "I'll do a little more guiding than usual.",
        'zh-CN':
            '这次我们陪着你身体里的各种感觉，它们是什么样，就让它们是什么样。感觉到什么，就随口说出来。我会比平时多引导一点。',
    },
    pleasant: {
        en:
            'Meditation can be playful and fun. ' +
            "Let's look for what's the most enjoyable for you right now, maybe a pleasant memory or a nice feeling in your body.",
        'zh-CN':
            '冥想也可以轻松好玩。我们来找找此刻最让你享受的是什么，也许是一段愉快的回忆，也许是身体里某种舒服的感觉。',
    },
    kindness: {
        en:
            'This one is about warmth or goodwill or loving kindness, for yourself or for someone else. ' +
            'You can let it have room to grow, or imagine what it would be like to share some with whoever needs it.',
        'zh-CN':
            '这次是关于温暖、善意，或者说慈心的，可以给自己，也可以给别人。你可以给它空间慢慢长大，也可以想象一下，把它分一些给需要的人会是什么样。',
    },
    'parts-work': {
        en:
            "Some people view the human mind as being made up of multiple parts with their own perspectives. " +
            "We'll get to know whichever ones show up.",
        'zh-CN':
            '有些人认为，人的内心由许多部分组成，每个部分都有自己的看法。出现的是哪些部分，我们就去认识哪些部分。',
    },
} as const satisfies Record<string, Readonly<Record<SessionLanguage, string>>>;

export type SessionIntroId = keyof typeof SESSION_INTROS;

function hasIntro(id: string): id is SessionIntroId {
    return Object.hasOwn(SESSION_INTROS, id);
}

/** The introduction a session on this setup has, or null: a mode's own, else
 *  the preset the setup matches. */
export function sessionIntroFor(state: SetupPresetState): SessionIntroId | null {
    if (state.mode !== 'exploration') return hasIntro(state.mode) ? state.mode : null;
    const preset = matchSetupPreset(state);
    return preset && hasIntro(preset.id) ? preset.id : null;
}
