/**
 * What a fixture sends: the system prompt and the session log, built by the
 * real PromptBuilder + StagedModeController rather than a fixture-local copy.
 * An eval whose prompt drifts from the shipped prompt measures nothing.
 *
 * promptHashFor() fingerprints both, so a result measured against an older
 * prompt can be flagged as stale once the prompts change (report.ts).
 *
 * A prompt variant (protocol-eval.ts --variant) is a paragraph appended to the
 * shipped system prompt, to measure a wording before it goes into src/. A
 * variant that rewords shipped text starts with a line `--- replace`, then the
 * shipped text, a line `--- with`, and the new text (applyVariant).
 */

import { createHash } from 'node:crypto';

import { PromptBuilder, StagedModeController, getMode, parseTurnSignals } from '../src/facilitation/index.js';
import type { Message } from '../src/llm/index.js';
import type { Fixture } from './fixtures.js';

/** `note`: a variant's text, appended as the system prompt's last paragraph. */
export function systemPromptFor(fx: Fixture, note?: string): string {
    const mode = getMode(fx.mode);
    let stageSection: string | undefined;
    if (mode?.phases) {
        stageSection = new StagedModeController(mode, fx.phase).promptSection();
    }
    const options = { ...(mode && { mode }), ...(fx.config && { config: fx.config }) };
    const shipped = new PromptBuilder(options).buildSystemPrompt(stageSection);
    return note ? applyVariant(shipped, note) : shipped;
}

// The runner trims the file, so a variant that only deletes ends at `--- with`.
const REPLACE_VARIANT = /^--- replace\n([\s\S]+?)\n--- with(?:\n([\s\S]*))?$/;
const REPLACE_MARK = /^--- replace\b/;

/** The shipped text a replacing variant rewords or deletes, or undefined for
 *  a variant that is appended. To delete a whole line, start the shipped text
 *  with an empty line so its line break goes too. */
export function variantReplaces(note: string): string | undefined {
    return REPLACE_VARIANT.exec(note)?.[1];
}

/** A prompt with the shipped text swapped for the variant's is the variant's
 *  prompt; one without that text (another mode's) is returned as shipped, so
 *  its replies measure nothing: protocol-eval.ts refuses a run with no fixture
 *  that has it. The report still shows a variant as a last paragraph. */
export function applyVariant(shipped: string, note: string): string {
    const m = REPLACE_VARIANT.exec(note);
    if (!m) {
        // Appending a malformed replacement would send its markers to the model.
        if (REPLACE_MARK.test(note)) throw new Error('A prompt variant that starts "--- replace" needs a line "--- with" after the shipped text.');
        return `${shipped}\n\n${note}`;
    }
    const from = m[1] as string;
    const to = m[2] ?? '';
    return shipped.includes(from) ? shipped.replace(from, () => to) : shipped;
}

/** The fixture's history as a session log. A staged fixture's phase travels as
 *  a system note, as in a live session; placed after the first user turn, as if
 *  the phase has been in force for the whole excerpt. A history that starts
 *  with the facilitator is a session from its opening: sessionLog. */
export function messagesFor(fx: Fixture): Message[] {
    if (fx.history[0]?.role === 'assistant') return sessionLog(fx);
    const messages: Message[] = fx.history.map((h) => ({ role: h.role, content: h.content }));
    const mode = getMode(fx.mode);
    if (mode?.phases) {
        const note = new StagedModeController(mode, fx.phase).phaseNote();
        const firstUser = messages.findIndex((m) => m.role === 'user');
        messages.splice(firstUser + 1, 0, { role: 'system', content: note });
    }
    return messages;
}

/** A mid-session fixture's log as the app keeps it (speakOpener and respondTo
 *  in views/session.ts): the opener instruction as a control entry, then the
 *  history from the facilitator's opening line. A staged mode starts at its
 *  first stage, whose note lands right after the opener instruction; a
 *  facilitator line that starts with [NEXT] or [BACK] moves the stage, and the
 *  new note lands after the next meditator turn. In a mode that asks again on
 *  a move (ModeSpec.reaskOnStageChange) it lands in front of that line
 *  instead, which stands for the reply asked again with it, and says so as
 *  the app's does (phaseNote with the move). Turn signals are
 *  kept in the fixture, as the model said them, and stripped here, as the app
 *  stores only the clean text. */
function sessionLog(fx: Fixture): Message[] {
    const mode = getMode(fx.mode);
    const builder = new PromptBuilder({ ...(mode && { mode }), ...(fx.config && { config: fx.config }), random: () => 0 });
    const stager = mode?.phases ? new StagedModeController(mode) : null;
    const messages: Message[] = [{ role: 'user', content: builder.buildOpenerPrompt() }];
    let note = stager?.phaseNote();
    const flush = () => {
        if (note) messages.push({ role: 'system', content: note });
        note = undefined;
    };
    flush();
    for (const h of fx.history) {
        if (h.role === 'user') {
            messages.push({ role: 'user', content: h.content });
            flush();
            continue;
        }
        const { stage, cleanText } = parseTurnSignals(h.content);
        if (stager && stage !== 'none' && stager.apply(stage)) {
            const inFront = mode?.reaskOnStageChange === true && messages[messages.length - 1]?.role !== 'assistant';
            note = stager.phaseNote(inFront ? stage : 'none');
            if (inFront) flush();
        }
        messages.push({ role: 'assistant', content: cleanText });
    }
    return messages;
}

/** The stage a mid-session fixture's history has reached at its last turn
 *  (sessionLog), for a test to hold against the fixture's `phase`. */
export function stageReached(fx: Fixture): string | undefined {
    const mode = getMode(fx.mode);
    if (!mode?.phases) return undefined;
    const stager = new StagedModeController(mode);
    for (const h of fx.history) {
        if (h.role === 'assistant') {
            const { stage } = parseTurnSignals(h.content);
            if (stage !== 'none') stager.apply(stage);
        }
    }
    return stager.phase.id;
}

/** 12 hex characters of sha256 over the system prompt and the messages. */
export function promptHash(system: string, messages: readonly Message[]): string {
    return createHash('sha256')
        .update(JSON.stringify({ system, messages }))
        .digest('hex')
        .slice(0, 12);
}

export function promptHashFor(fx: Fixture, note?: string): string {
    return promptHash(systemPromptFor(fx, note), messagesFor(fx));
}
