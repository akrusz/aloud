import { describe, expect, it } from 'vitest';
import { absorbRepair } from '../ui/src/settings-undo.js';

const snap = (s: Record<string, unknown>, prefs: Record<string, unknown> = {}): string => JSON.stringify({ s, prefs });

describe("a repair made as Settings opens joins Undo's entry snapshot", () => {
    it('takes the field the repair filled in', () => {
        const entry = snap({ defaultModel: '', themeMode: 'auto' });
        const after = snap({ defaultModel: 'a-model', themeMode: 'auto' });
        expect(absorbRepair(entry, entry, after)).toBe(after);
    });

    it("leaves a change the person made before it to be undone", () => {
        const entry = snap({ defaultModel: 'a', ttsRate: 1 }, { verbosity: 'low' });
        const changed = snap({ defaultModel: 'a', ttsRate: 1.2 }, { verbosity: 'high' });
        const repaired = snap({ defaultModel: 'b', ttsRate: 1.2 }, { verbosity: 'high' });
        expect(absorbRepair(entry, changed, repaired)).toBe(snap({ defaultModel: 'b', ttsRate: 1 }, { verbosity: 'low' }));
    });

    it('drops a field the repair removed', () => {
        const entry = snap({ defaultVoice: 'gone', themeMode: 'auto' });
        expect(absorbRepair(entry, entry, snap({ themeMode: 'auto' }))).toBe(snap({ themeMode: 'auto' }));
    });
});
