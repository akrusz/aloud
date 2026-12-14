/**
 * What the setup form's sliders say about check-ins: the guidance slider's
 * label and the hint beside it (paintGuidance in views/setup.ts), and the
 * waits drawn on felt sense's pace slider in place of its stop numbers
 * (paintPace). On smart timing either slider sets how long a quiet stretch
 * runs before a check-in (defaultWaitSeconds); on a fixed interval the
 * guidance slider has no say.
 */

import { defaultWaitSeconds } from '../../src/facilitation/prompts.js';
import type { CheckinTiming } from './app-settings.js';
import { t } from './i18n.js';

export function guidanceLabel(timing: CheckinTiming): string {
    return timing === 'smart' ? t('Guidance & Check-Ins') : t('Guidance Level');
}

/** The hint at guidance `level`. `everySec` is the fixed interval
 *  (AppSettings.silenceCheckinSec), read on that timing only. */
export function checkinCaption(level: number, timing: CheckinTiming, everySec: number): string {
    if (timing === 'none') return t('Check-ins off');
    if (timing === 'simple') {
        return wholeMinutes(everySec)
            ? t('Checks in every {n} min', { n: everySec / 60 })
            : t('Checks in every {n} sec', { n: everySec });
    }
    const sec = defaultWaitSeconds(level);
    return wholeMinutes(sec)
        ? t('Checks in after ~{n} min', { n: sec / 60 })
        : t('Checks in after ~{n} sec', { n: sec });
}

/** Each pace stop's wait, short, as the model writes it in [WAIT:...]
 *  (waitTokenUnit in prompts.ts): "12m", "90s". */
export function paceStopLabels(stops: number): string[] {
    return Array.from({ length: stops }, (_, i) => {
        const sec = defaultWaitSeconds(i + 1);
        return wholeMinutes(sec) ? t('{n}m', { n: sec / 60 }) : t('{n}s', { n: sec });
    });
}

/** The pace slider's value text: its stop's wait in words. */
export function paceValueText(level: number): string {
    const sec = defaultWaitSeconds(level);
    return wholeMinutes(sec) ? t('About {n} minutes', { n: sec / 60 }) : t('About {n} seconds', { n: sec });
}

/** Past a single minute, so no line needs a singular ("1 minutes"). */
function wholeMinutes(sec: number): boolean {
    return sec > 60 && sec % 60 === 0;
}
