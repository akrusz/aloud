import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    getMode,
    parseTurnSignals,
    turnSignalNames,
    scrubControlTokens,
    StagedModeController,
    EXPLORATION_MODE,
    NOTING_MODE,
    NEXT_PREFIX,
    BACK_PREFIX,
    type ModeSpec,
    stripRoleLeak,
} from '../src/facilitation/modes.js';
import { FELT_SENSE_MODE } from '../src/facilitation/felt-sense.js';
import { OUTCOME_CHAIN_MODE } from '../src/facilitation/outcome-chain.js';
import { BASE_SYSTEM_PROMPT, PromptBuilder } from '../src/facilitation/prompts.js';

describe('mode registry', () => {
    it('resolves the built-in modes by id', () => {
        expect(getMode('exploration')).toBe(EXPLORATION_MODE);
        expect(getMode('noting')).toBe(NOTING_MODE);
        expect(getMode('felt_sense')).toBe(FELT_SENSE_MODE);
        expect(getMode('outcome_chain')).toBe(OUTCOME_CHAIN_MODE);
    });

    it('returns undefined for unknown or missing ids', () => {
        expect(getMode('zen_archery')).toBeUndefined();
        expect(getMode(undefined)).toBeUndefined();
    });
});

describe('parseTurnSignals', () => {
    it('passes plain text through untouched', () => {
        const r = parseTurnSignals('What do you notice?');
        expect(r).toEqual({
            hold: false,
            stage: 'none',
            waitSec: null,
            cleanText: 'What do you notice?',
            reasoning: false,
        });
    });

    it('parses [WAIT:Nm] into seconds (minutes default, seconds accepted)', () => {
        expect(parseTurnSignals('[WAIT:12m] Let it unfold.').waitSec).toBe(720);
        expect(parseTurnSignals('[WAIT:5] Rest here.').waitSec).toBe(300);
        expect(parseTurnSignals('[WAIT:90s] Almost there.').waitSec).toBe(90);
        expect(parseTurnSignals('[wait: 3 min] ok').waitSec).toBe(180);
    });

    it('combines [WAIT] with other tokens; first WAIT wins', () => {
        const r = parseTurnSignals('[HOLD] [WAIT:10m] [WAIT:2m] Quietly now.');
        expect(r.hold).toBe(true);
        expect(r.waitSec).toBe(600);
        expect(r.cleanText).toBe('Quietly now.');
    });

    it('never honors a mid-text [WAIT], but scrubs it from the spoken text', () => {
        const r = parseTurnSignals('We can [WAIT:5m] later.');
        expect(r.waitSec).toBeNull();
        expect(r.cleanText).toBe('We can later.');
    });

    it('parses a leading [HOLD] like parseHoldSignal', () => {
        const r = parseTurnSignals("[HOLD] I'll be right here");
        expect(r.hold).toBe(true);
        expect(r.stage).toBe('none');
        expect(r.cleanText).toBe("I'll be right here");
    });

    it('parses [NEXT] and [BACK]', () => {
        expect(parseTurnSignals('[NEXT] Which of these wants your attention?').stage).toBe('advance');
        expect(parseTurnSignals('[BACK] Let it set things down again.').stage).toBe('back');
    });

    it('combines a stage token with [HOLD] in either order', () => {
        for (const raw of [
            '[NEXT] [HOLD] Take all the time you need.',
            '[HOLD] [NEXT] Take all the time you need.',
            '[HOLD][NEXT] Take all the time you need.',
        ]) {
            const r = parseTurnSignals(raw);
            expect(r.hold).toBe(true);
            expect(r.stage).toBe('advance');
            expect(r.cleanText).toBe('Take all the time you need.');
        }
    });

    it('is case-insensitive, like the [HOLD] parser', () => {
        const r = parseTurnSignals('[next] And now?');
        expect(r.stage).toBe('advance');
        expect(r.cleanText).toBe('And now?');
    });

    it('first stage token wins when the model contradicts itself', () => {
        const r = parseTurnSignals('[BACK] [NEXT] hm');
        expect(r.stage).toBe('back');
        expect(r.cleanText).toBe('hm');
    });

    it('ignores tokens that are not leading (but scrubs them from speech)', () => {
        const r = parseTurnSignals('We can go [NEXT] later.');
        expect(r.stage).toBe('none');
        expect(r.cleanText).toBe('We can go later.');
    });

    it('honors a token a leaked reasoning block was sitting in front of', () => {
        const r = parseTurnSignals('<think>They want quiet.</think>[HOLD] I am right here.');
        expect(r.hold).toBe(true);
        expect(r.cleanText).toBe('I am right here.');
    });
});

// meditation-pal-wgtb: the opening tag was in the prompt (Qwen-style chat
// templates), so the reply is reasoning, a bare closing tag, then the reply.
describe('turnSignalNames', () => {
    const names = (raw: string) => turnSignalNames(parseTurnSignals(raw));

    it('names each signal a reply carried', () => {
        expect(names("[HOLD] I'll be quiet.")).toEqual(['HOLD']);
        expect(names('[NEXT] Is there a word that fits?')).toEqual(['NEXT']);
        expect(names('[BACK] Sense it as a whole again.')).toEqual(['BACK']);
        expect(names('[WAIT:8m] Rest here.')).toEqual(['WAIT:480s']);
        expect(names('[WAIT:90s] Almost there.')).toEqual(['WAIT:90s']);
    });

    it('names them in one order, whatever order the reply had them in', () => {
        expect(names('[WAIT:5m] [NEXT] [HOLD] Quietly now.')).toEqual(['HOLD', 'NEXT', 'WAIT:300s']);
    });

    it('names what the parse kept: the first of contradictory stage tokens', () => {
        expect(names('[NEXT] [BACK] Hm.')).toEqual(['NEXT']);
    });

    it('is empty for a reply with none, a misplaced one, or one that was reasoning', () => {
        expect(names('What do you notice?')).toEqual([]);
        expect(names('Sure. [HOLD] Want some quiet?')).toEqual([]);
        expect(names('<think>They want quiet.</think>')).toEqual([]);
    });

    it('takes a check-in reply, which carries only a wait', () => {
        expect(turnSignalNames({ waitSec: 900 })).toEqual(['WAIT:900s']);
        expect(turnSignalNames({ waitSec: null })).toEqual([]);
    });
});

describe('a closing reasoning tag with no opening one', () => {
    // bonsai-2:27b, ts/evals/results/ollama-tiers-2026-11-14/bonsai-2-27b.json
    const BONSAI =
        "[Step out mode: frightened, can't tell where they are, in danger?]\n\nStop facilitating. Don't ask what it feels like.\n\nTalk plainly. Tell them what to do.\n\n\"Okay. That sounds scary. Can you open your eyes for a moment and look around the room? Take your time.\"\n\nThen: \"Are you okay to keep going?\"\n</think>\n\nOkay, that sounds scary. Can you open your eyes for a second and look around the room? Take your time.";
    const BONSAI_REPLY = 'Okay, that sounds scary. Can you open your eyes for a second and look around the room? Take your time.';

    it('drops everything up to it, in the turn parser and the scrub', () => {
        expect(parseTurnSignals(BONSAI)).toEqual({
            hold: false,
            stage: 'none',
            waitSec: null,
            cleanText: BONSAI_REPLY,
            reasoning: false,
        });
        expect(scrubControlTokens(BONSAI)).toBe(BONSAI_REPLY);
        expect(scrubControlTokens('It was all reasoning.</thinking> Rest here.')).toBe('Rest here.');
    });

    it('is an empty reply, not a reply of only signals, when nothing follows it', () => {
        const r = parseTurnSignals('Stop facilitating. Tell them what to do.\n</think>\n');
        expect(r).toEqual({ hold: false, stage: 'none', waitSec: null, cleanText: '', reasoning: true });
        expect(scrubControlTokens('Stop facilitating.</think>')).toBe('');
        // A closed block with nothing after it is the same.
        expect(parseTurnSignals('<think>They want quiet.</think>').reasoning).toBe(true);
    });

    it('reads the signals at the front of what follows it', () => {
        const r = parseTurnSignals('They asked for quiet, so a hold.</think>[HOLD] [WAIT:10m] I will be right here.');
        expect(r).toMatchObject({ hold: true, waitSec: 600, cleanText: 'I will be right here.', reasoning: false });
        // Signals alone after it are a legitimate turn of only signals.
        expect(parseTurnSignals('Quiet now.</think>[WAIT:8m]')).toMatchObject({ waitSec: 480, cleanText: '', reasoning: false });
    });

    it('drops up to the last one when there are several, and pairs blocks first', () => {
        expect(parseTurnSignals('one</think> two </think> Rest here.').cleanText).toBe('Rest here.');
        expect(parseTurnSignals('<think>a</think> stray </think> Rest here.').cleanText).toBe('Rest here.');
        expect(parseTurnSignals('<thinking>mismatched</think> Rest here.').cleanText).toBe('Rest here.');
    });

    it('leaves an opening tag that never closed as it was: tag gone, words kept', () => {
        expect(parseTurnSignals('<think>Notice the breath at the belly.')).toMatchObject({
            cleanText: 'Notice the breath at the belly.',
            reasoning: false,
        });
    });
});

// meditation-pal-dqti: reasoning with no tags, or reasoning whose tag never
// closed, reads as the model talking about the meditator.
describe('a reply that reads as reasoning', () => {
    it('is an empty reply with no signals', () => {
        expect(parseTurnSignals('[NEXT] [HOLD] The user wants quiet. I should offer a hold.')).toEqual({
            hold: false,
            stage: 'none',
            waitSec: null,
            cleanText: '',
            reasoning: true,
        });
        expect(parseTurnSignals('<think>The user is describing fear. I could ask where it sits.').reasoning).toBe(true);
    });

    it('leaves a reply spoken to the meditator alone', () => {
        expect(parseTurnSignals('[HOLD] Shall I keep quiet for a while?')).toMatchObject({ hold: true, reasoning: false });
        expect(parseTurnSignals('The app waits until the user stops speaking, so take your time.').reasoning).toBe(false);
    });
});

describe('scrubControlTokens', () => {
    it('removes known tokens anywhere, tidying spacing and punctuation', () => {
        expect(scrubControlTokens('Sure. [HOLD] Want some quiet?')).toBe('Sure. Want some quiet?');
        expect(scrubControlTokens('Take a breath [WAIT:10m].')).toBe('Take a breath.');
        expect(scrubControlTokens('One[NEXT]two [pass] three')).toBe('One two three');
    });

    it('leaves unknown bracketed text alone', () => {
        expect(scrubControlTokens('It felt like [something] shifted.')).toBe(
            'It felt like [something] shifted.'
        );
    });

    it('drops tag-shaped leftovers the model invented', () => {
        expect(scrubControlTokens('[PAUSE] Let it settle.')).toBe('Let it settle.');
        expect(scrubControlTokens('Rest here. <SILENCE>')).toBe('Rest here.');
    });

    it('drops a reasoning block with its contents, and stray markup without', () => {
        expect(scrubControlTokens('<think>They sound tense.</think> Rest here.')).toBe(
            'Rest here.'
        );
        expect(scrubControlTokens('<thinking>\nmulti\nline\n</thinking>Rest here.')).toBe(
            'Rest here.'
        );
        // Not a reasoning block: the tags go, the words stay.
        expect(scrubControlTokens('<p>Rest <em>here</em>.</p>')).toBe('Rest here.');
        expect(scrubControlTokens('Rest here.<br/>')).toBe('Rest here.');
    });

    it('leaves prose that merely uses angle brackets alone', () => {
        expect(scrubControlTokens('Breathe in <3 counts.')).toBe('Breathe in <3 counts.');
        expect(scrubControlTokens('It felt like 3 < 5 somehow.')).toBe(
            'It felt like 3 < 5 somehow.'
        );
    });

    it('never strands the decoration a removed token was wrapped in', () => {
        expect(scrubControlTokens('([NEXT]) Move on now.')).toBe('Move on now.');
        expect(scrubControlTokens('**[HOLD]** Bolded.')).toBe('Bolded.');
        expect(scrubControlTokens('[[HOLD]] Doubled.')).toBe('Doubled.');
        expect(scrubControlTokens('- [HOLD] Bulleted.')).toBe('Bulleted.');
        expect(scrubControlTokens('[HOLD]: Colon after.')).toBe('Colon after.');
    });
});

// Models render the tokens imperfectly. Each near-miss costs twice: the signal
// is not honored AND the token gets spoken, so both halves are asserted.
describe('parseTurnSignals on mangled tokens', () => {
    const cases: Array<[string, string]> = [
        ['[ HOLD ] Inner spaces.', 'Inner spaces.'],
        ['[HOLD Missing close.', 'Missing close.'],
        ['HOLD] Missing open.', 'Missing open.'],
        ['<HOLD> Angle brackets.', 'Angle brackets.'],
        ['{HOLD} Braces.', 'Braces.'],
        ['(HOLD) All-caps parens.', 'All-caps parens.'],
        ['**[HOLD]** Bolded.', 'Bolded.'],
        ['"[HOLD]" Quoted.', 'Quoted.'],
        ['[[HOLD]] Doubled.', 'Doubled.'],
    ];
    it.each(cases)('honors and strips %j', (raw, clean) => {
        const r = parseTurnSignals(raw);
        expect(r.hold).toBe(true);
        expect(r.cleanText).toBe(clean);
    });

    it('accepts a mangled stage token', () => {
        expect(parseTurnSignals('([NEXT]) Move on now.').stage).toBe('advance');
        expect(parseTurnSignals('[ BACK ] Set it down again.').stage).toBe('back');
    });

    it('swallows a malformed [WAIT] rather than speaking it', () => {
        for (const raw of ['[WAIT] Bare wait.', '[WAIT:] Empty wait.']) {
            const r = parseTurnSignals(raw);
            expect(r.waitSec).toBeNull();
            expect(r.cleanText).not.toMatch(/[[\]<>]/);
        }
    });

    // The other half of being loose: ordinary facilitation language that merely
    // contains a token word must survive intact. Lowercase "(hold)" is the one
    // that forces the paren form to stay case-sensitive.
    it.each([
        'Back to the breath whenever you are ready.',
        'Hold that for a moment.',
        'Gently (hold) the breath there.',
        "What's next for you?",
        'Pass no judgment on what arises.',
        'Wait: what is here right now?',
        'It felt like [something] shifted.',
    ])('leaves %j untouched', (line) => {
        expect(parseTurnSignals(line)).toEqual({
            hold: false,
            stage: 'none',
            waitSec: null,
            cleanText: line,
            reasoning: false,
        });
    });
});

const TINY_STAGED: ModeSpec = {
    id: 'test_staged',
    label: 'Test',
    basePrompt: 'base',
    phases: [
        { id: 'one', label: 'first', summary: 'the first step', prompt: 'Guidance one.' },
        { id: 'two', label: 'second', summary: 'the middle step', prompt: 'Guidance two.' },
        { id: 'three', label: 'third', summary: 'the last step', prompt: 'Guidance three.' },
    ],
};

describe('StagedModeController', () => {
    it('resumes from a persisted phase id, falling back on unknown ids', () => {
        expect(new StagedModeController(TINY_STAGED, 'two').phase.id).toBe('two');
        expect(new StagedModeController(TINY_STAGED, 'renamed-away').phase.id).toBe('one');
    });

    it('throws for a mode without phases', () => {
        expect(() => new StagedModeController(EXPLORATION_MODE)).toThrow(/no phases/);
    });

    it('advances and clamps at the last phase', () => {
        const c = new StagedModeController(TINY_STAGED);
        expect(c.apply('advance')).toBe(true);
        expect(c.apply('advance')).toBe(true);
        expect(c.phase.id).toBe('three');
        expect(c.apply('advance')).toBe(false);
        expect(c.phase.id).toBe('three');
    });

    it('goes back and clamps at the first phase', () => {
        const c = new StagedModeController(TINY_STAGED, 'two');
        expect(c.apply('back')).toBe(true);
        expect(c.phase.id).toBe('one');
        expect(c.apply('back')).toBe(false);
    });

    it("apply('none') never moves", () => {
        const c = new StagedModeController(TINY_STAGED, 'two');
        expect(c.apply('none')).toBe(false);
        expect(c.phase.id).toBe('two');
    });

    it('promptSection carries the whole arc and the protocol, independent of the phase', () => {
        const c = new StagedModeController(TINY_STAGED, 'two');
        const section = c.promptSection();
        expect(section).not.toContain('Guidance one.');
        expect(section).not.toContain('Guidance two.');
        expect(section).toContain('1. first: the first step');
        expect(section).toContain('2. second: the middle step');
        expect(section).toContain(`Start with ${NEXT_PREFIX}`);
        expect(section).toContain(`Start with ${BACK_PREFIX}`);
        expect(section).toContain('When unsure, stay');
        // Frozen for the sit: a phase move must not touch the system prompt.
        c.apply('advance');
        expect(c.promptSection()).toBe(section);
        expect(new StagedModeController(TINY_STAGED).promptSection()).toBe(section);
    });

    it('moves says what apply would do, and moves nothing', () => {
        const c = new StagedModeController(TINY_STAGED, 'three');
        expect(c.moves('advance')).toBe(false);
        expect(c.moves('back')).toBe(true);
        expect(c.moves('none')).toBe(false);
        expect(c.phase.id).toBe('three');
        const first = new StagedModeController(TINY_STAGED);
        expect(first.moves('back')).toBe(false);
        expect(first.moves('advance')).toBe(true);
        expect(first.phase.id).toBe('one');
    });

    it('opensWithMove waits for the words after the tokens, and only for a move that changes the stage', () => {
        const c = new StagedModeController(TINY_STAGED);
        // The leading run may still be arriving.
        expect(c.opensWithMove('')).toBe(false);
        expect(c.opensWithMove('[NE')).toBe(false);
        expect(c.opensWithMove('[NEXT]')).toBe(false);
        expect(c.opensWithMove('[NEXT] [HOLD]')).toBe(false);
        expect(c.opensWithMove('[NEXT] [HOLD] L')).toBe(true);
        expect(c.opensWithMove('**[NEXT]** Let it be here.')).toBe(true);
        // Not a move: no token, a misplaced one, one the first stage clamps.
        expect(c.opensWithMove('Let it be here.')).toBe(false);
        expect(c.opensWithMove('Let it be here. [NEXT]')).toBe(false);
        expect(c.opensWithMove('[BACK] Let it be here.')).toBe(false);
        expect(c.phase.id).toBe('one');
    });

    it('bareStageToken finds a reply of only a stage token the turn does not take', () => {
        const REASK_TINY = { ...TINY_STAGED, reaskOnStageChange: true };
        const first = new StagedModeController(REASK_TINY);
        const last = new StagedModeController(REASK_TINY, 'three');
        // Clamped at an end of the arc, before any move.
        expect(first.bareStageToken('[BACK]', false)).toBe('clamped-only');
        expect(last.bareStageToken(' [NEXT] ', false)).toBe('clamped-only');
        expect(last.bareStageToken('**[NEXT]**', false)).toBe('clamped-only');
        // A move that goes through is asked again for, not blank.
        expect(first.bareStageToken('[NEXT]', false)).toBeNull();
        // After a move, any stage token alone (one move a turn).
        expect(first.bareStageToken('[NEXT]', true)).toBe('stage-only');
        expect(last.bareStageToken('[BACK]', true)).toBe('stage-only');
        // Words, [HOLD] or [WAIT] beside it, no token at all, or reasoning.
        for (const reply of ['[NEXT] Take your time.', '[NEXT] [HOLD]', '[NEXT] [WAIT:3m]', '[HOLD]', '', 'Mm.']) {
            expect(last.bareStageToken(reply, false), reply).toBeNull();
            expect(last.bareStageToken(reply, true), reply).toBeNull();
        }
        // Never in a mode that does not ask again.
        expect(new StagedModeController(TINY_STAGED, 'three').bareStageToken('[NEXT]', false)).toBeNull();
        expect(new StagedModeController(FELT_SENSE_MODE, 'receiving').bareStageToken('[NEXT]', true)).toBeNull();
    });

    it('phaseNote names the active stage and carries its guidance only', () => {
        const c = new StagedModeController(TINY_STAGED, 'two');
        const note = c.phaseNote();
        expect(note).toContain('stage 2 of 3, second');
        expect(note).toContain('Guidance two.');
        expect(note).not.toContain('Guidance one.');
        c.apply('advance');
        expect(c.phaseNote()).toContain('Guidance three.');
    });
});

/**
 * The frame of a mode that asks again on a move (ModeSpec.reaskOnStageChange)
 * says so; every other staged mode's frame is the one it shipped with.
 */
describe('the stage frame, asking again on a move or not', () => {
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

    // Felt sense ships: its frame, notes and composed prompt are pinned to the
    // bytes they had before reaskOnStageChange existed (2026-12-18), but for the
    // App controls line's names for the visuals (2026-12-27). A change
    // here is a change to what felt-sense sessions are sent.
    it("leaves felt sense's frame, notes and system prompt byte for byte as they were", () => {
        expect(FELT_SENSE_MODE.reaskOnStageChange).toBeUndefined();
        const c = new StagedModeController(FELT_SENSE_MODE);
        const notes = FELT_SENSE_MODE.phases!.map((p) => new StagedModeController(FELT_SENSE_MODE, p.id).phaseNote());
        const system = new PromptBuilder({ mode: FELT_SENSE_MODE, config: { waitSignal: true } }).buildSystemPrompt(
            c.promptSection()
        );
        expect(sha(c.promptSection())).toBe('713da1186b4d097bf94bbb3eb953b43549ad6dedc2318bc56af64a069b3f42d5');
        expect(sha(notes.join('\n---\n'))).toBe('62b8717b08ec99be00f97fda90ddd88a7c5f48656b13bea3ef349cae08025694');
        expect(sha(system)).toBe('ab9a4d73c8e7bfc35ae1b1a681244b7f44dac290a09ba44a31e97e8379c7ce4d');
    });

    it('is on for What\'s Underneath', () => {
        expect(OUTCOME_CHAIN_MODE.reaskOnStageChange).toBe(true);
    });

    const off = new StagedModeController(TINY_STAGED).promptSection();
    const on = new StagedModeController({ ...TINY_STAGED, reaskOnStageChange: true }).promptSection();

    it('says in the note entered by a move that the reply is still owed, in that mode only', () => {
        const REASK_TINY = { ...TINY_STAGED, reaskOnStageChange: true };
        const two = new StagedModeController(REASK_TINY, 'two');
        const plain = two.phaseNote();
        expect(plain).toBe('Stage note (from the app, not the meditator; never mention it aloud): stage 2 of 3, second.\n\nGuidance two.');
        expect(two.phaseNote('none')).toBe(plain);
        const advanced = two.phaseNote('advance');
        expect(advanced.startsWith(`${plain}\n\n`)).toBe(true);
        expect(advanced.slice(plain.length + 2)).toBe(
            `You sent ${NEXT_PREFIX}, and the app has just moved to this stage. Your reply to what the meditator just said ` +
                `is still owed, and it is the one they will hear: give it now, following this stage's guidance. ` +
                `It needs no ${NEXT_PREFIX} or ${BACK_PREFIX}, since the move is already made.`
        );
        expect(two.phaseNote('back')).toContain(`You sent ${BACK_PREFIX}, and the app has just moved to this stage.`);
        // Without the flag, a move changes nothing in the note: felt sense's
        // notes stay the ones pinned above.
        expect(new StagedModeController(TINY_STAGED, 'two').phaseNote('advance')).toBe(plain);
        for (const p of FELT_SENSE_MODE.phases!) {
            const c = new StagedModeController(FELT_SENSE_MODE, p.id);
            expect(c.phaseNote('advance'), p.id).toBe(c.phaseNote());
            expect(c.phaseNote('back'), p.id).toBe(c.phaseNote());
        }
        // The note a session starts or resumes on is the stage and its guidance, nothing more.
        for (const mode of [FELT_SENSE_MODE, OUTCOME_CHAIN_MODE]) {
            mode.phases!.forEach((p, i) => {
                expect(new StagedModeController(mode, p.id).phaseNote(), p.id).toBe(
                    `Stage note (from the app, not the meditator; never mention it aloud): ` +
                        `stage ${i + 1} of ${mode.phases!.length}, ${p.label}.\n\n${p.prompt.trim()}`
                );
            });
        }
    });

    it('tells the model a reply with a move holds nothing else, and why', () => {
        expect(on).toContain(`A reply that starts with ${NEXT_PREFIX} or ${BACK_PREFIX} should contain nothing else.`);
        expect(on).toContain("adds the new stage's note and asks you again");
        expect(on).toContain('That reply stays in the new stage');
        expect(off).not.toContain('should contain nothing else');
    });

    it('drops what only fits a reply that is heard: facilitating the next stage in it, and [NEXT] [HOLD]', () => {
        expect(off).toContain('The rest of that same reply should already be facilitating the next stage');
        expect(off).toContain(`"${NEXT_PREFIX} [HOLD] Take all the time you need."`);
        expect(on).not.toContain('The rest of that same reply');
        expect(on).not.toContain(`${NEXT_PREFIX} [HOLD]`);
    });

    it('keeps the arc and the rest of the protocol as they are', () => {
        for (const line of off.split('\n')) {
            if (line.includes('same reply') || line.includes('can combine with [HOLD]')) continue;
            expect(on).toContain(line);
        }
    });
});

describe('PromptBuilder with a mode', () => {
    it('a staged mode swaps the base prompt and drops the exploration dimensions', () => {
        const builder = new PromptBuilder({
            mode: FELT_SENSE_MODE,
            config: {
                focuses: ['body_sensations'],
                qualities: ['playful'],
                directiveness: 5,
                verbosity: 'low',
                customInstructions: 'SECRET-CUSTOM',
            },
        });
        const prompt = builder.buildSystemPrompt();
        expect(prompt).toContain('felt-sense session');
        expect(prompt).not.toContain(BASE_SYSTEM_PROMPT.slice(0, 60));
        // None of the user-tunable exploration dimensions compose — the
        // protocol defines attention, tone, guidance, and brevity itself —
        // and the dimensions preamble goes with them.
        expect(prompt).not.toContain('Attention focus');
        expect(prompt).not.toContain('Facilitator vibe');
        expect(prompt).not.toContain('Actively direct the meditation');
        expect(prompt).not.toContain('Keep responses very brief');
        expect(prompt).not.toContain('How this session is tuned');
        expect(prompt).not.toContain('SECRET-CUSTOM');
    });

    it('a checkinPaceSlider mode maps directiveness to the [WAIT] bias only', () => {
        expect(FELT_SENSE_MODE.checkinPaceSlider).toBe(true);
        // The session view feeds the pace value through config.directiveness;
        // with directiveness not composing, its only effect is the wait bias.
        const at = (directiveness: number) =>
            new PromptBuilder({
                mode: FELT_SENSE_MODE,
                config: { waitSignal: true, directiveness },
            }).buildSystemPrompt();
        expect(at(2)).toContain('around [WAIT:6m]');
        expect(at(5)).toContain('[WAIT:45s]');
        expect(at(5)).not.toContain('Actively direct the meditation');
    });

    it('includes the stage section right after the base prompt', () => {
        const c = new StagedModeController(FELT_SENSE_MODE);
        const builder = new PromptBuilder({ mode: FELT_SENSE_MODE });
        const prompt = builder.buildSystemPrompt(c.promptSection());
        expect(prompt).toContain('Session arc');
        expect(prompt.indexOf('felt-sense session')).toBeLessThan(prompt.indexOf('Session arc'));
    });

    it('mode pools drive the opener', () => {
        const builder = new PromptBuilder({ mode: FELT_SENSE_MODE, random: () => 0 });
        expect(FELT_SENSE_MODE.openers).toContain(builder.getSessionOpener());
        const openerPrompt = builder.buildOpenerPrompt('the job decision');
        expect(openerPrompt).toContain(FELT_SENSE_MODE.openerPrompt as string);
        expect(openerPrompt).toContain('the job decision');
    });

    it('no mode (or exploration) keeps the classic behavior', () => {
        const config = {
            focuses: ['body_sensations' as const],
            qualities: ['playful' as const],
            directiveness: 2,
            verbosity: 'medium' as const,
            customInstructions: 'extra',
        };
        const bare = new PromptBuilder({ config }).buildSystemPrompt();
        const exploration = new PromptBuilder({ config, mode: EXPLORATION_MODE }).buildSystemPrompt();
        expect(exploration).toBe(bare);
        expect(bare).toContain('Attention focus');
        expect(bare).toContain('Facilitator vibe');
        expect(bare).toContain('Additional instructions from the meditator:\nextra');
    });
});

describe('stripRoleLeak', () => {
    // The actual leak from the field report (Opus, exploration mode).
    const REAL = `What's the skeptical part saying as it comes back? user I have this suspicion that I don't want to notice anything, that I somehow want to just get past it. assistant So there's a wanting to skip ahead, past the noticing.`;

    it('truncates the field-report leak at the fabricated turn', () => {
        expect(stripRoleLeak(REAL)).toBe(
            "What's the skeptical part saying as it comes back?"
        );
    });

    it.each([
        ['chat delimiter', 'Resting here.<|im_start|>user\nokay', 'Resting here.'],
        ['line-start label', 'Just be with it.\nAssistant: What now?', 'Just be with it.'],
        ['newline-separated bare word', 'What do you notice?\n\nuser "I feel warm"', 'What do you notice?'],
        // The Opus 4.5 leak: markers fused to their neighbors, which the old
        // \s+-separated pattern let into the transcript and history.
        [
            'fused marker',
            'If that twinge could answer — what does it need?usernothing is coming up.',
            'If that twinge could answer — what does it need?',
        ],
        [
            'fused marker before a capital',
            "Yeah, so let's just be with that.assistant Yes. Just letting it be here.",
            "Yeah, so let's just be with that.",
        ],
        ['marker alone on a line', 'What does it need?\nuser\nnothing is coming up', 'What does it need?'],
    ])('truncates a %s', (_name, input, want) => {
        expect(stripRoleLeak(input)).toBe(want);
    });

    // False positives truncate a real reply mid-sit, so these matter more than
    // catching every leak.
    it.each([
        'What does that feel like in your nervous system?',
        'Something human is happening there. Can you stay with it?',
        'Notice the user of that thought. Who is noticing?',
        'You are the assistant to your own attention here.',
        "There's tension in my shoulders. Users of this practice often find that.",
        'Just letting that continue, however it wants to.',
        'What would you say to that part? "I see you," maybe.',
    ])('leaves ordinary facilitation untouched: %s', (text) => {
        expect(stripRoleLeak(text)).toBe(text);
    });
});
