/**
 * DELETE /cloud/v1/me — account self-deletion (meditation-pal-8jc). Confirms the
 * endpoint soft-deletes and that the session token is dead afterward (a
 * tombstoned account must not authenticate).
 */

import { describe, it, expect } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { loadConfig } from '../src/config.js';
import { buildDeps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';
import type { AuthResponse } from '../src/contract.js';

async function signIn(app: ReturnType<typeof createApp>): Promise<string> {
    const res = await app.request('/cloud/v1/auth/dev', { method: 'POST' });
    expect(res.status).toBe(200);
    return ((await res.json()) as AuthResponse).token;
}

describe('DELETE /cloud/v1/me', () => {
    it('deletes the account and kills the session token', async () => {
        // Non-strict so the dev sign-in route is available to mint a token.
        const app = createApp(buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1', ALOUD_FREE_SIGNUP_CREDITS: '10' })));
        const token = await signIn(app);
        const authed = { headers: { authorization: `Bearer ${token}` } };

        // The account is live first.
        expect((await app.request('/cloud/v1/me', authed)).status).toBe(200);

        const del = await app.request('/cloud/v1/me', { method: 'DELETE', ...authed });
        expect(del.status).toBe(200);
        expect(await del.json()).toEqual({ deleted: true });

        // The same token no longer authenticates.
        expect((await app.request('/cloud/v1/me', authed)).status).toBe(401);
    });

    it('leaves no form of the address on the account row, and the mailbox can sign up again', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-me-delete-'));
        const path = join(dir, 'db.sqlite');
        const store = new SqliteCreditsStore(path);
        try {
            const app = createApp(buildDeps(loadConfig({}), { store }));
            const signup = (email: string) =>
                app.request('/cloud/v1/auth/email/signup', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ email, password: 'hunter2hunter2' }),
                });
            const first = (await (await signup('John.Doe+tag@gmail.com')).json()) as AuthResponse;
            const del = await app.request('/cloud/v1/me', {
                method: 'DELETE',
                headers: { authorization: `Bearer ${first.token}` },
            });
            expect(del.status).toBe(200);

            const raw = new DatabaseSync(path);
            const row = raw.prepare('SELECT * FROM accounts WHERE id = ?').get(first.account.id) as Record<string, unknown>;
            raw.close();
            expect(row['deleted_at']).not.toBeNull();
            expect(JSON.stringify(row)).not.toMatch(/john|doe|gmail/i);

            // Any variant of the same mailbox signs up again as a new account.
            const again = await signup('johndoe@gmail.com');
            expect(again.status).toBe(200);
            const back = (await again.json()) as AuthResponse;
            expect(back.isNewAccount).toBe(true);
            expect(back.account.id).not.toBe(first.account.id);
        } finally {
            store.close();
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('requires auth', async () => {
        const app = createApp(buildDeps(loadConfig({ ALOUD_ENABLE_DEV_AUTH: '1' })));
        expect((await app.request('/cloud/v1/me', { method: 'DELETE' })).status).toBe(401);
    });
});
