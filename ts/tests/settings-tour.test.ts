/**
 * Settings' tour (ui/src/tour/settings-tour.ts): a card for each section it
 * names, and copy that holds on the platform showing it. Where the cards sit
 * is checked by eye.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOPS, modelCardText, modelCardTitle, privacyCardText } from '../ui/src/tour/settings-tour.js';

describe('the settings tour', () => {
    it('stops only at sections the settings view renders', () => {
        const view = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../ui/src/views/settings.ts'), 'utf8');
        for (const stop of STOPS) expect(view).toContain(`<section class="settings-section" id="${stop.section}">`);
    });

    it('speaks of other providers only where the menu lists them, and of a computer only with Ollama', () => {
        expect(modelCardText(['aloud'])).not.toContain('others');
        expect(modelCardText(['aloud', 'anthropic', 'openai'])).toContain('The others use your own account with a provider.');
        expect(modelCardText(['aloud', 'anthropic'])).not.toContain('computer');
        expect(modelCardText(['aloud', 'ollama', 'claude_proxy', 'anthropic'])).toContain('your computer');
        expect(modelCardTitle(['aloud'])).toBe('AI model');
        expect(modelCardTitle(['aloud', 'anthropic'])).toBe('AI model and provider');
    });

    it('calls aloud cloud the default only where the app does not start on Ollama', () => {
        expect(modelCardText(['aloud'])).toContain('is the default');
        expect(modelCardText(['aloud', 'anthropic'])).toContain('is the default');
        expect(modelCardText(['aloud', 'ollama', 'anthropic'])).not.toContain('default');
    });

    it('says the phones can back transcripts up, which is not on by default', () => {
        expect(privacyCardText('web')).toBe('Session transcripts stay on this device. You can disable them entirely.');
        expect(privacyCardText('ios')).toBe('Session transcripts are saved on this device by default. You can turn that off, or also back them up to iCloud.');
        expect(privacyCardText('android')).toContain('back them up to Google');
    });
});
