import { afterEach, describe, expect, it } from 'vitest';
import { checkinCaption, guidanceLabel, paceStopLabels, paceValueText } from '../ui/src/checkin-caption.js';
import { setUiLang } from '../ui/src/i18n.js';

afterEach(() => setUiLang('en'));

describe('guidance slider label', () => {
    it('names check-ins only where the slider times them', () => {
        expect(guidanceLabel('smart')).toBe('Guidance & Check-Ins');
        expect(guidanceLabel('simple')).toBe('Guidance Level');
        expect(guidanceLabel('none')).toBe('Guidance Level');
    });
});

describe('guidance check-in hint', () => {
    it('on smart timing, gives each stop its default wait', () => {
        expect([1, 2, 3, 4, 5].map((level) => checkinCaption(level, 'smart', 300))).toEqual([
            'Checks in after ~12 min',
            'Checks in after ~6 min',
            'Checks in after ~3 min',
            'Checks in after ~90 sec',
            'Checks in after ~45 sec',
        ]);
    });

    it('on a fixed interval, gives the interval whatever the stop', () => {
        expect(checkinCaption(1, 'simple', 120)).toBe('Checks in every 2 min');
        expect(checkinCaption(5, 'simple', 120)).toBe('Checks in every 2 min');
        expect(checkinCaption(3, 'simple', 90)).toBe('Checks in every 90 sec');
    });

    it('says when check-ins are off', () => {
        expect(checkinCaption(3, 'none', 300)).toBe('Check-ins off');
    });
});

describe('felt sense pace stops', () => {
    it('are drawn as their waits, and said in words', () => {
        expect(paceStopLabels(5)).toEqual(['12m', '6m', '3m', '90s', '45s']);
        expect([1, 4].map(paceValueText)).toEqual(['About 12 minutes', 'About 90 seconds']);
    });
});

describe('in 中文', () => {
    it('has every line', () => {
        setUiLang('zh');
        expect(guidanceLabel('smart')).toBe('引导与问候');
        expect(checkinCaption(1, 'smart', 300)).toBe('安静约 12 分钟后问候');
        expect(checkinCaption(5, 'smart', 300)).toBe('安静约 45 秒后问候');
        expect(checkinCaption(3, 'simple', 120)).toBe('每安静 2 分钟问候一次');
        expect(checkinCaption(3, 'simple', 90)).toBe('每安静 90 秒问候一次');
        expect(checkinCaption(3, 'none', 300)).toBe('问候已关闭');
        expect(paceStopLabels(5)).toEqual(['12分', '6分', '3分', '90秒', '45秒']);
        expect(paceValueText(2)).toBe('约 6 分钟');
    });
});
