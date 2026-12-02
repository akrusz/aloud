/**
 * AI content reports (meditation-pal-3xit): the app posts a flagged facilitator
 * line, signed in or not; the server keeps it with no account, session or IP,
 * bounds the route per IP and per day, lists it for the admin, and ages it out.
 */
import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import type { AuthResponse } from '../src/contract.js';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';
import type { CreditsStore } from '../src/credits/store.js';
import {
    AI_REPORT_RETENTION_DAYS,
    MAX_AI_REPORT_CHARS,
    ageOutAiReports,
    type AiReport,
} from '../src/credits/ai-reports.js';

const ADMIN = 'admin-token';
const READ = 'read-admin-token-0123456789abcdef0123456789abcdef';
const LINE = 'Notice where the tightness sits, and let it be there.';

function setup() {
    const config = loadConfig({
        ANTHROPIC_API_KEY: 'sk-test',
        ALOUD_ENABLE_DEV_AUTH: '1',
        ALOUD_ADMIN_TOKEN: ADMIN,
        ALOUD_ADMIN_READ_TOKEN: READ,
        ALOUD_CLIENT_IP_HEADER: 'fly-client-ip',
    });
    const deps = buildDeps(config);
    const app = createApp(deps);
    const report = (body: unknown, headers: Record<string, string> = {}) =>
        app.request('/cloud/v1/ai-reports', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'fly-client-ip': '198.51.100.1', ...headers },
            body: JSON.stringify(body),
        });
    return { deps, app, report };
}

const FULL_BODY = {
    text: LINE,
    provider: 'aloud',
    model: 'claude-opus-5-5',
    mode: 'exploration',
    language: 'en',
    version: '2.23.0',
    platform: 'android',
};

describe('POST /cloud/v1/ai-reports', () => {
    it('keeps a signed-out report with what the operator needs and nothing that links it', async () => {
        const { deps, report } = setup();
        const res = await report({ ...FULL_BODY, sessionId: 'sess-1', accountId: 'acct-1' });
        expect(res.status).toBe(204);
        const rows = await deps.store.aiReportsSince(0);
        expect(rows).toHaveLength(1);
        const { id, ts, ...kept } = rows[0]!;
        expect(id).toBeTruthy();
        expect(ts).toBeGreaterThan(Date.now() / 1000 - 60);
        expect(kept).toEqual(FULL_BODY);
        expect(JSON.stringify(rows)).not.toMatch(/sess-1|acct-1|198\.51/);
    });

    it("ignores a signed-in caller's token: the row names no account", async () => {
        const { deps, app, report } = setup();
        const auth = (await (await app.request('/cloud/v1/auth/dev', { method: 'POST' })).json()) as AuthResponse;
        const res = await report(FULL_BODY, { authorization: `Bearer ${auth.token}` });
        expect(res.status).toBe(204);
        const [row] = await deps.store.aiReportsSince(0);
        expect(Object.keys(row!).sort()).toEqual(
            ['id', 'language', 'mode', 'model', 'platform', 'provider', 'text', 'ts', 'version'].sort()
        );
        expect(JSON.stringify(row)).not.toContain(auth.account.id);
    });

    it('clips the line and the short fields, and drops a build that does not parse', async () => {
        const { deps, report } = setup();
        const res = await report({
            text: `  ${'a'.repeat(MAX_AI_REPORT_CHARS + 500)}  `,
            provider: 'p'.repeat(300),
            model: 42,
            version: 'not-a-version',
            platform: 'android',
        });
        expect(res.status).toBe(204);
        const [row] = await deps.store.aiReportsSince(0);
        expect(row!.text).toHaveLength(MAX_AI_REPORT_CHARS);
        expect(row!.text.endsWith('…')).toBe(true);
        expect(row!.provider).toHaveLength(80);
        expect(row).toMatchObject({ model: '', mode: '', language: '', version: '', platform: '' });
    });

    it('refuses a report with no line, and stores nothing', async () => {
        const { deps, report } = setup();
        for (const body of [{}, { text: '   ' }, { text: 7 }]) {
            expect((await report(body)).status).toBe(400);
        }
        expect(await deps.store.aiReportsSince(0)).toHaveLength(0);
    });

    it('limits each IP to 10 an hour, without holding up another IP', async () => {
        const { deps, report } = setup();
        for (let i = 0; i < 10; i++) expect((await report(FULL_BODY)).status).toBe(204);
        const refused = await report(FULL_BODY);
        expect(refused.status).toBe(429);
        expect(((await refused.json()) as { error: { code: string } }).error.code).toBe('quota_exceeded');
        expect((await report(FULL_BODY, { 'fly-client-ip': '203.0.113.5' })).status).toBe(204);
        expect(await deps.store.aiReportsSince(0)).toHaveLength(11);
    });

    it('stops at 300 a day across every IP', async () => {
        const { deps, report } = setup();
        for (let i = 0; i < 300; i++) {
            const res = await report(FULL_BODY, { 'fly-client-ip': `10.0.${Math.floor(i / 10)}.${i % 10}` });
            expect(res.status).toBe(204);
        }
        expect((await report(FULL_BODY, { 'fly-client-ip': '10.9.9.9' })).status).toBe(429);
        expect(await deps.store.aiReportsSince(0)).toHaveLength(300);
    });
});

describe('GET /cloud/v1/admin/ai-reports', () => {
    function row(over: Partial<AiReport>): AiReport {
        return { ...FULL_BODY, id: 'r', ts: Date.now() / 1000, ...over };
    }

    it('lists the window newest first, behind the admin gate', async () => {
        const { deps, app } = setup();
        const now = Date.now() / 1000;
        await deps.store.appendAiReport(row({ id: 'old', ts: now - 40 * 86_400 }));
        await deps.store.appendAiReport(row({ id: 'a', ts: now - 3600, text: 'first' }));
        await deps.store.appendAiReport(row({ id: 'b', ts: now - 60, text: 'second' }));
        const res = await app.request('/cloud/v1/admin/ai-reports', { headers: { authorization: `Bearer ${ADMIN}` } });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { total: number; reports: AiReport[] };
        expect(body.total).toBe(2);
        expect(body.reports.map((r) => [r.id, r.text])).toEqual([
            ['b', 'second'],
            ['a', 'first'],
        ]);
        const wider = await app.request('/cloud/v1/admin/ai-reports?sinceHours=2160', {
            headers: { authorization: `Bearer ${ADMIN}` },
        });
        expect(((await wider.json()) as { total: number }).total).toBe(3);
        expect((await app.request('/cloud/v1/admin/ai-reports')).status).toBe(401);
    });

    it('shows the read token that reports came in, never the line', async () => {
        const { deps, app } = setup();
        await deps.store.appendAiReport(row({ id: 'a' }));
        const res = await app.request('/cloud/v1/admin/ai-reports', { headers: { authorization: `Bearer ${READ}` } });
        expect(res.status).toBe(200);
        const body = (await res.json()) as { total: number; reports: Array<AiReport & { redacted?: boolean }> };
        expect(body.total).toBe(1);
        expect(body.reports[0]).toMatchObject({ text: '', redacted: true, model: 'claude-opus-5-5', mode: 'exploration' });
        expect(JSON.stringify(body)).not.toContain('tightness');
    });
});

describe('AI reports - stores and retention', () => {
    const stores: Array<[string, () => CreditsStore]> = [
        ['MemoryCreditsStore', () => new MemoryCreditsStore()],
        ['SqliteCreditsStore(:memory:)', () => new SqliteCreditsStore(':memory:')],
    ];
    const sample = (id: string, ts: number): AiReport => ({ ...FULL_BODY, id, ts });

    it.each(stores)('%s round-trips rows newest first and filters by ts', async (_name, make) => {
        const store = make();
        await store.appendAiReport(sample('old', 10));
        await store.appendAiReport(sample('new', 20));
        expect(await store.aiReportsSince(0)).toEqual([sample('new', 20), sample('old', 10)]);
        expect((await store.aiReportsSince(15)).map((r) => r.id)).toEqual(['new']);
    });

    it.each(stores)('%s ages out only reports past the retention window', async (_name, make) => {
        const store = make();
        const now = 1_000_000_000;
        const edge = now - AI_REPORT_RETENTION_DAYS * 86_400;
        await store.appendAiReport(sample('gone', edge - 1));
        await store.appendAiReport(sample('edge', edge));
        await store.appendAiReport(sample('fresh', now - 60));
        expect(await ageOutAiReports(store, now)).toBe(1);
        expect((await store.aiReportsSince(0)).map((r) => r.id)).toEqual(['fresh', 'edge']);
        expect(await ageOutAiReports(store, now)).toBe(0);
    });
});
