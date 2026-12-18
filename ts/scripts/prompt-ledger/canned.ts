/**
 * The app's own fixed lines, as a meditator hears them: the fallbacks and
 * openers said when no model reply is used, the answers to voice commands on
 * the setup screen and in a session, the tour, the voice preview and the
 * billing notices. The registry lists them as session pieces, one per pool or
 * keyed set and language, each line of a set on a line of its own.
 *
 * Every module here is loaded on its own and every constant read by name, so
 * that this file also runs on an earlier commit's tree (history.ts copies it
 * in): a module or a name that did not exist there yet leaves out its pieces
 * and nothing else. That is what lets the ledger tell when a line last
 * changed from before the registry listed it.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import type { PromptPiece } from './registry.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));

const MODULES = {
    prompts: 'ts/src/facilitation/prompts.ts',
    language: 'ts/src/facilitation/language.ts',
    timer: 'ts/src/facilitation/session-timer.ts',
    felt: 'ts/src/facilitation/felt-sense.ts',
    underneath: 'ts/src/facilitation/outcome-chain.ts',
    noting: 'ts/src/facilitation/noting.ts',
    lowBalance: 'ts/ui/src/low-balance.ts',
    command: 'ts/src/facilitation/voice-command.ts',
    setup: 'ts/src/facilitation/setup-lines.ts',
    voices: 'ts/server/src/providers/voice-catalog.ts',
    runtime: 'ts/server/src/admin/runtime-config.ts',
} as const;
const SESSION_VIEW = 'ts/ui/src/views/session.ts';

type Mod = Record<string, unknown>;

async function load(file: string): Promise<Mod> {
    try {
        return (await import(new URL(file, `file://${REPO}`).href)) as Mod;
    } catch {
        return {};
    }
}

type Text = string | undefined;

const isLines = (v: unknown): v is readonly string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
const str = (v: unknown): Text => (typeof v === 'string' ? v : undefined);

/** Rows `key: line`, leaving out the keys `line` has nothing for. */
function rows(entries: ReadonlyArray<readonly [string, unknown]>, line: (v: unknown) => Text): Text {
    const out = entries.flatMap(([key, v]) => {
        const text = line(v);
        return text === undefined ? [] : [`${key}: ${text}`];
    });
    return out.length ? out.join('\n') : undefined;
}

const entriesOf = (v: unknown): Array<[string, unknown]> => (v && typeof v === 'object' ? Object.entries(v) : []);

/** A pool, a line to a line. */
const pool = (v: unknown): Text => (isLines(v) && v.length ? v.join('\n') : undefined);

/** Pools by key, each line as `key: line`. */
const pools = (v: unknown): Text => rows(entriesOf(v).flatMap(([key, lines]) => (isLines(lines) ? lines.map((l) => [key, l] as const) : [])), str);

/** What a builder returns, or undefined where it is missing or throws. */
function said(fn: unknown, ...args: unknown[]): unknown {
    if (typeof fn !== 'function') return undefined;
    try {
        return fn(...args);
    } catch {
        return undefined;
    }
}

/** The string literal `file` passes to `callee` (its first such call), for a
 *  line no module exports. */
function literal(file: string, callee: string): Text {
    try {
        const source = readFileSync(`${REPO}${file}`, 'utf8');
        const at = source.indexOf(`${callee}('`);
        const m = at < 0 ? null : /^'((?:[^'\\]|\\.)*)'/.exec(source.slice(at + callee.length + 1));
        return m?.[1]?.replace(/\\(.)/g, '$1');
    } catch {
        return undefined;
    }
}

export async function cannedPieces(): Promise<PromptPiece[]> {
    const loaded = await Promise.all(Object.entries(MODULES).map(async ([name, file]) => [name, await load(file)] as const));
    const m = Object.fromEntries(loaded) as Record<keyof typeof MODULES, Mod>;
    const out: PromptPiece[] = [];
    const add = (name: string, language: 'en' | 'zh-CN', file: string, text: Text): void => {
        if (text) out.push({ id: `canned/${name}/${language}`, reach: 'session', file, text, language });
    };

    // The pools whose 中文 twin language.ts keeps as ZH_<name> (registerZhPool).
    const twinned: ReadonlyArray<readonly [keyof typeof MODULES, string, (v: unknown) => Text]> = [
        ['prompts', 'EMPTY_REPLY_FALLBACKS', pool],
        ['prompts', 'RESUME_FALLBACKS', pool],
        ['prompts', 'CLAUDE_STALLED_APOLOGIES', pool],
        ['prompts', 'HOLD_REENTRY_LINES', pool],
        ['prompts', 'COMMON_OPENERS', pool],
        ['prompts', 'MINIMAL_OPENERS', pool],
        ['prompts', 'FOCUS_OPENERS', pools],
        ['prompts', 'QUALITY_OPENERS', pools],
        ['timer', 'TIMER_APPROACH_FALLBACKS', pool],
        ['timer', 'TIMER_COMPLETION_FALLBACKS', pool],
        ['timer', 'TIMER_CLOSE_FALLBACKS', pool],
        ['felt', 'FELT_SENSE_OPENERS', pool],
        ['underneath', 'OUTCOME_CHAIN_OPENERS', pool],
        ['noting', 'NOTING_STATIC_OPENERS', pool],
        ['lowBalance', 'CREDITS_LOW_LINES', pool],
    ];
    for (const [owner, name, text] of twinned) {
        add(name, 'en', MODULES[owner], text(m[owner][name]));
        add(name, 'zh-CN', MODULES.language, text(m.language[`ZH_${name}`]));
    }

    for (const language of ['en', 'zh-CN'] as const) {
        // A line that carries a number: at 1, at {n}, and at 0 where under a
        // minute has words of its own.
        const line = (fn: unknown): Text => {
            const counted = typeof fn === 'function' && fn.length > 1;
            const texts = (counted ? [0, 1, '{n}'] : [undefined])
                .map((n) => str(said(fn, language, n)))
                .filter((t, i): t is string => !!t && !(counted && i === 0 && /0/.test(t)));
            return texts.length ? [...new Set(texts)].join(' / ') : undefined;
        };
        add('COMMAND_LINES', language, MODULES.command, rows(entriesOf(m.command.COMMAND_LINES), line));
    }

    const setupLines = entriesOf(m.setup.SETUP_LINES);
    const tour = (key: string): boolean => key.startsWith('tour-') || key.startsWith('voice-intro-');
    for (const [language, key] of [['en', 'en'], ['zh-CN', 'zh']] as const) {
        const line = (v: unknown): Text => str((v as Record<string, unknown> | undefined)?.[key]) ?? str(v);
        const first = (v: unknown): Text => {
            const one: unknown = Array.isArray(v) ? v[0] : v;
            return one && typeof one === 'object' ? str((one as { text?: unknown }).text) : undefined;
        };
        add('SETUP_LINES', language, MODULES.setup, rows([
            ...setupLines.filter(([k]) => !tour(k)),
            ['timer-set, other lengths', first(said(m.setup.setupOutcomeLines, [{ kind: 'length', minutes: '{n}' }], key))],
            ['model-set, a voice that synthesizes', first(said(m.setup.modelSetLine, '{model}', key))],
        ], line));
        add('SETUP_LINES/tour', language, MODULES.setup, rows(setupLines.filter(([k]) => tour(k)), line));
    }

    add('PREVIEW_PHRASE', 'en', MODULES.voices, str(m.voices.PREVIEW_PHRASE));
    add('PREVIEW_PHRASE', 'zh-CN', MODULES.voices, str(m.voices.PREVIEW_PHRASE_ZH));
    add('CANNED_MESSAGES', 'en', MODULES.runtime, rows(entriesOf(m.runtime.CANNED_MESSAGES), str));
    add('model-switch', 'en', SESSION_VIEW, literal(SESSION_VIEW, 'void tts.speak'));
    return out;
}
