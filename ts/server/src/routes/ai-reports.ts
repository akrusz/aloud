/**
 * POST /cloud/v1/ai-reports - a facilitator line the meditator flagged from
 * the session's info panel (meditation-pal-3xit), stored for the admin panel's
 * AI reports section (credits/ai-reports.ts).
 *
 * Public: own-key and local-model sessions hear AI content too, and have no
 * aloud account to sign in with. So it is bounded like the other public
 * surfaces: a per-IP window (routes/app.ts models lookup, the email sign-in
 * routes) plus a ceiling across everyone per UTC day, since an IP is cheap to
 * change and every accepted report is a stored row. Any bearer token is
 * ignored, and the account, session id and IP are never written.
 */

import { Hono } from 'hono';
import { randomUUID } from 'node:crypto';
import type { Deps } from '../deps.js';
import type { AiReportRequest } from '../contract.js';
import { ipRateLimit } from '../auth/middleware.js';
import { DailyCap, RateGuard } from '../quota/freetier.js';
import { clipReportText } from '../credits/ai-reports.js';
import { parseClientReport } from '../min-client-version.js';
import { errorJson, tooManyRequests } from '../http.js';

/** A person flags one line, maybe a few in a bad session. */
const REPORTS_PER_IP_PER_HOUR = 10;

/** Real use is a handful a month. A few hundred a day keeps a flood from
 *  growing the table past roughly 50 MB across the retention window, and a
 *  report refused here still reaches the developer: the app falls back to
 *  its mail offer. In memory, so a restart forgets the day's count. */
const REPORTS_PER_DAY_ALL = 300;

const MAX_FIELD = 80;

function shortString(v: unknown): string {
    return typeof v === 'string' ? v.trim().slice(0, MAX_FIELD) : '';
}

export function aiReportRoutes(deps: Deps): Hono {
    const app = new Hono();
    const perIp = new RateGuard(REPORTS_PER_IP_PER_HOUR, 3_600_000);
    const daily = new DailyCap(REPORTS_PER_DAY_ALL);

    app.post('/', ipRateLimit(perIp, deps.config), async (c) => {
        const body = (await c.req.json().catch(() => ({}))) as Partial<Record<keyof AiReportRequest, unknown>>;
        const text = typeof body.text === 'string' ? clipReportText(body.text) : '';
        if (!text) return errorJson(c, 'bad_request', 'text required');
        if (!daily.allow('all')) return tooManyRequests(c);
        const build = parseClientReport(
            typeof body.version === 'string' ? body.version : undefined,
            typeof body.platform === 'string' ? body.platform : undefined
        );
        await deps.store.appendAiReport({
            id: randomUUID(),
            ts: Date.now() / 1000,
            text,
            provider: shortString(body.provider),
            model: shortString(body.model),
            mode: shortString(body.mode),
            language: shortString(body.language),
            version: build?.version ?? '',
            platform: build?.platform ?? '',
        });
        return c.body(null, 204);
    });

    return app;
}
