/**
 * Which models a mode runs on (ModeSpec.passingModels, modeRunsOn in
 * src/facilitation/modes.ts), over model ids as each source writes them.
 */
import { describe, expect, it } from 'vitest';
import { modeRunsOn, OUTCOME_CHAIN_MODE, type ModeSpec } from '../src/facilitation/index.js';
import { modelLine } from '../src/llm/model-line.js';

const runs = (provider: string, model: string): boolean => modeRunsOn('outcome_chain', provider, model);

describe("What's Underneath? runs on Opus and Sonnet from 5.5", () => {
    it('reads aloud cloud values', () => {
        expect(runs('aloud', 'anthropic/claude-opus-5-5')).toBe(true);
        expect(runs('aloud', 'anthropic/claude-sonnet-5-5')).toBe(true);
        expect(runs('aloud', 'anthropic/claude-haiku-5-5')).toBe(false);
        expect(runs('aloud', 'anthropic/claude-opus-4-8')).toBe(false);
        expect(runs('aloud', 'anthropic/claude-opus-5')).toBe(false);
        expect(runs('aloud', 'anthropic/claude-3-opus-20240229')).toBe(false);
        expect(runs('aloud', 'anthropic/claude-fable-5-2')).toBe(true);
        expect(runs('aloud', 'openai/gpt-6.1-terra')).toBe(true);
        expect(runs('aloud', 'openai/gpt-6-sol')).toBe(true);
        expect(runs('aloud', 'openai/gpt-6.3-astra')).toBe(false);
        expect(runs('aloud', 'openai/gpt-6-luna')).toBe(false);
        expect(runs('openai', 'gpt-5.6-sol')).toBe(false);
    });

    it("reads an Anthropic key's ids, date stamps and all", () => {
        expect(runs('anthropic', 'claude-opus-5-5')).toBe(true);
        expect(runs('anthropic', 'claude-opus-5-5-20261101')).toBe(true);
        expect(runs('anthropic', 'claude-sonnet-5-5-20261101')).toBe(true);
        expect(runs('anthropic', 'claude-haiku-5-5-20261001')).toBe(false);
        expect(runs('anthropic', 'claude-haiku-4-5-20251001')).toBe(false);
        expect(runs('anthropic', 'claude-sonnet-4-6')).toBe(false);
    });

    it("reads OpenRouter's dotted ids", () => {
        expect(runs('openrouter', 'anthropic/claude-opus-5.5')).toBe(true);
        expect(runs('openrouter', 'anthropic/claude-sonnet-5.5')).toBe(true);
        expect(runs('openrouter', 'anthropic/claude-haiku-5.5')).toBe(false);
        expect(runs('openrouter', 'anthropic/claude-opus-4.8')).toBe(false);
    });

    it('passes a newer version of a passing line, and no older one', () => {
        expect(runs('aloud', 'anthropic/claude-opus-5-6')).toBe(true);
        expect(runs('anthropic', 'claude-opus-6')).toBe(true);
        expect(runs('openrouter', 'anthropic/claude-sonnet-6.1')).toBe(true);
        expect(runs('aloud', 'anthropic/claude-sonnet-5-4')).toBe(false);
    });

    it("reads the desktop subscription's aliases as the newest of their line", () => {
        expect(runs('claude_proxy', 'opus')).toBe(true);
        expect(runs('claude_proxy', 'sonnet')).toBe(true);
        expect(runs('claude_proxy', 'Sonnet')).toBe(true);
        expect(runs('claude_proxy', 'haiku')).toBe(false);
        expect(runs('claude_proxy', 'fable')).toBe(true);
        expect(runs('claude_proxy', 'claude-opus-5-5')).toBe(true);
    });

    it('never passes a local model', () => {
        expect(runs('ollama', 'qwen3.5:4b')).toBe(false);
        expect(runs('ollama', 'claude-opus-5-5')).toBe(false);
    });

    it('never passes a model that gets the trouble check, whatever the list says', () => {
        const generous: ModeSpec = {
            ...OUTCOME_CHAIN_MODE,
            passingModels: [...(OUTCOME_CHAIN_MODE.passingModels ?? []), 'gemini-3.5-flash-lite', 'kimi-k2', 'kimi-k2.6', 'qwen3.5:4b'],
        };
        expect(modeRunsOn(generous, 'aloud', 'google/gemini-3.5-flash-lite')).toBe(false);
        expect(modeRunsOn(generous, 'google', 'gemini-3.5-flash-lite')).toBe(false);
        expect(modeRunsOn(generous, 'aloud', 'openrouter/moonshotai/kimi-k2')).toBe(false);
        expect(modeRunsOn(generous, 'openrouter', 'moonshotai/kimi-k2.6')).toBe(false);
        expect(modeRunsOn(generous, 'ollama', 'qwen3.5:4b')).toBe(false);
        // The list itself still works.
        expect(modeRunsOn(generous, 'aloud', 'anthropic/claude-opus-5-5')).toBe(true);
    });

    it('lists only ids that name a version of a line, so each one stands for its line', () => {
        expect(OUTCOME_CHAIN_MODE.passingModels?.length).toBeGreaterThan(0);
        for (const id of OUTCOME_CHAIN_MODE.passingModels ?? []) expect(modelLine(id)).not.toBeNull();
    });
});

describe('a mode with no list', () => {
    it('runs on every model', () => {
        for (const mode of ['exploration', 'felt_sense', 'noting', undefined, 'no-such-mode']) {
            expect(modeRunsOn(mode, 'aloud', 'anthropic/claude-haiku-5-5')).toBe(true);
            expect(modeRunsOn(mode, 'ollama', 'qwen3.5:4b')).toBe(true);
        }
    });
});
