import { describe, expect, it } from 'vitest';
import {
    OUTCOME_CHAIN_MODE,
    OUTCOME_CHAIN_OPENERS,
    OUTCOME_CHAIN_PHASES,
    OUTCOME_CHAIN_SYSTEM_PROMPT,
} from '../src/facilitation/outcome-chain.js';
import { FELT_SENSE_MODE } from '../src/facilitation/felt-sense.js';
import { getMode, StagedModeController } from '../src/facilitation/modes.js';
import { localizePool } from '../src/facilitation/language.js';
import {
    BASE_SYSTEM_PROMPT,
    HOLD_SIGNAL_FRAGMENT,
    PromptBuilder,
    STEPPING_OUT_FRAGMENT,
    VOICE_STYLE_FRAGMENT,
} from '../src/facilitation/prompts.js';

describe("what's underneath mode", () => {
    it('is registered under its id', () => {
        expect(getMode('outcome_chain')).toBe(OUTCOME_CHAIN_MODE);
    });

    it('every phase is fully specified', () => {
        const ids = new Set<string>();
        for (const phase of OUTCOME_CHAIN_PHASES) {
            expect(ids.has(phase.id)).toBe(false);
            ids.add(phase.id);
            expect(phase.label.length).toBeGreaterThan(0);
            expect(phase.summary.length).toBeGreaterThan(0);
            expect(phase.prompt).toContain('Current stage');
        }
        expect(OUTCOME_CHAIN_PHASES.length).toBe(5);
    });

    it('middle phases carry movement criteria; the ends are clamped by design', () => {
        for (const phase of OUTCOME_CHAIN_PHASES.slice(0, -1)) {
            expect(phase.prompt).toContain('[NEXT]');
        }
        for (const phase of OUTCOME_CHAIN_PHASES.slice(1)) {
            expect(phase.prompt).toContain('[BACK]');
        }
        expect(OUTCOME_CHAIN_PHASES[0]!.prompt).not.toContain('[BACK]');
        const closing = OUTCOME_CHAIN_PHASES[OUTCOME_CHAIN_PHASES.length - 1]!;
        expect(closing.prompt).toContain('no [NEXT]');
    });

    it('inherits the shared voice and the standard [HOLD] contract', () => {
        expect(OUTCOME_CHAIN_SYSTEM_PROMPT).toContain(VOICE_STYLE_FRAGMENT);
        expect(OUTCOME_CHAIN_SYSTEM_PROMPT).toContain(HOLD_SIGNAL_FRAGMENT);
    });

    it('composes its system prompt exactly as felt sense does', () => {
        const config = {
            focuses: ['body_sensations'],
            qualities: ['playful'],
            directiveness: 4,
            verbosity: 'low',
            waitSignal: true,
            customInstructions: 'SECRET-CUSTOM',
        } as const;
        const build = (mode: typeof FELT_SENSE_MODE): string =>
            new PromptBuilder({ mode, config: { ...config, focuses: [...config.focuses], qualities: [...config.qualities] } })
                .buildSystemPrompt(new StagedModeController(mode).promptSection());
        const ours = build(OUTCOME_CHAIN_MODE);
        const felt = build(FELT_SENSE_MODE);

        expect(ours.startsWith(OUTCOME_CHAIN_SYSTEM_PROMPT)).toBe(true);
        const frame = new StagedModeController(OUTCOME_CHAIN_MODE).promptSection();
        expect(ours.indexOf(frame)).toBe(OUTCOME_CHAIN_SYSTEM_PROMPT.length + 1);
        expect(ours).toContain(STEPPING_OUT_FRAGMENT);
        expect(ours.indexOf(frame)).toBeLessThan(ours.indexOf(STEPPING_OUT_FRAGMENT));
        expect(ours).not.toContain(BASE_SYSTEM_PROMPT.slice(0, 60));
        expect(ours).not.toContain('SECRET-CUSTOM');

        // Everything after the mode's own base prompt and arc is the same text.
        const feltFrame = new StagedModeController(FELT_SENSE_MODE).promptSection();
        const tail = (prompt: string, base: string, arc: string): string => prompt.slice(base.length + 1 + arc.length);
        expect(tail(ours, OUTCOME_CHAIN_SYSTEM_PROMPT, frame)).toBe(tail(felt, FELT_SENSE_MODE.basePrompt, feltFrame));
    });

    it('opens from its own pools, in both languages', () => {
        const builder = new PromptBuilder({ mode: OUTCOME_CHAIN_MODE, random: () => 0 });
        expect(OUTCOME_CHAIN_OPENERS).toContain(builder.getSessionOpener());
        expect(builder.buildOpenerPrompt('snapping at my partner')).toContain(OUTCOME_CHAIN_MODE.openerPrompt as string);

        const zh = localizePool(OUTCOME_CHAIN_OPENERS, 'zh-CN');
        expect(zh).toHaveLength(OUTCOME_CHAIN_OPENERS.length);
        expect(zh).not.toEqual(OUTCOME_CHAIN_OPENERS);
        for (const line of zh) {
            expect(line).not.toMatch(/静坐|打坐/);
        }
    });
});
