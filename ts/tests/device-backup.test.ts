/**
 * DeviceBackupAgent.java names, by string, the Preferences keys Android's
 * backup may carry and the setting that turns it on. Nothing would fail if the
 * TS side renamed one: the agent would quietly leave it out, or read backup as
 * off. Pins the names to the TS source, and keeps the secrets off the list.
 * The iOS store (ios-kv.ts) keeps its own copy of the list and the names it
 * routes by, held to the same.
 */
import { describe, it, expect, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_APP_SETTINGS } from '../ui/src/app-settings.js';
import { CARRIED as IOS_CARRIED, areaFor } from '../ui/src/adapters/ios-kv.js';

vi.mock('@capacitor/core', () => ({ registerPlugin: () => ({}) }));

const here = dirname(fileURLToPath(import.meta.url));
const agent = readFileSync(
    join(here, '../android/app/src/main/java/app/aloud/meditation/DeviceBackupAgent.java'),
    'utf8'
);

function constant(name: string): string {
    const m = agent.match(new RegExp(`\\b${name} = "([^"]+)"`));
    if (!m?.[1]) throw new Error(`${name} not found in DeviceBackupAgent.java`);
    return m[1];
}

function carried(): string[] {
    const list = agent.match(/CARRIED = new HashSet<>\(Arrays\.asList\(([\s\S]*?)\)\);/)?.[1];
    if (!list) throw new Error('CARRIED not found in DeviceBackupAgent.java');
    return [...list.matchAll(/"([^"]+)"|\b([A-Z_]+)\b/g)].map((m) => m[1] ?? constant(m[2] ?? ''));
}

function uiSource(dir = join(here, '../ui/src')): string {
    return readdirSync(dir)
        .map((name) => join(dir, name))
        .map((path) => (statSync(path).isDirectory() ? uiSource(path) : path.endsWith('.ts') ? readFileSync(path, 'utf8') : ''))
        .join('\n');
}

describe('DeviceBackupAgent.java', () => {
    const ui = uiSource();

    it('reads the Preferences under the prefix CapacitorKv writes', () => {
        expect(ui).toContain(`const PREFIX = '${constant('PREFIX')}';`);
    });

    it('reads the setting that turns backup on, off by default', () => {
        expect(constant('FLAG_FIELD')).toBe('deviceBackup');
        expect(DEFAULT_APP_SETTINGS.deviceBackup).toBe(false);
        expect(ui).toContain(`const KEY = '${constant('SETTINGS_KEY')}';`);
    });

    it('names the session store keys the session store writes', () => {
        const store = readFileSync(join(here, '../src/platform/session-store.ts'), 'utf8');
        expect(store).toContain(`const KEY_PREFIX = '${constant('SESSION_PREFIX')}';`);
        expect(store).toContain(`const INDEX_KEY = '${constant('SESSION_INDEX')}';`);
    });

    it('carries only keys the app still stores', () => {
        for (const key of carried()) expect(ui, key).toContain(`'${key}'`);
    });

    it('never carries the sign-in, own keys, the age tier or the live-session pointer', () => {
        expect(ui).toContain(`const TOKEN_KEY = 'server:token';`);
        expect(ui).toContain(`const KEY_PREFIX = 'apikey:';`);
        for (const key of carried()) {
            expect(key).not.toMatch(/^(server:|apikey:|session:)/);
            expect(['ageTier', 'storeVerifyNoticeShown']).not.toContain(key);
        }
    });
});

describe('ios-kv.ts', () => {
    const iosKv = readFileSync(join(here, '../ui/src/adapters/ios-kv.ts'), 'utf8');
    const ui = uiSource().replace(iosKv, '');

    it('backs up the same entries as Android', () => {
        expect([...IOS_CARRIED].sort()).toEqual(carried().sort());
    });

    it('routes by the names the app stores under', () => {
        const store = readFileSync(join(here, '../src/platform/session-store.ts'), 'utf8');
        for (const [name, owner] of [
            ['SETTINGS_KEY', `const KEY = '%';`],
            ['TOKEN_KEY', `const TOKEN_KEY = '%';`],
            ['API_KEY_PREFIX', `const KEY_PREFIX = '%';`],
            ['ACTIVE_SESSION_KEY', `const ACTIVE_SESSION_KEY = '%';`],
            ['PREFIX', `const PREFIX = '%';`],
        ] as const) {
            const value = iosKv.match(new RegExp(`const ${name} = '([^']+)';`))?.[1];
            expect(value, name).toBeTruthy();
            expect(ui, name).toContain(owner.replace('%', value!));
        }
        const sessions = iosKv.match(/const SESSION_PREFIX = '([^']+)';/)?.[1];
        expect(store).toContain(`const KEY_PREFIX = '${sessions}';`);
    });

    it('keeps the sign-in and own keys in the Keychain, and the age tier and live-session pointer out of backups', () => {
        expect(areaFor('server:token')).toBe('secret');
        expect(areaFor('apikey:anthropic')).toBe('secret');
        for (const key of ['ageTier', 'storeVerifyNoticeShown', 'session:active']) expect(areaFor(key)).toBe('device');
    });
});
