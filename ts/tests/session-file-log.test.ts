import { describe, it, expect, beforeEach, vi } from 'vitest';

const flag = { on: true, desktop: false, phone: false };
const { saveTextFile } = vi.hoisted(() => ({
    saveTextFile: vi.fn(async (_filename: string, _text: string, _mimeType: string) => {}),
}));
vi.mock('../ui/src/dev-mode.js', () => ({ isSessionFilesDebug: () => flag.on }));
vi.mock('../ui/src/is-desktop.js', () => ({ isTauri: () => flag.desktop, isCapacitor: () => flag.phone }));
vi.mock('../ui/src/file-export.js', () => ({ saveTextFile }));

import { downloadSessionFile } from '../ui/src/session-file-log.js';
import type { SessionState } from '../src/facilitation/index.js';

const state = {
    sessionId: 'abc123',
    exchanges: [{ role: 'user', content: 'there is a warmth' }],
    notes: 'Warmth in the chest',
    run: { build: '2.22.0' },
} as unknown as SessionState;

describe('session file log', () => {
    beforeEach(() => {
        flag.on = true;
        flag.desktop = false;
        flag.phone = false;
        saveTextFile.mockClear();
    });

    it('downloads nothing with the flag off', () => {
        flag.on = false;
        downloadSessionFile(state);
        expect(saveTextFile).not.toHaveBeenCalled();
    });

    it('downloads the saved state as pretty JSON in a browser', () => {
        downloadSessionFile(state);
        expect(saveTextFile).toHaveBeenCalledTimes(1);
        const [filename, text, mimeType] = saveTextFile.mock.calls[0]!;
        expect(filename).toBe('aloud-session-abc123.json');
        expect(mimeType).toBe('application/json');
        expect(text).toBe(JSON.stringify(state, null, 2));
        expect(JSON.parse(text)).toEqual(state);
    });

    it('downloads nothing in the desktop shell or a phone app', () => {
        flag.desktop = true;
        downloadSessionFile(state);
        flag.desktop = false;
        flag.phone = true;
        downloadSessionFile(state);
        expect(saveTextFile).not.toHaveBeenCalled();
    });

    it('logs a failed download without throwing', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        saveTextFile.mockRejectedValueOnce(new Error('blocked'));
        expect(() => downloadSessionFile(state)).not.toThrow();
        await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('Session file download failed', expect.any(Error)));
        warn.mockRestore();
    });
});
