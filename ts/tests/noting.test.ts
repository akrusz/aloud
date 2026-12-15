import { describe, it, expect } from 'vitest';

import { generateNotingLabel, NOTING_LABEL_HISTORY } from '../src/facilitation/noting.js';
import type { LLMProvider, CompletionResult, Message, CompletionOptions } from '../src/llm/index.js';

class StubProvider implements LLMProvider {
    readonly model = 'stub';
    seenSystem: string | undefined = undefined;
    constructor(private readonly response: string | Error) {}
    async complete(_messages: Message[], options: CompletionOptions = {}): Promise<CompletionResult> {
        this.seenSystem = options.system;
        if (this.response instanceof Error) throw this.response;
        return { text: this.response, finishReason: 'stop', tokensUsed: null };
    }
}

describe('generateNotingLabel', () => {
    it('appends the circle context when provided', async () => {
        const provider = new StubProvider('softness');
        await generateNotingLabel(provider, {
            context: ['warmth', 'thinking'],
        });
        expect(provider.seenSystem).toContain('The circle has noted so far: warmth, thinking');
    });

    it('appends the avoid-self-repeat hint when ownLabels provided', async () => {
        const provider = new StubProvider('floating');
        await generateNotingLabel(provider, {
            ownLabels: ['warmth', 'tightness'],
        });
        expect(provider.seenSystem).toContain('warmth, tightness');
        expect(provider.seenSystem).toContain('Try not to repeat');
    });

    it('sends only the latest labels of a long circle, from each list', async () => {
        const provider = new StubProvider('ease');
        const labels = Array.from({ length: NOTING_LABEL_HISTORY + 5 }, (_, i) => `label${i}`);
        await generateNotingLabel(provider, { context: labels, ownLabels: labels });
        const kept = labels.slice(5).join(', ');
        expect(provider.seenSystem).toContain(`The circle has noted so far: ${kept}\n`);
        expect(provider.seenSystem).toContain(`Your own previous labels in this circle were: ${kept}\n`);
        expect(provider.seenSystem).not.toContain('label4,');
    });

    it.each([
        ['none', 'background'],
        ['low', 'Most of the time, stay with your own'],
        ['high', 'sociable, attentive meditator'],
    ] as const)('appends the right reactivity flavor: %s', async (reactive, snippet) => {
        const provider = new StubProvider('breath');
        await generateNotingLabel(provider, { reactive });
        expect(provider.seenSystem).toContain(snippet);
    });

    it('strips trailing punctuation and surrounding quotes, lowercases', async () => {
        const provider = new StubProvider('"Warmth."');
        const label = await generateNotingLabel(provider);
        expect(label).toBe('warmth');
    });

    it.each([
        ['呼吸 vel', '呼吸'],
        ['呼吸ущий', '呼吸'],
        ['雨声 reverberates? need chinese only.', '雨声'],
        ['肩膀发紧。', '肩膀发紧'],
        ['warmth', '呼吸'],
    ])('keeps only the leading Chinese of a zh label: %s', async (said, label) => {
        expect(await generateNotingLabel(new StubProvider(said), { language: 'zh-CN' })).toBe(label);
    });

    it('strips <think>...</think> reasoning blocks', async () => {
        const provider = new StubProvider('<think>let me check</think>tingling');
        const label = await generateNotingLabel(provider);
        expect(label).toBe('tingling');
        expect(await generateNotingLabel(new StubProvider('A word they have not said.</think>warmth'))).toBe('warmth');
    });

    it('says "breathing" rather than reasoning that came with no tags', async () => {
        const label = await generateNotingLabel(new StubProvider('The user wants a one-word label'));
        expect(label).toBe('breathing');
    });

    it('returns "breathing" fallback when the LLM throws', async () => {
        const provider = new StubProvider(new Error('rate limited'));
        const label = await generateNotingLabel(provider);
        expect(label).toBe('breathing');
    });

    it('returns "breathing" fallback when the LLM returns empty text', async () => {
        const provider = new StubProvider('');
        const label = await generateNotingLabel(provider);
        expect(label).toBe('breathing');
    });
});
