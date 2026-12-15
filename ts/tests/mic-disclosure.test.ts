/**
 * The card before Android's first mic prompt (meditation-pal-sjvu): shown only
 * while the system can still ask, once, saying where the session's speech
 * goes; dismissing it calls the start off rather than counting as consent.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const H = vi.hoisted(() => ({
    state: 'prompt' as string,
    request: vi.fn(async () => ({ speechRecognition: 'granted' })),
    kv: new Map<string, string>(),
    dialog: vi.fn(async (_message: string, _choices: unknown, _opts: unknown): Promise<string | null> => 'continue'),
    stt: 'capacitor' as string,
    consented: true,
    askConsent: vi.fn(async (_ask?: { lead?: string }): Promise<boolean> => true),
}));

vi.mock('@capacitor-community/speech-recognition', () => ({
    SpeechRecognition: {
        checkPermissions: async () => ({ speechRecognition: H.state }),
        requestPermissions: H.request,
    },
}));
vi.mock('../ui/src/state.js', () => ({
    sharedKv: {
        get: async (k: string) => H.kv.get(k) ?? null,
        set: async (k: string, v: string) => void H.kv.set(k, v),
    },
}));
vi.mock('../ui/src/app-settings.js', () => ({ loadAppSettings: async () => ({}) }));
vi.mock('../ui/src/adapters/stt-picker.js', () => ({
    sttChoiceForMode: () => H.stt,
    notingStillWorksLine: () => 'NOTING',
    isHostedSttChoice: (c: string) => c.startsWith('aloud-'),
}));
vi.mock('../ui/src/app-mode.js', () => ({ isWebMode: () => true }));
vi.mock('../ui/src/dialog.js', () => ({ choiceDialog: H.dialog }));
vi.mock('../ui/src/cloud-consent.js', () => ({
    cloudConsentGiven: async () => H.consented,
    askCloudConsent: H.askConsent,
}));

import { ensureMicPermission, micGrantHeld } from '../ui/src/mic-permission.js';
import { discloseMicUse, micDisclosureText } from '../ui/src/mic-disclosure.js';

beforeEach(() => {
    (globalThis as unknown as { window: unknown }).window = {
        Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
    };
    H.state = 'prompt';
    H.stt = 'capacitor';
    H.kv.clear();
    H.request.mockClear();
    H.dialog.mockClear();
    H.dialog.mockResolvedValue('continue');
    H.consented = true;
    H.askConsent.mockClear();
    H.askConsent.mockResolvedValue(true);
});
afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
});

describe('ensureMicPermission with a card before the ask', () => {
    it('shows it only while the system can still ask', async () => {
        const card = vi.fn(async () => true);
        H.state = 'granted';
        expect(await ensureMicPermission(card)).toBe(true);
        // Refused for good: the system shows nothing, so neither does the card.
        H.state = 'denied';
        H.request.mockResolvedValueOnce({ speechRecognition: 'denied' });
        expect(await ensureMicPermission(card)).toBe(false);
        expect(card).not.toHaveBeenCalled();
        for (const state of ['prompt', 'prompt-with-rationale']) {
            H.state = state;
            await ensureMicPermission(card);
        }
        expect(card).toHaveBeenCalledTimes(2);
    });

    it('asks the system after the card, and not at all when it was dismissed', async () => {
        expect(await ensureMicPermission(async () => true)).toBe(true);
        expect(H.request).toHaveBeenCalledTimes(1);
        expect(await ensureMicPermission(async () => false)).toBe('cancelled');
        expect(H.request).toHaveBeenCalledTimes(1);
    });

    it('is not asked off Android', async () => {
        (globalThis as unknown as { window: unknown }).window = {
            Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
        };
        const card = vi.fn(async () => true);
        expect(await ensureMicPermission(card)).toBeNull();
        expect(card).not.toHaveBeenCalled();
    });
});

describe('micGrantHeld', () => {
    it('reads the grant without asking, true only when it is held', async () => {
        H.state = 'granted';
        expect(await micGrantHeld()).toBe(true);
        for (const state of ['prompt', 'prompt-with-rationale', 'denied']) {
            H.state = state;
            expect(await micGrantHeld()).toBe(false);
        }
        expect(H.request).not.toHaveBeenCalled();
        expect(H.dialog).not.toHaveBeenCalled();
    });

    it('has nothing to say off Android', async () => {
        (globalThis as unknown as { window: unknown }).window = {
            Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
        };
        H.state = 'granted';
        expect(await micGrantHeld()).toBeNull();
    });
});

describe('discloseMicUse', () => {
    it("says the phone's recognizer for a built-in pick and aloud cloud for a hosted one", async () => {
        await discloseMicUse('noting');
        expect(H.dialog.mock.calls[0]![0]).toBe(micDisclosureText('device'));
        H.kv.clear();
        H.stt = 'aloud-gpt-transcribe';
        await discloseMicUse('exploration');
        expect(H.dialog.mock.calls[1]![0]).toBe(micDisclosureText('cloud'));
        expect(micDisclosureText('device')).toMatch(/Google/);
        expect(micDisclosureText('cloud')).toMatch(/aloud cloud/);
    });

    it('shows once, after its button', async () => {
        expect(await discloseMicUse('noting')).toBe(true);
        expect(await discloseMicUse('noting')).toBe(true);
        expect(H.dialog).toHaveBeenCalledTimes(1);
    });

    it('takes a dismissal as no, and shows again next time', async () => {
        H.dialog.mockResolvedValueOnce(null);
        expect(await discloseMicUse('noting')).toBe(false);
        expect(await discloseMicUse('noting')).toBe(true);
        expect(H.dialog).toHaveBeenCalledTimes(2);
    });
});

describe('discloseMicUse before aloud cloud is agreed to', () => {
    beforeEach(() => {
        H.consented = false;
    });

    it('is the consent sheet when the speech goes to aloud cloud, and once agreed, done', async () => {
        H.stt = 'aloud-gpt-transcribe';
        expect(await discloseMicUse('exploration')).toBe(true);
        expect(H.askConsent).toHaveBeenCalledWith({ notNow: 'NOTING' });
        expect(H.dialog).not.toHaveBeenCalled();
        expect(await discloseMicUse('exploration')).toBe(true);
        expect(H.askConsent).toHaveBeenCalledTimes(1);
    });

    it("leads with the phone's recognizer where that hears and aloud cloud does the rest", async () => {
        await discloseMicUse('exploration', true);
        expect(H.askConsent).toHaveBeenCalledWith({ lead: micDisclosureText('device'), notNow: 'NOTING' });
        expect(H.dialog).not.toHaveBeenCalled();
    });

    it('takes Not now as a dismissal: no system prompt, and it asks again next time', async () => {
        H.askConsent.mockResolvedValueOnce(false);
        expect(await discloseMicUse('exploration', true)).toBe(false);
        expect(await discloseMicUse('exploration', true)).toBe(true);
        expect(H.askConsent).toHaveBeenCalledTimes(2);
    });

    it("is the plain card where nothing asked needs aloud cloud, leaving consent to the start's gate", async () => {
        await discloseMicUse('noting');
        expect(H.askConsent).not.toHaveBeenCalled();
        expect(H.dialog.mock.calls[0]![0]).toBe(micDisclosureText('device'));
    });
});
