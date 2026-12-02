/**
 * open-app-settings.ts: "Open phone settings" asks the apps' own AppSettings
 * plugin, and where there is none, or it fails, the button does nothing
 * rather than throw.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const H = vi.hoisted(() => ({
    open: vi.fn(async () => {}),
    registered: [] as string[],
}));
vi.mock('@capacitor/core', () => ({
    registerPlugin: (name: string) => {
        H.registered.push(name);
        return { open: H.open };
    },
}));

function onPlatform(platform: 'ios' | 'android' | null): void {
    vi.stubGlobal(
        'window',
        platform ? { Capacitor: { isNativePlatform: () => true, getPlatform: () => platform } } : {}
    );
}

async function fresh() {
    vi.resetModules();
    return import('../ui/src/open-app-settings.js');
}

describe('openAppSettings', () => {
    beforeEach(() => {
        H.open.mockReset();
        H.open.mockImplementation(async () => {});
        H.registered.length = 0;
    });
    afterEach(() => vi.unstubAllGlobals());

    it('opens the page through the AppSettings plugin in either app', async () => {
        for (const platform of ['ios', 'android'] as const) {
            onPlatform(platform);
            const { openAppSettings } = await fresh();
            expect(await openAppSettings()).toBe(true);
        }
        expect(H.registered).toEqual(['AppSettings', 'AppSettings']);
        expect(H.open).toHaveBeenCalledTimes(2);
    });

    it('does nothing outside the apps', async () => {
        onPlatform(null);
        const { openAppSettings } = await fresh();
        expect(await openAppSettings()).toBe(false);
        expect(H.registered).toEqual([]);
    });

    it('answers false, without throwing, when the plugin is missing or the page will not open', async () => {
        onPlatform('ios');
        const { openAppSettings } = await fresh();
        H.open.mockRejectedValueOnce(Object.assign(new Error('"AppSettings" plugin is not implemented on ios'), { code: 'UNIMPLEMENTED' }));
        expect(await openAppSettings()).toBe(false);
        H.open.mockRejectedValueOnce(new Error('Could not open Settings'));
        expect(await openAppSettings()).toBe(false);
    });
});
