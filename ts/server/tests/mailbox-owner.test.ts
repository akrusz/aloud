/**
 * Whose mailbox is it? A password signup proves nothing about the address typed
 * into it, so it must not keep that address from the person who can prove it.
 * Run through the routes on SQLite, with only Google's token check stubbed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/auth/google.js', async (original) => ({
    ...(await original<typeof import('../src/auth/google.js')>()),
    verifyGoogleIdToken: vi.fn(),
}));

import { loadConfig } from '../src/config.js';
import { buildDeps, type Deps } from '../src/deps.js';
import { createApp } from '../src/app.js';
import type { AuthResponse } from '../src/contract.js';
import { verifyGoogleIdToken } from '../src/auth/google.js';
import { connectIdentity } from '../src/auth/identity.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';

// Only Date is faked: scrypt and the router run on the real event loop. It never
// moves unless a test moves it, so a token and the revocation meant to end it
// fall in the same second.
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-22T12:00:00Z'));
});
afterEach(() => vi.useRealTimers());

type App = ReturnType<typeof createApp>;

function setup(): { deps: Deps; app: App } {
    const deps = buildDeps(loadConfig({ ANTHROPIC_API_KEY: 'sk-test', ALOUD_FREE_SIGNUP_CREDITS: '20' }), {
        store: new SqliteCreditsStore(':memory:'),
    });
    return { deps, app: createApp(deps) };
}

const post = (app: App, path: string, body: unknown, token?: string) =>
    app.request(`/cloud/v1${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
    });
const signup = (app: App, email: string, password: string, token?: string) =>
    post(app, '/auth/email/signup', { email, password }, token);
const login = (app: App, email: string, password: string) => post(app, '/auth/email/login', { email, password });
const google = (app: App, email: string, over: { sub?: string; emailVerified?: boolean; token?: string } = {}) => {
    vi.mocked(verifyGoogleIdToken).mockResolvedValueOnce({
        sub: over.sub ?? `g-${email}`,
        email,
        emailVerified: over.emailVerified ?? true,
        clients: ['web-client'],
    });
    return post(app, '/auth/google', { idToken: 'stub' }, over.token);
};
const read = async (res: Response): Promise<AuthResponse> => {
    expect(res.status).toBe(200);
    return (await res.json()) as AuthResponse;
};
const me = async (app: App, token: string): Promise<number> =>
    (await app.request('/cloud/v1/me', { headers: { authorization: `Bearer ${token}` } })).status;

const OWNER = 'owner@example.com';

describe('Google sign-in for an address somebody signed up with by password', () => {
    it('lets the owner in, and nothing from the signup still opens the account', async () => {
        const { app } = setup();
        const before = await read(await signup(app, OWNER, 'their-password'));

        const owner = await read(await google(app, OWNER));
        expect(owner.account.id).toBe(before.account.id);
        expect(owner.account.emailVerified).toBe(true);
        expect(owner.account.providers).toEqual(['google']);

        expect(await me(app, owner.token)).toBe(200);
        expect(await me(app, before.token)).toBe(401);
        expect((await login(app, OWNER, 'their-password')).status).toBe(401);
        expect((await post(app, '/auth/email/set-password', { password: 'back-in-again' }, before.token)).status).toBe(401);
    });

    it('keeps the balance, and gives the free credits once', async () => {
        const { deps, app } = setup();
        const before = await read(await signup(app, OWNER, 'their-password'));
        await deps.ledger.purchase(before.account.id, 100, 'stripe:cs_1');

        const first = await read(await google(app, OWNER));
        expect(first.granted?.connect).toBe(20);
        expect(first.account.creditsRemaining).toBe(120);

        const again = await read(await google(app, OWNER));
        expect(again.granted).toBeUndefined();
        expect(again.account.creditsRemaining).toBe(120);
    });

    it('the owner can set a password of their own afterwards', async () => {
        const { app } = setup();
        await signup(app, OWNER, 'their-password');
        const owner = await read(await google(app, OWNER));
        await read(await post(app, '/auth/email/set-password', { password: 'my-own-password' }, owner.token));
        expect((await read(await login(app, OWNER, 'my-own-password'))).account.id).toBe(owner.account.id);
        expect((await login(app, OWNER, 'their-password')).status).toBe(401);
    });

    it('takes the spelling Google vouched for, since gifts and invites match on it', async () => {
        const { deps, app } = setup();
        await signup(app, 'o.w.n.e.r+x@gmail.com', 'their-password');
        const owner = await read(await google(app, 'owner@gmail.com'));
        expect(owner.account.email).toBe('owner@gmail.com');
        expect((await deps.store.findLiveAccountByEmail('owner@gmail.com'))?.id).toBe(owner.account.id);
    });

    it('needs Google to have verified the address', async () => {
        const { app } = setup();
        const before = await read(await signup(app, OWNER, 'their-password'));
        expect((await google(app, OWNER, { emailVerified: false })).status).toBe(400);
        expect(await me(app, before.token)).toBe(200);
        expect((await login(app, OWNER, 'their-password')).status).toBe(200);
    });

    it("leaves an account alone when somebody's Google login is on it", async () => {
        const { app } = setup();
        const before = await read(await signup(app, OWNER, 'their-password'));
        await read(await google(app, 'other@example.com', { token: before.token }));
        expect((await google(app, OWNER)).status).toBe(400);
        expect(await me(app, before.token)).toBe(200);
        expect((await login(app, OWNER, 'their-password')).status).toBe(200);
    });

    it('a password sign-in under way at the time does not get through', async () => {
        const { deps, app } = setup();
        await signup(app, OWNER, 'their-password');
        // The takeover lands while the password is being checked.
        const getAccountById = deps.store.getAccountById.bind(deps.store);
        vi.spyOn(deps.store, 'getAccountById').mockImplementationOnce(async (id) => {
            await connectIdentity(deps, { provider: 'google', sub: 'g-1', email: OWNER, emailVerified: true });
            return getAccountById(id);
        });
        expect((await login(app, OWNER, 'their-password')).status).toBe(401);
    });
});

describe('an email signup from a signed-in caller', () => {
    it("does not put somebody else's address on the caller's account", async () => {
        const { deps, app } = setup();
        const caller = await read(await google(app, 'caller@example.com'));
        const refused = await signup(app, OWNER, 'some-password', caller.token);
        expect(refused.status).toBe(400);
        expect(await refused.text()).toContain('Sign out first');
        expect(await deps.store.getIdentity('email', OWNER)).toBeUndefined();
        expect(await me(app, caller.token)).toBe(200);
    });

    it('a password login left on another account by an older signup goes back to its verified owner', async () => {
        const { deps, app } = setup();
        const holder = await read(await google(app, 'caller@example.com'));
        await connectIdentity(
            deps,
            { provider: 'email', sub: OWNER, email: OWNER, emailVerified: false },
            { linkToAccountId: holder.account.id }
        );

        const owner = await read(await google(app, OWNER));
        await read(await post(app, '/auth/email/set-password', { password: 'my-own-password' }, owner.token));
        expect((await read(await login(app, OWNER, 'my-own-password'))).account.id).toBe(owner.account.id);
        expect((await read(await google(app, 'caller@example.com'))).account.id).toBe(holder.account.id);
    });
});
