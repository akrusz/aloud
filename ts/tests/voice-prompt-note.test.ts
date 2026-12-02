import { describe, it, expect } from 'vitest';
import { NOVELTY_VOICE_NOTE } from '../src/facilitation/novelty-voice.js';
import {
    hostedVoiceEntry,
    hostedVoicePromptNote,
    isNoveltyVoiceSession,
    voicePromptNote,
    type CloudVoice,
} from '../ui/src/voice-picker.js';

const hosted: CloudVoice[] = [
    { name: 'Harper', gender: 'female', default: true, promptNote: 'no Right' },
    { name: 'Leda', gender: 'female' },
];

describe('hostedVoicePromptNote', () => {
    it('resolves an explicit hosted pick', () => {
        expect(hostedVoicePromptNote('aloud:Harper', 'openai', hosted)).toBe('no Right');
        expect(hostedVoicePromptNote('aloud:Leda', 'aloud', hosted)).toBe('');
    });
    it('uses the catalog default when the hosted pipeline has no pick', () => {
        expect(hostedVoicePromptNote(null, 'aloud', hosted)).toBe('no Right');
        // No pick on a BYOK provider falls to browser TTS, never the hosted default.
        expect(hostedVoicePromptNote(null, 'openai', hosted)).toBe('');
    });
    it('never applies to browser or server voices', () => {
        expect(hostedVoicePromptNote('browser:Harper', 'aloud', hosted)).toBe('');
        expect(hostedVoicePromptNote('server:Harper', 'aloud', hosted)).toBe('');
    });
});

describe('voicePromptNote: the alien easter egg', () => {
    it("gives a Mac novelty voice the egg's note, from either list and under a suffixed name", () => {
        expect(voicePromptNote('server:Zarvox', 'openai', hosted, 'en')).toBe(NOVELTY_VOICE_NOTE);
        expect(voicePromptNote('browser:Bad News', 'aloud', hosted, 'en')).toBe(NOVELTY_VOICE_NOTE);
        expect(voicePromptNote('browser:Trinoids (English (United States))', 'aloud', hosted, 'en')).toBe(NOVELTY_VOICE_NOTE);
    });
    it('leaves every other session as it was', () => {
        expect(voicePromptNote('server:Samantha', 'openai', hosted, 'en')).toBe('');
        expect(voicePromptNote('aloud:Harper', 'openai', hosted, 'en')).toBe('no Right');
        expect(voicePromptNote(null, 'aloud', hosted, 'en')).toBe('no Right');
        expect(voicePromptNote('aloud:Whisper', 'aloud', hosted, 'en')).toBe('');
        expect(voicePromptNote('server:Zarvox', 'openai', hosted, 'zh-CN')).toBe('');
    });
});

describe('the alien easter egg on aloud cloud (XR-7)', () => {
    const withAlien: CloudVoice[] = [
        ...hosted,
        { name: 'XR-7', gender: 'androgynous', tier: 'value', novelty: true, promptNote: NOVELTY_VOICE_NOTE },
    ];

    it('counts an English session with the hosted novelty voice, and only that', () => {
        expect(isNoveltyVoiceSession('aloud:XR-7', 'en', withAlien)).toBe(true);
        expect(isNoveltyVoiceSession('aloud:XR-7', 'zh', withAlien)).toBe(false);
        // Before the catalog arrives, or from a server without it.
        expect(isNoveltyVoiceSession('aloud:XR-7', 'en')).toBe(false);
        expect(isNoveltyVoiceSession('aloud:Harper', 'en', withAlien)).toBe(false);
        expect(isNoveltyVoiceSession(null, 'en', withAlien)).toBe(false);
        // The Mac voices as before, with or without the catalog.
        expect(isNoveltyVoiceSession('server:Zarvox', 'en', withAlien)).toBe(true);
        expect(isNoveltyVoiceSession('server:Zarvox', 'en')).toBe(true);
    });

    it('takes the persona from the voice itself, the hosted path', () => {
        expect(hostedVoicePromptNote('aloud:XR-7', 'openai', withAlien)).toBe(NOVELTY_VOICE_NOTE);
        expect(voicePromptNote('aloud:XR-7', 'aloud', withAlien, 'en')).toBe(NOVELTY_VOICE_NOTE);
        expect(voicePromptNote(null, 'aloud', withAlien, 'en')).toBe('no Right');
    });
});

describe('hostedVoiceEntry: which voice speaks, and whether it takes whole replies', () => {
    const catalog: CloudVoice[] = [
        { name: 'Harper', gender: 'female', default: true, wholeReply: true },
        { name: 'Ethan', gender: 'male', wholeReply: true },
        { name: 'Leda', gender: 'female' },
    ];
    const whole = (voice: string | null, provider: string, list: CloudVoice[]) =>
        hostedVoiceEntry(voice, provider, list)?.wholeReply === true;

    it('follows an explicit pick, and the default on the hosted pipeline with none', () => {
        expect(whole('aloud:Ethan', 'openai', catalog)).toBe(true);
        expect(whole('aloud:Leda', 'aloud', catalog)).toBe(false);
        expect(whole(null, 'aloud', catalog)).toBe(true);
        expect(whole(null, 'openai', catalog)).toBe(false);
        expect(whole('browser:Harper', 'aloud', catalog)).toBe(false);
    });

    it('keeps every voice a sentence per request on an older server, which sends no flag, or before the catalog arrives', () => {
        const older: CloudVoice[] = [{ name: 'Harper', gender: 'female', default: true }];
        expect(whole('aloud:Harper', 'aloud', older)).toBe(false);
        expect(whole(null, 'aloud', older)).toBe(false);
        expect(whole('aloud:Harper', 'aloud', [])).toBe(false);
    });
});
