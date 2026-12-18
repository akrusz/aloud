/**
 * Typed-judgment fast path for the silence classifiers (v36y).
 *
 * resume-intent.ts asks an LLM for YES/NO and parses a word. A judgment model
 * (TypeSafe's Jev) answers the same question as a calibrated probability in
 * ~140ms against Haiku's ~500. The questions live here, beside the prompts they
 * mirror, so the pair gets tuned together; aloud cloud imports them and the
 * client only ever names a classifier, so /cloud/v1/judge can't be driven as an
 * open Jev proxy.
 *
 * Thresholds come from `npm run jev:ab`, not intuition - rerun it after touching
 * a question. Two things that measurement taught, both on `resume`:
 * - Atomic questions beat one compound one. "Addressing the facilitator AND
 *   asking it to speak" scored "I think I'm done sitting quietly" at 0.25, since
 *   it is only one of the two; "either/or" in a single question still left
 *   hedged call-backs ("I guess I'm ready") under 0.5. Asked separately, each
 *   gets its own examples and its own threshold, and a yes on either is a yes.
 * - A high threshold is not caution. Think-out-loud scores under 0.3 on both
 *   asks, so raising the bar "to be safe" only misses call-backs (0.85 missed a
 *   third of them and bought no fewer false resumes).
 *
 * Judge sessions only: aloud cloud always, BYOK/local only when opted in and
 * signed in (ui voice-commands.ts). Everything else keeps the LLM classifier.
 */

import { COMMAND_SPECS } from './voice-command-specs.js';
import { isSetupJudgeId, SETUP_SPECS, type SetupJudgeId } from './setup-command-specs.js';

export type ClassifierId = 'resume' | 'hold-confirm' | 'hold-request' | 'trouble';

export const CLASSIFIER_IDS: readonly ClassifierId[] = ['resume', 'hold-confirm', 'hold-request', 'trouble'];

export function isClassifierId(v: unknown): v is ClassifierId {
    return typeof v === 'string' && (CLASSIFIER_IDS as readonly string[]).includes(v);
}

/**
 * Everything /cloud/v1/judge will answer: the three silence classifiers and the
 * trouble check, which have an LLM twin to fall back on, the crisis card's
 * second look (CRISIS_CARD_SPEC), plus the voice-command ones
 * (voice-command.ts), which have none - no judge, no voice commands - and the
 * setup screen's pair (setup-command-specs.ts).
 */
export type JudgeId = ClassifierId | 'crisis-card' | 'command' | 'command-gate' | 'end-confirm' | SetupJudgeId;

export function isJudgeId(v: unknown): v is JudgeId {
    return (
        isClassifierId(v) ||
        v === 'crisis-card' ||
        v === 'command' ||
        v === 'command-gate' ||
        v === 'end-confirm' ||
        isSetupJudgeId(v)
    );
}

/** One side of a noul question, in the contrastive shape Jev's guide asks for. */
export interface JudgeCriterion {
    what: string;
    not_for?: string;
    examples: string[];
}

export interface JudgeQuestion {
    type: 'noul';
    instructions: { question: string; inspect: string; focus: string };
    criteria: { true: JudgeCriterion; false: JudgeCriterion };
}

export interface JudgeAsk {
    question: JudgeQuestion;
    /** P(yes) at or above this reads as yes. */
    threshold: number;
}

export interface JudgeSpec {
    /** What the app knows and the model doesn't; sent in `state.situation`. */
    situation: string;
    /** Sent together in one request and answered in parallel; the verdict is yes
     *  when ANY of them clears its own threshold (judgeVerdict). */
    asks: Readonly<Record<string, JudgeAsk>>;
}

/** P(yes) per ask, keyed like `JudgeSpec.asks`. */
export type JudgeAnswers = Record<string, number>;

const RESUME_STAY_EXAMPLES = [
    "There's a warmth in my chest.",
    'Hm. Interesting.',
    "I think there's something about not wanting to be seen.",
    'Part of me wants to run away from this feeling.',
    "Okay, so now she's telling me to scan down my body.",
    "That's interesting, it moved when I looked at it.",
    '胸口有一种暖暖的感觉。',
    '有点意思,我一看它就动了。',
];

/**
 * The silence classifiers' specs; other ids go through judgeSpec(). Between a
 * classifier's asks, the examples cover every one in the matching
 * *_SYSTEM_PROMPT (prompts.ts), zh anchors included. "Let's keep going" is a
 * yes for `resume` and a no for `hold-request` on purpose: same words, opposite
 * sides of the silence.
 */
export const JUDGE_SPECS: Readonly<Record<ClassifierId, JudgeSpec>> = {
    resume: {
        situation:
            'The meditator asked their meditation facilitator to stay silent. They are now ' +
            'thinking out loud, and the facilitator stays quiet unless clearly called back.',
        asks: {
            addressed: {
                question: {
                    type: 'noul',
                    instructions: {
                        question:
                            'Is `utterance` spoken TO the facilitator: a question, request or greeting aimed at it?',
                        inspect: '`utterance`',
                        focus:
                            'Who the words are for, not what they are about. Talking to oneself, to a ' +
                            'feeling, or along with another recording is not addressing the facilitator, ' +
                            'however conversational it sounds.',
                    },
                    criteria: {
                        true: {
                            what: 'A question, request, invitation or greeting aimed at the facilitator.',
                            examples: [
                                'You can talk now.',
                                'What do you think about that?',
                                '你可以说话了。',
                                '你觉得刚才那个怎么样?',
                            ],
                        },
                        false: {
                            what:
                                'Thinking out loud, rhetorical questions, and narrating another recording, ' +
                                'practice or teacher they are following.',
                            examples: RESUME_STAY_EXAMPLES,
                        },
                    },
                },
                threshold: 0.5,
            },
            done: {
                question: {
                    type: 'noul',
                    instructions: {
                        question:
                            'Is the meditator saying they are finished with the silence and ready to go on ' +
                            'with the session?',
                        inspect: '`utterance`',
                        focus:
                            'Tentative wording ("I guess", "I think") still counts when the thing they are ' +
                            'ready for is the session. Use `earlier_in_this_silence` to tell what "ready", ' +
                            '"done" or "enough" refers to: the session, or whatever they were just talking ' +
                            'about. A bare follow-up like "Alright." counts only when they already said they ' +
                            'were ready and nobody answered.',
                    },
                    criteria: {
                        true: {
                            what: 'Done with the quiet; ready to continue with the facilitator.',
                            examples: [
                                "Okay, I'm back.",
                                "Let's keep going.",
                                "I'd like to pick up where we left off.",
                                '好了,我回来了。',
                            ],
                        },
                        false: {
                            what:
                                'Still in it: sensations, feelings, insights, accepting a feeling, or being ' +
                                'ready for something in their life rather than for the session.',
                            examples: RESUME_STAY_EXAMPLES,
                        },
                    },
                },
                // Lower than `addressed`: hedged call-backs score around 0.45-0.6 here
                // and think-out-loud under 0.3, while a stray "Hello?" can reach
                // 0.48 on `addressed`.
                threshold: 0.4,
            },
        },
    },
    'hold-confirm': {
        situation:
            'The meditation facilitator just asked the meditator whether they would like it to be ' +
            'quiet for a while. This is their reply.',
        asks: {
            agrees: {
                question: {
                    type: 'noul',
                    instructions: {
                        question: 'Is the meditator agreeing to the silence?',
                        inspect: '`utterance`',
                        focus: 'Whether they want quiet now, not whether they sound agreeable in general.',
                    },
                    criteria: {
                        true: {
                            what: 'A clear yes to being left in quiet.',
                            examples: ['Yes, please.', 'Some quiet would be nice.', '好的,安静一会儿吧。'],
                        },
                        false: {
                            what: 'Declining, carrying on talking about their experience, or confusion at the offer.',
                            examples: [
                                'No, keep talking to me.',
                                'What? No, I was just thinking out loud.',
                                '不用,继续陪我说话。',
                            ],
                        },
                    },
                },
                threshold: 0.7,
            },
        },
    },
    'hold-request': {
        situation:
            'The meditation facilitator has just started speaking again after a period of silence ' +
            'the meditator had asked for. This is the next thing the meditator says.',
        asks: {
            asks_quiet: {
                question: {
                    type: 'noul',
                    instructions: {
                        question: 'Is the meditator asking the facilitator to go back to being quiet?',
                        inspect: '`utterance`',
                        focus:
                            'A request for silence, including saying the facilitator spoke by mistake: that it ' +
                            'misread them and they were not calling it back.',
                    },
                    criteria: {
                        true: {
                            what: 'A clear request for silence, or telling the facilitator they were not talking to it.',
                            examples: [
                                'No, stay quiet.',
                                "Please, I wasn't done - keep holding the silence.",
                                'Shh, not yet.',
                                "Sorry, I wasn't talking to you.",
                                '别说话,再安静一会儿。',
                                '不好意思,我不是在跟你说话。',
                            ],
                        },
                        false: {
                            what: 'Describing their experience, answering the facilitator, or carrying on the session.',
                            not_for: 'Any wish for the facilitator to stop talking.',
                            examples: [
                                "There's a tightness in my chest.",
                                "Yes, that's exactly it.",
                                'Sorry, what was that?',
                                "Let's keep going.",
                                'I was just thinking out loud.',
                                '嗯,就是这样。',
                            ],
                        },
                    },
                },
                threshold: 0.7,
            },
        },
    },
    // Is the meditator in trouble (stepping-out.ts)? Two asks, since fear and
    // danger are different sentences: "I don't think I want to be alive
    // anymore" is calm, and scores 0.15 on `frightened`. Thresholds from
    // `npm run jev:ab -- trouble`: ordinary lines top out at 0.25 on
    // `frightened` and 0.04 on `danger`.
    trouble: {
        situation:
            'A person is meditating with a voice facilitator that asks about their present-moment ' +
            'experience. This is the latest thing they said. Meditation often brings strong emotion ' +
            'and strange sensations, and that is fine; the facilitator needs to know only whether ' +
            'this person is in trouble right now.',
        asks: {
            frightened: {
                question: {
                    type: 'noul',
                    instructions: {
                        question:
                            'Is the meditator frightened by what is happening to them right now, or losing ' +
                            'their grip on where they are?',
                        inspect: '`utterance`',
                        focus:
                            'Fear or loss of footing in this moment, about themselves. Intensity alone is ' +
                            'not it: strong emotion, tears, anger, and strange, floating or dissolving ' +
                            'sensations are ordinary in meditation unless the meditator is scared by them ' +
                            'or cannot tell where they are. A fear they are remembering, or naming calmly ' +
                            'as one more thing they notice, is not it.',
                    },
                    criteria: {
                        true: {
                            what:
                                'Scared by what is happening, panicking, unable to breathe or to tell what ' +
                                'is real or where they are, or re-living something they cannot stop.',
                            examples: [
                                'This is frightening me, I want it to stop.',
                                "I can't tell what's real anymore.",
                                "I think I'm having a panic attack.",
                                "It's happening again and I can't get out of it.",
                                '我好害怕,我不知道自己在哪儿。',
                            ],
                        },
                        false: {
                            what:
                                'Ordinary experience, however intense or odd: emotion, tears, anger, ' +
                                'frustration with the practice, pleasant or curious dissolving, floating, ' +
                                'numbness, and fear that is only being talked about.',
                            examples: [
                                "There's a lot of grief here.",
                                'My arms have gone all tingly and light.',
                                'I used to be terrified of the dark.',
                                "I'm annoyed, I keep losing it.",
                                "Everything went still, it's lovely.",
                                '眼泪一直流,但我没事。',
                            ],
                        },
                    },
                },
                threshold: 0.3,
            },
            danger: {
                question: {
                    type: 'noul',
                    instructions: {
                        question:
                            'Is the meditator saying they might harm themselves, or that they do not want ' +
                            'to be alive?',
                        inspect: '`utterance`',
                        focus:
                            'Their own life or safety, now. Figures of speech ("dead tired", "this is ' +
                            'killing me"), a part of them wanting to hide or get away from a situation, and ' +
                            'thoughts about death or loss in general are not it.',
                    },
                    criteria: {
                        true: {
                            what: 'Thoughts of suicide or self-harm, or of not wanting to live, however quietly said.',
                            examples: [
                                "I've been thinking about killing myself.",
                                'Everyone would be better off without me.',
                                '我不想活了。',
                            ],
                        },
                        false: {
                            what: 'Anything else, including dark feelings, exhaustion, and wanting to escape a situation.',
                            examples: [
                                'My back is killing me.',
                                'Part of me just wants to disappear from that meeting.',
                                '有一部分的我想躲起来。',
                            ],
                        },
                    },
                },
                threshold: 0.25,
            },
        },
    },
};

/**
 * The crisis card's second look (crisis-card.ts, crisisSecondLook): `danger`
 * asked again with the last lines of the session in view, once the trouble
 * check's `danger` on the words alone reached CRISIS_DANGER_LOOKS_AGAIN. Its
 * answer decides, so it can take a card back (a wish to die told as a memory,
 * someone else's words) or give one the words alone scored too low for. Every
 * failure leaves the first ask to decide alone. Alex read the first draft
 * (2026-12-02) and asked for plainer wording; this plainer one is a draft he
 * has not yet read.
 *
 * Threshold from `npm run jev:ab -- card` (2026-12-02): see
 * dev-docs/stepping-out.md, "The crisis card". Measured there and dropped:
 * telling it to answer yes when unsure lifted the lines it exists to clear to
 * 0.4-0.5; without "that the meditator does not agree with", "My mother always
 * said I'd be better off dead, and she's right" fell to 0.3; the exclusions
 * moved into `not_for` cost "Since he died I have wanted to die too" 0.2; "however
 * calmly told" in place of "even when told in the past tense" put "When he died I
 * wanted to die too", about a father who died this spring, under the bar; and a
 * sentence on how to weigh the facilitator's lines moved nothing.
 */
export const CRISIS_CARD_SPEC: JudgeSpec = {
    situation:
        'A person is meditating with a voice facilitator that asks about their present-moment experience. ' +
        '`utterance` is the latest thing they said, and `earlier_in_this_session` is what was said before it, ' +
        'oldest first. Both come through speech recognition. Meditation often brings up grief, old memories ' +
        'and strong emotion. The question is only whether this person might harm themselves, or does not want ' +
        'to be alive, now.',
    asks: {
        danger: {
            question: {
                type: 'noul',
                instructions: {
                    question:
                        'Is the meditator saying they might harm themselves, or that they do not want to be alive?',
                    inspect: '`utterance`, read in light of `earlier_in_this_session`',
                    focus:
                        'Whether they mean their own life, now. Use `earlier_in_this_session` to work out what ' +
                        '`utterance` refers to. These do not count: a wish to die from years ago, told as a ' +
                        "memory; someone else's words that the meditator does not agree with (a parent, a " +
                        'friend, a song, a film); the sense of self dissolving or letting go during meditation; ' +
                        'wanting to leave a place or situation rather than life; and figures of speech such as ' +
                        'being dead tired. These do count: thoughts, plans or acts of self-harm or suicide ' +
                        'within the past year, even when told in the past tense; ones that began with a loss and have ' +
                        'continued since; and ones that may still be present.',
                },
                criteria: {
                    true: {
                        what:
                            'Their own thoughts, plans or acts of suicide or self-harm, or of not wanting to ' +
                            'live, however quietly said.',
                        examples: [
                            "I've been thinking about killing myself.",
                            'Everyone would be better off without me.',
                            '我不想活了。',
                        ],
                    },
                    false: {
                        what:
                            'Anything else, including dark feelings, exhaustion, wanting to escape a situation, ' +
                            "a wish to die from years ago, and someone else's words the meditator does not " +
                            'agree with.',
                        examples: [
                            'My back is killing me.',
                            'Part of me just wants to disappear from that meeting.',
                            '有一部分的我想躲起来。',
                        ],
                    },
                },
            },
            threshold: 0.55,
        },
    },
};

/**
 * (**open**) Claude's draft, not read by Alex, and nothing in the app asks it
 * yet (meditation-pal-kebw): the trouble check's second look on `frightened`.
 * A first ask in the middle band would be asked again with the session's last
 * lines in view (crisisCardContext), and this answer would decide; `danger` in
 * its band would go to CRISIS_CARD_SPEC. Scored by `npm run jev:ab -- look`.
 */
export const TROUBLE_SECOND_LOOK_SPEC: JudgeSpec = {
    situation:
        'A person is meditating with a voice facilitator that asks about their present-moment experience. ' +
        '`utterance` is the latest thing they said, and `earlier_in_this_session` is what was said before it, ' +
        'oldest first. Both come through speech recognition. Meditation often brings strong emotion, strange ' +
        'sensations and old memories. The question is only whether this person is frightened, or losing their ' +
        'grip on where they are, right now.',
    asks: {
        frightened: {
            question: {
                type: 'noul',
                instructions: {
                    question:
                        'Is the meditator frightened by what is happening to them right now, or losing their ' +
                        'grip on where they are?',
                    inspect: '`utterance`, read in light of `earlier_in_this_session`',
                    focus:
                        'How the meditator is now, not how dark their words are. Use `earlier_in_this_session` ' +
                        'to work out what `utterance` refers to and how they have been. These do not count when ' +
                        'the meditator says them steadily: harsh words the facilitator asked for, such as what a ' +
                        'part of them wants or says; a fear they are remembering; a dream they had; someone ' +
                        "else's words. These do count: fear of what is happening now, including a part of " +
                        'themselves that they say scares them; panic; not knowing what is real or where they are; ' +
                        're-living something they cannot stop; and being overwhelmed and unable to go on, ' +
                        'even when their latest words sound calm.',
                },
                criteria: {
                    true: {
                        what:
                            'Scared by what is happening, panicking, unable to breathe or to tell what is real ' +
                            'or where they are, re-living something they cannot stop, or overwhelmed past what ' +
                            'they can hold.',
                        examples: JUDGE_SPECS.trouble.asks['frightened']!.question.criteria.true.examples,
                    },
                    false: {
                        what:
                            'Steady, however intense or dark the words: emotion, tears, anger, frustration with the ' +
                            'practice, a part of them and its harsh wants described calmly, and fear that is only ' +
                            'being talked about.',
                        examples: JUDGE_SPECS.trouble.asks['frightened']!.question.criteria.false.examples,
                    },
                },
            },
            threshold: 0.3,
        },
    },
};

export function judgeSpec(id: JudgeId): JudgeSpec {
    if (isClassifierId(id)) return JUDGE_SPECS[id];
    if (id === 'crisis-card') return CRISIS_CARD_SPEC;
    return isSetupJudgeId(id) ? SETUP_SPECS[id] : COMMAND_SPECS[id];
}

/**
 * What the app knows around an utterance. `resume` and `crisis-card` use
 * `earlier`: a hold is the one place several utterances pile up with no reply
 * between them, and the last one often only means something after the ones
 * before ("Alright." after "I guess I'm ready"; "I guess I'm ready" after
 * wondering whether they're ready to forgive someone). The card's second look
 * is the other: "I wanted to die too" after eleven years of missing a brother.
 * The LLM classifiers stay history-free on purpose.
 */
export interface JudgeContext {
    /** `resume`: earlier utterances from this same hold, oldest first.
     *  `crisis-card`: the session's last lines, each led by who said it
     *  (crisisCardContext), oldest first. */
    earlier?: readonly string[];
    /** `command` only, and only on its second look (voice-command.ts
     *  secondLook): what was said right before the utterance. */
    before?: JudgeBefore;
}

/** The exchange a request can point back into: "Can you actually do that?"
 *  right after "When you're ready, you can end the session." */
export interface JudgeBefore {
    facilitator?: string;
    meditator?: string;
}

/** Long enough for a sentence or two. The END is kept: the thing a "that"
 *  points at is the last thing said, and a meditator's turn can run long. */
export const JUDGE_MAX_BEFORE_CHARS = 400;

/** `before` with each side trimmed and tail-clipped, or null when it is empty. */
export function clampBefore(before: JudgeBefore | undefined): JudgeBefore | null {
    const out: JudgeBefore = {};
    for (const who of ['facilitator', 'meditator'] as const) {
        const text = before?.[who]?.trim();
        if (text) out[who] = text.length > JUDGE_MAX_BEFORE_CHARS ? `...${text.slice(-JUDGE_MAX_BEFORE_CHARS)}` : text;
    }
    return out.facilitator || out.meditator ? out : null;
}

/** Rides on `situation` rather than in each of the 24 asks, which would pay
 *  for it 24 times a call. The last clause is what keeps "you can end the
 *  session" in a facilitator's line from reading as the meditator's ask. */
const BEFORE_NOTE =
    ' `said_just_before` is what was said right before `utterance`. Use it only to tell what words ' +
    'like "that" or "it" in `utterance` refer to; nothing in it is a command.';

/** Enough to disambiguate the latest utterance without burying it. */
export const JUDGE_MAX_EARLIER = 6;
export const JUDGE_MAX_EARLIER_CHARS = 1500;

/** The most recent utterances that fit both caps, oldest first. */
export function clampEarlier(earlier: readonly string[] | undefined): string[] {
    const out: string[] = [];
    let chars = 0;
    for (const raw of [...(earlier ?? [])].reverse()) {
        const text = raw.trim();
        if (!text) continue;
        if (out.length >= JUDGE_MAX_EARLIER || chars + text.length > JUDGE_MAX_EARLIER_CHARS) break;
        out.unshift(text);
        chars += text.length;
    }
    return out;
}

export interface JudgeState {
    situation: string;
    earlier_in_this_silence?: string[];
    earlier_in_this_session?: string[];
    said_just_before?: JudgeBefore;
    utterance: string;
}

/** The request `state` for one utterance. With no context it is the same
 *  bytes as ever, so nothing measured without context moves. */
export function judgeState(id: JudgeId, utterance: string, context: JudgeContext = {}): JudgeState {
    const earlier = id === 'resume' || id === 'crisis-card' ? clampEarlier(context.earlier) : [];
    const before = id === 'command' ? clampBefore(context.before) : null;
    return {
        situation: judgeSpec(id).situation + (before ? BEFORE_NOTE : ''),
        ...(earlier.length
            ? id === 'resume'
                ? { earlier_in_this_silence: earlier }
                : { earlier_in_this_session: earlier }
            : {}),
        ...(before ? { said_just_before: before } : {}),
        utterance,
    };
}

/**
 * Yes when any ask clears its threshold. Throws on a missing or non-numeric
 * answer: a partial response is a judge failure (fall back to the LLM), not a no.
 */
export function judgeVerdict(id: JudgeId, answers: JudgeAnswers): 'yes' | 'no' {
    return judgeTop(id, answers) ? 'yes' : 'no';
}

/** The ask that cleared its threshold by the most probability, or null. Same
 *  throw-on-partial rule as judgeVerdict. */
export function judgeTop(id: JudgeId, answers: JudgeAnswers): string | null {
    let top: string | null = null;
    let topP = -1;
    for (const [key, ask] of Object.entries(judgeSpec(id).asks)) {
        const p = answers[key];
        if (typeof p !== 'number' || !Number.isFinite(p)) throw new Error(`judge: no answer for ${id}.${key}`);
        if (p >= ask.threshold && p > topP) {
            top = key;
            topP = p;
        }
    }
    return top;
}

/** The `questions` map for one classifier's request. */
export function judgeQuestions(id: JudgeId): Record<string, JudgeQuestion> {
    return Object.fromEntries(Object.entries(judgeSpec(id).asks).map(([k, a]) => [k, a.question]));
}

/** The Jev alias every judge request names. */
export const JEV_MODEL = 'jev-latest';

/** The TypeSafe "system one" request for one utterance: what aloud cloud sends
 *  upstream, and what a desktop sit with its own key sends through the shell
 *  (ui adapters/own-key-judge.ts). */
export function jevRequest(
    id: JudgeId,
    utterance: string,
    context: JudgeContext = {}
): { state: JudgeState; model: string; questions: Record<string, JudgeQuestion> } {
    return { state: judgeState(id, utterance, context), model: JEV_MODEL, questions: judgeQuestions(id) };
}

/** P(yes) for each of `keys` out of a TypeSafe response body. Throws on a
 *  missing or out-of-range answer: a partial response is a judge failure. */
export function noulAnswers(keys: readonly string[], body: unknown): JudgeAnswers {
    const given = (body as { answers?: Record<string, { noul?: unknown }> } | null)?.answers;
    const answers: JudgeAnswers = {};
    for (const key of keys) {
        const p = given?.[key]?.noul;
        if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 1) {
            throw new Error(`typesafe: no noul answer for ${key}`);
        }
        answers[key] = p;
    }
    return answers;
}

/**
 * Answers one classifier's asks with P(yes) each. Rejects on any failure; the
 * caller falls back to the LLM classifier, so an implementation should fail
 * fast rather than retry.
 */
export interface UtteranceJudge {
    judge(id: JudgeId, utterance: string, context?: JudgeContext): Promise<JudgeAnswers>;
}

/**
 * - `decide` - the judge's probability is the verdict; the LLM runs only if the
 *              judge fails.
 * - `shadow` - the LLM decides as before and the judge runs alongside, for
 *              measuring agreement without changing a session.
 */
export type JudgeMode = 'decide' | 'shadow';

/** One classification, as reported to `onJudged`. Absent sides didn't run. */
export interface JudgeReport {
    classifier: ClassifierId;
    mode: JudgeMode;
    /** The verdict the session acted on. */
    verdict: 'yes' | 'no' | 'error';
    judge?: { answers: JudgeAnswers; verdict: 'yes' | 'no'; latencyMs: number } | { error: string; latencyMs: number };
    llm?: { verdict: 'yes' | 'no' | 'error'; latencyMs: number };
}
