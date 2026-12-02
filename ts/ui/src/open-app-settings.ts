/**
 * Open this app's page in the phone's settings, where a denied mic is allowed
 * again (micDeniedRoute in mic-check.ts): Android's App info page, iOS's page
 * in Settings (AppSettingsPlugin.java / .swift, local to the apps).
 */

import { capacitorPlatform } from './is-desktop.js';

interface AppSettingsPlugin {
    open(): Promise<void>;
}

// Never `await` or resolve a promise with this: a Capacitor plugin proxy
// answers every property read, `then` included (screen-dim.ts).
let plugin: AppSettingsPlugin | null = null;

/** False where there is no such page, the plugin is missing or the page would
 *  not open. Never throws: the button it sits behind just does nothing. */
export async function openAppSettings(): Promise<boolean> {
    try {
        if (capacitorPlatform() === 'web') return false;
        plugin ??= (await import('@capacitor/core')).registerPlugin<AppSettingsPlugin>('AppSettings');
        await plugin.open();
        return true;
    } catch {
        return false;
    }
}
