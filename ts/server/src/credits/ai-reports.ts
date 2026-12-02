/**
 * AI content reports (meditation-pal-3xit): a facilitator line someone flagged
 * from inside a session, kept for the operator to read in the admin panel.
 * Google Play's AI-Generated Content policy asks for reporting that doesn't
 * leave the app; POST /cloud/v1/ai-reports (routes/ai-reports.ts) is where it
 * lands.
 *
 * The one place aloud cloud keeps session content, so a report is kept
 * unlinked: no account id, no session id (a session id joins to usage rows,
 * and those to an account), no IP. That is what keeps Apple's "User Content:
 * not linked" answer true. Rows age out after AI_REPORT_RETENTION_DAYS (the
 * hourly sweep in index.ts).
 */

import { log } from '../logger.js';
import type { CreditsStore } from './store.js';

export interface AiReport {
    id: string;
    /** Seconds since epoch, when the server took it. */
    ts: number;
    /** The facilitator line, as the app showed it. At most MAX_AI_REPORT_CHARS. */
    text: string;
    /** The session's LLM source as the app names it ('aloud', 'anthropic',
     *  'ollama', ...); own-key and local sessions report too. '' if not sent. */
    provider: string;
    model: string;
    /** Mode id ('exploration', 'noting', ...). */
    mode: string;
    /** Session language ('en', 'zh'). */
    language: string;
    /** App build, both '' unless they pass min-client-version.ts parseClientReport. */
    version: string;
    platform: string;
}

/** Longest line kept; a longer one is cut and marked. Above any facilitator
 *  reply the app has produced (the hosted voice takes 2000 at once,
 *  contract.ts MAX_TTS_CHARS). */
export const MAX_AI_REPORT_CHARS = 2000;

export const AI_REPORT_RETENTION_DAYS = 90;

/** The line as stored: trimmed, and cut with an ellipsis past the cap. */
export function clipReportText(text: string): string {
    const trimmed = text.trim();
    return trimmed.length > MAX_AI_REPORT_CHARS ? `${trimmed.slice(0, MAX_AI_REPORT_CHARS - 1)}…` : trimmed;
}

/** Delete reports past the retention window. Returns rows removed. */
export async function ageOutAiReports(
    store: Pick<CreditsStore, 'deleteAiReportsBefore'>,
    now: number
): Promise<number> {
    const removed = await store.deleteAiReportsBefore(now - AI_REPORT_RETENTION_DAYS * 86_400);
    if (removed > 0) log.info('AI reports aged out', { removed });
    return removed;
}
