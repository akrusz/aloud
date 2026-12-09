import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setUiLang } from '../ui/src/i18n.js';
import {
    CREDITS_LOW_LINES,
    CreditsLowWarning,
    NO_TIMER_LOW_MIN,
    SESSION_WARN_MAX_MIN,
    cloudsPillFace,
    lowBalanceAside,
    lowBalanceLine,
    lowBalanceMinutes,
    sessionWarnCredits,
} from '../ui/src/low-balance.js';
import { localizePool } from '../src/facilitation/index.js';
import { clearKnownBalance, getKnownBalance } from '../ui/src/cloud-balance.js';
import { WhisperPcmSttEngine } from '../ui/src/adapters/whisper-pcm-stt.js';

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

describe('lowBalanceAside', () => {
    it('is the explainer\'s wording of the same minutes', () => {
        expect(lowBalanceAside(12.9)).toBe('(~12 minutes at current settings)');
        expect(lowBalanceAside(1.4)).toBe('(~1 minute at current settings)');
        expect(lowBalanceAside(0.6)).toBe('(less than a minute at current settings)');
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
        expect(setup).toMatch(/wireCloudsExplainer\(root, 'clouds-help', \{\s*lowLine: \(balance\) =>[\s\S]*?lowBalanceAside\(minutes\)/);
    });

    it('reads a timer from the clock setting, a timer with no end on it included', () => {
        expect(setup).toMatch(/appSettings\.sessionClockMode === 'timer' \? clampTimerMinutes\(appSettings\.sessionTimerMin\) : null/);
    });
});

describe('sessionWarnCredits (the in-session threshold)', () => {
    it('covers the lesser of ten minutes or a third of the timer', () => {
        expect(SESSION_WARN_MAX_MIN).toBe(10);
        // 6☁/hr: ten minutes is 1☁.
        expect(sessionWarnCredits(6, 60)).toBeCloseTo(1);
        expect(sessionWarnCredits(6, 30)).toBeCloseTo(1);
        expect(sessionWarnCredits(6, 15)).toBeCloseTo(0.5);
    });

    it('covers ten minutes with no timer', () => {
        expect(sessionWarnCredits(6, null)).toBeCloseTo(1);
    });
});

describe('CreditsLowWarning (once per session)', () => {
    it('is pending from the first balance at or below the threshold, and said once', () => {
        const w = new CreditsLowWarning(1);
        expect(w.claim()).toBe(false);
        expect(w.observe(1.4)).toBe(false);
        expect(w.observe(null)).toBe(false);
        expect(w.isReached).toBe(false);
        expect(w.observe(1)).toBe(true);
        expect(w.isReached).toBe(true);
        // A top-up or a stale figure after it changes nothing.
        expect(w.observe(0.6)).toBe(false);
        expect(w.observe(5)).toBe(false);
        expect(w.claim()).toBe(true);
        expect(w.claim()).toBe(false);
        expect(w.isReached).toBe(true);
    });

    it('is pending at once for a session that begins below it', () => {
        const w = new CreditsLowWarning(1);
        expect(w.observe(0.3)).toBe(true);
        expect(w.claim()).toBe(true);
    });

    it('speaks one line, with a 中文 twin', () => {
        expect(CREDITS_LOW_LINES).toEqual(["A heads up: you're running low on cloud credits."]);
        expect(localizePool(CREDITS_LOW_LINES, 'zh-CN')).toEqual(['提醒一下，你的云端积分快用完了。']);
    });
});

describe('the heads-up in the session view', () => {
    // Pinned on the source, as closing-word-wiring.test.ts does: mounting the
    // session view takes a harness these tests don't have.
    const session = readFileSync(join(UI_SRC, 'views', 'session.ts'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
    /** The body of the function whose signature ends where `signature` does. */
    function body(signature: RegExp): string {
        const m = signature.exec(session);
        expect(m, String(signature)).not.toBeNull();
        const open = session.indexOf('{', m!.index + m![0].length);
        let depth = 0;
        for (let i = open; i < session.length; i++) {
            if (session[i] === '{') depth++;
            else if (session[i] === '}' && --depth === 0) return session.slice(open, i + 1);
        }
        throw new Error('unbalanced');
    }

    it("is said through the path for the app's own lines, once, and never over anyone", () => {
        const say = body(/async function sayCreditsLowAfter\(/);
        expect(say).toMatch(/if \(torn \|\| busy \|\| closingByVoice \|\| gen !== turnGen \|\| stt\?\.userSpeechActive\) return;/);
        expect(say).toMatch(/if \(!creditsWarning\?\.claim\(\)\) return;/);
        expect(say).toMatch(/localizePool\(CREDITS_LOW_LINES, sessionLanguageOf\(sessionLanguage\)\)/);
        expect(say).toMatch(/await respondWithFacilitatorLine\(line, 'credits-low'\);/);
    });

    it('follows a reply heard to its end, but not a hold bid or a troubled turn', () => {
        const turn = body(/async function respondTo\([\s\S]*?\): Promise<void>/);
        expect(turn).toMatch(/creditsLineAfter = !ephemeral && said === cleanText && !bid && !troubled && !troubleOpen;/);
        expect(turn).toMatch(/if \(creditsLineAfter\) void sayCreditsLowAfter\(myGen\);\s*\}\s*\}$/);
    });

    it('follows a spoken check-in and a timer notice, but not the closing one', () => {
        expect(body(/async function respondWithSmartCheckIn\(/)).toMatch(
            /await respondWithFacilitatorLine\(reply\.text, 'checkin'[^;]*;\s*await sayCreditsLowAfter\(myGen\);/
        );
        expect(body(/async function respondWithTimerNotice\(/)).toMatch(
            /if \(endsSession\) return void closeAfterTimer\(\);\s*await sayCreditsLowAfter\(myGen\);\s*restoreHoldAfterNotice\(\);/
        );
    });

    it('follows the greeting unless it was hushed', () => {
        expect(session).toMatch(/if \(!myTtsAbort\.signal\.aborted\) void sayCreditsLowAfter\(myGen\);/);
    });

    it('rides no command answer, closing word, return to silence or trouble reply', () => {
        expect(session.match(/sayCreditsLowAfter\(/g)).toHaveLength(5);
        for (const fn of [/async function checkInWithReply\(/, /async function speakCommandLine\(/, /async function handleReHoldRequest\(/]) {
            expect(body(fn)).not.toMatch(/sayCreditsLowAfter/);
        }
    });

    it('is skipped on a retreat pass and for a session that spends nothing', () => {
        expect(session).toMatch(/if \(torn \|\| rate <= 0 \|\| getRetreatCovered\(\)\) return;/);
    });
});

describe('balance freshness', () => {
    it('hosted STT feeds the balance store from its answer', async () => {
        clearKnownBalance();
        const fetchImpl = vi.fn(
            async () => new Response(JSON.stringify({ text: 'soft', creditsRemaining: 3.5 }), { status: 200 })
        );
        const engine = new WhisperPcmSttEngine({ fetchImpl });
        const transcribe = (
            engine as unknown as {
                transcribe: (f: Float32Array[], label: 'final', rate: number) => Promise<unknown>;
            }
        ).transcribe.bind(engine);
        await transcribe([new Float32Array(16_000).map((_, i) => Math.sin(i / 10) * 0.2)], 'final', 16_000);
        expect(getKnownBalance()).toBe(3.5);
        clearKnownBalance();
    });
});
