import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUiLang } from '../ui/src/i18n.js';
import {
    NO_TIMER_LOW_MIN,
    cloudsPillFace,
    lowBalanceLine,
    lowBalanceMinutes,
} from '../ui/src/low-balance.js';

afterEach(() => setUiLang('en'));

const UI_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui', 'src');

describe('lowBalanceMinutes (the setup pill)', () => {
    const base = { balance: 2, retreatCovered: false, creditsPerHour: 6, timerMin: null };

    it('is low below the timer the session is set for', () => {
        // 2☁ at 6☁/hr covers 20 minutes.
        expect(lowBalanceMinutes({ ...base, timerMin: 30 })).toBeCloseTo(20);
        expect(lowBalanceMinutes({ ...base, timerMin: 20 })).toBeNull();
        expect(lowBalanceMinutes({ ...base, timerMin: 10 })).toBeNull();
    });

    it('measures against NO_TIMER_LOW_MIN with no timer', () => {
        expect(NO_TIMER_LOW_MIN).toBe(15);
        expect(lowBalanceMinutes(base)).toBeNull();
        expect(lowBalanceMinutes({ ...base, balance: 1 })).toBeCloseTo(10);
        expect(lowBalanceMinutes({ ...base, balance: 1.5 })).toBeNull();
    });

    it('is never low with the balance unknown, on a retreat pass, or for a free session', () => {
        expect(lowBalanceMinutes({ ...base, balance: null, timerMin: 60 })).toBeNull();
        expect(lowBalanceMinutes({ ...base, retreatCovered: true, timerMin: 60 })).toBeNull();
        expect(lowBalanceMinutes({ ...base, creditsPerHour: 0, timerMin: 60 })).toBeNull();
    });

    it('reads an empty or overdrawn balance as no minutes', () => {
        expect(lowBalanceMinutes({ ...base, balance: 0 })).toBe(0);
        expect(lowBalanceMinutes({ ...base, balance: -0.2 })).toBe(0);
    });
});

describe('lowBalanceLine', () => {
    it('says whole minutes, and less than a minute below one', () => {
        expect(lowBalanceLine(12.9)).toBe('About 12 min of ☁ left');
        expect(lowBalanceLine(1)).toBe('About 1 min of ☁ left');
        expect(lowBalanceLine(0.6)).toBe('Less than a minute of ☁ left');
        expect(lowBalanceLine(0)).toBe('Less than a minute of ☁ left');
    });

    it('has a 中文 version', () => {
        setUiLang('zh');
        expect(lowBalanceLine(12.9)).toBe('☁ 大约还够 12 分钟');
        expect(lowBalanceLine(0.6)).toBe('☁ 已不够一分钟');
    });
});

describe('the setup pill', () => {
    it('shows "?" and the explainer\'s name when not low', () => {
        expect(cloudsPillFace(null)).toEqual({ glyph: '?', glyphLabel: 'What are clouds?', title: 'What are ☁?' });
    });

    it('shows "!" with the low line as tooltip and as the glyph\'s name when low', () => {
        const low = lowBalanceLine(8);
        expect(cloudsPillFace(low)).toEqual({ glyph: '!', glyphLabel: low, title: low });
    });

    // Mounting the setup view takes a harness these tests don't have, so the
    // wiring is pinned on the source, as closing-word-wiring.test.ts does.
    const setup = readFileSync(join(UI_SRC, 'views', 'setup.ts'), 'utf8');

    it('is repainted when the estimate, the timer or the balance changes', () => {
        expect(setup).toMatch(/function updateSessionEstimate\(\)[\s\S]*?paintLowBalance\(\);\s*\}/);
        expect(setup).toMatch(/function setClock\([\s\S]*?updateSessionEstimate\(\);[\s\S]*?\n {4}\}/);
        expect(setup).toMatch(/subscribeBalance\(\(\) => \{\s*if \(isLiveMount\(\)\) updateSessionEstimate\(\);/);
    });

    it('hands its low line to the explainer it opens', () => {
        expect(setup).toMatch(/wireCloudsExplainer\(root, 'clouds-help', \{ lowLine: lowLineAt \}\)/);
    });

    it('reads a timer from the clock setting, a timer with no end on it included', () => {
        expect(setup).toMatch(/appSettings\.sessionClockMode === 'timer' \? clampTimerMinutes\(appSettings\.sessionTimerMin\) : null/);
    });
});
