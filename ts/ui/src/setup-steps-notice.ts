/**
 * Once, for someone who began sessions on the one-page setup screen and opens
 * the steps (setup-steps.ts) for the first time: the setup screen has changed,
 * and the old one is a switch in Settings' Advanced section.
 */

import { confirmDialog } from './dialog.js';
import { t } from './i18n.js';

interface Store {
    get(key: string): Promise<string | null>;
    set(key: string, value: string): Promise<void>;
}

const SHOWN_KEY = 'aloud-setup-steps-notice';

/** `lastBegun` (last-begun.ts) is kept only since the steps came: a device
 *  that has begun sessions but holds none has begun them on the old screen. */
export async function stepsNoticeDue(firstRun: boolean, lastBegun: string | null, kv: Store): Promise<boolean> {
    return !firstRun && lastBegun === null && !(await kv.get(SHOWN_KEY));
}

export async function showStepsNotice(kv: Store): Promise<void> {
    await kv.set(SHOWN_KEY, '1').catch(() => {});
    const go = await confirmDialog(t("We've updated the setup screen. The old one-page version is in Settings, under Advanced."), {
        okLabel: t('Open Settings'),
        cancelLabel: t('OK'),
        primary: 'cancel',
    });
    if (go) openAdvancedSettings();
}

/** Through the nav's own handler (app.ts wireNav), as a tapped link goes. */
function openAdvancedSettings(): void {
    const link = document.createElement('a');
    link.href = '#';
    link.dataset['nav'] = 'settings';
    link.dataset['navAnchor'] = 'settings-advanced';
    document.body.append(link);
    link.click();
    link.remove();
}
