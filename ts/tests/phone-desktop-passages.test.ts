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

import { llmInfoPanelBody } from '../ui/src/views/settings.js';
import { listedProviders } from '../ui/src/settings.js';
import type { Capabilities } from '../ui/src/capabilities.js';

beforeEach(() => {
    build.capacitor = false;
    build.desktop = false;
});

/** The panel for what the provider menu lists in that mode. */
function panel(webMode: boolean, allowByok = false): string {
    return llmInfoPanelBody(listedProviders({} as Capabilities, { webMode, allowByok }).map((p) => p.value));
}

describe('the LLM "?" panel', () => {
    it('speaks only of aloud cloud by default on the web and in the phone apps', () => {
        const html = panel(true);
        expect(html).toContain('What is an LLM?');
        expect(html).toContain('aloud cloud');
        expect(html).not.toContain('API Key providers');
        expect(html).not.toContain('Subscription');
        expect(html).not.toContain('Ollama');
    });

    it('adds the key providers once own keys are turned on', () => {
        const html = panel(true, true);
        expect(html).toContain('API Key providers');
        expect(html).not.toContain('Subscription');
        expect(html).not.toContain('Ollama');
    });

    it('describes every provider in the desktop app', () => {
        const html = panel(false);
        expect(html).toContain('aloud cloud');
        expect(html).toContain('Anthropic (Subscription)');
        expect(html).toContain('Ollama (Local)');
        expect(html).toContain('API Key providers');
    });
});
