/**
 * What each fixture sends, for the report page's "what the model was sent":
 * the settings in plain words, the composed system prompt and any note in the
 * session log, built by prompt.ts exactly as the eval builds them. Each
 * distinct system prompt is kept once and fixtures point at it, so the page
 * does not carry a copy per fixture.
 */

import { createHash } from 'node:crypto';

import type { Fixture } from './fixtures.js';
import { settingsLine } from './judge-core.js';
import { messagesFor, promptHashFor, systemPromptFor } from './prompt.js';

export interface SentPrompts {
    /** Each distinct system prompt, keyed by 12 hex of its sha256. */
    texts: Record<string, string>;
    fixtures: Record<
        string,
        {
            /** Key into `texts`. */
            prompt: string;
            /** Notes the session log carries besides the turns (a staged mode's phase, a mid-session log's opener instruction). */
            notes: string[];
            /** Mode, stage, focus, vibe, guidance, length and language, in plain words. */
            settings: string;
            /** promptHashFor today: a reply with another hash was measured at an older prompt. */
            hash: string;
        }
    >;
}

export function sentPrompts(fixtures: readonly Fixture[]): SentPrompts {
    const texts: SentPrompts['texts'] = {};
    const out: SentPrompts['fixtures'] = {};
    for (const fx of fixtures) {
        const system = systemPromptFor(fx);
        const key = createHash('sha256').update(system).digest('hex').slice(0, 12);
        texts[key] = system;
        const wait = fx.config?.waitSignal;
        out[fx.id] = {
            prompt: key,
            // A mid-session log also opens with the opener instruction (prompt.ts sessionLog).
            notes: messagesFor(fx)
                .filter((m, i) => m.role === 'system' || (i === 0 && fx.history[0]?.role === 'assistant'))
                .map((m) => m.content),
            // The eval always runs in English: no fixture sets a language.
            settings: `${settingsLine(fx)} Language: English.${wait === undefined ? '' : ` Protected silences ([WAIT]): ${wait ? 'on' : 'off'}.`}`,
            hash: promptHashFor(fx),
        };
    }
    return { texts, fixtures: out };
}
