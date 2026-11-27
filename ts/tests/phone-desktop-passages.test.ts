/**
 * The phone apps leave out the passages that describe another platform, which
 * a store reviewer on an iPhone or iPad can reach through Settings: the setup
 * guide's voice step, the TTS engine hint under Advanced, and the LLM "?"
 * panel. An iPad's web view says MacIntel, so "a Mac" excludes the apps.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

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

import { voiceChoicesHtml } from '../ui/src/tour/settings-tour.js';
import { llmInfoPanelHtml, settingsTourOptions, ttsEngineHintHtml } from '../ui/src/views/settings.js';

const WINDOWS_LINE = 'On Windows, Edge and the desktop app include high-quality natural voices.';

function onPlatform(platform: string): void {
    vi.stubGlobal('navigator', { platform, userAgent: '' });
}

beforeEach(() => {
    build.capacitor = false;
    build.desktop = false;
});
afterEach(() => vi.unstubAllGlobals());

describe('the setup guide in the phone apps', () => {
    it('treats an iPad as no Mac, so offers no macOS voices or System Settings', () => {
        build.capacitor = true;
        onPlatform('MacIntel');
        const options = settingsTourOptions();
        expect(options.isMac).toBe(false);
        const html = voiceChoicesHtml(options);
        expect(html).not.toContain('macOS');
        expect(html).not.toContain('System Settings');
    });

    it('keeps the browser voices choice without the Windows line', () => {
        build.capacitor = true;
        onPlatform('iPhone');
        const html = voiceChoicesHtml(settingsTourOptions());
        expect(html).toContain('Browser voices');
        expect(html).not.toContain('Windows');
        expect(html).toContain('aloud cloud');
    });

    it('still says both on the desktop and the web', () => {
        onPlatform('MacIntel');
        expect(voiceChoicesHtml(settingsTourOptions())).toContain('Premium macOS voices');
        onPlatform('Win32');
        expect(voiceChoicesHtml(settingsTourOptions())).toContain(WINDOWS_LINE);
    });
});

describe('the TTS engine hint', () => {
    it('drops the browser engine hint in the phone apps, whose one entry names Windows', () => {
        build.capacitor = true;
        expect(ttsEngineHintHtml('browser')).toBe('');
        expect(ttsEngineHintHtml('cloud')).not.toBe('');
    });

    it('keeps it elsewhere', () => {
        expect(ttsEngineHintHtml('browser')).toContain(WINDOWS_LINE);
    });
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
