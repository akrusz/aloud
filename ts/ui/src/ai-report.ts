/**
 * In-app AI content reports (meditation-pal-3xit). Google Play's AI-Generated
 * Content policy asks for reporting that doesn't leave the app, so a flagged
 * facilitator line goes straight to aloud cloud (server routes/ai-reports.ts).
 * bug-report.ts owns the dialogs and falls back to its mail offer whenever
 * this returns false.
 *
 * Sent with no sign-in and nothing that links it to a person: no token, no
 * session id. Own-key and local sessions report the same way.
 */

import { cloudUrl } from './cloud-base.js';
import { withTimeout } from './net-timeout.js';
import { clientPlatform, runningVersion } from './client-version.js';
import { spokenExchanges, type Exchange } from '../../src/facilitation/index.js';

/** How many recent lines the picker offers. */
export const MAX_REPORT_LINES = 3;

const SEND_TIMEOUT_MS = 8000;

/** What goes beside the line, for the developer to act on. */
export interface AiReportMeta {
    /** The session's LLM source id ('aloud', 'anthropic', 'ollama', ...). */
    provider: string;
    model: string;
    /** Mode id ('exploration', 'noting', ...). */
    mode: string;
    language: string;
}

/** The last `max` distinct non-blank entries of an oldest-first list, newest
 *  first. */
export function newestDistinct(lines: readonly string[], max = MAX_REPORT_LINES): string[] {
    const out: string[] = [];
    for (let i = lines.length - 1; i >= 0 && out.length < max; i--) {
        const text = lines[i]!.trim();
        if (text && !out.includes(text)) out.push(text);
    }
    return out;
}

/** The facilitator's last few spoken lines, newest first, each once. */
export function recentFacilitatorLines(
    exchanges: ReadonlyArray<Pick<Exchange, 'role' | 'content' | 'kind'>>,
    max = MAX_REPORT_LINES
): string[] {
    const said = spokenExchanges(exchanges).filter((ex) => ex.role === 'assistant');
    return newestDistinct(
        said.map((ex) => ex.content),
        max
    );
}

/** POST the line. True once aloud cloud has kept it; false on anything else
 *  (offline, a server without the route, a refusal, a timeout). Never throws. */
export async function sendAiReport(
    text: string,
    meta: AiReportMeta,
    fetchImpl: typeof fetch = fetch
): Promise<boolean> {
    const abort = new AbortController();
    const version = runningVersion();
    try {
        const res = await withTimeout(
            fetchImpl(cloudUrl('/ai-reports'), {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    text,
                    ...meta,
                    ...(version ? { version } : {}),
                    platform: clientPlatform(),
                }),
                signal: abort.signal,
            }),
            SEND_TIMEOUT_MS,
            'AI report timed out',
            () => abort.abort()
        );
        return res.ok;
    } catch {
        return false;
    }
}
