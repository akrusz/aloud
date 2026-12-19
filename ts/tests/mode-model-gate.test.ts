/**
 * The setup screen's gate for a mode that runs only on some models
 * (ui/src/mode-model-gate.ts): when its notice shows, what its select offers,
 * and that a pick of one of those lifts it. Begin waits exactly while there
 * is a notice (views/setup.ts updateBeginButton); that wiring is DOM and is
 * checked by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../ui/src/is-desktop.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/is-desktop.js')>()),
    isCapacitor: () => false,
    isTauri: () => false,
}));

import { modelGate, modelGateHTML } from '../ui/src/mode-model-gate.js';
import { setUiLang } from '../ui/src/i18n.js';
import type { ModelOption } from '../ui/src/model-picker.js';

afterEach(() => setUiLang('en'));

/** aloud cloud's shortlist, labelled as fetchModels labels it. */
const HOSTED: ModelOption[] = [
    { value: 'anthropic/claude-opus-5-5', label: 'Claude Opus 5.5 (3☁)', creditsPerHour: 3 },
    { value: 'anthropic/claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (2☁)', creditsPerHour: 2 },
    { value: 'anthropic/claude-haiku-5-5', label: 'Claude Haiku 5.5 (1☁)', creditsPerHour: 1 },
    { value: 'openai/gpt-6.1-terra', label: 'GPT-6.1 Terra (2☁)', creditsPerHour: 2 },
    { value: 'openrouter/moonshotai/kimi-k2', label: 'Kimi K2.6 (1☁)', creditsPerHour: 1 },
];

/** The desktop subscription's picker (providers.rs claude_proxy_models). */
const SUBSCRIPTION: ModelOption[] = [
    { value: 'opus', label: 'Opus (latest)' },
    { value: 'fable', label: 'Fable (latest)' },
    { value: 'sonnet', label: 'Sonnet (latest)' },
    { value: 'haiku', label: 'Haiku (latest)' },
];

const gate = (provider: string, model: string | null, options: readonly ModelOption[], mode = 'outcome_chain') =>
    modelGate({ mode, provider, model, options });

describe('when the notice shows', () => {
    it("shows for What's Underneath? on a model that does not run it, named as the session panel names it", () => {
        expect(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)?.name).toBe('Claude Haiku 5.5');
        expect(gate('claude_proxy', 'haiku', SUBSCRIPTION)?.name).toBe('Haiku (latest)');
        expect(gate('ollama', 'qwen3.5:4b', [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }])?.name).toBe('Qwen3.5:4b');
    });

    it('is hidden on a model that runs it', () => {
        expect(gate('aloud', 'anthropic/claude-opus-5-5', HOSTED)).toBeNull();
        expect(gate('claude_proxy', 'sonnet', SUBSCRIPTION)).toBeNull();
    });

    it('is hidden in every other mode, on any model', () => {
        for (const mode of ['exploration', 'felt_sense', 'noting']) {
            expect(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED, mode)).toBeNull();
            expect(gate('ollama', 'qwen3.5:4b', [], mode)).toBeNull();
        }
    });

    it('waits for the model to be read, and blocks nothing with no model to judge', () => {
        expect(gate('aloud', null, HOSTED)).toBeNull();
        expect(gate('aloud', '', [])).toBeNull();
    });

    it('judges the saved model when the list could not be read, with nothing to offer', () => {
        const unlisted = gate('anthropic', 'claude-haiku-5-5-20261001', []);
        expect(unlisted?.name).toMatch(/^Claude Haiku/);
        expect(unlisted?.choices).toEqual([]);
        expect(gate('anthropic', 'claude-opus-5-5-20261101', [])).toBeNull();
    });
});

describe('what the select offers', () => {
    it("only the provider's models that run the mode, as its picker lists them", () => {
        expect(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)?.choices.map((o) => o.label)).toEqual([
            'Claude Opus 5.5 (3☁)',
            'Claude Sonnet 5.5 (2☁)',
            'GPT-6.1 Terra (2☁)',
        ]);
        expect(gate('claude_proxy', 'haiku', SUBSCRIPTION)?.choices.map((o) => o.value)).toEqual(['opus', 'fable', 'sonnet']);
    });

    it('nothing where the provider has none: Ollama, or a key with none of them', () => {
        expect(gate('ollama', 'qwen3.5:4b', [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }])?.choices).toEqual([]);
        const openai = [{ value: 'gpt-6.3-astra', label: 'GPT-6.3 Astra' }, { value: 'gpt-6-luna', label: 'GPT-6 Luna' }];
        expect(gate('openai', 'gpt-6.3-astra', openai)?.choices).toEqual([]);
    });

    it('is lifted by a pick from it', () => {
        const before = gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED);
        const picked = before!.choices[1]!.value;
        expect(gate('aloud', picked, HOSTED)).toBeNull();
    });
});

describe('the notice', () => {
    it('asks for a model below, over a select of the ones that run it with none picked', () => {
        const html = modelGateHTML(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)!);
        expect(html).toContain(
            'The AI you have chosen (Claude Haiku 5.5) does not reliably handle the complexity of What&#39;s Underneath mode. Please choose a model below.'
        );
        expect(html).toContain('<option value="" selected disabled>Choose a model</option>');
        expect(html).toContain('<option value="anthropic/claude-opus-5-5">Claude Opus 5.5 (3☁)</option>');
        expect(html).toContain('<option value="anthropic/claude-sonnet-5-5">Claude Sonnet 5.5 (2☁)</option>');
        expect(html).not.toContain('haiku-5-5"');
        expect(html).not.toContain('data-nav="settings"');
    });

    it('sends to Settings where the provider has none, with no select', () => {
        const html = modelGateHTML(gate('ollama', 'qwen3.5:4b', [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }])!);
        expect(html).toContain('Please choose a different AI in Settings.');
        expect(html).toContain('data-nav="settings" data-nav-anchor="settings-llm"');
        expect(html).not.toContain('<select');
    });

    it('is in Chinese in a Chinese app', () => {
        setUiLang('zh');
        const html = modelGateHTML(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)!);
        expect(html).toContain('（Claude Haiku 5.5）');
        expect(html).toContain('选择模型');
    });
});
