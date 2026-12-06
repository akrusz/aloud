/**
 * KvStorage for the iOS app. Not @capacitor/preferences (CapacitorKv, still
 * Android's): on iOS that is UserDefaults, which iCloud Backup, a computer
 * backup and a transfer to a new iPhone all carry whole, with no way to leave
 * a key out. Here each key lives in one of three places, kept by the app's own
 * DeviceStore plugin (DeviceStorePlugin.swift):
 *
 *   - secret: the sign-in token and own API keys, in the Keychain with a
 *     this-device-only accessibility, so no backup restores them elsewhere.
 *   - backup: what Android's backup carries when it is on (CARRIED, the
 *     sessions and their index), as files in a directory that is excluded
 *     from backup unless AppSettings.deviceBackup turns it on.
 *   - device: everything else (the age tier, the live-session pointer, any key
 *     added later), files in a directory always excluded from backup.
 *
 * Before its first answer it moves whatever an older build left in
 * Preferences (migrateFromPreferences), and sets the backup directory's
 * exclusion from the stored settings, as again whenever they are written.
 * dev-docs/mobile.md, "Device backup".
 */

import { Preferences } from '@capacitor/preferences';
import { registerPlugin } from '@capacitor/core';

import type { KvStorage } from '../../../src/platform/storage.js';

export type Area = 'secret' | 'backup' | 'device';

/** CapacitorKv's prefix, under which an older build kept everything. */
const PREFIX = 'aloud:';
const SETTINGS_KEY = 'app:settings';
const SESSION_PREFIX = 'session:';
const ACTIVE_SESSION_KEY = 'session:active';
const TOKEN_KEY = 'server:token';
const API_KEY_PREFIX = 'apikey:';

/** Beside the sessions: settings, and the tips already seen. The same list as
 *  DeviceBackupAgent.java's CARRIED, so both phones back up the same things
 *  (tests/device-backup.test.ts holds them together). A key added here moves
 *  to another area on iOS, which strands what it holds (areaFor). */
export const CARRIED: ReadonlySet<string> = new Set([
    SETTINGS_KEY,
    'preview:setup',
    'aloud-setup-yours',
    'model-picks-off-shortlist',
    'aloud-client-id',
    'aloud-index-guide-done',
    'aloud-tour-dismissed',
    'aloud-tour-quiet',
    'aloud-narrator-notice-seen',
    'aloud-setup-voice-hints',
    'aloud-easy-setup-seen',
]);

/**
 * Where a key lives. A key that changes area strands the value already stored
 * under the old one: give it a move of its own, as migrateFromPreferences is.
 */
export function areaFor(key: string): Area {
    if (key === TOKEN_KEY || key.startsWith(API_KEY_PREFIX)) return 'secret';
    if (CARRIED.has(key)) return 'backup';
    if (key.startsWith(SESSION_PREFIX) && key !== ACTIVE_SESSION_KEY) return 'backup';
    return 'device';
}

/** Whether stored settings (JSON, or null when none) turn backup on. Missing
 *  or unreadable means off, the default, as DeviceBackupAgent.isOn has it. */
export function backupOn(settingsJson: string | null): boolean {
    if (settingsJson === null) return false;
    try {
        return (JSON.parse(settingsJson) as { deviceBackup?: unknown } | null)?.deviceBackup === true;
    } catch {
        return false;
    }
}

/** DeviceStorePlugin.swift's methods. */
export interface DeviceStore {
    get(options: { area: Area; key: string }): Promise<{ value: string | null }>;
    set(options: { area: Area; key: string; value: string }): Promise<void>;
    remove(options: { area: Area; key: string }): Promise<void>;
    keys(options: { area: Area }): Promise<{ keys: string[] }>;
    /** Lets the backup directory into backups, or keeps it out. */
    setBackedUp(options: { on: boolean }): Promise<void>;
}

/** The slice of @capacitor/preferences the move reads. */
export interface LegacyStore {
    get(options: { key: string }): Promise<{ value: string | null }>;
    remove(options: { key: string }): Promise<void>;
    keys(): Promise<{ keys: string[] }>;
}

const AREAS: readonly Area[] = ['secret', 'backup', 'device'];

/**
 * Move every entry an older build kept in Preferences to its area, one key at
 * a time: copy, read back, and only then remove the old entry. A kill at any
 * point leaves each key either still in Preferences, to be moved by the next
 * launch, or already moved. A value already in its area wins over the old
 * one, since only a write since the copy can have put a different one there.
 * Answers the keys it could not move, still in Preferences.
 */
export async function migrateFromPreferences(store: DeviceStore, legacy: LegacyStore): Promise<Set<string>> {
    const left = new Set<string>();
    let keys: string[];
    try {
        ({ keys } = await legacy.keys());
    } catch {
        return left; // all still there, for the next launch to move
    }
    for (const raw of keys) {
        if (!raw.startsWith(PREFIX)) continue;
        const key = raw.slice(PREFIX.length);
        try {
            const area = areaFor(key);
            const { value } = await legacy.get({ key: raw });
            if (value !== null && (await store.get({ area, key })).value === null) {
                await store.set({ area, key, value });
                if ((await store.get({ area, key })).value !== value) throw new Error(`${key} did not read back`);
            }
            await legacy.remove({ key: raw });
        } catch {
            left.add(key);
        }
    }
    return left;
}

class IosKv implements KvStorage {
    private prepared: Promise<Set<string>> | null = null;
    private backedUp: boolean | null = null;

    constructor(
        private readonly store: DeviceStore,
        private readonly legacy: LegacyStore
    ) {}

    /** Keys the move left in Preferences, read from there until written or
     *  deleted here, so a failed move never shows as a missing value. */
    private ready(): Promise<Set<string>> {
        return (this.prepared ??= (async () => {
            const left = await migrateFromPreferences(this.store, this.legacy);
            const settings = await this.store.get({ area: 'backup', key: SETTINGS_KEY });
            await this.follow(settings.value, true);
            return left;
        })());
    }

    private async follow(settingsJson: string | null, always = false): Promise<void> {
        const on = backupOn(settingsJson);
        if (!always && on === this.backedUp) return;
        await this.store.setBackedUp({ on });
        this.backedUp = on;
    }

    async get(key: string): Promise<string | null> {
        const left = await this.ready();
        const { value } = await this.store.get({ area: areaFor(key), key });
        if (value === null && left.has(key)) return (await this.legacy.get({ key: PREFIX + key })).value;
        return value;
    }

    async set(key: string, value: string): Promise<void> {
        await this.ready();
        await this.store.set({ area: areaFor(key), key, value });
        if (key === SETTINGS_KEY) await this.follow(value);
    }

    async delete(key: string): Promise<void> {
        const left = await this.ready();
        await this.store.remove({ area: areaFor(key), key });
        if (left.delete(key)) await this.legacy.remove({ key: PREFIX + key });
        if (key === SETTINGS_KEY) await this.follow(null);
    }

    async keys(): Promise<string[]> {
        const left = await this.ready();
        const all = new Set(left);
        for (const area of AREAS) for (const key of (await this.store.keys({ area })).keys) all.add(key);
        return [...all];
    }

    async clear(): Promise<void> {
        for (const key of await this.keys()) await this.delete(key);
    }
}

export function createIosKv(store: DeviceStore, legacy: LegacyStore): KvStorage {
    return new IosKv(store, legacy);
}

// One for the app: every createKv() caller shares the move and the backup
// flag. Never `await` or resolve a promise with the plugin: a Capacitor plugin
// proxy answers every property read, `then` included (screen-dim.ts).
let shared: KvStorage | null = null;

export function iosKv(): KvStorage {
    return (shared ??= createIosKv(registerPlugin<DeviceStore>('DeviceStore'), Preferences));
}
