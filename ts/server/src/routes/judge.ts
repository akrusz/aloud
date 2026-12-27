/**
 * POST /cloud/v1/judge, the typed-judgment path for the silence classifiers,
 * the trouble check and the crisis card, and spoken commands (v36y). The client
 * names one (core JudgeId) and sends one utterance; the question itself comes
 * from core (judgeSpec), so this can't be driven as an open Jev proxy. A client
 * newer than this server may name an id it does not know: that is a 400, and
 * the client falls back as it would on any judge failure. Returns P(yes) per
 * ask and leaves the thresholds to the client (core judgeVerdict), where the A/B
 * reads them; a command's is also applied here (`atOurBar`).
 *
 * Not charged: a silence-classifier call costs the server ~$0.00003 and a command
 * check ~$0.00018 (24 asks, ~4,200 tokens), both under anything the ledger can
 * express, and it stands in for a Haiku classifier call that was charged. Usage
 * is still recorded so the cost report sees the volume. The setup screen's ids
 * (core setup-command-specs.ts) are recorded as purpose 'setup' with no
 * session: they come before one exists, and credits/usage.ts keeps them out of
 * session grouping. Like llm.ts this sees meditation content: forwarded, never
 * stored or logged.
 */

import { Hono } from 'hono';
import { isJudgeId, isSetupJudgeId, judgeQuestions, judgeSpec, judgeState, type JudgeId } from '@aloud/core/facilitation';
import type { JudgeRequest, JudgeResponse } from '../contract.js';
import type { Deps } from '../deps.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import { recordUsage } from '../credits/usage.js';
import { throttledIncidents } from '../credits/incidents.js';
import { askNouls, JEV_USD_PER_INPUT_TOKEN } from '../providers/typesafe.js';
import { log } from '../logger.js';
import { errorJson, sessionIdOf, tooManyRequests } from '../http.js';

/** deps.judgeGlobalCap's one key: it counts every account together. */
const ALL_ACCOUNTS = '*';

/** One spoken utterance. Anything longer is not what this route is for. */
const MAX_UTTERANCE_CHARS = 2000;
const MAX_EARLIER_ITEMS = 50;

/**
 * What failed, with nothing of what was said. The thrown message can carry an
 * upstream response body, and a validation error could quote its input, so only
 * the status code or the error's name gets through.
 */
function failureLabel(err: unknown): string {
    const status = /typesafe (\d{3})/.exec(String(err))?.[1];
    if (status) return `http_${status}`;
    return err instanceof Error ? err.name : 'error';
}

/**
 * A spoken command's scores, with any under this server's bar sent as 0. The
 * wording that was scored is ours and the bar is the app's own, so without this
 * a released app would hold new wording to the bar of the old.
 */
function atOurBar(classifier: JudgeId, answers: Record<string, number>): Record<string, number> {
    if (classifier !== 'command') return answers;
    const { asks } = judgeSpec(classifier);
    return Object.fromEntries(Object.entries(answers).map(([id, p]) => [id, p < (asks[id]?.threshold ?? 0) ? 0 : p]));
}

export function judgeRoutes(deps: Deps, now: () => number = Date.now): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();

    // An outage fails every judge call from every session at once; one row per
    // window with a count says the same thing as hundreds.
    const note = throttledIncidents(deps.store, now);
    function noteFailure(accountId: string, classifier: string, sessionId: string | null, err: unknown): void {
        note({
            accountId,
            kind: 'judge_error',
            source: 'server',
            provider: 'typesafe',
            model: classifier,
            sessionId,
            detail: failureLabel(err),
        });
    }

    app.post('/', requireAuth(deps), async (c) => {
        const account = c.get('account');

        const apiKey = deps.config.typesafeApiKey;
        if (!apiKey) return errorJson(c, 'provider_error', 'judge is not configured on this server');
        if (!deps.judgeGuard.allow(account.id)) return tooManyRequests(c);

        const body = (await c.req.json().catch(() => ({}))) as Partial<JudgeRequest>;
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!isJudgeId(body.classifier) || !text || text.length > MAX_UTTERANCE_CHARS) {
            return errorJson(c, 'bad_request', 'classifier and text required');
        }

        // The daily caps are the cost ceiling on accounts that pay nothing: one
        // per account, and one across all of them, because an email signup is
        // free to repeat and a per-account cap alone bounds nothing. An account
        // with credits is never cut off by either (the per-minute guard still
        // bounds it), and isn't billed: a credit funds ~1,000 calls, so there
        // is nothing per-call to charge. The balance is only read once a cap
        // is spent. Both are checked before either counts, so a refused call
        // spends neither; one that goes ahead counts on both, even when it
        // then fails upstream.
        const underCaps = deps.judgeDailyCap.fits(account.id) && deps.judgeGlobalCap.fits(ALL_ACCOUNTS);
        if (!underCaps && (await deps.ledger.balance(account.id)) <= 0) {
            return errorJson(c, 'quota_exceeded', 'daily judge limit reached');
        }
        deps.judgeDailyCap.allow(account.id);
        deps.judgeGlobalCap.allow(ALL_ACCOUNTS);

        // judgeState clamps it; this only keeps non-strings and an oversized
        // array from getting that far.
        const earlier = Array.isArray(body.earlier)
            ? body.earlier.filter((e): e is string => typeof e === 'string').slice(-MAX_EARLIER_ITEMS)
            : [];

        // Same again: judgeState clips and drops empties.
        const said = body.before && typeof body.before === 'object' ? (body.before as Record<string, unknown>) : {};
        const before = {
            ...(typeof said['facilitator'] === 'string' ? { facilitator: said['facilitator'].slice(-MAX_UTTERANCE_CHARS) } : {}),
            ...(typeof said['meditator'] === 'string' ? { meditator: said['meditator'].slice(-MAX_UTTERANCE_CHARS) } : {}),
        };

        // A client still holding the last session's id would otherwise pin the
        // setup screen's calls to it.
        const setup = isSetupJudgeId(body.classifier);
        const sessionId = setup ? null : sessionIdOf(body.sessionId);
        const t0 = Date.now();
        try {
            const result = await askNouls(
                apiKey,
                judgeState(body.classifier, text, { earlier, before }),
                judgeQuestions(body.classifier)
            );
            const latencyMs = Date.now() - t0;
            // Read only by someone checking Jev's latency in `fly logs`
            // (scripts/jev-ab.ts sends them here), so production session calls
            // only: in dev it is noise, and the setup screen asks about every
            // utterance it hears.
            if (deps.config.strict && !setup) log.info('judge', { classifier: body.classifier, latencyMs, model: result.model });
            // Not awaited: it never throws, and the meditator is waiting on this
            // response, not on a telemetry write.
            void recordUsage(deps.store, {
                accountId: account.id,
                kind: 'llm',
                provider: 'typesafe',
                model: result.model,
                sessionId,
                purpose: setup ? 'setup' : 'utility',
                tokensIn: result.inputTokens,
                providerCostUsd: result.inputTokens * JEV_USD_PER_INPUT_TOKEN,
                credits: 0,
            });
            deps.judgeCounts.answered(body.classifier, result.answers, latencyMs);
            return c.json({ answers: atOurBar(body.classifier, result.answers), model: result.model, latencyMs } satisfies JudgeResponse);
        } catch (err) {
            log.warn('judge failed', { err: failureLabel(err), classifier: body.classifier, latencyMs: Date.now() - t0 });
            noteFailure(account.id, body.classifier, sessionId, err);
            deps.judgeCounts.failed(body.classifier, Date.now() - t0);
            return errorJson(c, 'provider_error', 'upstream judge error');
        }
    });

    return app;
}
