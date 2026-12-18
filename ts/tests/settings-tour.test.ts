/**
 * Settings' tour (ui/src/tour/settings-tour.ts): a card for each section it
 * names, and copy that holds on the platform showing it. Where the cards sit
 * is checked by eye.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STOPS, modelCardText, privacyCardText } from '../ui/src/tour/settings-tour.js';

describe('the settings tour', () => {
    it('stops only at sections the settings view renders', () => {
        const view = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../ui/src/views/settings.ts'), 'utf8');
        for (const stop of STOPS) expect(view).toContain(`<section class="settings-section" id="${stop.section}">`);
    });

    it('speaks of other providers only where the menu lists them, and of a computer only with Ollama', () => {
        expect(modelCardText(['aloud'])).not.toContain('others');
        expect(modelCardText(['aloud', 'anthropic', 'openai'])).toContain('The others use your own account.');
        expect(modelCardText(['aloud', 'anthropic'])).not.toContain('computer');
        expect(modelCardText(['aloud', 'ollama', 'claude_proxy', 'anthropic'])).toContain('your computer');
    });

    it('says transcripts can leave the device only where the apps back them up', () => {
        expect(privacyCardText('web')).toBe('Session transcripts stay on this device. Turn saving off here.');
        for (const phone of ['ios', 'android'] as const) expect(privacyCardText(phone)).toContain('unless you back them up');
    });
});
