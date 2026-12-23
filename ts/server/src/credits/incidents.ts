/**
 * Incident log: things that went wrong on the cloud path (metered calls, the
 * free clip routes, checkout, the model sweep), kept where the operator can
 * see them (meditation-pal-xtgh).
 *
 * The app handles cloud failures quietly on purpose - a blank turn gets a
 * retry and a canned line, a 402 gets a spoken apology - because aloud cloud
 * is the convenience path and a meditator should never be shown a stack of
 * toasts. Quiet handling must not mean invisible, so every such event is recorded
 * here: server-observed ones straight from the routes, client-observed ones
 * via POST /cloud/v1/incidents. The admin panel's Incidents section reads
 * them back, grouped by kind.
 *
 * Same privacy line as the logger: a row carries WHAT happened (kind, finish
 * reason, token counts, HTTP status, an upstream error's first line), never
 * the meditation content it happened to.
 *
 * Writes are best-effort, like usage.ts: a telemetry failure never breaks a
 * request.
 */

import { randomUUID } from 'node:crypto';
import { log } from '../logger.js';
import type { CreditsStore } from './store.js';

/** Server-observed kinds, written by the routes. */
export const SERVER_INCIDENT_KINDS = [
    /** A completion returned no text at all (usually reasoning ate the budget). */
    'llm_empty',
    /** A reply cut off at max_tokens (routes/llm.ts turnMaxTokens). A BLANK
     *  turn at the ceiling is llm_empty instead, with finish=length. */
    'llm_max_tokens',
    /** A safety classifier declined the requested model and Anthropic's
     *  server-side fallback answered instead (declined= and served= say
     *  which). The meditator heard a reply; the row is so the switch shows. */
    'llm_fallback',
    /** The upstream LLM call failed (stream or non-stream). */
    'llm_error',
    'stt_error',
    /** Parakeet failed a request (refused or errored) and the same audio went
     *  to gpt-transcribe (providers/stt-hybrid.ts). served= names the model
     *  that answered, `none` when that failed too (then also stt_error). */
    'stt_fallback',
    /** Parakeet had not answered by its deadline, so the same audio went to
     *  gpt-transcribe as well and the first answer won (served=, at=). */
    'stt_hedge',
    'tts_error',
    /** TypeSafe (Jev) failed or timed out. Clients fall back without the user
     *  noticing, so this row is the only sign of an outage. Throttled to one a
     *  minute server-wide with a count (routes/judge.ts). */
    'judge_error',
    /** A metered call was refused for lack of credits. */
    'insufficient_credits',
    /** Stripe checkout could not be started, a gift's payment was refunded or
     *  disputed, or a reversal matched no purchase (routes/billing.ts); or an
     *  App Store transaction could not be credited (billing/apple.ts). */
    'billing_error',
    /** The hourly liveness sweep found a priced model its provider no longer
     *  serves; it is hidden from pickers. One row per model per process. */
    'model_retired',
] as const;

/** Client-observed kinds, accepted from the app. Prefixed so a row's origin
 *  reads at a glance and a client can't spoof a server-side kind. */
export const CLIENT_INCIDENT_KINDS = [
    /** The turn came back blank and the app retried it. */
    'client_llm_empty_retry',
    /** Blank twice; the app spoke a canned line instead. */
    'client_llm_empty_fallback',
    /** A cloud turn failed in the app (network, timeout, upstream). */
    'client_llm_error',
    /** Cloud TTS failed to synthesize or play. */
    'client_tts_error',
    /** Hosted STT failed. */
    'client_stt_error',
    /** The browser refused audio playback, so the voice went unheard. */
    'client_playback_blocked',
    /** Not a failure: the app showed a crisis card (meditation-pal-p6ml.10),
     *  counted for the yearly SB 243 report (p6ml.13). Kept with no account,
     *  session or detail (routes/incidents.ts). */
    'client_crisis_card',
] as const;

/** Client kinds stored as a bare count: nothing that says whose. */
export const ANONYMOUS_CLIENT_KINDS: ReadonlySet<ClientIncidentKind> = new Set(['client_crisis_card']);

export type ServerIncidentKind = (typeof SERVER_INCIDENT_KINDS)[number];
export type ClientIncidentKind = (typeof CLIENT_INCIDENT_KINDS)[number];
export type IncidentKind = ServerIncidentKind | ClientIncidentKind;

export function isClientIncidentKind(kind: unknown): kind is ClientIncidentKind {
    return typeof kind === 'string' && (CLIENT_INCIDENT_KINDS as readonly string[]).includes(kind);
}

export interface Incident {
    id: string;
    /** Seconds since epoch. */
    ts: number;
    /** '' when there is none: a public route (voice preview) or a server sweep. */
    accountId: string;
    /** Client-supplied meditation-session id, when the call carried one. */
    sessionId: string | null;
    kind: IncidentKind;
    /** 'server' for route-observed rows, 'client' for app-reported ones. */
    source: 'server' | 'client';
    /** Provider id, or '' when not applicable. */
    provider: string;
    /** Model / voice / STT model, or '' when not applicable. */
    model: string;
    /** Short, content-free description: finish reason, counts, an error's
     *  first line. Capped at MAX_DETAIL_CHARS. */
    detail: string;
}

export const MAX_DETAIL_CHARS = 240;

export type IncidentInput = Omit<Incident, 'id' | 'ts' | 'sessionId' | 'provider' | 'model' | 'detail'> &
    Partial<Pick<Incident, 'ts' | 'sessionId' | 'provider' | 'model' | 'detail'>>;

/** One line, capped, so an upstream stack trace can't bloat a row. */
export function clipDetail(detail: string): string {
    const line = detail.split('\n')[0]!.trim();
    return line.length > MAX_DETAIL_CHARS ? `${line.slice(0, MAX_DETAIL_CHARS - 1)}…` : line;
}

/** Record one incident. Never throws into the request path. */
export async function recordIncident(
    store: Pick<CreditsStore, 'appendIncident'>,
    input: IncidentInput
): Promise<void> {
    const incident: Incident = {
        id: randomUUID(),
        ts: input.ts ?? Date.now() / 1000,
        accountId: input.accountId,
        sessionId: input.sessionId ?? null,
        kind: input.kind,
        source: input.source,
        provider: input.provider ?? '',
        model: input.model ?? '',
        detail: clipDetail(input.detail ?? ''),
    };
    try {
        await store.appendIncident(incident);
    } catch (err) {
        log.warn('incident write failed (ignored)', { err: String(err), kind: input.kind });
    }
}

/** A route's fire-and-forget recorder for server incidents, bound to the call's
 *  account, provider, model and session. */
export function serverIncidents(
    store: Pick<CreditsStore, 'appendIncident'>,
    call: Pick<IncidentInput, 'accountId' | 'provider' | 'model' | 'sessionId'>
): (kind: ServerIncidentKind, detail: string) => void {
    return (kind, detail) => void recordIncident(store, { ...call, kind, source: 'server', detail });
}

/** One row per window, whatever the call volume. */
export const INCIDENT_WINDOW_MS = 60_000;

/**
 * A recorder for failures an outage repeats on every call (a dead upstream
 * fails every session at once) or that a public route lets anyone repeat:
 * at most one row per `${kind}:${provider}` per window, the rest folded into
 * the next row's detail as a count. Per caller instance, so tests don't share
 * windows.
 */
export function throttledIncidents(
    store: Pick<CreditsStore, 'appendIncident'>,
    now: () => number = Date.now
): (input: IncidentInput) => void {
    const windows = new Map<string, { start: number; suppressed: number }>();
    return (input) => {
        const key = `${input.kind}:${input.provider ?? ''}`;
        const w = windows.get(key);
        if (w && now() - w.start < INCIDENT_WINDOW_MS) {
            w.suppressed++;
            return;
        }
        const earlier = w?.suppressed ?? 0;
        windows.set(key, { start: now(), suppressed: 0 });
        const detail = `${input.detail ?? ''}${earlier ? ` (+${earlier} more since the last row)` : ''}`;
        void recordIncident(store, { ...input, detail });
    };
}

export interface IncidentKindSummary {
    kind: IncidentKind;
    source: 'server' | 'client';
    count: number;
    /** Distinct accounts affected. */
    accounts: number;
    /** Distinct sessions affected (rows without a session id count as none). */
    sessions: number;
    firstTs: number;
    lastTs: number;
}

export interface IncidentReport {
    sinceTs: number;
    total: number;
    byKind: IncidentKindSummary[];
    /** Newest first, capped by the caller. */
    recent: Incident[];
}

/** Pure aggregation over rows already filtered to the window. */
export function buildIncidentReport(rows: Incident[], sinceTs: number, recentLimit = 100): IncidentReport {
    const inWindow = rows.filter((r) => r.ts >= sinceTs);
    const groups = new Map<string, { rows: Incident[]; accounts: Set<string>; sessions: Set<string> }>();
    for (const r of inWindow) {
        let g = groups.get(r.kind);
        if (!g) {
            g = { rows: [], accounts: new Set(), sessions: new Set() };
            groups.set(r.kind, g);
        }
        g.rows.push(r);
        if (r.accountId) g.accounts.add(r.accountId);
        if (r.sessionId) g.sessions.add(r.sessionId);
    }
    const byKind: IncidentKindSummary[] = [...groups.entries()]
        .map(([kind, g]) => ({
            kind: kind as IncidentKind,
            source: g.rows[0]!.source,
            count: g.rows.length,
            accounts: g.accounts.size,
            sessions: g.sessions.size,
            firstTs: Math.min(...g.rows.map((r) => r.ts)),
            lastTs: Math.max(...g.rows.map((r) => r.ts)),
        }))
        .sort((a, b) => b.count - a.count);
    const recent = [...inWindow].sort((a, b) => b.ts - a.ts).slice(0, recentLimit);
    return { sinceTs, total: inWindow.length, byKind, recent };
}
