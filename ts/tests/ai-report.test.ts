/**
 * In-app AI content reports (meditation-pal-3xit, ui/src/ai-report.ts): which
 * lines the picker offers, and that a send carries the line and its context,
 * nothing that links it to a person, and reports any failure as false so the
 * caller can fall back to the mail offer.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { newestDistinct, recentFacilitatorLines, sendAiReport, type AiReportMeta } from '../ui/src/ai-report.js';
import type { Exchange } from '../src/facilitation/index.js';

const META: AiReportMeta = { provider: 'aloud', model: 'claude-opus-5-5', mode: 'exploration', language: 'en' };

afterEach(() => {
    vi.useRealTimers();
});

describe('recentFacilitatorLines', () => {
    const ex = (role: Exchange['role'], content: string, kind?: Exchange['kind']) => ({
        role,
        content,
        ...(kind ? { kind } : {}),
    });

    it("offers the facilitator's last three spoken lines, newest first", () => {
        const log = [
            ex('user', 'begin', 'opener'),
            ex('assistant', 'Welcome.'),
            ex('user', 'I feel tense'),
            ex('assistant', 'Where do you feel it?'),
            ex('system', 'phase note', 'phase'),
            ex('assistant', 'Stay with that.'),
            ex('user', '(check-in)', 'event'),
            ex('assistant', '  Notice the breath.  '),
        ];
        expect(recentFacilitatorLines(log)).toEqual(['Notice the breath.', 'Stay with that.', 'Where do you feel it?']);
    });

    it('lists a repeated line once and skips blank ones', () => {
        const log = [ex('assistant', 'Take your time.'), ex('assistant', ' '), ex('assistant', 'Take your time.')];
        expect(recentFacilitatorLines(log)).toEqual(['Take your time.']);
        expect(recentFacilitatorLines([])).toEqual([]);
    });

    it('newestDistinct keeps the newest of an oldest-first list', () => {
        expect(newestDistinct(['warmth', 'pressure', 'warmth', 'tingling', 'breath'])).toEqual([
            'breath',
            'tingling',
            'warmth',
        ]);
    });
});

describe('sendAiReport', () => {
    it('posts the line and its context, with no token or session id', async () => {
        const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
        expect(await sendAiReport('Stay with that.', META, fetchImpl)).toBe(true);
        const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toMatch(/\/cloud\/v1\/ai-reports$/);
        expect(init.method).toBe('POST');
        expect(init.headers).toEqual({ 'content-type': 'application/json' });
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        expect(body).toEqual({ text: 'Stay with that.', ...META, platform: 'web' });
    });

    it('is false for a server without the route, a refusal, or no network', async () => {
        for (const status of [404, 429, 500]) {
            expect(await sendAiReport('x', META, async () => new Response(null, { status }))).toBe(false);
        }
        expect(
            await sendAiReport('x', META, async () => {
                throw new TypeError('Failed to fetch');
            })
        ).toBe(false);
    });

    it('gives up after its deadline and aborts the request', async () => {
        vi.useFakeTimers();
        let signal: AbortSignal | undefined;
        const fetchImpl = (_url: RequestInfo | URL, init?: RequestInit) => {
            signal = init?.signal ?? undefined;
            return new Promise<Response>(() => {});
        };
        const sent = sendAiReport('x', META, fetchImpl as typeof fetch);
        await vi.advanceTimersByTimeAsync(8000);
        expect(await sent).toBe(false);
        expect(signal?.aborted).toBe(true);
    });
});
