/**
 * The facilitator's closing word when a meditator ends the session by voice
 * (meditation-pal-89ii). The app asks "Would you like to end the session
 * now?" itself; on a yes the facilitator gets one line before the close.
 *
 * Same shape as the timer's closing word (session-timer.ts): a synthetic
 * bracketed event turn, one short reply. Two differences. The request goes out
 * as the question starts, before anyone has answered it, so it carries the log
 * as it will stand after a yes and is dropped on anything else. And there is no
 * canned line: a pass, a failure or a reply that is not ready in time closes
 * the session as it closed before this existed, so whatever goes wrong here
 * fails quiet. The caller logs the event and the line only when the line is
 * spoken.
 */

import type { LLMProvider, Message } from '../llm/index.js';
import { llmUsageOf, type LlmUsage } from './session.js';
import { PASS_PREFIX } from './smart-checkin.js';
import { parseTurnSignals, stripRoleLeak } from './modes.js';
import { isReasoningAloud, stripReasoning } from './reasoning.js';

/** Stable opener of the closing event turn (isSyntheticEventTurn). */
export const CLOSING_WORD_EVENT_PREFIX = '[Closing:';

/** Generation cap. One sentence is asked for; a runaway reply (one model
 *  wrote hundreds of `[WAIT:0s]` lines) stops early, and a cut-off reply is a
 *  pass (parseClosingWordReply). */
export const CLOSING_WORD_MAX_TOKENS = 200;

/** Longest reply still spoken, after its tokens come off. A guard against a
 *  runaway only: one sentence steadying a frightened meditator ran to 325
 *  characters in a probe, and a pass there is silence. */
export const CLOSING_WORD_MAX_CHARS = 500;

/** Most sentences still spoken: the character cap is loose for 中文. */
export const CLOSING_WORD_MAX_SENTENCES = 3;

/** How long past the yes the session waits for a reply still on its way. */
export const CLOSING_WORD_WAIT_MS = 2500;

/** The synthetic user-role turn. "No question or instructions" was tried and
 *  dropped: it stopped models telling a frightened meditator what to do
 *  (meditation-pal-89ii). */
export function buildClosingWordEvent(): string {
    return (
        `${CLOSING_WORD_EVENT_PREFIX} the meditator said yes to ending the session. ` +
        `This message is automatic. Your reply is the last thing they'll hear, and ` +
        `they can't answer it. If you have a closing word, keep it to one sentence, ` +
        `with no question. If they sounded frightened or unsteady, use it to steady ` +
        `them instead of saying goodbye. Don't mention this message, the app or its ` +
        `question. To leave it there, reply with exactly ${PASS_PREFIX}.]`
    );
}

export type ClosingWordReply =
    /** Speak this, then close. */
    | { kind: 'speak'; text: string }
    /** Close as without a closing word. */
    | { kind: 'pass' };

const PASS: ClosingWordReply = { kind: 'pass' };

/** A [PASS] anywhere: the model said it would rather leave it there, even if
 *  it wrote something beside it. The paren form only in capitals, as in
 *  modes.ts, since "(pass)" can be prose. */
const PASS_TOKEN_RE = /[[<{]\s*pass\s*[\]>}]/i;
const PASS_PAREN_RE = /\(\s*PASS\s*\)/;

/** One run of sentence-ending punctuation, English or 中文. */
const SENTENCE_END_RE = /[.!?。！？…]+/g;

function sentenceCount(text: string): number {
    const ends = text.match(SENTENCE_END_RE)?.length ?? 0;
    return /[.!?。！？…]["'”’)）」]*$/.test(text) ? ends : ends + 1;
}

/**
 * The reply as a closing word, or a pass. Every turn signal comes off and
 * none is acted on: the session is closing, so a [HOLD], a [WAIT:Nm] or a
 * stage move means nothing here. A reply with nothing left to say, one cut
 * off at the token cap (`finishReason`), one that is reasoning, and one far
 * past a sentence or two are all passes rather than anything half-said.
 */
export function parseClosingWordReply(raw: string, finishReason?: string | null): ClosingWordReply {
    if (finishReason === 'length' || finishReason === 'max_tokens') return PASS;
    const reply = stripRoleLeak(stripReasoning(raw));
    if (PASS_TOKEN_RE.test(reply) || PASS_PAREN_RE.test(reply)) return PASS;
    // Leading tokens come off each line, not only the first: a reply can put
    // [WAIT:5m] on a line of its own and the sentence after it.
    const text = reply
        .split('\n')
        .map((line) => parseTurnSignals(line).cleanText)
        .filter(Boolean)
        .join(' ')
        .trim();
    if (!text || /^["']?pass[."'!]*$/i.test(text) || isReasoningAloud(text)) return PASS;
    if (text.length > CLOSING_WORD_MAX_CHARS || sentenceCount(text) > CLOSING_WORD_MAX_SENTENCES) return PASS;
    return { kind: 'speak', text };
}

export interface ClosingWordResult {
    reply: ClosingWordReply;
    usage: LlmUsage;
}

/**
 * One closing-word round trip. `messages` is the session log with the event
 * already appended; the caller logs neither unless the line is spoken. The
 * session's own system prompt, so the cached prefix is reused. Throws what the
 * provider throws, which the caller treats as a pass.
 */
export async function runClosingWord(
    provider: LLMProvider,
    messages: Message[],
    options: { system?: string; signal?: AbortSignal } = {}
): Promise<ClosingWordResult> {
    const result = await provider.complete(messages, {
        maxTokens: CLOSING_WORD_MAX_TOKENS,
        ...(options.system !== undefined && { system: options.system }),
        ...(options.signal !== undefined && { signal: options.signal }),
    });
    return {
        reply: parseClosingWordReply(result.text, result.finishReason),
        usage: llmUsageOf(result),
    };
}
