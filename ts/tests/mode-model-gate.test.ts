/**
 * The setup screen's gate for a mode that runs only on some models
 * (ui/src/mode-model-gate.ts): when its notice shows, what its select offers
 * across the providers the person can use, and that a pick of one of those
 * lifts it. Begin waits exactly while there
 * is a notice (views/setup.ts updateBeginButton); that wiring is DOM and is
 * checked by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../ui/src/is-desktop.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/is-desktop.js')>()),
    isCapacitor: () => false,
    isTauri: () => false,
}));

import { modelGate, modelGateHTML, type ModelGate } from '../ui/src/mode-model-gate.js';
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
    { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { value: 'haiku', label: 'Haiku (latest)' },
];

const gate = (provider: string, model: string | null, options: readonly ModelOption[], mode = 'outcome_chain') =>
    modelGate({ mode, provider, model, options });

const choices = (g: ModelGate | null): ModelOption[] => g?.groups.flatMap((x) => x.choices) ?? [];

/** An OpenAI key's list: none of them runs the mode but Terra and Sol. */
const OPENAI: ModelOption[] = [
    { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
    { value: 'gpt-6-luna', label: 'GPT-6 Luna' },
];

describe('when the notice shows', () => {
    it("shows for What's Underneath on a model that does not run it, named as the session panel names it", () => {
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
        expect(unlisted?.groups).toEqual([]);
        expect(gate('anthropic', 'claude-opus-5-5-20261101', [])).toBeNull();
    });
});

describe('what the select offers', () => {
    it("only the provider's models that run the mode, as its picker lists them", () => {
        expect(choices(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)).map((o) => o.label)).toEqual([
            'Claude Opus 5.5 (3☁)',
            'Claude Sonnet 5.5 (2☁)',
            'GPT-6.1 Terra (2☁)',
        ]);
        expect(choices(gate('claude_proxy', 'haiku', SUBSCRIPTION)).map((o) => o.value)).toEqual(['opus', 'fable', 'claude-sonnet-5-5']);
    });

    it('nothing where the provider has none and no other is usable: Ollama, or a key with none of them', () => {
        expect(gate('ollama', 'qwen3.5:4b', [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }])?.groups).toEqual([]);
        const openai = [{ value: 'gpt-6-luna', label: 'GPT-6 Luna' }, { value: 'gpt-5.6-sol', label: 'GPT-5.6 Sol' }];
        expect(gate('openai', 'gpt-6-luna', openai)?.groups).toEqual([]);
    });

    it("the other usable providers' models that run it, after this setup's own, each under its provider", () => {
        const g = modelGate({
            mode: 'outcome_chain',
            provider: 'claude_proxy',
            model: 'haiku',
            options: SUBSCRIPTION,
            label: 'Anthropic (Subscription)',
            others: [
                { provider: 'aloud', label: 'aloud cloud', options: HOSTED },
                { provider: 'ollama', label: 'Ollama (Local)', options: [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }] },
                { provider: 'openai', label: 'OpenAI (API Key)', options: OPENAI },
            ],
        });
        expect(g?.groups.map((x) => [x.provider, x.label, x.choices.map((o) => o.value)])).toEqual([
            ['claude_proxy', 'Anthropic (Subscription)', ['opus', 'fable', 'claude-sonnet-5-5']],
            ['aloud', 'aloud cloud', ['anthropic/claude-opus-5-5', 'anthropic/claude-sonnet-5-5', 'openai/gpt-6.1-terra']],
            ['openai', 'OpenAI (API Key)', ['gpt-6.1-terra']],
        ]);
    });

    it("another provider's alone where this one has none", () => {
        const g = modelGate({
            mode: 'outcome_chain',
            provider: 'openai',
            model: 'gpt-6-luna',
            options: [OPENAI[0]!],
            others: [{ provider: 'aloud', label: 'aloud cloud', options: HOSTED }],
        });
        expect(g?.groups.map((x) => x.provider)).toEqual(['aloud']);
        expect(g?.pending).toBe(false);
    });

    it('is pending while the other providers are read', () => {
        expect(modelGate({ mode: 'outcome_chain', provider: 'ollama', model: 'qwen3.5:4b', options: [], others: null })).toMatchObject({
            groups: [],
            pending: true,
        });
    });

    it('is lifted by a pick from it', () => {
        const before = gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED);
        const picked = choices(before)[1]!.value;
        expect(gate('aloud', picked, HOSTED)).toBeNull();
        // Another provider's pick moves the provider with it.
        expect(gate('openai', 'gpt-6.1-terra', OPENAI)).toBeNull();
    });
});

describe('the notice', () => {
    it('asks for a model below, over a select of the ones that run it with none picked', () => {
        const html = modelGateHTML(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)!);
        expect(html).toContain(
            'The AI you have chosen (Claude Haiku 5.5) does not reliably handle the complexity of What&#39;s Underneath mode. Please choose a model below.'
        );
        expect(html).toContain('<option value="" selected disabled>Choose a model</option>');
        expect(html).toContain('<option value="anthropic/claude-opus-5-5" data-provider="aloud">Claude Opus 5.5 (3☁)</option>');
        expect(html).toContain('<option value="anthropic/claude-sonnet-5-5" data-provider="aloud">Claude Sonnet 5.5 (2☁)</option>');
        expect(html).not.toContain('haiku-5-5"');
        expect(html).not.toContain('<optgroup');
        expect(html).not.toContain('data-nav="settings"');
    });

    it('groups the choices by provider, named as Settings names it, where there is more than one', () => {
        const html = modelGateHTML(
            modelGate({
                mode: 'outcome_chain',
                provider: 'openai',
                model: 'gpt-6-luna',
                options: OPENAI,
                label: 'OpenAI (API Key)',
                others: [{ provider: 'aloud', label: 'aloud cloud', options: HOSTED }],
            })!
        );
        expect(html).toMatch(/<optgroup label="OpenAI \(API Key\)"><option value="gpt-6.1-terra" data-provider="openai">GPT-6.1 Terra<\/option><\/optgroup><optgroup label="aloud cloud">/);
        expect(html).toContain('<option value="openai/gpt-6.1-terra" data-provider="aloud">GPT-6.1 Terra (2☁)</option>');
    });

    it("names the provider when the only choices are another provider's, since a pick switches to it", () => {
        const html = modelGateHTML(
            modelGate({
                mode: 'outcome_chain',
                provider: 'ollama',
                model: 'qwen3.5:4b',
                options: [],
                label: 'Ollama (Local)',
                others: [{ provider: 'aloud', label: 'aloud cloud', options: HOSTED }],
            })!
        );
        expect(html).toContain('<optgroup label="aloud cloud"><option value="anthropic/claude-opus-5-5" data-provider="aloud">');
    });

    it("says no usable provider has one, and sends to Settings, where none has", () => {
        const html = modelGateHTML(gate('ollama', 'qwen3.5:4b', [{ value: 'qwen3.5:4b', label: 'qwen3.5:4b' }])!);
        expect(html).toContain(
            'Your available providers don&#39;t have a model verified to handle the complexity of What&#39;s Underneath mode. Please add more providers in Settings.'
        );
        expect(html).not.toContain('Qwen');
        expect(html).toContain('data-nav="settings" data-nav-anchor="settings-llm"');
        expect(html).not.toContain('<select');
    });

    it('says nothing until the other providers are read, where this one has none', () => {
        expect(modelGateHTML(modelGate({ mode: 'outcome_chain', provider: 'ollama', model: 'qwen3.5:4b', options: [], others: null })!)).toBe('');
        // With choices here, those show while the rest are read.
        expect(modelGateHTML(modelGate({ mode: 'outcome_chain', provider: 'aloud', model: 'anthropic/claude-haiku-5-5', options: HOSTED, others: null })!)).toContain('<select');
    });

    it('is in Chinese in a Chinese app', () => {
        setUiLang('zh');
        const html = modelGateHTML(gate('aloud', 'anthropic/claude-haiku-5-5', HOSTED)!);
        expect(html).toContain('（Claude Haiku 5.5）');
        expect(html).toContain('选择模型');
        expect(modelGateHTML(gate('ollama', 'qwen3.5:4b', [])!)).toContain('请到设置里添加更多服务商');
    });
});
