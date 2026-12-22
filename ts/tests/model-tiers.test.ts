/**
 * The models a picker holds back behind "Show all" (ui/src/model-picker.ts),
 * on aloud cloud and on the desktop's Claude subscription, and what a mode
 * with its own list of models draws on (ResolvedModel.forModes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../ui/src/is-desktop.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/is-desktop.js')>()),
    isCapacitor: () => false,
    isTauri: () => false,
}));

import { modelGate } from '../ui/src/mode-model-gate.js';
import { followSubscription, forgetModelPickerState, nearestSubscriptionModel, noteModelPick, resolveModel } from '../ui/src/model-picker.js';

const HOSTED = {
    models: [
        { provider: 'anthropic', model: 'claude-opus-5-5', creditsPerHour: 3, default: true },
        { provider: 'anthropic', model: 'claude-opus-5-6', creditsPerHour: 3, expanded: true },
        { provider: 'anthropic', model: 'claude-haiku-5-5', creditsPerHour: 1 },
        { provider: 'anthropic', model: 'claude-opus-4-5', creditsPerHour: 5, expanded: true },
    ],
};
const SUBSCRIPTION = [
    { value: 'opus', label: 'Opus (latest)' },
    { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
    { value: 'haiku', label: 'Haiku (latest)' },
    { value: 'claude-opus-5-5', label: 'Opus 5.5', expanded: true },
    { value: 'sonnet', label: 'Sonnet (latest)', expanded: true },
];

beforeEach(async () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
        getItem: (k: string) => kept.get(k) ?? null,
        setItem: (k: string, v: string) => void kept.set(k, v),
        removeItem: (k: string) => void kept.delete(k),
    });
    await forgetModelPickerState();
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: unknown) => {
            const at = String(url);
            if (at.includes('/me/models')) return new Response(JSON.stringify(HOSTED));
            if (at.includes('/models/claude_proxy')) return new Response(JSON.stringify(SUBSCRIPTION));
            return new Response('', { status: 404 });
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

const SHORTLIST = ['opus', 'claude-sonnet-5-5', 'haiku'];

const values = (options: readonly { value: string }[]): string[] => options.map((o) => o.value);

describe('a hosted model off the shortlist', () => {
    it("is held back from the picker, and offered by a mode it runs, in the catalog's order", async () => {
        const hosted = (await resolveModel('aloud', 'anthropic/claude-haiku-5-5', false))!;
        expect(values(hosted.options)).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-haiku-5-5']);
        const gate = modelGate({ mode: 'outcome_chain', provider: 'aloud', model: hosted.value, options: hosted.forModes });
        expect(values(gate!.groups[0]!.choices)).toEqual(['anthropic/claude-opus-5-5', 'anthropic/claude-opus-5-6']);
    });
});

describe("the subscription's exact versions", () => {
    it('are held back, except one picked from "Show all"', async () => {
        const fresh = (await resolveModel('claude_proxy', '', false))!;
        expect(fresh.value).toBe('opus');
        expect(values(fresh.options)).toEqual(SHORTLIST);
        expect(values(fresh.forModes)).toEqual(SHORTLIST);
        noteModelPick('claude_proxy', 'claude-opus-5-5', SUBSCRIPTION);
        const pinned = (await resolveModel('claude_proxy', 'claude-opus-5-5', false))!;
        expect(pinned.value).toBe('claude-opus-5-5');
        expect(values(pinned.options)).toContain('claude-opus-5-5');
    });

    it('give way to the latest of their family when the plan stops serving one', () => {
        expect(nearestSubscriptionModel('claude-opus-5-5')).toBe('opus');
        expect(nearestSubscriptionModel('claude-haiku-5-5')).toBe('haiku');
        expect(nearestSubscriptionModel('claude-fable-5-2')).toBe('opus');
        expect(nearestSubscriptionModel('opus')).toBe('claude-sonnet-5-5');
        expect(nearestSubscriptionModel('claude-sonnet-5-5')).toBe('sonnet');
        expect(nearestSubscriptionModel('sonnet')).toBeNull();
    });

    it('move "Sonnet (latest)" to the Sonnet on the shortlist, unless it is picked again from "Show all"', async () => {
        const moved = (await resolveModel('claude_proxy', 'sonnet', false))!;
        expect(moved.value).toBe('claude-sonnet-5-5');
        expect(values(moved.options)).toEqual(SHORTLIST);
        noteModelPick('claude_proxy', 'sonnet', SUBSCRIPTION);
        expect((await resolveModel('claude_proxy', 'sonnet', false))!.value).toBe('sonnet');
    });

    it('move back when "Sonnet (latest)" returns to the shortlist', () => {
        const swapped = [
            { value: 'opus', label: 'Opus (latest)' },
            { value: 'sonnet', label: 'Sonnet (latest)' },
            { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5', expanded: true },
        ];
        const follow = (pick: string, over = {}) =>
            followSubscription(pick, swapped, { keepOffShortlist: false, deliberate: new Set(), ...over });
        expect(follow('claude-sonnet-5-5')).toBe('sonnet');
        expect(follow('claude-sonnet-5-5', { keepOffShortlist: true })).toBe('claude-sonnet-5-5');
        expect(follow('opus')).toBe('opus');
    });
});
