/**
 * What the last session here was begun with, so the first setup step's button
 * says "Same as last time" only where that is so: the setup is saved as it is
 * changed, begun or not.
 */

import { isStagedMode, type SessionSetup } from './settings.js';

interface Store {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
}

const KEY = 'last-begun';

/** The choices that make a session the kind it is. */
export function setupMark(setup: SessionSetup): string {
    const { meditationType: mode, intention } = setup;
    if (mode === 'noting') return JSON.stringify([mode]);
    if (isStagedMode(mode)) {
        return JSON.stringify([mode, intention, setup.feltSenseCheckins, setup.feltSensePace]);
    }
    return JSON.stringify([mode, intention, [...setup.focuses].sort(), [...setup.qualities].sort(), setup.directiveness]);
}

export async function loadLastBegun(kv: Store): Promise<string | null> {
    return (await kv.get(KEY)) ?? null;
}

export function saveLastBegun(kv: Store, setup: SessionSetup): void {
    void kv.set(KEY, setupMark(setup)).catch(() => {});
}
