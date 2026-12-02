/**
 * Pick the KvStorage backend for the current runtime:
 *
 *   - iOS app       → the app's DeviceStore plugin (ios-kv.ts): the Keychain
 *                     for the sign-in and own keys, files for the rest, kept
 *                     out of backups unless Settings lets them in.
 *   - Android app   → CapacitorKv (durable SharedPreferences, which
 *                     DeviceBackupAgent.java filters for Android's backup).
 *   - Everything else → LocalStorageKv (web, Tauri webview, browsers).
 *
 * Not the WebView's localStorage in the apps, which WebKit can evict. All
 * honour the same async contract, so callers never branch on platform. A bare
 * Node context (no localStorage, not native) throws by design - there's no
 * persistence there.
 */

import type { KvStorage } from '../../../src/platform/storage.js';
import { capacitorPlatform, isCapacitor } from '../is-desktop.js';
import { CapacitorKv } from './capacitor-kv.js';
import { iosKv } from './ios-kv.js';
import { LocalStorageKv } from './localstorage-kv.js';

export function createKv(): KvStorage {
    if (!isCapacitor()) return new LocalStorageKv();
    return capacitorPlatform() === 'ios' ? iosKv() : new CapacitorKv();
}
