import { describe, it, expect } from 'vitest';
import { compareVersions, modelLine } from '../src/llm/model-line.js';
import {
    defaultModelFor,
    followShortlist,
    isSlowModel,
    lineSuccessor,
    offShortlist,
    ownKeyDefault,
    type ModelOption,
} from '../ui/src/model-picker.js';

describe('modelLine', () => {
    it.each([
        ['anthropic/claude-opus-4-8', 'anthropic/claude-opus', [4, 8]],
        ['anthropic/claude-opus-5', 'anthropic/claude-opus', [5, 0]],
        ['anthropic/claude-fable-5-2', 'anthropic/claude-fable', [5, 2]],
        // A date stamp is not a version, wherever the version sits.
        ['anthropic/claude-haiku-4-5-20251001', 'anthropic/claude-haiku', [4, 5]],
        ['anthropic/claude-3-opus-20240229', 'anthropic/claude-opus', [3, 0]],
        ['openai/gpt-5.6-sol', 'openai/gpt-sol', [5, 6]],
        ['openai/gpt-6-sol', 'openai/gpt-sol', [6, 0]],
        ['openai/gpt-6.2-astra', 'openai/gpt-astra', [6, 2]],
        ['openai/gpt-5.5', 'openai/gpt', [5, 5]],
        ['google/gemini-3.5-flash-lite', 'google/gemini-flash-lite', [3, 5]],
    ])('%s is %s %j', (id, line, version) => {
        expect(modelLine(id)).toEqual({ line, version });
    });

    it('finds no line in an id whose version is not a part of its own', () => {
        expect(modelLine('openrouter/moonshotai/kimi-k2')).toBeNull();
        expect(modelLine('sonnet')).toBeNull();
    });

    it('orders a two-digit minor after a one-digit one', () => {
        const v = (id: string) => modelLine(id)!.version;
        expect(compareVersions(v('claude-opus-5-10'), v('claude-opus-5-9'))).toBeGreaterThan(0);
        expect(compareVersions(v('claude-opus-5'), v('claude-opus-5-5'))).toBeLessThan(0);
    });
});

describe('lineSuccessor', () => {
    const option = (value: string, extra: Partial<ModelOption> = {}): ModelOption => ({ value, label: value, ...extra });
    const shortlist = [
        option('anthropic/claude-opus-5-5'),
        option('anthropic/claude-fable-5-2'),
        option('anthropic/claude-sonnet-5-5'),
        option('openai/gpt-6-sol'),
    ];

    it("moves a pick to its own line's newer version, not to the list's first model", () => {
        expect(lineSuccessor('anthropic/claude-fable-5-1', shortlist)).toBe(shortlist[1]);
        expect(lineSuccessor('anthropic/claude-opus-4-8', shortlist)).toBe(shortlist[0]);
        expect(lineSuccessor('openai/gpt-5.6-sol', shortlist)).toBe(shortlist[3]);
    });

    it('takes the newest when the shortlist carries two of a line', () => {
        const two = [option('anthropic/claude-haiku-5'), option('anthropic/claude-haiku-5-5')];
        expect(lineSuccessor('anthropic/claude-haiku-4-5-20251001', two)).toBe(two[1]);
    });

    it('has nothing for a line the shortlist does not carry, a different tier, or another provider', () => {
        expect(lineSuccessor('openai/gpt-5.6-terra', shortlist)).toBeNull();
        // A newer version number in a dearer tier is not an upgrade.
        expect(lineSuccessor('openai/gpt-6-sol', [...shortlist, option('openai/gpt-6.2-astra')])).toBeNull();
        expect(lineSuccessor('openrouter/moonshotai/kimi-k2', shortlist)).toBeNull();
        expect(lineSuccessor('openrouter/anthropic/claude-opus-4-8', shortlist)).toBeNull();
    });

    it('never moves a pick down to an older version', () => {
        expect(lineSuccessor('anthropic/claude-opus-6', shortlist)).toBeNull();
        expect(lineSuccessor('anthropic/claude-opus-5-5', shortlist)).toBeNull();
    });

    it("leaves older picks where they are when the line's newest declines them", () => {
        const declining = [option('anthropic/claude-opus-5-5', { noAutoUpgrade: true }), ...shortlist.slice(1)];
        expect(lineSuccessor('anthropic/claude-opus-4-5', declining)).toBe('stay');
        // Other lines are unaffected.
        expect(lineSuccessor('anthropic/claude-fable-5-1', declining)).toBe(shortlist[1]);
    });
});

describe('followShortlist', () => {
    const option = (value: string, extra: Partial<ModelOption> = {}): ModelOption => ({ value, label: value, ...extra });
    const catalog = (opus55: Partial<ModelOption> = {}): ModelOption[] => [
        option('anthropic/claude-opus-5-5', { isDefault: true, ...opus55 }),
        option('anthropic/claude-fable-5-2'),
        option('anthropic/claude-fable-5-1', { expanded: true }),
        option('anthropic/claude-opus-4-5', { expanded: true }),
        option('openrouter/moonshotai/kimi-k2', { expanded: true }),
    ];
    const follow = (pick: string, models = catalog(), keepOffShortlist = false, deliberate: string[] = []): string =>
        followShortlist(pick, models, {
            offShortlist: (m) => m.expanded === true,
            keepOffShortlist,
            deliberate: new Set(deliberate),
        });

    it('leaves a shortlisted pick, and no pick, alone', () => {
        expect(follow('anthropic/claude-fable-5-2')).toBe('anthropic/claude-fable-5-2');
        expect(follow('')).toBe('');
    });

    it('moves a pick whose model was demoted to its newer version', () => {
        expect(follow('anthropic/claude-fable-5-1')).toBe('anthropic/claude-fable-5-2');
    });

    it('moves a pick whose model was delisted to its newer version', () => {
        expect(follow('anthropic/claude-opus-4-8')).toBe('anthropic/claude-opus-5-5');
    });

    it('moves a delisted pick to a newer version that is only off the shortlist', () => {
        const withAstra = [...catalog(), option('openai/gpt-6.3-astra', { expanded: true })];
        expect(follow('openai/gpt-6.2-astra', withAstra)).toBe('openai/gpt-6.3-astra');
        // A shortlisted newer version still comes first, and a pick still in
        // the catalog never moves off the shortlist this way.
        expect(follow('anthropic/claude-fable-5-0', catalog())).toBe('anthropic/claude-fable-5-2');
        expect(follow('openai/gpt-6.2-astra', [...withAstra, option('openai/gpt-6.2-astra', { expanded: true })])).toBe('');
    });

    it('hands a demoted or delisted pick with no newer version to the default', () => {
        expect(follow('openrouter/moonshotai/kimi-k2')).toBe('');
        expect(follow('openai/gpt-5.5')).toBe('');
    });

    it('keeps a demoted pick that was made off the shortlist, or under the keep setting', () => {
        expect(follow('anthropic/claude-fable-5-1', catalog(), false, ['anthropic/claude-fable-5-1'])).toBe(
            'anthropic/claude-fable-5-1'
        );
        expect(follow('anthropic/claude-fable-5-1', catalog(), true)).toBe('anthropic/claude-fable-5-1');
    });

    it('still moves a delisted pick under the keep setting: there is nothing to keep', () => {
        expect(follow('anthropic/claude-opus-4-8', catalog(), true, ['anthropic/claude-opus-4-8'])).toBe(
            'anthropic/claude-opus-5-5'
        );
    });

    it('with noAutoUpgrade on the newer version, a demoted pick stays and a delisted one takes the default', () => {
        const declining = catalog({ noAutoUpgrade: true });
        expect(follow('anthropic/claude-opus-4-5', declining)).toBe('anthropic/claude-opus-4-5');
        expect(follow('anthropic/claude-opus-4-8', declining)).toBe('');
    });
});

describe('followShortlist by cost', () => {
    const option = (value: string, extra: Partial<ModelOption> = {}): ModelOption => ({ value, label: value, ...extra });
    // The hosted catalog with the typical-session credits/hr /me/models sends
    // from 2026-12-17 (GPT-6.3 Astra in GPT-6 Sol's English place, Sol still
    // the zh default), less the models behind "Show all" that no case here
    // reaches. GPT-6 Sol's flags can be overridden.
    const catalog = (sol: Partial<ModelOption> = {}): ModelOption[] => [
        option('anthropic/claude-opus-5-5', { isDefault: true, creditsPerHour: 4 }),
        option('anthropic/claude-fable-5-2', { creditsPerHour: 7.45 }),
        option('anthropic/claude-sonnet-5-5', { zhExpanded: true, creditsPerHour: 1.57 }),
        option('anthropic/claude-haiku-5-5', { zhExpanded: true, creditsPerHour: 0.94 }),
        option('openai/gpt-6.1-terra', { creditsPerHour: 0.94 }),
        option('openai/gpt-6.3-astra', { creditsPerHour: 6.26 }),
        option('openai/gpt-6-luna', { expanded: true, creditsPerHour: 0.94 }),
        option('openai/gpt-6-sol', { expanded: true, zhCurated: true, zhDefault: true, creditsPerHour: 1.84, ...sol }),
        option('openrouter/moonshotai/kimi-k2', { expanded: true, creditsPerHour: 1.15 }),
    ];
    // One app load: the deliberate set carries over between loads, as the
    // picker's saved one does.
    const load = (
        pick: string,
        models: ModelOption[],
        zh = false,
        deliberate = new Set<string>(),
        keepOffShortlist = false
    ): string =>
        followShortlist(pick, models, {
            offShortlist: (m) => offShortlist(m, zh),
            keepOffShortlist,
            deliberate,
            languageDefault: defaultModelFor(models, zh),
        });

    it('moves GPT-6 Sol to 6.1 Terra in English, not to the default', () => {
        expect(load('openai/gpt-6-sol', catalog())).toBe('openai/gpt-6.1-terra');
        expect(defaultModelFor(catalog(), false)?.value).toBe('anthropic/claude-opus-5-5');
    });

    it('leaves GPT-6 Sol alone in Chinese, where it is shortlisted and the default', () => {
        expect(load('openai/gpt-6-sol', catalog(), true)).toBe('openai/gpt-6-sol');
        expect(defaultModelFor(catalog(), true)?.value).toBe('openai/gpt-6-sol');
        // The zh default holds only while it is on the zh shortlist.
        expect(defaultModelFor(catalog({ zhCurated: false }), true)?.value).toBe('anthropic/claude-opus-5-5');
    });

    it('leaves GPT-6.3 Astra alone in either language', () => {
        expect(load('openai/gpt-6.3-astra', catalog())).toBe('openai/gpt-6.3-astra');
        expect(load('openai/gpt-6.3-astra', catalog(), true)).toBe('openai/gpt-6.3-astra');
    });

    it('moves a cheap pick to the nearest of its pricier family, the cheaper on a tie', () => {
        const haikuGone = catalog().map((m) => (m.value === 'anthropic/claude-haiku-5-5' ? { ...m, expanded: true } : m));
        expect(load('anthropic/claude-haiku-5-5', haikuGone)).toBe('anthropic/claude-sonnet-5-5');
        // 1.84 sits 1.06 from both, which floats read as unequal.
        const tied = [
            option('openai/gpt-6-sol', { expanded: true, creditsPerHour: 1.84 }),
            option('openai/gpt-6.1-terra', { creditsPerHour: 0.78 }),
            option('openai/gpt-7-terra', { creditsPerHour: 2.9 }),
            option('anthropic/claude-opus-5-5', { isDefault: true, creditsPerHour: 4 }),
        ];
        expect(load('openai/gpt-6-sol', tied)).toBe('openai/gpt-6.1-terra');
    });

    it('takes the default when it is nearer than the family, or the family has nothing listed', () => {
        // In Chinese, Sonnet's family on the shortlist is Opus and Fable; the
        // zh default (Sol) is nearer its cost.
        expect(load('anthropic/claude-sonnet-5-5', catalog(), true)).toBe('openai/gpt-6-sol');
        // A Kimi pick from before it went behind "Show all": no other
        // moonshotai model is listed.
        expect(load('openrouter/moonshotai/kimi-k2', catalog())).toBe('anthropic/claude-opus-5-5');
        expect(load('openrouter/moonshotai/kimi-k2', catalog(), true)).toBe('openai/gpt-6-sol');
    });

    it('keeps a pick made through "Show all", or under the keep setting', () => {
        expect(load('openai/gpt-6-sol', catalog(), false, new Set(['openai/gpt-6-sol']))).toBe('openai/gpt-6-sol');
        expect(load('openai/gpt-6-sol', catalog(), false, new Set(), true)).toBe('openai/gpt-6-sol');
    });

    it('moves a pick gone from the catalog as before: its line, else the default', () => {
        expect(load('openai/gpt-5.6-sol', catalog())).toBe('openai/gpt-6-sol');
        expect(load('openai/gpt-5.6-sol', catalog(), true)).toBe('openai/gpt-6-sol');
        expect(load('openai/gpt-6.2-astra', catalog())).toBe('openai/gpt-6.3-astra');
        expect(load('openai/gpt-5.5', catalog())).toBe('');
    });

    it('leaves a moved pick where it landed on the next load', () => {
        // A delisted pick whose line lives on only behind "Show all".
        const deliberate = new Set<string>();
        expect(load('openai/gpt-5.6-sol', catalog(), false, deliberate)).toBe('openai/gpt-6-sol');
        expect(load('openai/gpt-6-sol', catalog(), false, deliberate)).toBe('openai/gpt-6-sol');
        for (const zh of [false, true]) {
            const deliberate = new Set<string>();
            const landed = load('openai/gpt-6-sol', catalog(), zh, deliberate);
            expect(load(landed, catalog(), zh, deliberate)).toBe(landed);
        }
    });
});

describe('ownKeyDefault', () => {
    const option = (value: string, flags: Partial<ModelOption> = {}): ModelOption => ({ value, label: value, ...flags });
    // The hosted catalog in its own order, as /me/models lists it.
    const catalog = [
        option('anthropic/claude-opus-5-5', { isDefault: true }),
        option('anthropic/claude-fable-5-2'),
        option('anthropic/claude-opus-4-5', { expanded: true }),
        option('anthropic/claude-sonnet-5-5', { zhExpanded: true }),
        option('openai/gpt-6-sol', { zhDefault: true }),
        option('openai/gpt-6.3-astra', { expanded: true }),
        option('openai/gpt-6.1-terra', { expanded: true, zhCurated: true }),
        option('openrouter/moonshotai/kimi-k2', { expanded: true }),
    ];
    const pick = (provider: string, ids: string[], zh = false, c: ModelOption[] | null = catalog): string | undefined =>
        ownKeyDefault(provider, ids.map((id) => option(id)), c, zh)?.value;

    it("takes the dropdown's default when the key has it, whatever is newest", () => {
        expect(pick('anthropic', ['claude-fable-5-2', 'claude-sonnet-5-5', 'claude-opus-5-5'])).toBe('claude-opus-5-5');
    });

    it('then a shortlisted model, before one behind "Show all"', () => {
        expect(pick('openai', ['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-sol'])).toBe('gpt-6-sol');
        expect(pick('anthropic', ['claude-opus-4-5', 'claude-sonnet-5-5'])).toBe('claude-sonnet-5-5');
    });

    it('then the first of the key in catalog order among those behind "Show all"', () => {
        expect(pick('openai', ['gpt-6.1-terra', 'gpt-6.3-astra', 'gpt-7'])).toBe('gpt-6.3-astra');
    });

    it('ranks by the Chinese shortlist in Chinese', () => {
        expect(pick('openai', ['gpt-6.3-astra', 'gpt-6.1-terra'], true)).toBe('gpt-6.1-terra');
        expect(pick('anthropic', ['claude-sonnet-5-5', 'claude-fable-5-2'], true)).toBe('claude-fable-5-2');
    });

    it("reads a dated snapshot and OpenRouter's spelling as the catalog's model, the exact id first", () => {
        expect(pick('anthropic', ['claude-fable-5-2', 'claude-opus-5-5-20261001'])).toBe('claude-opus-5-5-20261001');
        expect(pick('anthropic', ['claude-opus-5-5-20261001', 'claude-opus-5-5'])).toBe('claude-opus-5-5');
        expect(pick('openrouter', ['deepseek/deepseek-v3.2', 'anthropic/claude-opus-5.5'])).toBe('anthropic/claude-opus-5.5');
        expect(pick('openrouter', ['deepseek/deepseek-v3.2', 'moonshotai/kimi-k2'])).toBe('moonshotai/kimi-k2');
    });

    it('does not take a variant or another version for the catalog model', () => {
        expect(pick('openai', ['gpt-6-sol-healthcare', 'gpt-6.2-sol', 'gpt-6.1-terra'])).toBe('gpt-6.1-terra');
    });

    it("falls back to the provider's own default without a catalog, and to nothing without either", () => {
        expect(pick('openai', ['gpt-6.3-astra', 'gpt-6.1-terra'], false, null)).toBe('gpt-6.1-terra');
        expect(pick('openai', ['gpt-7'], false, null)).toBeUndefined();
        expect(pick('groq', ['llama-4-70b'])).toBeUndefined();
    });
});

describe('isSlowModel', () => {
    it('gives GPT-6.3 Astra the slow note, on aloud cloud and on a key, and not the GPTs that skip reasoning', () => {
        expect(isSlowModel('openai/gpt-6.3-astra')).toBe(true);
        expect(isSlowModel('gpt-6.3-astra')).toBe(true);
        expect(isSlowModel('openai/gpt-6-sol')).toBe(false);
        expect(isSlowModel('openai/gpt-6.1-terra')).toBe(false);
        expect(isSlowModel('anthropic/claude-opus-5-5')).toBe(false);
    });
});
