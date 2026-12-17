/**
 * Noting meditation: participants take turns naming present-moment experience
 * in 1-2 words ("warmth", "thinking", "belly tension"). The circle rotates
 * through human and AI participants; LLM participants generate labels from
 * their own prompt, separate from the main facilitation system prompt.
 *
 * Prompts and label generation only. The circle orchestrator (setup, rotation,
 * sound cues, mute pause) lives in ui/.
 */

import type { LLMProvider, Message } from '../llm/index.js';
import { llmUsageOf, type LlmUsage } from './session.js';
import {
    registerZhPool,
    ZH_NOTING_STATIC_OPENERS,
    type SessionLanguage,
} from './language.js';
import { isReasoningAloud } from './reasoning.js';
import { stripThinkTags } from './strip-think-tags.js';

export const NOTING_SYSTEM_PROMPT = `You're part of a noting meditation circle.

In this practice, participants take turns briefly naming what they notice in their present-moment experience, usually one or two words like "warmth", "thinking", "tingling", "belly tension". Then the next person does the same.

Response style:
- Almost always one or two words. Rarely, a slightly longer phrase when something vivid or unusual arises.
- Warm and casual
- Never use emojis
- Avoid filler sounds like "mmm", "hmmm", "ahh"

You are having a real-time voice conversation. Respond naturally as you would speak.
`;

export const NOTING_OPENER_PROMPT =
    'Generate a short introduction with the same meaning as the following: ' +
    `"On your turn, just say one or two words that describe something in your awareness. Let's begin."`;

export const NOTING_LABEL_SYSTEM_PROMPT = `You are a real person sitting in a noting meditation circle. When it's your turn, generate a noting label naming a sensory or mental experience you are noticing right now.

Almost always one word. Sometimes two words when the experience has a natural qualifier (like "cool air" or "belly tension"). Rarely, a short phrase if something vivid or interesting arises, the way a real person might subtly stretch the format when a sensation is too rich for one word. But default to brevity.

You have a continuous inner life. Your physical and mental state evolves gradually and naturally from moment to moment. You don't jump from pain to comfort or from agitation to bliss between rounds. If you noticed "tightness" last time, you might notice it shifting, softening, or still lingering, or your attention might drift to something nearby. Let your experience unfold naturally, the way it does for a real human body and mind.

Examples: warmth, thinking, sounds, tightness, calm, itching, planning, joy, breath, restlessness, cool air, heaviness, smiling, birds, pressure, floating, gratitude, distraction, belly tension.

Output ONLY the label. No punctuation, no quotes, no explanation.
`;

export const NOTING_LABEL_CONTEXT = `

The circle has noted so far: {context}
`;

export const NOTING_LABEL_AVOID_SELF_REPEAT = `

Your own previous labels in this circle were: {own_labels}

Try not to repeat words from your own list; your inner experience keeps moving, so your labels should keep moving too. Reach for a fresh word each turn. Echoing what someone else just said is fine when it resonates.
`;

export const NOTING_LABEL_REACTIVE_LOW = `You are mostly in your own experience, but occasionally something another person says is noticeable: the way "smiling" might be contagious, or hearing someone note "sirens" might make you notice sound too. Only let their words influence you when something is truly salient or resonant. Most of the time, stay with your own unfolding experience.

Output ONLY your label.
`;

export const NOTING_LABEL_REACTIVE_HIGH = `You're a sociable, attentive meditator. The group's notes frequently draw your attention: hearing someone say "warmth" makes you check in with your own body temperature, or "planning" might make you notice your own mental chatter. You naturally pick up threads from others, offer contrasts, or pick up on the group's mood and let it steer where your attention goes.

Output ONLY your label.
`;

export const NOTING_LABEL_REACTIVE_NONE = `Stay with your own unfolding experience. The other notes are just background; don't model your label after them.

Output ONLY your label.
`;

/** A non-AI participant: speaks a single recorded short label. */
export interface SoundParticipant {
    type: 'sound';
    /** The sound's short name (matches a registered audio file). */
    sound: string;
}

export interface LlmParticipant {
    type: 'llm';
    /** Voice ID for TTS rendering. */
    voice: string;
    /** How much the participant is influenced by what others have noted. */
    reactive: ReactiveLevel;
}

export type Participant = SoundParticipant | LlmParticipant;
export type ReactiveLevel = 'none' | 'low' | 'high';

/** Opener used when an LLM-generated one isn't wanted. */
export const NOTING_STATIC_OPENER =
    'This is noting, a simple and classic meditation style. ' +
    'When you notice something in your senses or thoughts, say it out loud in a word or two, like warmth, thinking, or smiling. ' +
    "Let's begin.";

/** The same opener as a one-entry pool, so it has a stable array identity for
 *  the zh registry (language.ts localizePool) and the mode spec. */
export const NOTING_STATIC_OPENERS: readonly string[] = [NOTING_STATIC_OPENER];

/** How many of the latest labels a label call carries, from each list. Every
 *  call resends its lists, so without a limit a circle's cost grows with the
 *  square of its length: a fast hour reached 6,600 tokens a call. */
export const NOTING_LABEL_HISTORY = 40;

export interface GenerateLabelOptions {
    /** Labels in the circle so far (any participant). The latest
     *  NOTING_LABEL_HISTORY are sent. */
    context?: readonly string[];
    /** This participant's own prior labels (anti-self-repeat hint). The
     *  latest NOTING_LABEL_HISTORY are sent. */
    ownLabels?: readonly string[];
    reactive?: ReactiveLevel;
    /** Session language: zh sessions get zh labels (language.ts). */
    language?: SessionLanguage;
    /** Token cap. Labels are 1-3 words, so this is tiny. */
    maxTokens?: number;
    /**
     * Reports this call's off-transcript usage for session usage tracking.
     * Fired only on success.
     */
    onUsage?: (usage: LlmUsage) => void;
}

/**
 * Generate one noting label for an LLM participant, composing the system prompt
 * from the participant's reactive level and the circle's context. Falls back to
 * "breathing" when the call fails, keeping the turn loop running.
 */
export async function generateNotingLabel(
    provider: LLMProvider,
    options: GenerateLabelOptions = {}
): Promise<string> {
    const { reactive = 'none', language = 'en', maxTokens = 20, onUsage } = options;
    const context = (options.context ?? []).slice(-NOTING_LABEL_HISTORY);
    const ownLabels = (options.ownLabels ?? []).slice(-NOTING_LABEL_HISTORY);

    // Replacer functions, not strings: a label containing `$` would otherwise
    // trigger String.replace's pattern expansion ($&, $', ...).
    let system = NOTING_LABEL_SYSTEM_PROMPT;
    if (context.length > 0) {
        system += NOTING_LABEL_CONTEXT.replace('{context}', () => context.join(', '));
    }
    if (ownLabels.length > 0) {
        system += NOTING_LABEL_AVOID_SELF_REPEAT.replace(
            '{own_labels}',
            () => ownLabels.join(', ')
        );
    }
    system +=
        reactive === 'high'
            ? NOTING_LABEL_REACTIVE_HIGH
            : reactive === 'low'
              ? NOTING_LABEL_REACTIVE_LOW
              : NOTING_LABEL_REACTIVE_NONE;
    if (language === 'zh-CN') {
        system += '\nThe circle notes in Mandarin: your label must be in Simplified Chinese (e.g. 温暖, 呼吸, 肩膀发紧). Output only the label.\n';
    }

    const messages: Message[] = [
        { role: 'user', content: 'Your turn. Say something you notice now, 1-2 words.' },
    ];

    try {
        const result = await provider.complete(messages, { system, maxTokens });
        onUsage?.(llmUsageOf(result));
        const cleaned = stripThinkTags(result.text)
            .trim()
            .replace(/^["']+|["']+$/g, '') // strip surrounding quotes
            .replace(/[.!?,。!?,]+$/, '') // strip trailing punctuation
            .toLowerCase();
        // GPT-6 Luna runs other scripts on after about 1 zh label in 30
        // ("呼吸 vel"), and a label is spoken aloud.
        const label = language === 'zh-CN' ? (/^\p{Script=Han}+/u.exec(cleaned)?.[0] ?? '') : cleaned;
        if (label && !isReasoningAloud(cleaned)) return label;
        return language === 'zh-CN' ? '呼吸' : 'breathing';
    } catch {
        return language === 'zh-CN' ? '呼吸' : 'breathing';
    }
}

// zh twins (language.ts registry; owner-registered).
registerZhPool(NOTING_STATIC_OPENERS, ZH_NOTING_STATIC_OPENERS);
