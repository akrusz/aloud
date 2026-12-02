/**
 * ios-kv.ts, the iOS app's store: each key in its area (the Keychain for the
 * sign-in and own keys, a backed-up-only-when-on directory for what Android's
 * backup carries, a never-backed-up one for the rest); the one-time move out
 * of Preferences (UserDefaults), safe against a kill at any step; and the
 * backup directory's flag following AppSettings.deviceBackup.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@capacitor/preferences', () => ({ Preferences: {} }));
vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({}) }));

import {
    CARRIED,
    areaFor,
    backupOn,
    createIosKv,
    migrateFromPreferences,
    type Area,
    type DeviceStore,
    type LegacyStore,
} from '../ui/src/adapters/ios-kv.js';

/** What survives a kill: the three areas, UserDefaults, and the flag. */
interface Disk {
    areas: Record<Area, Map<string, string>>;
    prefs: Map<string, string>;
    backedUp: boolean | null;
}

function disk(prefs: Record<string, string> = {}): Disk {
    return {
        areas: { secret: new Map(), backup: new Map(), device: new Map() },
        prefs: new Map(Object.entries(prefs)),
        backedUp: null,
    };
}

type Op = { op: string; area?: Area; key: string };

interface Launch {
    store: DeviceStore;
    legacy: LegacyStore;
    log: Op[];
}

/**
 * The native side over a Disk. `killAt` ends the process at the n-th call
 * that changes something: before it takes effect, or (`after`) once it has
 * but before it answers. Every call after that fails, as nothing more runs.
 */
function launch(d: Disk, killAt = Infinity, after = false): Launch {
    const log: Op[] = [];
    let writes = 0;
    let dead = false;
    function step<T>(entry: Op, write: (() => void) | null, answer: () => T): Promise<T> {
        if (dead) return Promise.reject(new Error('process gone'));
        log.push(entry);
        if (write) {
            writes++;
            if (writes === killAt) {
                dead = true;
                if (after) write();
                return Promise.reject(new Error('killed'));
            }
            write();
        }
        return Promise.resolve(answer());
    }
    const store: DeviceStore = {
        get: ({ area, key }) => step({ op: 'get', area, key }, null, () => ({ value: d.areas[area].get(key) ?? null })),
        set: ({ area, key, value }) => step({ op: 'set', area, key }, () => void d.areas[area].set(key, value), () => {}),
        remove: ({ area, key }) => step({ op: 'remove', area, key }, () => void d.areas[area].delete(key), () => {}),
        keys: ({ area }) => step({ op: 'keys', area, key: '' }, null, () => ({ keys: [...d.areas[area].keys()] })),
        setBackedUp: ({ on }) => step({ op: 'flag', key: String(on) }, () => void (d.backedUp = on), () => {}),
    };
    const legacy: LegacyStore = {
        get: ({ key }) => step({ op: 'legacy-get', key }, null, () => ({ value: d.prefs.get(key) ?? null })),
        remove: ({ key }) => step({ op: 'legacy-remove', key }, () => void d.prefs.delete(key), () => {}),
        keys: () => step({ op: 'legacy-keys', key: '' }, null, () => ({ keys: [...d.prefs.keys()] })),
    };
    return { store, legacy, log };
}

const SESSION = JSON.stringify({ sessionId: 's1', exchanges: [{ role: 'user', content: 'hello' }] });

/** A TestFlight install from before: everything in UserDefaults. */
function oldInstall(): Record<string, string> {
    return {
        'aloud:server:token': 'tok-123',
        'aloud:apikey:openai': 'sk-open',
        'aloud:app:settings': JSON.stringify({ language: 'zh' }),
        'aloud:preview:setup': '{"meditationType":"noting"}',
        'aloud:aloud-index-guide-done': '1',
        'aloud:session:index': '["s1","s2"]',
        'aloud:session:s1': SESSION,
        'aloud:session:s2': '{"sessionId":"s2"}',
        'aloud:session:active': 's2',
        'aloud:ageTier': 'adult',
        // Another plugin's entry in the same UserDefaults, left alone.
        'other:thing': 'x',
    };
}

/** Where the old install's entries belong. */
const MOVED: Record<Area, Record<string, string>> = {
    secret: { 'server:token': 'tok-123', 'apikey:openai': 'sk-open' },
    backup: {
        'app:settings': JSON.stringify({ language: 'zh' }),
        'preview:setup': '{"meditationType":"noting"}',
        'aloud-index-guide-done': '1',
        'session:index': '["s1","s2"]',
        'session:s1': SESSION,
        'session:s2': '{"sessionId":"s2"}',
    },
    device: { 'session:active': 's2', ageTier: 'adult' },
};

function expectMoved(d: Disk): void {
    for (const area of ['secret', 'backup', 'device'] as const) {
        expect(Object.fromEntries(d.areas[area]), area).toEqual(MOVED[area]);
    }
    expect([...d.prefs.keys()]).toEqual(['other:thing']);
}

describe('areaFor', () => {
    it('puts the sign-in and own keys in the Keychain', () => {
        expect(areaFor('server:token')).toBe('secret');
        expect(areaFor('apikey:openai')).toBe('secret');
        expect(areaFor('apikey:elevenlabs')).toBe('secret');
    });

    it('lets backups carry what Android carries: settings, tips seen, the sessions', () => {
        for (const key of CARRIED) expect(areaFor(key), key).toBe('backup');
        expect(areaFor('session:index')).toBe('backup');
        expect(areaFor('session:2026-12-02T10:00:00Z-ab12')).toBe('backup');
    });

    it('keeps everything else on the phone, a key added later included', () => {
        for (const key of ['session:active', 'ageTier', 'storeVerifyNoticeShown', 'aloud-first-sit-follow-up', 'aloud-mic-disclosed', 'something-new']) {
            expect(areaFor(key), key).toBe('device');
        }
    });
});

describe('backupOn', () => {
    it('is on only when the stored settings say so', () => {
        expect(backupOn(JSON.stringify({ deviceBackup: true }))).toBe(true);
        expect(backupOn(JSON.stringify({ deviceBackup: false }))).toBe(false);
        expect(backupOn(JSON.stringify({ language: 'zh' }))).toBe(false);
        expect(backupOn(null)).toBe(false);
        expect(backupOn('not json')).toBe(false);
        expect(backupOn('null')).toBe(false);
    });
});

describe('migrateFromPreferences', () => {
    it('moves each entry to its area and empties UserDefaults of ours', async () => {
        const d = disk(oldInstall());
        const { store, legacy } = launch(d);
        expect(await migrateFromPreferences(store, legacy)).toEqual(new Set());
        expectMoved(d);
    });

    it('removes an old entry only once its copy has read back', async () => {
        const d = disk(oldInstall());
        const { store, legacy, log } = launch(d);
        await migrateFromPreferences(store, legacy);
        for (const key of Object.keys(oldInstall()).filter((k) => k.startsWith('aloud:'))) {
            const bare = key.slice('aloud:'.length);
            const set = log.findIndex((e) => e.op === 'set' && e.key === bare);
            const readBack = log.findIndex((e, i) => i > set && e.op === 'get' && e.key === bare);
            const removed = log.findIndex((e) => e.op === 'legacy-remove' && e.key === key);
            expect(set, key).toBeGreaterThanOrEqual(0);
            expect(readBack, key).toBeGreaterThan(set);
            expect(removed, key).toBeGreaterThan(readBack);
        }
    });

    it('ends in the same place whatever step a kill lands on, before or after it takes effect', async () => {
        const probe = launch(disk(oldInstall()));
        await migrateFromPreferences(probe.store, probe.legacy);
        const writes = probe.log.filter((e) => e.op === 'set' || e.op === 'legacy-remove').length;
        expect(writes).toBe(20); // ten entries: a copy and a removal each
        for (const after of [false, true]) {
            for (let n = 1; n <= writes; n++) {
                const d = disk(oldInstall());
                const first = launch(d, n, after);
                await migrateFromPreferences(first.store, first.legacy);
                // Nothing is lost at the moment of the kill.
                for (const area of ['secret', 'backup', 'device'] as const) {
                    for (const [key, value] of Object.entries(MOVED[area])) {
                        const held = d.areas[area].get(key) ?? d.prefs.get(`aloud:${key}`);
                        expect(held, `kill at ${n}${after ? ' after' : ''}: ${key}`).toBe(value);
                    }
                }
                const second = launch(d);
                expect(await migrateFromPreferences(second.store, second.legacy)).toEqual(new Set());
                expectMoved(d);
            }
        }
    });

    it('does nothing the second time', async () => {
        const d = disk(oldInstall());
        const first = launch(d);
        await migrateFromPreferences(first.store, first.legacy);
        const again = launch(d);
        await migrateFromPreferences(again.store, again.legacy);
        expect(again.log.filter((e) => e.op !== 'legacy-keys')).toEqual([]);
        expectMoved(d);
    });

    it('keeps a value already in its area over the old one', async () => {
        const d = disk({ 'aloud:server:token': 'tok-old' });
        d.areas.secret.set('server:token', 'tok-new');
        const { store, legacy } = launch(d);
        await migrateFromPreferences(store, legacy);
        expect(d.areas.secret.get('server:token')).toBe('tok-new');
        expect(d.prefs.size).toBe(0);
    });

    it('leaves an entry whose copy fails where it is, and answers it', async () => {
        const d = disk({ 'aloud:server:token': 'tok-123', 'aloud:ageTier': 'adult' });
        const { store, legacy } = launch(d);
        const failing: DeviceStore = {
            ...store,
            set: (o) => (o.area === 'secret' ? Promise.reject(new Error('errSecInteractionNotAllowed')) : store.set(o)),
        };
        expect(await migrateFromPreferences(failing, legacy)).toEqual(new Set(['server:token']));
        expect(d.prefs.get('aloud:server:token')).toBe('tok-123');
        expect(d.areas.device.get('ageTier')).toBe('adult');
    });
});

describe('the iOS store', () => {
    it('answers from the areas after the move, and lists every key once', async () => {
        const d = disk(oldInstall());
        const { store, legacy } = launch(d);
        const kv = createIosKv(store, legacy);
        expect(await kv.get('server:token')).toBe('tok-123');
        expect(await kv.get('session:s1')).toBe(SESSION);
        expect(await kv.get('ageTier')).toBe('adult');
        expect((await kv.keys()).sort()).toEqual(
            [...Object.keys(MOVED.secret), ...Object.keys(MOVED.backup), ...Object.keys(MOVED.device)].sort()
        );
        await kv.set('apikey:anthropic', 'sk-ant');
        expect(d.areas.secret.get('apikey:anthropic')).toBe('sk-ant');
        await kv.delete('server:token');
        expect(d.areas.secret.has('server:token')).toBe(false);
        await kv.clear();
        expect([...d.areas.secret.keys(), ...d.areas.backup.keys(), ...d.areas.device.keys()]).toEqual([]);
        expect([...d.prefs.keys()]).toEqual(['other:thing']);
    });

    it('waits for the move before its first answer', async () => {
        const d = disk({ 'aloud:app:settings': '{"language":"zh"}' });
        const { store, legacy, log } = launch(d);
        const kv = createIosKv(store, legacy);
        await Promise.all([kv.get('app:settings'), kv.set('ageTier', 'adult')]);
        const firstOwn = log.findIndex((e) => e.key === 'ageTier');
        const lastMove = log.findIndex((e) => e.op === 'legacy-remove');
        expect(firstOwn).toBeGreaterThan(lastMove);
    });

    it('reads a key the move could not take from where it still is, until it is written or deleted', async () => {
        const d = disk({ 'aloud:server:token': 'tok-123', 'aloud:apikey:openai': 'sk-open' });
        const { store, legacy } = launch(d);
        let kvStarted = false;
        const failing: DeviceStore = {
            ...store,
            set: (o) => (o.area === 'secret' && !kvStarted ? Promise.reject(new Error('locked')) : store.set(o)),
        };
        const kv = createIosKv(failing, legacy);
        expect(await kv.get('server:token')).toBe('tok-123');
        expect((await kv.keys()).sort()).toEqual(['apikey:openai', 'server:token']);
        kvStarted = true;
        await kv.delete('server:token');
        expect(await kv.get('server:token')).toBeNull();
        expect(d.prefs.has('aloud:server:token')).toBe(false);
        await kv.set('apikey:openai', 'sk-new');
        expect(await kv.get('apikey:openai')).toBe('sk-new');

        // The next launch moves nothing stale over the newer value, and brings
        // back nothing deleted.
        const next = launch(d);
        expect(await createIosKv(next.store, next.legacy).get('apikey:openai')).toBe('sk-new');
        expect(d.prefs.size).toBe(0);
        expect(d.areas.secret.has('server:token')).toBe(false);
    });

    it('sets the backup flag from the stored settings as it opens: off unless they say on', async () => {
        for (const [settings, on] of [
            [undefined, false],
            [JSON.stringify({ language: 'zh' }), false],
            [JSON.stringify({ deviceBackup: true }), true],
        ] as const) {
            const d = disk();
            if (settings) d.areas.backup.set('app:settings', settings);
            const { store, legacy } = launch(d);
            await createIosKv(store, legacy).get('ageTier');
            expect(d.backedUp, String(settings)).toBe(on);
        }
    });

    it('follows the switch whenever the settings are written, and turns off with them gone', async () => {
        const d = disk();
        const { store, legacy, log } = launch(d);
        const kv = createIosKv(store, legacy);
        await kv.set('app:settings', JSON.stringify({ deviceBackup: true }));
        expect(d.backedUp).toBe(true);
        await kv.set('app:settings', JSON.stringify({ deviceBackup: true, language: 'zh' }));
        expect(log.filter((e) => e.op === 'flag').map((e) => e.key)).toEqual(['false', 'true']);
        await kv.set('app:settings', JSON.stringify({ deviceBackup: false }));
        expect(d.backedUp).toBe(false);
        await kv.set('app:settings', JSON.stringify({ deviceBackup: true }));
        await kv.delete('app:settings');
        expect(d.backedUp).toBe(false);
        await kv.set('preview:setup', '{}');
        expect(log.filter((e) => e.op === 'flag')).toHaveLength(5);
    });
});
