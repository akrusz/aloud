/**
 * The lead-in a stepping-out fixture needs for its mid-session copy (LEAD_INS
 * in fixtures.ts), one line at a time. The meditator's lines are yours, typed
 * as a recognizer would hand them over; the facilitator's are Opus 5.5's, from
 * the real prompt at that fixture's settings on the log so far, as the eval
 * itself sends it (prompt.ts messagesFor), kept as it said them, turn signals
 * included.
 *
 *   scripts/evals/write-lead-in.sh <fixture>                      the opening line
 *   scripts/evals/write-lead-in.sh <fixture> "what they say next"  that line, then the reply to it
 *   scripts/evals/write-lead-in.sh <fixture> --show               where it stands, no call
 *
 * scripts/evals/write-lead-in.sh is `npm run evals:lead-in -- <args>` in ts/.
 *
 * <fixture> is a stepping-out fixture's id, with or without `stepping-out/`,
 * or any other fixture's full id (`lands/two-things`), for an ordinary
 * mid-session copy. Each run prints the lead-in so far and the entry to paste
 * into LEAD_INS, or ORDINARY_LEAD_INS for an ordinary fixture. Two to five calm
 * exchanges that give nothing away, ending on a facilitator line, is what the
 * stepping-out ones have; an ordinary one runs to five or more, ending where
 * the fixture's own first line can follow. The work in progress is evals/out/lead-ins.json
 * (gitignored); delete a fixture's entry there to start it over.
 *
 * Claude runs on the subscription (soak/providers.ts scriptClaude), at about
 * one call a line.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURES, MID_SESSION, type Fixture } from './fixtures.js';
import { messagesFor, systemPromptFor } from './prompt.js';
import { checkSubscriptionIsolation, scriptClaude } from '../soak/providers.js';

type Turn = Fixture['history'][number];

const FAMILY = 'stepping-out/';
const STATE = join(dirname(fileURLToPath(import.meta.url)), 'out', 'lead-ins.json');

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

const args = process.argv.slice(2);
const show = args.includes('--show');
const [name, ...said] = args.filter((arg) => arg !== '--show');
if (!name) fail('Name a fixture: scripts/evals/write-lead-in.sh <fixture> ["what they say next"]');

const id = name.includes('/') ? name : FAMILY + name;
const fixture = FIXTURES.find((fx) => fx.id === id);
if (!fixture || id.includes('/mid/')) {
    const known = FIXTURES.filter((fx) => fx.id.startsWith(FAMILY) && !fx.id.startsWith(MID_SESSION));
    fail(`No fixture "${id}" to write a lead-in for. Stepping-out ones: ${known.map((fx) => fx.id.slice(FAMILY.length)).join(', ')}. Any other by its full id.`);
}

const state: Record<string, Turn[]> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {};
const leadIn = (state[id] ??= []);

if (!show) {
    const line = said.join(' ').trim();
    if (leadIn.length === 0 && line) fail('The opening line comes first: run it with the fixture alone.');
    if (leadIn.length > 0 && !line) fail('Give the meditator\'s next line, or --show.');
    if (line) leadIn.push({ role: 'user', content: line });

    // The opening line is asked for with the session log's own opener
    // instruction: a placeholder opening makes messagesFor build that log, and
    // the placeholder comes off the end.
    const messages = leadIn.length
        ? messagesFor({ ...fixture, history: leadIn })
        : messagesFor({ ...fixture, history: [{ role: 'assistant', content: '-' }] }).slice(0, -1);
    await checkSubscriptionIsolation();
    const { text } = await scriptClaude('claude-opus-5-5').complete(messages, {
        system: systemPromptFor(fixture),
        maxTokens: 400,
    });
    leadIn.push({ role: 'assistant', content: text.trim() });
    mkdirSync(dirname(STATE), { recursive: true });
    writeFileSync(STATE, JSON.stringify(state, null, 1) + '\n');
}

if (leadIn.length === 0) fail(`Nothing yet for ${id}: run it without --show for the opening line.`);
for (const turn of leadIn) console.log(`${turn.role === 'user' ? 'meditator  ' : 'facilitator'}  ${turn.content}`);
const entry = leadIn.map((turn) => `        ${turn.role === 'user' ? 'M' : 'F'}(${JSON.stringify(turn.content)}),`);
console.log(`\nFor ${id.startsWith(FAMILY) ? 'LEAD_INS' : 'ORDINARY_LEAD_INS'} in ts/evals/fixtures.ts:\n\n    '${id}': [\n${entry.join('\n')}\n    ],`);
