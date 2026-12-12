import { describe, expect, it } from 'vitest';

import { openrouterOptions } from '../src/providers/models.js';

const row = (id: string, created: number, out: string[] = ['text']): Record<string, unknown> => ({
    id,
    name: id,
    created,
    context_length: 1_000_000,
    architecture: { output_modalities: out },
});

describe('openrouterOptions', () => {
    it('lists known orgs newest first, whatever the context window', () => {
        const ids = openrouterOptions([
            { ...row('openai/gpt-6-sol', 10), context_length: 1_050_000 },
            row('anthropic/claude-opus-5.5', 30),
            row('x-ai/grok-9', 50),
        ]).map((m) => m.value);
        expect(ids).toEqual(['anthropic/claude-opus-5.5', 'openai/gpt-6-sol']);
    });

    it('drops variants no live session can use and models that make images or video', () => {
        const ids = openrouterOptions([
            row('anthropic/claude-opus-5.5:batch', 31),
            row('google/gemini-nano-banana-3', 40, ['image', 'text']),
            row('google/gemini-omni-1.2-flash', 41, ['text', 'video']),
            row('google/gemini-4-neon', 20),
        ]).map((m) => m.value);
        expect(ids).toEqual(['google/gemini-4-neon']);
    });

    it('keeps a row that does not say what it outputs', () => {
        expect(openrouterOptions([{ id: 'qwen/qwen4-max', created: 5 }])).toEqual([
            { value: 'qwen/qwen4-max', label: 'qwen/qwen4-max' },
        ]);
    });

    it('stops at the newest 60', () => {
        const kept = openrouterOptions(Array.from({ length: 80 }, (_, i) => row(`openai/m-${i}`, i)));
        expect(kept).toHaveLength(60);
        expect(kept[0]!.value).toBe('openai/m-79');
    });
});
