/**
 * What a kind of session is about, said the first time this device begins
 * one: felt sense, noting, and each preset on the setup screen
 * (setup-presets.ts) but Freeform. An exploration of the person's own making
 * has none. Spoken ahead of the opener, after FIRST_SESSION_INTRO in a first
 * session (prompts.ts), and never on a resume. Which one a session is, and
 * whether this device has heard it, is ui/src/first-sit.ts.
 *
 * The English is Alex's wording; the 中文 is translated from it.
 * A reword here is the whole edit: the opener prompt quotes whatever was
 * spoken (buildOpenerPrompt's `intro`). The keys are mode ids and preset ids,
 * so a renamed preset needs its key renamed here too.
 */

import type { SessionLanguage } from './language.js';
import { matchSetupPreset, type SetupPresetState } from './setup-presets.js';

export const SESSION_INTROS = {
    felt_sense: {
        en:
            "This is Felt Sense practice. Think of something that's been weighing on you. " +
            "This is a six-stage process that helps your body respond in a useful or surprising way. I'll walk you through it.",
        'zh-CN':
            '这是体会练习。想一件最近压在你心上的事。这个过程有六个阶段，帮助你的身体给出有用的、或者出乎意料的回应。我会一步一步带着你走。',
    },
    // The whole opening of a noting session: nothing follows it but the first
    // turn (views/noting-session.ts speakOpener), so it ends on its own cue.
    noting: {
        en:
            'This is noting, a simple and classic meditation style. ' +
            'When you notice something in your senses or thoughts, say it out loud in a word or two, like warmth, thinking, or smiling. ' +
            "Let's begin.",
        'zh-CN':
            '这是标记，一种简单而经典的冥想方式。在感官或想法里注意到什么，就用一两个词说出来，比如温暖、想法，或者微笑。我们开始吧。',
    },
    unwind: {
        en:
            "In this session, we'll stay with the sensations in your body and let them be as they are. Just say what you feel, as it comes. " +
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
            "Some people view the human mind as being made up of multiple parts with their own perspectives. Sometimes inner conflicts are a sign that there's a part of ourselves that's struggling. " +
            "We'll get to know whichever ones show up.",
        'zh-CN':
            '有些人认为，人的内心由许多部分组成，每个部分都有自己的看法。有时候，内心的冲突说明我们的某个部分正在挣扎。出现的是哪些部分，我们就去认识哪些部分。',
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
