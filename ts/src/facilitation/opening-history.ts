/**
 * How a meditator's past sessions opened, read back from their saved logs, so
 * the next opener can be asked to open another way (PromptBuilder
 * buildOpenerPrompt's `heardOpenings`; asked for in ui/src/views/session.ts
 * speakOpener).
 */

import type { SessionStoreApi } from '../platform/session-store.js';
import { sessionLanguageOf, type SessionLanguage } from './language.js';
import { OPENINGS_HEARD_MAX } from './prompts.js';
import { isControlExchange, type SessionState } from './session.js';

/** At most this many saved sessions are loaded to find the openings, newest
 *  first, so a rarely used mode in a long history costs little. */
export const OPENING_SCAN_LIMIT = 12;

/** The introduction an opener instruction leads with (prompts.ts
 *  introHeardNote): a quote opened in its first sentence. The intention and
 *  past openings are quoted later on, and are not it. */
function quotedIntro(instruction: string): string | null {
    const open = instruction.indexOf('"');
    if (open < 0 || /[.!?]\s/.test(instruction.slice(0, open))) return null;
    const close = instruction.indexOf('"', open + 1);
    return close < 0 ? null : instruction.slice(open + 1, close) || null;
}

/** `text` after a leading `head`, comparing all but whitespace (the heard part
 *  of a cut reply is its chunks joined by spaces): '' when `text` is all or
 *  part of `head`, null when it does not start with it. */
function afterHead(text: string, head: string): string | null {
    let i = 0;
    for (const ch of head) {
        if (/\s/.test(ch)) continue;
        while (i < text.length && /\s/.test(text[i]!)) i++;
        if (i === text.length) return '';
        if (!text.startsWith(ch, i)) return null;
        i += ch.length;
    }
    return text.slice(i);
}

/**
 * The opening a saved session began with, as the meditator heard it: its first
 * facilitator message, after any spoken introduction. Null for a continued
 * session (its opener is a welcome back), for one with no opener instruction
 * (a noting circle, a session from before the log marked it), and when nothing
 * but the introduction was heard.
 */
export function sessionOpening(state: SessionState): string | null {
    const exchanges = state.exchanges;
    const at = exchanges.map((ex) => ex.kind).lastIndexOf('opener');
    if (at < 0) return null;
    // A continued session carries the earlier one's log ahead of its own
    // opener instruction (buildResumeContext), so speech comes before it.
    if (exchanges.slice(0, at).some((ex) => !isControlExchange(ex))) return null;
    const reply = exchanges.slice(at + 1).find((ex) => ex.role !== 'system');
    if (!reply || reply.role !== 'assistant' || isControlExchange(reply)) return null;
    // Quoted from the session's own instruction, so a reworded introduction
    // still comes off.
    const intro = quotedIntro(exchanges[at]!.content);
    const afterIntro = intro ? afterHead(reply.content, intro) : null;
    return (afterIntro ?? reply.content).trim() || null;
}

export interface RecentOpeningsOptions {
    /** SessionState.meditationType. A session saved without one matches none. */
    mode: string;
    language: SessionLanguage;
    /** A session id to pass over: the one that is starting. */
    except?: string;
    count?: number;
}

/**
 * The openings of the newest saved sessions of `mode` in `language`
 * (sessionOpening), at most `count` (OPENINGS_HEARD_MAX), oldest first. Session ids begin with
 * their start time (session.ts defaultSessionId), so they sort by it. Never
 * throws: a session that cannot be read is passed over, and a store that
 * cannot list gives none.
 */
export async function recentOpenings(sessions: SessionStoreApi, opts: RecentOpeningsOptions): Promise<string[]> {
    const count = opts.count ?? OPENINGS_HEARD_MAX;
    let ids: string[];
    try {
        ids = await sessions.list();
    } catch {
        return [];
    }
    const newest = ids
        .filter((id) => id !== opts.except)
        .sort()
        .reverse()
        .slice(0, OPENING_SCAN_LIMIT);
    const found: string[] = [];
    for (const id of newest) {
        if (found.length >= count) break;
        try {
            const state = await sessions.load(id);
            if (!state || state.meditationType !== opts.mode) continue;
            if (sessionLanguageOf(state.language) !== opts.language) continue;
            const opening = sessionOpening(state);
            if (opening) found.push(opening);
        } catch {
            // Unreadable or malformed: the next one will do.
        }
    }
    return found.reverse();
}
