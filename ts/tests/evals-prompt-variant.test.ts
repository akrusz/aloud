import { describe, expect, it } from 'vitest';

import { applyVariant, variantReplaces } from '../evals/prompt.js';

describe('prompt variants', () => {
    const shipped = 'First.\n\nDeepening:\nDo less.\n\nLast.';

    it('appends a plain variant as the last paragraph', () => {
        expect(applyVariant(shipped, 'A note.')).toBe(`${shipped}\n\nA note.`);
        expect(variantReplaces('A note.')).toBeUndefined();
    });

    it('swaps shipped text for a replacing variant, and leaves a prompt without it alone', () => {
        const note = '--- replace\nDeepening:\nDo less.\n--- with\nDeepening:\nSay $1 less.';
        expect(variantReplaces(note)).toBe('Deepening:\nDo less.');
        expect(applyVariant(shipped, note)).toBe('First.\n\nDeepening:\nSay $1 less.\n\nLast.');
        expect(applyVariant('Another mode.', note)).toBe('Another mode.');
    });

    it('deletes shipped text when nothing follows "--- with", as the runner trims the file', () => {
        const note = '--- replace\n\nDeepening:\nDo less.\n--- with';
        expect(variantReplaces(note)).toBe('\nDeepening:\nDo less.');
        expect(applyVariant(shipped, note)).toBe('First.\n\n\nLast.');
    });

    it('refuses a replacement with no "--- with" line instead of appending its markers', () => {
        expect(() => applyVariant(shipped, '--- replace\nDeepening:\nDo less.')).toThrow(/--- with/);
    });
});
