/**
 * Meditation modes as data, not forks: the ModeSpec registry.
 *
 * A mode bundles what the engine needs to run a different facilitation flow:
 * base system prompt, which user-tunable dimensions still compose, opener
 * pools, and for staged modes an ordered phase list. The session view
 * looks the spec up by id; the rest of the engine stays mode-agnostic.
 *
 * Staged modes put a small state machine on top of the LLM: the whole arc sits
 * in the frozen system prompt, the active phase's guidance is appended to the
 * session log as a stage note each time the phase is entered, and the LLM
 * signals movement by prefixing [NEXT]/[BACK], parsed like [HOLD]. In most
 * modes the reply that moves is heard and the new note follows it; a mode with
 * reaskOnStageChange drops that reply and asks again behind the note. Advancement
 * is conservative - the protocol section tells the model to stay put when
 * unsure, since rushing a meditator past an unfinished step is the worst
 * failure mode. Future staged modes (NEDERA, meditation-pal-hysr) ride the
 * same rails and can add corroboration requirements on top.
 */

import { BASE_SYSTEM_PROMPT } from './prompts.js';
import { NOTING_SYSTEM_PROMPT, NOTING_STATIC_OPENERS } from './noting.js';
import { FELT_SENSE_MODE } from './felt-sense.js';
import { OUTCOME_CHAIN_MODE } from './outcome-chain.js';
import { isReasoningAloud, stripReasoning } from './reasoning.js';
import { wantsTroubleCheck } from './stepping-out.js';
import { compareVersions, modelLine } from '../llm/model-line.js';

export interface ModePhase {
    /** Stable id, persisted on SessionState.modePhase for resume. */
    id: string;
    /** Short user-visible hint shown in the session header ("Sensing"). */
    label: string;
    /** One-line description used in the arc overview the model sees. */
    summary: string;
    /** Full facilitation guidance while this phase is active. */
    prompt: string;
}

/**
 * Which user-tunable prompt dimensions compose into the system prompt. Fields
 * default to true (classic exploration); staged modes usually turn all off,
 * since the protocol defines attention, tone, guidance, and brevity itself.
 * The setup UI hides controls a mode turns off, so no stale stored value leaks.
 */
export interface ModeComposes {
    focuses?: boolean;
    qualities?: boolean;
    directiveness?: boolean;
    verbosity?: boolean;
    custom?: boolean;
}

export interface ModeSpec {
    /** Stable id, persisted on SessionState.meditationType. */
    id: string;
    /** User-facing mode name ("Exploration", "Felt sense"). */
    label: string;
    /** History-row label when it differs from `label` ("Noting circle"). */
    historyLabel?: string;
    /** parts[0] of the system prompt. */
    basePrompt: string;
    composes?: ModeComposes;
    /** Static opener pool (fallback when the LLM opener fails). Omitted = the
     *  classic exploration pools keyed off focuses/qualities. */
    openers?: readonly string[];
    /** Instruction for the LLM-generated opener. Omitted = classic exploration
     *  wording built from the active dimensions. */
    openerPrompt?: string;
    /** Rotating entry invitations folded into the LLM opener one at a time, so
     *  sessions don't all begin the same way. Each must be a faithful doorway
     *  into the mode. Only used alongside openerPrompt. */
    openerAngles?: readonly string[];
    /** Ordered phases, present only for staged modes. */
    phases?: readonly ModePhase[];
    /**
     * A staged mode whose reply that moves the stage is not the turn's reply:
     * nothing of it is spoken or kept, the new stage's note goes into the log
     * behind the meditator's words, and the model is asked again. So the reply
     * they hear is written with the stage's guidance in front of it, for one
     * more wait on the turns that move. One move a turn: a stage token on the
     * reply asked again is ignored. The frame says so (buildStageFrame).
     */
    reaskOnStageChange?: boolean;
    /** The mode doesn't compose directiveness but still shows the slider as a
     *  timing-only "Check-in pace" control (patient <-> attentive). The session
     *  view feeds the pace through PromptConfig.directiveness, whose only
     *  remaining effect here is check-ins ([WAIT] bias, pacing seed, how much
     *  a smart check-in may steer: checkinSuggestionFor). */
    checkinPaceSlider?: boolean;
    /** The meditator says a word now and then and no facilitator speaks over
     *  them, as against a conversation. Sparse modes share one speech
     *  recognition pick (AppSettings.sparseSttEngine), the conversational
     *  ones another: a recognizer that is good enough for one-word labels
     *  may not be for talk. */
    sparseSpeech?: boolean;
    /** The only models the mode runs on, for a mode too hard for the rest.
     *  Each entry is a model id that passed its simulated sessions, and stands
     *  for that version and every later one of its line (src/llm/model-line.ts),
     *  so a newer release passes with no change here. Omitted: every model.
     *  Read through modeRunsOn. */
    passingModels?: readonly string[];
}

export type StageSignal = 'advance' | 'back' | 'none';

/** A stage token that is the whole of a reply the turn takes nothing from
 *  (StagedModeController.bareStageToken). */
export type BareStageToken = 'stage-only' | 'clamped-only';

/** Literal tokens the LLM prefixes to a reply to move through the arc. What the
 *  prompts ask for; the parser below also accepts sloppier renderings. */
export const NEXT_PREFIX = '[NEXT]';
export const BACK_PREFIX = '[BACK]';

/** Opening of the check-in timing token, e.g. "[WAIT:12m]": smart timing, where
 *  the LLM sets how long the following silence is protected before the next
 *  check-in may fire. */
export const WAIT_PREFIX = '[WAIT:';

// --- Token grammar ---------------------------------------------------------
//
// Models render control tokens imperfectly, and every near-miss has two costs:
// the signal isn't honored, AND the token gets spoken. So the grammar is
// deliberately loose about presentation while staying strict about which words
// count as tokens.
//
// Tolerated: inner whitespace ("[ HOLD ]"), angle brackets from models that
// default to XML-ish tags ("<HOLD>"), and a wrapping layer of markdown, quotes,
// or redundant brackets ("**[HOLD]**", "([NEXT])", "[[HOLD]]"). The wrapper is
// consumed WITH the token, so stripping never leaves an orphan "( )" or "** **"
// behind to be read aloud.
//
// Not tolerated: bare words. "(hold)" and a reply opening "Back to the breath"
// are ordinary facilitation language, so a token always needs a bracket.

/** Markdown emphasis, quotes, or a redundant bracket layer around a token. */
const WRAP_OPEN = String.raw`[*_"'“‘([{]*\s*`;
const WRAP_CLOSE = String.raw`\s*[*_"'”’)\]}]*`;
/** The token's own delimiters. `[` is what we ask for; `<` and `{` are the
 *  common slips. Parens are handled separately (PAREN_*), case-sensitively. */
const DELIM_OPEN = String.raw`[[<{]\s*`;
const DELIM_CLOSE = String.raw`\s*[\]>}]`;

const NAMED_BODY = String.raw`HOLD|NEXT|BACK|PASS`;
const WAIT_BODY = String.raw`WAIT\s*:\s*(\d+)\s*(M(?:IN(?:UTE)?S?)?|S(?:EC(?:OND)?S?)?)?`;

const WAIT_TOKEN_RE = new RegExp(
    `^${WRAP_OPEN}${DELIM_OPEN}(?:${WAIT_BODY})${DELIM_CLOSE}${WRAP_CLOSE}`,
    'i'
);
const NAMED_TOKEN_RE = new RegExp(
    `^${WRAP_OPEN}${DELIM_OPEN}(${NAMED_BODY})${DELIM_CLOSE}${WRAP_CLOSE}`,
    'i'
);
/** A leading token missing one delimiter ("[HOLD Take your time", "HOLD] ..."):
 *  honored only at position 0, and only when the word stands alone, so
 *  "BACKground" and ordinary prose are untouched. */
const HALF_TOKEN_RE = new RegExp(
    String.raw`^(?:\[\s*(${NAMED_BODY})(?=[\s.,;:!?]|$)|(${NAMED_BODY})\s*\])`,
    'i'
);
/** Parenthesized tokens, ALL-CAPS only. "(HOLD)" is a mangled token; "(hold)"
 *  is a facilitator saying hold, so case is the only safe discriminator here. */
const PAREN_TOKEN_SRC = `${WRAP_OPEN}\\(\\s*(${NAMED_BODY})\\s*\\)${WRAP_CLOSE}`;
const PAREN_TOKEN_RE = new RegExp(`^${PAREN_TOKEN_SRC}`);

/**
 * Match a leading [WAIT:Nm] token. Returns the interval in seconds (unit
 * defaults to minutes) plus the matched length so callers can strip it.
 * Clamping is the pacing layer's policy, not done here.
 */
export function matchWaitToken(text: string): { seconds: number; length: number } | null {
    const m = WAIT_TOKEN_RE.exec(text);
    if (!m) return null;
    const n = Number(m[1]);
    const seconds = (m[2] ?? 'm').toLowerCase().startsWith('s') ? n : n * 60;
    return { seconds, length: m[0].length };
}

/** Match a leading [HOLD]/[NEXT]/[BACK]/[PASS], however rendered. */
function matchNamedToken(text: string): { name: string; length: number } | null {
    const m = NAMED_TOKEN_RE.exec(text) ?? PAREN_TOKEN_RE.exec(text) ?? HALF_TOKEN_RE.exec(text);
    const name = m && (m[1] ?? m[2]);
    return name ? { name: name.toUpperCase(), length: m[0].length } : null;
}

// Every control token the app knows, wherever it appears. Used by
// scrubControlTokens only; semantic parsing stays anchored.
const ANY_CONTROL_TOKEN_RE = new RegExp(
    `${WRAP_OPEN}${DELIM_OPEN}(?:${NAMED_BODY}|${WAIT_BODY}|WAIT)${DELIM_CLOSE}${WRAP_CLOSE}`,
    'gi'
);
/** The paren form, scrubbed globally but still ALL-CAPS only (no `i` flag). */
const ANY_PAREN_TOKEN_RE = new RegExp(PAREN_TOKEN_SRC, 'g');

/**
 * Anything else shaped like a control token: a bracketed ALL-CAPS word the model
 * invented ("[PAUSE]", "<SILENCE>", "[WAIT:]"). Never honored, but the user must
 * never hear or read a tag, so unrecognized ones are dropped too. Requires all
 * caps, which no ordinary facilitation line uses, so real bracketed prose lives.
 */
const TAG_SHAPED_RE = /[*_"']*[[<{]\s*[A-Z][A-Z0-9 _:.-]{0,23}\s*[\]>}][*_"']*/g;

/**
 * Any other XML/HTML-shaped tag, contents kept. A spoken turn never needs
 * markup, so this is a blanket net rather than a list of tags that have bitten
 * us. Requires a letter straight after the "<", so prose survives ("3 < 5").
 * Reasoning tags come off with their contents first (stripReasoning); the one
 * this still meets is an opening tag that never closed, whose words are kept.
 */
const XML_TAG_RE = /<\/?[a-z][\w.:-]*(?:\s[^<>]*?)?\/?>/gi;

/**
 * Where a reply stops being the reply and starts being a fabricated transcript:
 * the model continuing past its own turn to write the meditator's next line
 * (seen in the wild from Opus when the system prompt carried a role-labeled
 * example block). Left in, it gets spoken AND stored, and the stored copy
 * re-teaches the pattern for the rest of the session.
 *
 * Deliberately narrow, since a false positive truncates a real reply mid-sit:
 * a chat delimiter, a line-start "Role:", or a bare user/assistant after a
 * sentence end. Only those two role words match bare ("human"/"system" are
 * ordinary meditation words), case-sensitively: template markers are
 * lowercase, prose "Users of this practice" capitalizes. The joints are \s*,
 * not \s+, because markers can arrive FUSED to their neighbors
 * ("need?usernothing", an Opus 4.5 leak).
 */
const ROLE_LEAK_RE =
    /<\|[a-z_]+\|>|^[ \t]*(?:[Uu]ser|[Aa]ssistant|[Hh]uman|[Ss]ystem)[ \t]*:|(?:[.!?…"']\s*|\n\s*|^)(user|assistant)(?:[ \t]*\n|[ \t]+(?=\S)|(?=[A-Za-z]))/m;

/** Index where a role leak starts, or -1. Exported for the streaming path. */
export function findRoleLeak(text: string): number {
    const m = ROLE_LEAK_RE.exec(text);
    if (!m) return -1;
    // Group 1 is the bare-word form; cut at the word, keeping the sentence that
    // ends just before it (that part is the genuine reply).
    return m[1] === undefined ? m.index : m.index + m[0].indexOf(m[1]);
}

/** Truncate at a role leak, or return `text` unchanged. */
export function stripRoleLeak(text: string): string {
    const at = findRoleLeak(text);
    return at < 0 ? text : text.slice(0, at).trimEnd();
}

/**
 * Remove control tokens ANYWHERE in text about to be spoken. Small models
 * misplace them mid-reply ("Sure. [HOLD] Want some quiet?"); a misplaced token
 * is never honored (signals parse leading-only) but would otherwise be read
 * aloud. Also drops reasoning (stripReasoning) and stray markup (XML_TAG_RE),
 * tag-shaped leftovers (TAG_SHAPED_RE), and tidies the punctuation a removal
 * can strand.
 *
 * In code, not a prompt rule: the models most likely to emit markup are the
 * local ones least likely to follow an instruction not to.
 */
export function scrubControlTokens(text: string): string {
    return stripReasoning(text)
        .replace(ANY_CONTROL_TOKEN_RE, ' ')
        .replace(ANY_PAREN_TOKEN_RE, ' ')
        .replace(TAG_SHAPED_RE, ' ')
        .replace(XML_TAG_RE, ' ')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/ +([,.;:!?])/g, '$1')
        // Punctuation or a list marker the removal stranded at the front.
        .replace(/^[\s,.;:!?]+/, '')
        .replace(/^[-*•]\s+/, '')
        .trim();
}

export interface TurnSignals {
    /** A [HOLD] token was present: enter silence mode (as parseHoldSignal). */
    hold: boolean;
    stage: StageSignal;
    /** Seconds from a [WAIT:Nm] token, or null when absent. Unclamped. */
    waitSec: number | null;
    /** What gets spoken: leading control tokens stripped, stray mid-text ones
     *  scrubbed (scrubControlTokens). */
    cleanText: string;
    /** The reply was the model's reasoning, not words for the meditator:
     *  nothing at all was left once its reasoning came off, or what was left
     *  reads as reasoning (isReasoningAloud). cleanText is then empty and no
     *  signal is set, and callers handle it as a blank completion, not as a
     *  reply of only signals. */
    reasoning: boolean;
}

const NO_REPLY: TurnSignals = { hold: false, stage: 'none', waitSec: null, cleanText: '', reasoning: true };

/**
 * Parse control tokens ([HOLD], [NEXT], [BACK], [WAIT:Nm]) off the start of an
 * LLM reply, in any order and combination. Only a leading run is honored (as in
 * parseHoldSignal), but mid-text tokens are scrubbed from cleanText so they are
 * never spoken or recorded back into history, where they'd re-teach the bad
 * placement. Contradictory tokens: first wins.
 */
export function parseTurnSignals(response: string): TurnSignals {
    // Reasoning comes off FIRST: a leaked <think>…</think> in front of the
    // reply would hide the leading token run, costing the signal too.
    let text = stripReasoning(response).trim();
    if (!text && response.trim()) return { ...NO_REPLY };
    let hold = false;
    let stage: StageSignal = 'none';
    let waitSec: number | null = null;
    for (;;) {
        const wait = matchWaitToken(text);
        if (wait) {
            if (waitSec === null) waitSec = wait.seconds;
            text = text.slice(wait.length).trimStart();
            continue;
        }
        const named = matchNamedToken(text);
        if (!named) break;
        if (named.name === 'HOLD') hold = true;
        else if (named.name === 'NEXT') { if (stage === 'none') stage = 'advance'; }
        else if (named.name === 'BACK') { if (stage === 'none') stage = 'back'; }
        text = text.slice(named.length).trimStart();
    }
    // Truncate before scrubbing: whatever follows a leak is transcript, not
    // reply, and this is the path whose output reaches history.
    const cleanText = scrubControlTokens(stripRoleLeak(text));
    if (isReasoningAloud(cleanText)) return { ...NO_REPLY };
    return { hold, stage, waitSec, cleanText, reasoning: false };
}

/**
 * The signals a parsed reply carried, named for the session log
 * (Exchange.signals): 'HOLD', 'NEXT' or 'BACK', 'WAIT:<seconds>s'. Empty when
 * it carried none. What the parse found, not what the app did with it: an
 * opener's [HOLD] or a [WAIT:Nm] under fixed timing is named too.
 */
export function turnSignalNames(signals: Partial<Pick<TurnSignals, 'hold' | 'stage' | 'waitSec'>>): string[] {
    const names: string[] = [];
    if (signals.hold) names.push('HOLD');
    if (signals.stage === 'advance') names.push('NEXT');
    else if (signals.stage === 'back') names.push('BACK');
    if (signals.waitSec != null) names.push(`WAIT:${signals.waitSec}s`);
    return names;
}

/**
 * Tracks the active phase of a staged mode and renders its system-prompt
 * section. One instance per session; the session view applies each turn's
 * StageSignal and persists the phase id (SessionState.modePhase) so an
 * interrupted session resumes where it left off.
 */
export class StagedModeController {
    readonly spec: ModeSpec;
    private index: number;

    constructor(spec: ModeSpec, initialPhaseId?: string) {
        if (!spec.phases || spec.phases.length === 0) {
            throw new Error(`Mode '${spec.id}' has no phases`);
        }
        this.spec = spec;
        const idx = initialPhaseId
            ? spec.phases.findIndex((p) => p.id === initialPhaseId)
            : 0;
        // An unknown persisted id (a phase renamed between releases) falls back
        // to the first phase rather than failing the session.
        this.index = idx >= 0 ? idx : 0;
    }

    get phases(): readonly ModePhase[] {
        return this.spec.phases as readonly ModePhase[];
    }

    get phase(): ModePhase {
        return this.phases[this.index] as ModePhase;
    }

    get phaseIndex(): number {
        return this.index;
    }

    /**
     * Apply an LLM stage signal, clamped at both ends of the arc.
     * Returns true when the active phase actually changed.
     */
    apply(signal: StageSignal): boolean {
        const next = this.target(signal);
        const changed = next !== this.index;
        this.index = next;
        return changed;
    }

    /** Would apply(signal) change the active phase? Moves nothing. */
    moves(signal: StageSignal): boolean {
        return this.target(signal) !== this.index;
    }

    /**
     * For a mode that asks again on a move (ModeSpec.reaskOnStageChange): the
     * start of a reply, `soFar`, opens with a move that changes the phase and
     * its words have begun, so the leading tokens are settled. The view hushes
     * such a reply before any of it can be spoken.
     */
    opensWithMove(soFar: string): boolean {
        const lead = parseTurnSignals(soFar);
        return lead.cleanText !== '' && this.moves(lead.stage);
    }

    /**
     * In a mode that asks again on a move: the reply's only signal is a stage
     * token the turn does not take, so it is a blank reply. 'stage-only' on
     * the reply asked again after a move (one move a turn); 'clamped-only'
     * before one, for a move the arc clamps ([NEXT] on the last stage, [BACK]
     * on the first), since the frame asks for a bare token and the app has
     * nothing to ask again for. Null otherwise, and in every other mode.
     */
    bareStageToken(reply: string, movedThisTurn: boolean): BareStageToken | null {
        if (this.spec.reaskOnStageChange !== true) return null;
        const p = parseTurnSignals(reply);
        if (p.reasoning || p.stage === 'none' || p.cleanText || p.hold || p.waitSec !== null) return null;
        if (movedThisTurn) return 'stage-only';
        return this.moves(p.stage) ? null : 'clamped-only';
    }

    private target(signal: StageSignal): number {
        const last = this.phases.length - 1;
        return signal === 'advance'
            ? Math.min(this.index + 1, last)
            : signal === 'back'
              ? Math.max(this.index - 1, 0)
              : this.index;
    }

    /**
     * System-prompt section for the whole arc: every stage's summary and the
     * movement protocol. Independent of the active phase, so the system prompt
     * stays frozen for the sit; the phase itself travels as phaseNote() entries
     * in the conversation (meditation-pal-8qai).
     */
    promptSection(): string {
        return buildStageFrame(this.spec);
    }

    /** The active phase's note: which stage is in force and its guidance.
     *  Appended to the session log each time the phase is entered. `movedBy`:
     *  the signal that entered it this turn, in a mode that asks again on a
     *  move, whose note then says the reply is still owed. Every other note,
     *  at session start and resume included, is the same without it. */
    phaseNote(movedBy: StageSignal = 'none'): string {
        return buildStageNote(this.spec, this.index, movedBy);
    }
}

function buildStageFrame(spec: ModeSpec): string {
    const phases = spec.phases as readonly ModePhase[];
    const arc = phases.map((p, i) => `${i + 1}. ${p.label}: ${p.summary}`).join('\n');
    const reask = spec.reaskOnStageChange === true;
    return (
        [
            'Session arc: this practice moves through stages. The meditator does not see this list; you keep track of it:',
            arc,
            '',
            'Which stage you are in arrives as a stage note in the conversation, carrying that stage\'s guidance. The latest stage note is the one in force.',
            '',
            `Moving between stages, the ${NEXT_PREFIX} / ${BACK_PREFIX} signals:`,
            'You decide movement through the arc with a hidden control token at the very start of your reply (stripped before speech, like [HOLD]):',
            reask
                ? `- Start with ${NEXT_PREFIX} when the stage guidance says this stage's work is complete, shown by the meditator's own words, not by your hopes for them. The last stage has no ${NEXT_PREFIX}.`
                : `- Start with ${NEXT_PREFIX} when the stage guidance says this stage's work is complete, shown by the meditator's own words, not by your hopes for them. The rest of that same reply should already be facilitating the next stage, naturally. The last stage has no ${NEXT_PREFIX}.`,
            `- Start with ${BACK_PREFIX} when the meditator needs the previous stage again (contact lost, too much too fast, or the stage guidance says so). The first stage has no ${BACK_PREFIX}.`,
            ...(reask
                ? [
                      `- A reply that starts with ${NEXT_PREFIX} or ${BACK_PREFIX} should contain nothing else. The app drops that reply, adds the new stage's note and asks you again, so that your reply to what the meditator just said has that stage's guidance in front of it. That reply stays in the new stage, and if silence is right, it is where [HOLD] goes.`,
                  ]
                : []),
            '- When unsure, stay: no token. Moving too early is worse than staying a little long.',
            '- Never mention stages, steps, or these tokens out loud. Just speak naturally.',
            ...(reask
                ? []
                : [`- A stage token can combine with [HOLD] when silence is also right, e.g. "${NEXT_PREFIX} [HOLD] Take all the time you need."`]),
        ].join('\n') + '\n'
    );
}

function buildStageNote(spec: ModeSpec, index: number, movedBy: StageSignal): string {
    const phases = spec.phases as readonly ModePhase[];
    const phase = phases[index] as ModePhase;
    const note =
        `Stage note (from the app, not the meditator; never mention it aloud): ` +
        `stage ${index + 1} of ${phases.length}, ${phase.label}.\n\n${phase.prompt.trim()}`;
    if (spec.reaskOnStageChange !== true || movedBy === 'none') return note;
    const token = movedBy === 'advance' ? NEXT_PREFIX : BACK_PREFIX;
    return (
        `${note}\n\n` +
        `You sent ${token}, and the app has just moved to this stage. Your reply to what the meditator just said ` +
        `is still owed, and it is the one they will hear: give it now, following this stage's guidance. ` +
        `It needs no ${NEXT_PREFIX} or ${BACK_PREFIX}, since the move is already made.`
    );
}

/** The classic mode. No openers/openerPrompt on purpose: PromptBuilder's pools
 *  (keyed off focuses/qualities/directiveness) are richer than a flat list, so
 *  this spec behaves as if no mode were passed. */
export const EXPLORATION_MODE: ModeSpec = {
    id: 'exploration',
    label: 'Exploration',
    basePrompt: BASE_SYSTEM_PROMPT,
};

/** Registered for labels and registry completeness; the noting circle has its
 *  own orchestration (noting.ts + the noting-session view) and never runs
 *  through PromptBuilder. */
export const NOTING_MODE: ModeSpec = {
    id: 'noting',
    label: 'Noting',
    historyLabel: 'Noting circle',
    basePrompt: NOTING_SYSTEM_PROMPT,
    composes: { focuses: false, qualities: false, directiveness: false, verbosity: false, custom: false },
    openers: NOTING_STATIC_OPENERS,
    sparseSpeech: true,
};

// Built at load, so felt-sense.ts and outcome-chain.ts must never value-import
// this module back: the cycle would leave their modes uninitialized (TDZ) here.
const MODES: ReadonlyMap<string, ModeSpec> = new Map(
    [EXPLORATION_MODE, NOTING_MODE, FELT_SENSE_MODE, OUTCOME_CHAIN_MODE].map((m) => [m.id, m])
);

export function getMode(id: string | undefined): ModeSpec | undefined {
    return id !== undefined ? MODES.get(id) : undefined;
}

export function listModes(): ModeSpec[] {
    return [...MODES.values()];
}

/**
 * Whether `mode` (an id or a spec) runs on `model` from `provider`: true for a
 * mode with no passingModels. An id is read past any provider prefix and date
 * stamp (`anthropic/claude-opus-5.5`, `claude-opus-5-5-20261101`), and a
 * subscription alias (`opus`) as the newest of its line. A model that gets
 * the trouble check on ordinary turns (wantsTroubleCheck) never passes,
 * whatever the list says.
 */
export function modeRunsOn(mode: string | ModeSpec | undefined, provider: string, model: string): boolean {
    const spec = typeof mode === 'string' || mode === undefined ? getMode(mode) : mode;
    const passing = spec?.passingModels;
    if (!passing) return true;
    if (wantsTroubleCheck(provider, model)) return false;
    const bare = model.slice(model.lastIndexOf('/') + 1).toLowerCase();
    const alias = provider === 'claude_proxy' && /^[a-z]+$/.test(bare) ? `claude-${bare}` : null;
    const at = alias === null ? modelLine(bare) : null;
    return passing.some((entry) => {
        const floor = modelLine(entry);
        if (!floor) return entry.toLowerCase() === bare;
        if (alias !== null) return floor.line === alias;
        return at !== null && at.line === floor.line && compareVersions(at.version, floor.version) >= 0;
    });
}
