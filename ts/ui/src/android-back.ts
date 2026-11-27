/**
 * Android hardware/gesture back → in-app navigation.
 *
 * Without a listener, Capacitor's default back handling exits the activity,
 * losing in-app history. A press first closes the overlay on top, if one is
 * open (overlay-stack.ts: the modals, dialogs, pickers, the session info
 * panel, the More sheet, the tours, the end-session confirm, the dimmed
 * screen), and does nothing else. With none open it goes through
 * `history.back()`, into the app's popstate handler (app.ts), which mid-session
 * opens the end-session confirm; from the root view it backgrounds the app.
 * iOS has no back button; the listener simply never fires there.
 *
 * Dynamic import so web/desktop bundles don't pull the plugin (mirrors
 * wakelock.ts).
 */

import { isCapacitor } from './is-desktop.js';
import { dismissTopOverlay } from './overlay-stack.js';

export interface BackActions {
    back(): void;
    minimize(): void;
}

/** One press of back. */
export function onBackPress(canGoBack: boolean, actions: BackActions): void {
    if (dismissTopOverlay()) return;
    if (canGoBack) actions.back();
    else actions.minimize();
}

export function initAndroidBack(): void {
    if (!isCapacitor()) return;
    void (async () => {
        const { App } = await import('@capacitor/app');
        await App.addListener('backButton', ({ canGoBack }) =>
            onBackPress(canGoBack, {
                back: () => window.history.back(),
                minimize: () => void App.minimizeApp(),
            })
        );
    })();
}
