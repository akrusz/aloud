/**
 * The phone apps leave out the passages that describe another platform, which
 * a store reviewer on an iPhone or iPad can reach through Settings: the LLM
 * "?" panel.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const build = vi.hoisted(() => {
    const storage = (): Storage => {
        const m = new Map<string, string>();
        return {
            getItem: (k: string) => m.get(k) ?? null,
            setItem: (k: string, v: string) => void m.set(k, v),
            removeItem: (k: string) => void m.delete(k),
            clear: () => m.clear(),
            key: (i: number) => Array.from(m.keys())[i] ?? null,
            get length() {
                return m.size;
            },
        } as Storage;
    };
    // state.ts opens its store on import.
    (globalThis as unknown as { localStorage: Storage }).localStorage = storage();
    (globalThis as unknown as { sessionStorage: Storage }).sessionStorage = storage();
    return { capacitor: false, desktop: false };
});

vi.mock('../ui/src/is-desktop.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../ui/src/is-desktop.js')>();
    return {
        ...actual,
        isCapacitor: () => build.capacitor,
        capacitorPlatform: () => (build.capacitor ? 'ios' : 'web'),
        isDesktopSync: () => build.desktop,
        isTauri: () => build.desktop,
    };
});

import { llmInfoPanelHtml } from '../ui/src/views/settings.js';

beforeEach(() => {
    build.capacitor = false;
    build.desktop = false;
});

describe('the LLM "?" panel', () => {
    it('leaves out the Claude subscription and Ollama in the phone apps', () => {
        build.capacitor = true;
        const html = llmInfoPanelHtml();
        expect(html).not.toContain('Subscription');
        expect(html).not.toContain('Ollama');
        expect(html).toContain('What is an LLM?');
        expect(html).toContain('API Key providers');
    });

    it('keeps them elsewhere', () => {
        const html = llmInfoPanelHtml();
        expect(html).toContain('Anthropic (Subscription)');
        expect(html).toContain('Ollama (Local)');
    });
});
