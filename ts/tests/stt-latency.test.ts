/**
 * scripts/stt-latency: reading the timing saved sessions keep
 * (SessionState.sttTiming) and the GPT-against-Hybrid report built from it.
 */

import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SttTurnTiming } from '../src/platform/stt.js';
import {
    GPT,
    HYBRID,
    dedupe,
    differenceRange,
    formatReport,
    matchedDifference,
    quantile,
    sessionsInText,
    timedSession,
    verdictLine,
    type TimedSession,
} from '../scripts/stt-latency/report.js';
import { filesAt, readSessions } from '../scripts/stt-latency/sources.js';

/** A turn of `speechMs` that waited `waitMs` once its pause ended, its final
 *  request uploading for `upMs` of `reqMs`. */
function turn(speechMs: number, waitMs: number, model = 'gpt-transcribe', upMs = 100, reqMs = waitMs - 150): SttTurnTiming {
    return {
        speechMs,
        pauseMs: 1500,
        holdMs: 0,
        waitMs,
        prepMs: 120,
        handoffMs: 30,
        passes: [{ kind: 'final', model, sec: speechMs / 1000 + 0.5, ms: reqMs, upMs }],
    };
}

/** A session as the app saves it, with `turns` timed. */
function saved(id: string, engine: string, turns: SttTurnTiming[], platform = 'desktop', dev = false) {
    return {
        sessionId: id,
        startTime: 1_800_000_000,
        endTime: 1_800_000_600,
        exchanges: [{ role: 'user', content: 'words that must never reach the report', timestamp: 1 }],
        notes: '',
        usage: { llmCalls: 0, llmTokensIn: 0, llmTokensOut: 0, llmCacheRead: 0, llmCacheCreation: 0, sttSeconds: 0, ttsChars: 0 },
        run: { build: { version: '2.24.0', commit: 'abc', platform, dev }, settings: { sttEngine: engine } },
        sttTiming: turns,
    };
}

const timed = (raw: unknown): TimedSession => timedSession(raw)!;
const repeat = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

describe('quantile', () => {
    it('interpolates between the nearest values, in any order', () => {
        expect(quantile([], 0.5)).toBeNaN();
        expect(quantile([5], 0.9)).toBe(5);
        expect(quantile([4, 1, 3, 2], 0.5)).toBe(2.5);
        expect(quantile([4, 1, 3, 2], 0.9)).toBeCloseTo(3.7);
        expect(quantile([10, 20, 30], 0)).toBe(10);
        expect(quantile([10, 20, 30], 1)).toBe(30);
    });
});

describe('reading saved sessions', () => {
    const one = saved('2026-12-06-101010-aaaa', HYBRID, [turn(4000, 900, 'moondream/parakeet-ultra')]);

    it('takes a session file, an export, and the Android app storage', () => {
        expect(sessionsInText(JSON.stringify(one))).toEqual([one]);
        expect(sessionsInText(JSON.stringify([one, one]))).toHaveLength(2);
        const escaped = JSON.stringify(one).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        const xml =
            `<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n` +
            `    <string name="aloud:session:index">[&quot;${one.sessionId}&quot;]</string>\n` +
            `    <string name="aloud:settings">{&quot;sttEngine&quot;:&quot;aloud-hybrid&quot;}</string>\n` +
            `    <string name="aloud:session:${one.sessionId}">${escaped}</string>\n</map>\n`;
        expect(sessionsInText(xml)).toEqual([one]);
        expect(sessionsInText('not json')).toEqual([]);
    });

    it('keeps numbers, the engine and the platform, and marks a dev build', () => {
        const t = timed(saved('s1', GPT, [turn(2000, 700)], 'android', true));
        expect(t).toEqual({ id: 's1', engine: GPT, platform: 'android (dev build)', turns: [turn(2000, 700)] });
        expect(JSON.stringify(t)).not.toContain('words');
    });

    it('reports how long replies took, with Quicker responses on and off', () => {
        const session = (id: string, quickReplies: boolean, replyTiming: unknown[]) => {
            const s = saved(id, HYBRID, [turn(4000, 20)]);
            return timed({ ...s, replyTiming, run: { ...s.run, settings: { sttEngine: HYBRID, provider: 'aloud', model: 'm/x', quickReplies } } });
        };
        const sessions = [
            session('on', true, [{ waitMs: 100, aheadMs: 2000, dropped: 1 }, { waitMs: 300, aheadMs: 2000, dropped: 0 }, { waitMs: null, dropped: 0 }, { waitMs: 'x' }]),
            session('off', false, [{ waitMs: 2500 }]),
        ];
        const text = formatReport(sessions, { sources: ['here'], sessionsSeen: 2 });
        const rows = text.split('\n').filter((l) => l.includes('m/x')).map((l) => l.trim().split(/ {2,}/));
        expect(rows).toEqual([
            ['aloud', 'm/x', 'off', '1', '1', '2500 / 2500', '-', '-'],
            ['aloud', 'm/x', 'on', '1', '3', '200 / 280', '67%', '0.33'],
        ]);
        expect(formatReport([timed(one)], { sources: [], sessionsSeen: 1 })).not.toContain('Replies:');
    });

    it('skips a session with no timing, and turns it cannot read', () => {
        const { sttTiming: _, ...older } = one;
        expect(timedSession(older)).toBeNull();
        expect(timedSession(saved('s2', GPT, []))).toBeNull();
        const t = timed({ ...saved('s3', GPT, [turn(2000, 700)]), sttTiming: [turn(2000, 700), { speechMs: 'x' }] });
        expect(t.turns).toHaveLength(1);
        const { run: __, ...norun } = saved('s4', GPT, [turn(2000, 700)]);
        expect(timed(norun)).toMatchObject({ engine: 'unknown', platform: 'unknown' });
    });

    it('keeps one copy of a session, the furthest along', () => {
        const short = timed(saved('s5', GPT, [turn(2000, 700)]));
        const long = timed(saved('s5', GPT, [turn(2000, 700), turn(3000, 800)]));
        expect(dedupe([short, long])).toEqual([long]);
        expect(dedupe([long, short])).toEqual([long]);
    });

    describe('from files', () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-stt-latency-'));
        afterAll(() => rmSync(dir, { recursive: true, force: true }));

        it('reads a folder of session files and an export, one copy of each session', () => {
            const a = saved('2026-12-06-090000-aaaa', GPT, [turn(2000, 700)]);
            const b = saved('2026-12-06-100000-bbbb', HYBRID, [turn(5000, 1100)]);
            const untimed = { ...saved('2026-12-05-100000-cccc', GPT, []), sttTiming: undefined };
            writeFileSync(join(dir, `${a.sessionId}.json`), JSON.stringify(a));
            writeFileSync(join(dir, `${untimed.sessionId}.json`), JSON.stringify(untimed));
            writeFileSync(join(dir, 'notes.txt'), 'not a session');
            const exportFile = join(dir, 'aloud-sessions-2026-12-07.json');
            writeFileSync(exportFile, JSON.stringify([a, b], null, 2));

            const read = readSessions([
                { label: 'the desktop app', files: filesAt(dir).filter((f) => f !== exportFile) },
                { label: 'an export', files: filesAt(exportFile) },
            ]);
            expect(read.sessions.map((s) => s.id).sort()).toEqual([a.sessionId, b.sessionId]);
            expect(read.sessionsSeen).toBe(3);
            expect(read.sources).toEqual(['the desktop app (2)', 'an export (2)']);
        });
    });
});

describe('the comparison', () => {
    // GPT's turns are mostly short and Hybrid's mostly long, and within each
    // length Hybrid waits 100 ms more (short) and 600 ms more (long): a plain
    // median would blame Hybrid for its long turns.
    const gptShort = repeat(30, (i) => turn(2000, 500 + i));
    const gptLong = repeat(5, (i) => turn(20_000, 900 + i));
    const hybShort = repeat(5, (i) => turn(2000, 600 + i));
    const hybLong = repeat(30, (i) => turn(20_000, 1500 + i, 'moondream/parakeet-ultra'));
    const gpt = [timed(saved('g1', GPT, gptShort.slice(0, 15))), timed(saved('g2', GPT, [...gptShort.slice(15), ...gptLong]))];
    const hybrid = [
        timed(saved('h1', HYBRID, [...hybShort, ...hybLong.slice(0, 10)])),
        timed(saved('h2', HYBRID, hybLong.slice(10))),
    ];

    it('compares turns of similar length on the same platform, weighted by the smaller count', () => {
        const d = matchedDifference(gpt, hybrid)!;
        // Short: 602 - 514.5; long: 1514.5 - 902; weights 5 and 5.
        expect(d.ms).toBeCloseTo((602 - 514.5 + (1514.5 - 902)) / 2);
        expect(d.turnsA).toBe(35);
        expect(d.turnsB).toBe(35);
    });

    it('leaves out a platform only one engine has', () => {
        const phone = [timed(saved('p1', HYBRID, repeat(10, () => turn(2000, 3000)), 'android'))];
        expect(matchedDifference(gpt, [...hybrid, ...phone])!.ms).toBeCloseTo(matchedDifference(gpt, hybrid)!.ms);
    });

    it('gives a range from resampled sessions, the same each run', () => {
        const range = differenceRange(gpt, hybrid)!;
        expect(range[0]).toBeLessThanOrEqual(range[1]);
        expect(differenceRange(gpt, hybrid)).toEqual(range);
        expect(differenceRange(gpt.slice(0, 1), hybrid)).toBeNull();
    });

    it('leads with the verdict: which is faster, by how much, over how many turns', () => {
        const line = verdictLine([...gpt, ...hybrid]);
        expect(line).toMatch(/^Hybrid is 350 ms slower than GPT per turn \(median wait after the pause, 90% range /);
        expect(line).toContain('Hybrid 35 turns in 2 sessions, GPT 35 turns in 2 sessions.');
        expect(line).not.toMatch(/too early/i);
    });

    it('says so when it is too early, or there is nothing to compare', () => {
        expect(verdictLine([gpt[0]!, hybrid[0]!])).toMatch(/^Too early to call: /);
        expect(verdictLine(gpt)).toMatch(/^Nothing to compare yet: no timed Hybrid sessions/);
        expect(verdictLine([])).toMatch(/^Nothing to compare yet: no session has timing/);
        const same = [timed(saved('x1', HYBRID, gptShort)), timed(saved('x2', HYBRID, gptShort))];
        expect(verdictLine([...gpt, ...same.map((s, i) => ({ ...s, id: `y${i}` }))])).toMatch(
            /^Hybrid and GPT wait about the same per turn/
        );
    });

    it('prints each stage of the final request, and never what was said', () => {
        const report = formatReport([...gpt, ...hybrid], { sources: ['the desktop app (4)'], sessionsSeen: 4 });
        const lines = report.split('\n');
        expect(lines[0]).toBe(verdictLine([...gpt, ...hybrid]));
        // Hybrid on the desktop: 35 final requests, each uploading 100 ms.
        const stage = lines.find((l) => /^\s+Hybrid\s+desktop\s+35\s+120 \/ 120/.test(l))!;
        expect(stage).toMatch(/100 \/ 100/);
        expect(report).toContain('Requests by audio sent and the model that answered');
        expect(report).toMatch(/parakeet-ultra/);
        expect(report).toContain('Read 4 sessions, 4 with timing, from: the desktop app (4).');
        expect(report).not.toContain('words');
    });
});
