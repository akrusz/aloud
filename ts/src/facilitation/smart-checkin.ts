/**
 * Check-ins: the model's own line for a long silence. There is no stock phrase.
 *
 * The model gets the session so far plus a synthetic bracketed "event" turn
 * describing the silence, and offers one short line or, where the event offers
 * it, replies [PASS]. The pass is offered on smart timing only, and only up to
 * the view's pass budget: a model with context can respect "I'm going to sit
 * with my breath for ten minutes now", but someone who picked a fixed interval
 * expects to hear something each time.
 *
 * A reply that is empty, unparseable, or too long even cut to its first
 * sentence is not spoken: nothing is said or recorded, and the next check-in
 * asks again.
 *
 * Not while a trouble note waits for a reply: that check-in asks for an
 * ordinary one (buildCheckinReplyEvent, runCheckinReply).
 *
 * On a spoken check-in the caller records BOTH the event turn and the reply: the
 * event keeps user/assistant alternation valid for strict providers and tells
 * later turns why the facilitator spoke unprompted. A pass or an unusable reply
 * records nothing. isSmartCheckinEvent lets transcript views skip event turns.
 */

import type { LLMProvider, Message } from '../llm/index.js';
import { llmUsageOf, type LlmUsage } from './session.js';
import { matchWaitToken, parseTurnSignals, scrubControlTokens, type TurnSignals } from './modes.js';
import { HOLD_PREFIX } from './prompts.js';
import { isReasoningAloud } from './reasoning.js';
import { stripThinkTags } from './strip-think-tags.js';

/** Literal token: the model declines to check in and keeps the silence. */
export const PASS_PREFIX = '[PASS]';

/** Stable opener of every synthetic event turn (see isSmartCheckinEvent). */
export const SMART_CHECKIN_EVENT_PREFIX = '[Check-in:';

/** Longest reply (after token stripping) still spoken as a check-in. Beyond
 *  this the first sentence is spoken, and failing that nothing (a timer notice
 *  speaks its canned line). A paragraph mid-silence is a weak model rambling,
 *  not a check-in. */
export const SMART_CHECKIN_MAX_CHARS = 240;

/** Generation cap. Roomy enough for open-weights models that spend tokens in
 *  <think> blocks before the one-liner. */
export const SMART_CHECKIN_MAX_TOKENS = 350;

/** True for synthetic check-in event turns, so transcript renderers (resume
 *  replay, history view) can skip them. */
export function isSmartCheckinEvent(text: string): boolean {
    return text.trimStart().startsWith(SMART_CHECKIN_EVENT_PREFIX);
}

export interface SmartCheckinEventOptions {
    /** Smart timing on: remind the model it can reschedule with [WAIT:Nm]. */
    withWaitHint?: boolean;
    /** How much the line may steer, from the guidance slider: presence only
     *  ('none'); presence or a suggestion, the model's call ('offered'); a
     *  suggestion or observation expected ('expected'). Check-ins are minutes
     *  apart, so a suggestion in the first one is not overbearing, and it is
     *  the way in for someone who doesn't know what to do. */
    suggestion?: CheckinSuggestion;
    /** The model answered the previous check-in with [PASS], this many seconds
     *  ago. Null or omitted when it spoke, and on the first of a stretch. */
    passedSecAgo?: number | null;
    /** Offer [PASS] (default true). Off on fixed timing, and once the pass
     *  budget is spent: the pass sentence and the bar for a second pass are
     *  left out, and the ask is unconditional (NO_PASS_ASKS). */
    offerPass?: boolean;
}

export type CheckinSuggestion = 'none' | 'offered' | 'expected';

/** "If a word would support..." leaves its other branch to the pass sentence
 *  after it, so these stand only where the pass is offered. */
const SUGGESTION_ASKS: Record<CheckinSuggestion, string> = {
    none: 'If a brief word would support their practice right now, reply with one short sentence.',
    offered:
        'If a brief word would support their practice right now, reply with one short sentence: presence, or if it would help more (they may not know what to do), a suggestion or one thing to notice.',
    expected:
        'If a word would support their practice right now, offer it: an observation, a suggestion, or a possible next step, in a sentence or two.',
};

const NO_PASS_ASKS: Record<CheckinSuggestion, string> = {
    none: 'Reply with one short sentence to support their practice right now.',
    offered:
        'Reply with one short sentence to support their practice right now: presence, or if it would help more (they may not know what to do), a suggestion or one thing to notice.',
    expected:
        'Offer a word to support their practice right now: an observation, a suggestion, or a possible next step, in a sentence or two.',
};

/** The tier for a guidance level (1 to 5, or the check-in pace on the same
 *  scale): Directing expects a suggestion, Following never steers, and
 *  everything between leaves it to the model from the first check-in. */
export function checkinSuggestionFor(directiveness: number): CheckinSuggestion {
    return directiveness >= 5 ? 'expected' : directiveness >= 2 ? 'offered' : 'none';
}

function aboutMinutes(sec: number): string {
    const mins = Math.round(sec / 60);
    return mins < 2 ? 'about a minute' : `about ${mins} minutes`;
}

/** How every check-in event opens: how long the quiet has lasted, and that
 *  the turn is the app's, not the meditator's. */
function quietFor(silenceSec: number): string {
    return (
        `${SMART_CHECKIN_EVENT_PREFIX} the meditator has been quiet for ${aboutMinutes(silenceSec)}. ` +
        'They have not spoken; this message is automatic.'
    );
}

/**
 * The synthetic user-role turn for one check-in. `checkinIndex` is 1-based
 * among the check-ins SPOKEN in the current silence stretch; it tells the
 * model how many went unanswered so its tone can shift, or it can pass.
 *
 * A pass leaves no trace in the conversation, so this turn is the only place
 * the model can learn it already passed. Told nothing, it reads the same
 * transcript and passes again every time; told (as it once was) that a pass
 * was a check-in "with no reply", it passes and stretches the wait. Hence the
 * plain account in `passedSecAgo`, and the bar for a second pass: silence the
 * meditator asked for, not silence the model merely preferred a while ago.
 * Measured on the default model, 2026-10-11 (meditation-pal-v85a).
 */
export function buildSmartCheckinEvent(
    silenceSec: number,
    checkinIndex: number,
    opts: SmartCheckinEventOptions = {}
): string {
    const offerPass = opts.offerPass ?? true;
    const prior =
        checkinIndex > 1
            ? ` You have checked in ${checkinIndex - 1} time${checkinIndex > 2 ? 's' : ''} already with no reply.`
            : '';
    let passed = '';
    if (opts.passedSecAgo !== null && opts.passedSecAgo !== undefined) {
        passed = ` You stayed quiet at the last check-in, ${aboutMinutes(opts.passedSecAgo)} ago`;
        // After an unanswered spoken check-in, quiet is a fair reading again.
        passed +=
            checkinIndex > 1 || !offerPass
                ? '.'
                : ', so nothing has been said since your last reply. Stay quiet again only if they asked for silence or for space.';
    }
    const ask = (offerPass ? SUGGESTION_ASKS : NO_PASS_ASKS)[opts.suggestion ?? 'none'];
    const pass = offerPass ? ` If staying quiet serves them better, reply with exactly ${PASS_PREFIX}.` : '';
    const waitHint = opts.withWaitHint
        ? ` ${offerPass ? 'Either way you' : 'You'} may prefix [WAIT:Nm] to set when the next check-in may happen.`
        : '';
    return `${quietFor(silenceSec)}${prior}${passed} ${ask}${pass}${waitHint}]`;
}

/**
 * The event for a check-in that falls due while a trouble note is the log's
 * last entry behind a reply (troubleNoteUnanswered, stepping-out.ts): only the
 * opening of buildSmartCheckinEvent, which says why the model is asked to
 * speak with no new words from the meditator. None of a check-in's asks: the
 * note asks for a step-out, and one short sentence or a [PASS] would answer it
 * with less. Asked with runCheckinReply. A note right behind the meditator's
 * words is asked with no event (troubleNoteAfterTheirWords).
 */
export function buildCheckinReplyEvent(silenceSec: number): string {
    return `${quietFor(silenceSec)}]`;
}

export type SmartCheckinReply =
    /** Speak this line, record event + line in history. */
    | { kind: 'speak'; text: string; waitSec: number | null }
    /** The model chose silence: say nothing, record nothing. */
    | { kind: 'pass'; waitSec: number | null }
    /** Unusable reply: record nothing. A check-in says nothing; a timer notice
     *  speaks its canned line. */
    | { kind: 'fallback' };

/**
 * Parse the model's check-in reply, stripping leading control tokens: [PASS]
 * and [HOLD] both mean "stay quiet" (real silence mode needs user confirmation,
 * which a check-in can't get), [WAIT:Nm] reschedules the next check-in, and
 * stray [NEXT]/[BACK] are dropped rather than spoken. Misplaced known tokens
 * are scrubbed mid-text, and a bare unbracketed "pass" (a small model flubbing
 * the format) counts as a pass rather than being said into the silence.
 */
export function parseSmartCheckinReply(
    raw: string,
    maxChars: number = SMART_CHECKIN_MAX_CHARS
): SmartCheckinReply {
    let text = stripThinkTags(raw).trim();
    let pass = false;
    let waitSec: number | null = null;
    for (;;) {
        const wait = matchWaitToken(text);
        if (wait) {
            if (waitSec === null) waitSec = wait.seconds;
            text = text.slice(wait.length).trimStart();
            continue;
        }
        const m = /^\[[A-Z]+\]/.exec(text.toUpperCase());
        if (!m) break;
        const token = m[0];
        if (token === PASS_PREFIX || token === HOLD_PREFIX) pass = true;
        text = text.slice(token.length).trimStart();
    }
    text = scrubControlTokens(text);
    if (pass || /^["']?pass[."'!]*$/i.test(text)) return { kind: 'pass', waitSec };
    // The model's reasoning is no line, and the salvage below would speak its
    // first sentence.
    if (!text || isReasoningAloud(text)) return { kind: 'fallback' };
    if (text.length <= maxChars) return { kind: 'speak', text, waitSec };
    // Too long: salvage the first sentence if it stands alone as a line.
    const sentence = /^[\s\S]*?[.!?…]+(?=\s|$)/.exec(text)?.[0]?.trim();
    if (sentence && sentence.length <= maxChars) {
        return { kind: 'speak', text: sentence, waitSec };
    }
    return { kind: 'fallback' };
}

export interface SmartCheckinResult {
    reply: SmartCheckinReply;
    usage: LlmUsage;
}

/**
 * One check-in round-trip: history + event turn → model → parsed reply. The
 * caller passes `messages` WITH the event turn already appended (it decides
 * whether to persist it) and the session's normal system prompt, so mode,
 * phase, and qualities shape the line and the cached prefix is reused. Throws
 * what the provider throws; callers treat any error as a 'fallback' reply.
 */
export async function runSmartCheckin(
    provider: LLMProvider,
    messages: Message[],
    options: { system?: string; signal?: AbortSignal; maxChars?: number } = {}
): Promise<SmartCheckinResult> {
    const result = await provider.complete(messages, {
        maxTokens: SMART_CHECKIN_MAX_TOKENS,
        ...(options.system !== undefined && { system: options.system }),
        ...(options.signal !== undefined && { signal: options.signal }),
    });
    return {
        reply: parseSmartCheckinReply(result.text, options.maxChars),
        usage: llmUsageOf(result),
    };
}

/**
 * The round-trip for buildCheckinReplyEvent: an ordinary reply, read as a turn
 * is (parseTurnSignals). No generation cap but the provider's own, no length
 * cap, and a [PASS] or [HOLD] is stripped like any leading token, never taken
 * as a wish to stay quiet. The caller speaks and records it as a spoken
 * check-in; an empty cleanText is nothing to say. Throws what the provider
 * throws.
 */
export async function runCheckinReply(
    provider: LLMProvider,
    messages: Message[],
    options: { system?: string; signal?: AbortSignal } = {}
): Promise<{ reply: TurnSignals; usage: LlmUsage }> {
    const result = await provider.complete(messages, {
        ...(options.system !== undefined && { system: options.system }),
        ...(options.signal !== undefined && { signal: options.signal }),
    });
    return { reply: parseTurnSignals(result.text), usage: llmUsageOf(result) };
}
