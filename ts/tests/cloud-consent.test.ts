/**
 * Consent before anything of a session goes to aloud cloud (meditation-pal-pa59,
 * cloud-consent.ts): the stored answer, the sheet, the refusal in the requests
 * that carry what was said, and the start gate's order (cloud-gate.ts): the
 * sheet before sign-in, a session that can do without it let through, one
 * that sends nothing never asked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const H = vi.hoisted(() => ({
    sheet: vi.fn(async (_html: string, _choices: Array<{ value: string }>, _opts?: unknown): Promise<string | null> => 'agree'),
    signIn: vi.fn(async (_opts?: unknown) => true),
    token: 'tok' as string | null,
    web: true,
    freeVoice: null as { engine: string; name: string } | null,
    notice: new Map<string, string>(),
}));

vi.mock('../ui/src/dialog.js', () => ({
    choiceDialog: H.sheet,
    alertDialog: async () => undefined,
    confirmDialog: async () => true,
}));
vi.mock('../ui/src/sign-in-modal.js', () => ({ showSignInModal: H.signIn }));
vi.mock('../ui/src/sign-in-providers.js', () => ({ signInNames: () => 'Google' }));
vi.mock('../ui/src/cloud-auth.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/cloud-auth.js')>()),
    getCloudToken: async () => H.token,
    ensureCloudToken: async () => {
        if (!H.token) throw new Error('sign in');
        return H.token;
    },
    clearCloudToken: async () => undefined,
    fetchMe: async () => (H.token ? { creditsRemaining: 100 } : null),
    isInteractiveSignInConfigured: () => true,
    isGoogleSignInConfigured: () => true,
}));
vi.mock('../ui/src/capabilities.js', () => ({ detectCapabilities: async () => ({}) }));
vi.mock('../ui/src/app-mode.js', () => ({ isWebMode: () => H.web, isDevBypass: () => false }));
vi.mock('../ui/src/voice-picker.js', () => ({
    loadScoredVoices: async () => [],
    bestFreeVoice: () => H.freeVoice,
    prefixedVoiceId: (engine: string, name: string) => `${engine}:${name}`,
}));
vi.mock('../ui/src/api-keys.js', () => ({ ownJudgeKey: async () => null }));
vi.mock('../ui/src/state.js', () => ({
    sharedKv: {
        get: async (k: string) => H.notice.get(k) ?? null,
        set: async (k: string, v: string) => void H.notice.set(k, v),
        delete: async (k: string) => void H.notice.delete(k),
    },
}));
vi.mock('../ui/src/app-settings.js', () => ({ patchAppSettings: async () => undefined }));
vi.mock('../ui/src/is-desktop.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../ui/src/is-desktop.js')>()),
    isTauri: () => !H.web,
    isCapacitor: () => false,
}));

import { InMemoryKvStorage } from '../src/platform/storage.js';
import {
    askCloudConsent,
    askCloudConsentOnce,
    cloudConsentAnswer,
    cloudConsentGiven,
    cloudContentToken,
    consentSheetHtml,
    CloudConsentRequiredError,
    setCloudConsent,
    setCloudConsentBackend,
    settleSignedInDevice,
} from '../ui/src/cloud-consent.js';
import { ensureCloudAccess, narratorSilencedForCloud, sessionNeedsCloud } from '../ui/src/cloud-gate.js';
import { CloudLlmProvider } from '../ui/src/adapters/cloud-llm.js';
import { CloudJudge } from '../ui/src/adapters/cloud-judge.js';
import { createCloudAloudTts } from '../ui/src/adapters/tts-picker.js';
import { PRIVACY_URL } from '../ui/src/legal-links.js';
import type { SessionSetup } from '../ui/src/settings.js';
import type { AppSettings } from '../ui/src/app-settings.js';

beforeEach(() => {
    setCloudConsentBackend(new InMemoryKvStorage());
    H.sheet.mockReset();
    H.sheet.mockResolvedValue('agree');
    H.signIn.mockClear();
    H.token = 'tok';
    H.web = true;
    H.freeVoice = null;
    H.notice.clear();
});

describe('the stored answer', () => {
    it('is not taken from a device already signed in: it sees the sheet once too', async () => {
        await settleSignedInDevice();
        expect(await cloudConsentAnswer()).toBeNull();
    });

    it('is given only once agreed, and a withdrawal takes it back', async () => {
        expect(await cloudConsentAnswer()).toBeNull();
        expect(await cloudConsentGiven()).toBe(false);
        await setCloudConsent('agreed');
        expect(await cloudConsentGiven()).toBe(true);
        await setCloudConsent('declined');
        expect(await cloudConsentGiven()).toBe(false);
    });
});

describe('askCloudConsent', () => {
    it('shows nothing once agreed', async () => {
        await setCloudConsent('agreed');
        expect(await askCloudConsent()).toBe(true);
        expect(H.sheet).not.toHaveBeenCalled();
    });

    it('stores Agree, and Not now (or a tap off it) as declined', async () => {
        expect(await askCloudConsent()).toBe(true);
        expect(await cloudConsentAnswer()).toBe('agreed');
        await setCloudConsent('declined');
        H.sheet.mockResolvedValueOnce(null);
        expect(await askCloudConsent()).toBe(false);
        expect(await cloudConsentAnswer()).toBe('declined');
        // Not now is not never: the next thing that needs it asks again.
        expect(await askCloudConsent()).toBe(true);
        expect(H.sheet).toHaveBeenCalledTimes(3);
    });

    it('offers a way on without aloud cloud, which answers no and stores nothing', async () => {
        const onPick = vi.fn();
        H.sheet.mockResolvedValueOnce('alternative');
        expect(await askCloudConsent({ alternative: { label: 'Use a free voice', onPick } })).toBe(false);
        expect(onPick).toHaveBeenCalled();
        expect(await cloudConsentAnswer()).toBeNull();
        const choices = H.sheet.mock.calls[0]![1].map((c) => c.value);
        expect(choices).toEqual(['alternative', 'agree']);
    });

    it('shows one sheet to two asks at once', async () => {
        const [a, b] = await Promise.all([askCloudConsent(), askCloudConsent()]);
        expect([a, b]).toEqual([true, true]);
        expect(H.sheet).toHaveBeenCalledTimes(1);
    });

    it('once: only while the device has never answered', async () => {
        H.sheet.mockResolvedValueOnce(null);
        expect(await askCloudConsentOnce()).toBe(false);
        expect(await askCloudConsentOnce()).toBe(false);
        expect(H.sheet).toHaveBeenCalledTimes(1);
    });
});

describe('the sheet', () => {
    it('says what is sent, names who gets it, links the policy, and puts what asked first', () => {
        const html = consentSheetHtml('LEAD');
        expect(html.startsWith('<span class="consent-sheet-lead">LEAD</span>')).toBe(true);
        for (const part of ['Your voice', 'Your words', 'replies', 'except if you report something']) expect(html).toContain(part);
        expect(html).toContain(PRIVACY_URL);
        expect(html).toContain('Settings');
        expect(html).not.toContain('\n');
    });

    it('names who each platform can reach', () => {
        expect(consentSheetHtml(undefined, 'ios')).toContain(
            'so are Anthropic, Google, Microsoft, and Prime Intellect through OpenRouter.'
        );
        expect(consentSheetHtml(undefined, 'android')).toContain(
            'so are Anthropic, Google, Microsoft, Inworld, xAI, and Prime Intellect, CoreWeave and Crusoe through OpenRouter.'
        );
    });
});

describe('the requests that carry what was said refuse without it', () => {
    it('LLM, judge and voice send nothing, and never ask for a token', async () => {
        const fetchImpl = vi.fn(async () => new Response('{}', { status: 200 }));
        const llm = new CloudLlmProvider({ provider: 'anthropic', model: 'm', fetchImpl });
        await expect(llm.complete([{ role: 'user', content: 'hello' }])).rejects.toBeInstanceOf(CloudConsentRequiredError);
        const judge = new CloudJudge({ fetchImpl });
        await expect(judge.judge('trouble', 'hello')).rejects.toBeDefined();
        await expect(cloudContentToken()).rejects.toBeInstanceOf(CloudConsentRequiredError);
        expect(fetchImpl).not.toHaveBeenCalled();
        const tts = createCloudAloudTts('Leda');
        const fetchSpy = vi.spyOn(globalThis, 'fetch');
        await expect(tts.speak('hello')).rejects.toBeDefined();
        expect(fetchSpy).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
    });

    it('go once agreed', async () => {
        await setCloudConsent('agreed');
        expect(await cloudContentToken()).toBe('tok');
    });
});

const hosted = { provider: 'aloud', model: 'anthropic/claude', voice: null } as unknown as SessionSetup;
const settings = (over: Partial<AppSettings> = {}): AppSettings =>
    ({ sttEngine: 'aloud-gpt-transcribe', sparseSttEngine: null, voiceCommandsViaCloud: false, ...over }) as AppSettings;

describe('the start gate', () => {
    it('asks before sign-in, and Not now stops the start with no sign-in asked', async () => {
        H.token = null;
        H.sheet.mockResolvedValueOnce(null);
        expect(await ensureCloudAccess(hosted, settings())).toBe(false);
        expect(H.sheet).toHaveBeenCalledTimes(1);
        expect(H.signIn).not.toHaveBeenCalled();
    });

    it('goes on to sign-in once agreed, and asks nothing the next time', async () => {
        H.token = null;
        expect(await ensureCloudAccess(hosted, settings())).toBe(true);
        expect(H.signIn).toHaveBeenCalledTimes(1);
        H.token = 'tok';
        expect(await ensureCloudAccess(hosted, settings())).toBe(true);
        expect(H.sheet).toHaveBeenCalledTimes(1);
    });

    it('offers a free voice where the hosted voice is the only thing asking', async () => {
        H.web = false;
        H.freeVoice = { engine: 'browser', name: 'Samantha' };
        H.sheet.mockResolvedValueOnce('alternative');
        const voiceOnly = { provider: 'ollama', model: 'm', voice: 'aloud:Leda' } as unknown as SessionSetup;
        expect(await ensureCloudAccess(voiceOnly, settings({ sttEngine: 'whisper' }))).toBe(true);
        expect(voiceOnly.voice).toBe('browser:Samantha');
        expect(await cloudConsentAnswer()).toBeNull();
    });

    it('never asks a session that sends nothing to aloud cloud', async () => {
        H.web = false;
        const local = { provider: 'ollama', model: 'm', voice: null } as unknown as SessionSetup;
        expect(await ensureCloudAccess(local, settings({ sttEngine: 'whisper' }))).toBe(true);
        expect(H.sheet).not.toHaveBeenCalled();
    });

    it('asks once for voice commands on another provider, and starts either way', async () => {
        H.web = false;
        const local = { provider: 'ollama', model: 'm', voice: null } as unknown as SessionSetup;
        const optedIn = settings({ sttEngine: 'whisper', voiceCommandsViaCloud: true });
        H.sheet.mockResolvedValueOnce(null);
        expect(await ensureCloudAccess(local, optedIn)).toBe(true);
        expect(H.sheet.mock.calls[0]![0]).toContain('Voice commands');
        expect(await ensureCloudAccess(local, optedIn)).toBe(true);
        expect(H.sheet).toHaveBeenCalledTimes(1);
    });

    it('lets a noting circle whose only cloud leg is its narrator start, read only once agreed', async () => {
        H.web = false;
        const circle = {
            provider: 'aloud',
            model: 'm',
            voice: 'aloud:vega',
            notingParticipants: [{ type: 'sound' }],
        } as unknown as SessionSetup;
        const s = settings({ sparseSttEngine: 'whisper' });
        expect(sessionNeedsCloud(circle, s, false, 'noting')).toBe(false);
        H.sheet.mockResolvedValueOnce(null);
        expect(await ensureCloudAccess(circle, s, 'noting')).toBe(true);
        expect(await narratorSilencedForCloud(circle, s, 'noting')).toBe(true);
        // Turned down once, it isn't asked at every Begin.
        expect(await ensureCloudAccess(circle, s, 'noting')).toBe(true);
        expect(H.sheet).toHaveBeenCalledTimes(1);
        await setCloudConsent('agreed');
        expect(await narratorSilencedForCloud(circle, s, 'noting')).toBe(false);
    });
});
