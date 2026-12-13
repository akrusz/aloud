/**
 * SqliteCreditsStore parity + durability tests. The SQLite store is the
 * production swap for MemoryCreditsStore, so it must behave identically; the
 * shared suite runs the same assertions against both. A separate test proves
 * the one thing the memory store can't do — survive a "restart" (reopen the
 * same file).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MemoryCreditsStore } from '../src/credits/memory-store.js';
import { SqliteCreditsStore } from '../src/credits/sqlite-store.js';
import { Ledger } from '../src/credits/ledger.js';
import type { Account, CreditsStore, Identity } from '../src/credits/store.js';
import type { UsageEvent } from '../src/credits/usage.js';

const ACCOUNT: Account = {
    id: 'acct-1',
    email: 'a@example.com',
    emailVerified: true,
    createdAt: 100,
    signupIp: '203.0.113.7',
};

const IDENTITY: Identity = {
    provider: 'google',
    sub: 'sub-1',
    accountId: 'acct-1',
    emailVerified: true,
    grantedCredits: false,
    createdAt: 100,
};

function usageEvent(over: Partial<UsageEvent> = {}): UsageEvent {
    return {
        id: 'u-1',
        accountId: 'acct-1',
        sessionId: null,
        passId: null,
        purpose: 'utility',
        ts: 1000,
        kind: 'llm',
        provider: 'google',
        model: 'gemini-3.5-flash-lite',
        tokensIn: 50,
        tokensOut: 20,
        cacheRead: 4000,
        cacheCreation: 0,
        cacheCreation1h: 0,
        seconds: 0,
        chars: 0,
        providerCostUsd: 0.000123,
        credits: 0.00246,
        ...over,
    };
}

// Run the identical suite against each store implementation.
const implementations: Array<[string, () => CreditsStore]> = [
    ['MemoryCreditsStore', () => new MemoryCreditsStore()],
    ['SqliteCreditsStore(:memory:)', () => new SqliteCreditsStore(':memory:')],
];

describe.each(implementations)('CreditsStore parity: %s', (_name, make) => {
    let store: CreditsStore;

    beforeEach(() => {
        store = make();
    });

    it('round-trips an account by id (including signupIp)', async () => {
        await store.createAccount(ACCOUNT);
        expect(await store.getAccountById('acct-1')).toEqual(ACCOUNT);
        expect(await store.getAccountById('missing')).toBeUndefined();
    });

    it('omits signupIp when absent (exactOptionalPropertyTypes)', async () => {
        const noIp: Account = { ...ACCOUNT };
        delete noIp.signupIp;
        await store.createAccount(noIp);
        const got = await store.getAccountById('acct-1');
        expect(got).toEqual(noIp);
        expect('signupIp' in got!).toBe(false);
    });

    it('persists the email-updates opt-in at creation and via the setter', async () => {
        await store.createAccount({ ...ACCOUNT, emailUpdates: true });
        expect((await store.getAccountById('acct-1'))?.emailUpdates).toBe(true);
        await store.setAccountEmailUpdates('acct-1', false);
        const off = await store.getAccountById('acct-1');
        // Off reads as absent-or-false, matching a fresh account.
        expect(off?.emailUpdates ?? false).toBe(false);
        await store.setAccountEmailUpdates('acct-1', true);
        expect((await store.getAccountById('acct-1'))?.emailUpdates).toBe(true);
    });

    it('finds a live account by canonical mailbox (Gmail dots / +tag), excluding deleted', async () => {
        await store.createAccount({ ...ACCOUNT, id: 'gm', email: 'john.doe@gmail.com' });
        // A dot/+tag variant of the same inbox resolves to it.
        expect((await store.findLiveAccountByEmail('johndoe+promo@googlemail.com'))?.id).toBe('gm');
        // A genuinely different mailbox does not collide.
        expect(await store.findLiveAccountByEmail('someoneelse@gmail.com')).toBeUndefined();
        // Once tombstoned, the mailbox is free again (so a deleted user can return).
        await store.markAccountDeleted('gm', 200, 'deleted+gm@deleted.invalid');
        expect(await store.findLiveAccountByEmail('john.doe@gmail.com')).toBeUndefined();
    });

    it('markAccountDeleted scrubs the signup IP along with the email (meditation-pal-9rkg)', async () => {
        // Spread copy: the memory store keeps the caller's object by reference,
        // and this test mutates the account in place.
        await store.createAccount({ ...ACCOUNT });
        await store.markAccountDeleted('acct-1', 200, 'deleted+acct-1@deleted.invalid');
        const got = await store.getAccountById('acct-1');
        expect(got?.email).toBe('deleted+acct-1@deleted.invalid');
        expect('signupIp' in got!).toBe(false);
    });

    it('clearSignupIpsBefore scrubs only accounts at/before the cutoff, and counts them', async () => {
        await store.createAccount({ ...ACCOUNT }); // createdAt 100, has an IP
        await store.createAccount({
            ...ACCOUNT,
            id: 'acct-2',
            email: 'b@example.com',
            createdAt: 500,
            signupIp: '198.51.100.9',
        });
        const noIp: Account = { ...ACCOUNT, id: 'acct-3', email: 'c@example.com' };
        delete noIp.signupIp;
        await store.createAccount(noIp);

        // Inclusive cutoff: acct-1 cleared; acct-2 too new; acct-3 had none.
        expect(await store.clearSignupIpsBefore(100)).toBe(1);
        expect('signupIp' in (await store.getAccountById('acct-1'))!).toBe(false);
        expect((await store.getAccountById('acct-2'))?.signupIp).toBe('198.51.100.9');
        // Idempotent — a second sweep finds nothing left to clear.
        expect(await store.clearSignupIpsBefore(100)).toBe(0);
    });

    it('round-trips an identity by (provider, sub) and lists by account', async () => {
        await store.createAccount(ACCOUNT);
        await store.createIdentity(IDENTITY);
        expect(await store.getIdentity('google', 'sub-1')).toEqual(IDENTITY);
        expect(await store.getIdentity('google', 'nope')).toBeUndefined();
        expect(await store.getIdentitiesForAccount('acct-1')).toEqual([IDENTITY]);
    });

    it('rejects a duplicate (provider, sub) identity with the contract error', async () => {
        await store.createAccount(ACCOUNT);
        await store.createIdentity(IDENTITY);
        await expect(store.createIdentity({ ...IDENTITY, accountId: 'acct-1' })).rejects.toThrow(
            /already linked/
        );
    });

    it('marks an identity granted (idempotent flag flip)', async () => {
        await store.createAccount(ACCOUNT);
        await store.createIdentity(IDENTITY);
        await store.markIdentityGranted('google', 'sub-1');
        expect((await store.getIdentity('google', 'sub-1'))?.grantedCredits).toBe(true);
    });

    it('round-trips an email identity with its secretHash', async () => {
        await store.createAccount(ACCOUNT);
        const email: Identity = {
            provider: 'email',
            sub: 'a@example.com',
            accountId: 'acct-1',
            emailVerified: false,
            grantedCredits: false,
            createdAt: 100,
            secretHash: 'scrypt$deadbeef',
        };
        await store.createIdentity(email);
        expect(await store.getIdentity('email', 'a@example.com')).toEqual(email);
    });

    it('keeps ledger entries in insertion order (oldest first)', async () => {
        await store.createAccount(ACCOUNT);
        const ledger = new Ledger(store, () => 100);
        await ledger.grant('acct-1', 20);
        const holdId = await ledger.placeHold('acct-1', 5, 'turn');
        await ledger.settleHold('acct-1', holdId, 2, 'llm:anthropic');
        const entries = await store.listEntries('acct-1');
        expect(entries.map((e) => e.kind)).toEqual([
            'signup_grant',
            'hold',
            'hold_release',
            'debit',
        ]);
        expect(await ledger.balance('acct-1')).toBe(18);
    });

    it('credits a purchase only once on a replayed payment proof (idempotent)', async () => {
        await store.createAccount(ACCOUNT);
        const ledger = new Ledger(store, () => 100);
        // reason embeds the unique external ref (here an x402 settlement tx hash).
        const reason = 'purchase:plus:x402:0xdeadbeef';
        await ledger.purchase('acct-1', 110, reason);
        // A webhook retry / resubmitted settlement carries the SAME ref.
        await ledger.purchase('acct-1', 110, reason);
        expect(await ledger.balance('acct-1')).toBe(110);
        const purchases = (await store.listEntries('acct-1')).filter((e) => e.kind === 'purchase');
        expect(purchases).toHaveLength(1);
    });

    it('finds a purchase or refund entry by its reason, from any account', async () => {
        await store.createAccount(ACCOUNT);
        const ledger = new Ledger(store, () => 100);
        await ledger.purchase('acct-1', 40, 'purchase:clouds_40:apple:2000000001');
        await ledger.refund('acct-1', 40, 'refund:apple:2000000001');
        await ledger.debit('acct-1', 0, 'purchase:clouds_40:apple:2000000002');
        const found = await store.findLedgerEntry('purchase', 'purchase:clouds_40:apple:2000000001');
        expect(found).toMatchObject({ accountId: 'acct-1', kind: 'purchase', amount: 40 });
        expect((await store.findLedgerEntry('refund', 'refund:apple:2000000001'))?.amount).toBe(-40);
        // A debit with a purchase-shaped reason is not a purchase.
        expect(await store.findLedgerEntry('purchase', 'purchase:clouds_40:apple:2000000002')).toBeUndefined();
        expect(await store.findLedgerEntry('refund', 'purchase:clouds_40:apple:2000000001')).toBeUndefined();
    });

    it('only purchases are deduped — same reason on other kinds still applies', async () => {
        await store.createAccount(ACCOUNT);
        const ledger = new Ledger(store, () => 100);
        await ledger.grant('acct-1', 20, 'dup');
        await ledger.debit('acct-1', 5, 'dup');
        await ledger.debit('acct-1', 5, 'dup'); // not a purchase → not swallowed
        expect(await ledger.balance('acct-1')).toBe(10);
    });

    it('aggregation reads see every account and entry', async () => {
        await store.createAccount(ACCOUNT);
        await store.createAccount({ ...ACCOUNT, id: 'acct-2', email: 'b@example.com' });
        const ledger = new Ledger(store, () => 100);
        await ledger.grant('acct-1', 20);
        await ledger.grant('acct-2', 30);
        expect((await store.allAccounts()).map((a) => a.id).sort()).toEqual(['acct-1', 'acct-2']);
        expect((await store.allEntries()).reduce((s, e) => s + e.amount, 0)).toBe(50);
    });

    it('round-trips usage telemetry rows (full precision, null sessionId)', async () => {
        await store.createAccount(ACCOUNT);
        const llm = usageEvent({ id: 'u-llm' });
        const tts = usageEvent({
            id: 'u-tts',
            kind: 'tts',
            provider: 'google',
            model: 'Leda',
            tokensIn: 0,
            cacheRead: 0,
            chars: 420,
            purpose: null,
            sessionId: 'sess-9',
            providerCostUsd: 0.0126,
            credits: 0.252,
        });
        await store.appendUsage(llm);
        await store.appendUsage(tts);
        const all = await store.allUsage();
        expect(all).toHaveLength(2);
        // Exact round-trip including the fractional USD/credits and null session.
        expect(all.find((e) => e.id === 'u-llm')).toEqual(llm);
        expect(all.find((e) => e.id === 'u-tts')).toEqual(tts);
    });

    it('round-trips gifts; resolveGift is atomic; createGift idempotent on session', async () => {
        await store.createAccount(ACCOUNT); // the buyer
        const g = {
            id: 'gift-1',
            buyerAccountId: 'acct-1',
            recipientEmail: 'friend@e.com',
            credits: 50,
            stripeSessionId: 'cs_1',
            status: 'pending' as const,
            createdAt: 100,
        };
        await store.createGift(g);
        await store.createGift({ ...g, id: 'gift-2' }); // same session → idempotent no-op
        expect(await store.getGiftById('gift-1')).toEqual(g);
        expect(await store.getGiftById('gift-2')).toBeUndefined();
        expect((await store.getGiftByStripeSession('cs_1'))?.id).toBe('gift-1');
        expect((await store.getPendingGiftsForEmail('friend@e.com')).map((x) => x.id)).toEqual(['gift-1']);

        // First resolve wins; a second can't (no double-spend), and it leaves pending lists empty.
        expect(await store.resolveGift('gift-1', 'accepted', 200)).toBe(true);
        expect(await store.resolveGift('gift-1', 'declined', 300)).toBe(false);
        expect(await store.getPendingGiftsForEmail('friend@e.com')).toEqual([]);
        expect((await store.getGiftById('gift-1'))?.status).toBe('accepted');
    });

    it('records a grant key once; only the first record claims it', async () => {
        expect(await store.hasGrantKey('k-1')).toBe(false);
        expect(await store.recordGrantKey('k-1', 100)).toBe(true);
        expect(await store.recordGrantKey('k-1', 200)).toBe(false);
        expect(await store.hasGrantKey('k-1')).toBe(true);
    });

    it('round-trips and upserts operator settings', async () => {
        expect(await store.getSetting('free_signup_credits')).toBeUndefined();
        await store.setSetting('free_signup_credits', '0');
        expect(await store.getSetting('free_signup_credits')).toBe('0');
        await store.setSetting('free_signup_credits', '7'); // upsert, not duplicate
        expect(await store.getSetting('free_signup_credits')).toBe('7');
    });

    it('retreat passes: window + status gate, idempotent member, latest-ending wins', async () => {
        await store.createAccount(ACCOUNT);
        // A pass covering [100, 200], member added twice (idempotent).
        await store.createRetreatPass({
            id: 'pass-1',
            label: 'Retreat Name',
            startsAt: 100,
            endsAt: 200,
            perAttendeeDailyCap: null,
            status: 'active',
            createdAt: 50,
        });
        await store.addRetreatMember({ passId: 'pass-1', accountId: 'acct-1', joinedAt: 60 });
        await store.addRetreatMember({ passId: 'pass-1', accountId: 'acct-1', joinedAt: 70 });
        expect(await store.listRetreatMembers('pass-1')).toHaveLength(1);

        // Active only inside the window.
        expect(await store.activeRetreatPassForAccount('acct-1', 99)).toBeUndefined();
        expect((await store.activeRetreatPassForAccount('acct-1', 150))?.id).toBe('pass-1');
        expect(await store.activeRetreatPassForAccount('acct-1', 201)).toBeUndefined();
        expect(await store.activeRetreatPassForAccount('acct-1', 100)).toBeDefined(); // inclusive
        expect(await store.activeRetreatPassForAccount('acct-1', 200)).toBeDefined(); // inclusive

        // A second, later-ending pass overlapping the first → it wins the tie.
        await store.createRetreatPass({
            id: 'pass-2',
            label: 'Summer Sesshin',
            startsAt: 120,
            endsAt: 300,
            perAttendeeDailyCap: 40,
            status: 'active',
            createdAt: 80,
        });
        await store.addRetreatMember({ passId: 'pass-2', accountId: 'acct-1', joinedAt: 90 });
        expect((await store.activeRetreatPassForAccount('acct-1', 150))?.id).toBe('pass-2');
        // listRetreatPasses is newest-created first.
        expect((await store.listRetreatPasses()).map((p) => p.id)).toEqual(['pass-2', 'pass-1']);

        // Revoke stops coverage immediately, even inside the window.
        await store.revokeRetreatPass('pass-2');
        await store.revokeRetreatPass('pass-1');
        expect(await store.activeRetreatPassForAccount('acct-1', 150)).toBeUndefined();
        expect((await store.getRetreatPass('pass-1'))?.status).toBe('revoked');
    });

    it('retreat passes: usageCreditsSince sums an account window for the daily cap', async () => {
        await store.createAccount(ACCOUNT);
        await store.createAccount({ ...ACCOUNT, id: 'acct-2', email: 'b@example.com' });
        await store.appendUsage(usageEvent({ id: 'old', ts: 500, credits: 5 }));
        await store.appendUsage(usageEvent({ id: 'in1', ts: 1500, credits: 3 }));
        await store.appendUsage(usageEvent({ id: 'in2', ts: 2000, credits: 2.5 }));
        await store.appendUsage(
            usageEvent({ id: 'other', accountId: 'acct-2', ts: 1500, credits: 9 })
        );
        // Only acct-1 events at/after the cutoff count.
        expect(await store.usageCreditsSince('acct-1', 1000)).toBeCloseTo(5.5);
        expect(await store.usageCreditsSince('acct-1', 0)).toBeCloseTo(10.5);
    });

    it('retreat invites: idempotent add, list by pass + by email, remove', async () => {
        await store.createRetreatPass({
            id: 'pass-1', label: 'R', startsAt: 0, endsAt: 1e12,
            perAttendeeDailyCap: null, status: 'active', createdAt: 0,
        });
        await store.addRetreatInvite({ passId: 'pass-1', email: 'a@e.com', invitedAt: 10 });
        await store.addRetreatInvite({ passId: 'pass-1', email: 'a@e.com', invitedAt: 20 }); // idempotent
        await store.addRetreatInvite({ passId: 'pass-1', email: 'b@e.com', invitedAt: 30 });
        expect((await store.listRetreatInvites('pass-1')).map((i) => i.email)).toEqual(['a@e.com', 'b@e.com']);
        expect((await store.invitesForEmail('a@e.com')).map((i) => i.passId)).toEqual(['pass-1']);

        await store.removeRetreatInvite('pass-1', 'a@e.com');
        expect((await store.listRetreatInvites('pass-1')).map((i) => i.email)).toEqual(['b@e.com']);
        expect(await store.invitesForEmail('a@e.com')).toEqual([]);
    });

    it('deleteRetreatPass removes the pass and its roster (members + invites)', async () => {
        await store.createAccount(ACCOUNT);
        await store.createRetreatPass({
            id: 'pass-1', label: 'R', startsAt: 0, endsAt: 1e12,
            perAttendeeDailyCap: null, status: 'revoked', createdAt: 0,
        });
        await store.addRetreatMember({ passId: 'pass-1', accountId: 'acct-1', joinedAt: 10 });
        await store.addRetreatInvite({ passId: 'pass-1', email: 'a@e.com', invitedAt: 10 });

        await store.deleteRetreatPass('pass-1');

        expect(await store.getRetreatPass('pass-1')).toBeUndefined();
        expect(await store.listRetreatPasses()).toEqual([]);
        // Roster is gone too — the FKs have no CASCADE, so the delete must clear
        // children first or it would throw against foreign_keys = ON.
        expect(await store.listRetreatMembers('pass-1')).toEqual([]);
        expect(await store.listRetreatInvites('pass-1')).toEqual([]);
    });
});

describe('SqliteCreditsStore — canonical-email unique index (duplicate-account guard)', () => {
    it('rejects a second LIVE account for the same canonical mailbox', async () => {
        const store = new SqliteCreditsStore(':memory:');
        await store.createAccount({ ...ACCOUNT, id: 'a', email: 'john.doe@gmail.com' });
        await expect(
            store.createAccount({ ...ACCOUNT, id: 'b', email: 'johndoe+x@gmail.com' })
        ).rejects.toThrow(/unique|constraint/i);
        store.close();
    });

    it('frees the mailbox after the first account is tombstoned', async () => {
        const store = new SqliteCreditsStore(':memory:');
        await store.createAccount({ ...ACCOUNT, id: 'a', email: 'john@gmail.com' });
        await store.markAccountDeleted('a', 200, 'deleted+a@deleted.invalid');
        // The partial index is WHERE deleted_at IS NULL, so the tombstone doesn't block this.
        await store.createAccount({ ...ACCOUNT, id: 'b', email: 'john@gmail.com' });
        expect((await store.findLiveAccountByEmail('john@gmail.com'))?.id).toBe('b');
        store.close();
    });

    it('backfills canonical_email and builds the index on a DB that predates the column', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-canon-'));
        const path = join(dir, 'db.sqlite');
        try {
            const first = new SqliteCreditsStore(path);
            await first.createAccount({ ...ACCOUNT, id: 'a', email: 'jane@gmail.com' });
            first.close();
            const raw = new DatabaseSync(path);
            // The index names the column, so it has to go first.
            raw.exec('DROP INDEX idx_accounts_canonical_live; ALTER TABLE accounts DROP COLUMN canonical_email');
            raw.close();
            const reopened = new SqliteCreditsStore(path);
            expect((await reopened.findLiveAccountByEmail('j.a.n.e@gmail.com'))?.id).toBe('a');
            await expect(
                reopened.createAccount({ ...ACCOUNT, id: 'b', email: 'jane+x@gmail.com' })
            ).rejects.toThrow(/unique|constraint/i);
            reopened.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('SqliteCreditsStore: a deleted account keeps no form of its address', () => {
    let dir: string;
    let path: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'aloud-tombstone-'));
        path = join(dir, 'db.sqlite');
    });
    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    /** Every column of every account, as the file holds them. */
    function accountRows(): Array<Record<string, unknown>> {
        const raw = new DatabaseSync(path);
        try {
            return raw.prepare('SELECT * FROM accounts ORDER BY id').all() as Array<Record<string, unknown>>;
        } finally {
            raw.close();
        }
    }
    /** Open and close the store, as a deploy's boot does. True when that
     *  committed nothing (data_version moves on another connection's commit). */
    function bootWritesNothing(): boolean {
        const watcher = new DatabaseSync(path);
        const version = () => (watcher.prepare('PRAGMA data_version').get() as { data_version: number }).data_version;
        try {
            const before = version();
            new SqliteCreditsStore(path).close();
            return version() === before;
        } finally {
            watcher.close();
        }
    }
    const ADDRESS = /john|doe|gmail/i;

    it('scrubs the canonical mailbox on delete, and a restart does not refill it', async () => {
        const store = new SqliteCreditsStore(path);
        await store.createAccount({ ...ACCOUNT, id: 'gone', email: 'John.Doe+tag@gmail.com', emailUpdates: true });
        await store.markAccountDeleted('gone', 200, 'deleted+gone@deleted.invalid');
        store.close();
        const [row] = accountRows();
        expect(row!['canonical_email']).toBeNull();
        expect(JSON.stringify(row)).not.toMatch(ADDRESS);

        expect(bootWritesNothing()).toBe(true);
        expect(accountRows()).toEqual([row]);
    });

    it('scrubs a tombstone deleted before that at boot, leaves live accounts alone, and changes nothing on the next boot', async () => {
        const first = new SqliteCreditsStore(path);
        await first.createAccount({ ...ACCOUNT, id: 'live', email: 'Jane.Roe@gmail.com' });
        await first.createAccount({ ...ACCOUNT, id: 'old', email: 'John.Doe+tag@gmail.com' });
        first.close();
        // What deletion wrote before it cleared canonical_email.
        const raw = new DatabaseSync(path);
        raw.exec(`UPDATE accounts SET deleted_at = 200, email = 'deleted+old@deleted.invalid', email_verified = 0,
                  signup_ip = NULL, email_updates = 0 WHERE id = 'old'`);
        raw.close();
        const [liveBefore, oldBefore] = accountRows();
        expect(oldBefore!['canonical_email']).toBe('johndoe@gmail.com');

        expect(bootWritesNothing()).toBe(false);
        const afterBoot = accountRows();
        expect(afterBoot[0]).toEqual(liveBefore);
        expect(afterBoot[1]!['canonical_email']).toBeNull();
        expect(JSON.stringify(afterBoot[1])).not.toMatch(ADDRESS);

        expect(bootWritesNothing()).toBe(true);
        expect(accountRows()).toEqual(afterBoot);

        // The live mailbox is still found and still unique; the deleted one is free.
        const store = new SqliteCreditsStore(path);
        expect((await store.findLiveAccountByEmail('janeroe@gmail.com'))?.id).toBe('live');
        await expect(store.createAccount({ ...ACCOUNT, id: 'dup', email: 'jane.roe+x@gmail.com' })).rejects.toThrow(
            /unique|constraint/i
        );
        expect(await store.findLiveAccountByEmail('john.doe@gmail.com')).toBeUndefined();
        await store.createAccount({ ...ACCOUNT, id: 'back', email: 'johndoe@gmail.com' });
        expect((await store.findLiveAccountByEmail('John.Doe+tag@gmail.com'))?.id).toBe('back');
        store.close();
    });
});

describe('SqliteCreditsStore column migrations', () => {
    it('opens a DB whose accounts and usage_events predate every column added since', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-columns-'));
        const path = join(dir, 'db.sqlite');
        try {
            // Both tables as they first shipped (after the google_sub rebuild);
            // the store creates every other table on open.
            const old = new DatabaseSync(path);
            old.exec(`
                CREATE TABLE accounts (
                    id TEXT PRIMARY KEY, email TEXT NOT NULL, email_verified INTEGER NOT NULL,
                    created_at REAL NOT NULL, signup_ip TEXT
                );
                CREATE TABLE usage_events (
                    id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id),
                    session_id TEXT, ts REAL NOT NULL, kind TEXT NOT NULL, provider TEXT NOT NULL,
                    model TEXT NOT NULL, tokens_in INTEGER NOT NULL, tokens_out INTEGER NOT NULL,
                    cache_read INTEGER NOT NULL, cache_creation INTEGER NOT NULL, seconds REAL NOT NULL,
                    chars INTEGER NOT NULL, provider_cost_usd REAL NOT NULL, credits REAL NOT NULL
                );
                INSERT INTO accounts VALUES ('acct-1','a@example.com',1,100,'203.0.113.7');
                INSERT INTO usage_events VALUES
                    ('old','acct-1',NULL,1000,'llm','google','gemini-3.5-flash-lite',50,20,4000,0,0,0,0.000123,0.00246);
            `);
            old.close();

            const store = new SqliteCreditsStore(path);
            // Rows written before the columns read back with their defaults.
            expect(await store.getAccountById('acct-1')).toEqual(ACCOUNT);
            expect(await store.allUsage()).toEqual([usageEvent({ id: 'old', purpose: null })]);
            // And each added column takes a write: pass_id, cache_creation_1h,
            // purpose, email_updates, deleted_at.
            const covered = usageEvent({ id: 'new', ts: 2000, passId: 'pass-1', cacheCreation1h: 7, purpose: 'facilitation' });
            await store.appendUsage(covered);
            expect((await store.allUsage())[1]).toEqual(covered);
            await store.setAccountEmailUpdates('acct-1', true);
            expect((await store.getAccountById('acct-1'))?.emailUpdates).toBe(true);
            // sessions_valid_after: absent on the old row (nothing revoked), then set.
            expect((await store.getAccountById('acct-1'))?.sessionsValidAfter).toBeUndefined();
            await store.setSessionsValidAfter('acct-1', 150);
            expect((await store.getAccountById('acct-1'))?.sessionsValidAfter).toBe(150);
            await store.markAccountDeleted('acct-1', 200, 'deleted+acct-1@deleted.invalid');
            expect((await store.getAccountById('acct-1'))?.deletedAt).toBe(200);
            store.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('SqliteCreditsStore incident account migration', () => {
    it('lets a DB whose incidents required an account take a row without one, old rows kept', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'aloud-incident-'));
        const path = join(dir, 'db.sqlite');
        const row = {
            id: 'old',
            ts: 10,
            accountId: 'acct-1',
            sessionId: 's',
            kind: 'tts_error' as const,
            source: 'server' as const,
            provider: 'azure',
            model: 'en-US-Ethan',
            detail: 'boom',
        };
        try {
            const first = new SqliteCreditsStore(path);
            await first.createAccount(ACCOUNT);
            first.close();
            const raw = new DatabaseSync(path);
            raw.exec(`
                DROP TABLE incidents;
                CREATE TABLE incidents (
                    id TEXT PRIMARY KEY, ts REAL NOT NULL,
                    account_id TEXT NOT NULL REFERENCES accounts(id), session_id TEXT,
                    kind TEXT NOT NULL, source TEXT NOT NULL, provider TEXT NOT NULL,
                    model TEXT NOT NULL, detail TEXT NOT NULL
                );
                CREATE INDEX idx_incidents_ts ON incidents(ts);
                INSERT INTO incidents VALUES ('old',10,'acct-1','s','tts_error','server','azure','en-US-Ethan','boom');
            `);
            raw.close();
            const reopened = new SqliteCreditsStore(path);
            await reopened.appendIncident({ ...row, id: 'new', ts: 20, accountId: '', sessionId: null });
            expect(await reopened.incidentsSince(0)).toEqual([
                { ...row, id: 'new', ts: 20, accountId: '', sessionId: null },
                row,
            ]);
            // A real account id is still checked against accounts.
            await expect(reopened.appendIncident({ ...row, id: 'x', accountId: 'nobody' })).rejects.toThrow(/FOREIGN KEY/);
            reopened.close();
            const after = new DatabaseSync(path);
            expect(after.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_incidents_ts'").get()).toBeDefined();
            after.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('SqliteCreditsStore durability', () => {
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'aloud-db-'));
    });
    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
    });

    it('persists accounts + identities + ledger across a reopen (restart)', async () => {
        const path = join(dir, 'aloud.db');
        const first = new SqliteCreditsStore(path);
        await first.createAccount(ACCOUNT);
        await first.createIdentity(IDENTITY);
        await new Ledger(first, () => 100).grant('acct-1', 20);
        first.close();

        // Reopen the same file — a fresh process would see exactly this.
        const second = new SqliteCreditsStore(path);
        expect(await second.getAccountById('acct-1')).toEqual(ACCOUNT);
        expect(await second.getIdentity('google', 'sub-1')).toEqual(IDENTITY);
        expect(await new Ledger(second, () => 100).balance('acct-1')).toBe(20);
        second.close();
    });

    // The production DB predates the identity model; opening it must migrate the
    // legacy accounts.google_sub column into the identities table and drop it,
    // preserving the ledger and not re-granting. (meditation-pal-116)
    it('migrates a legacy google_sub schema into identities on open', async () => {
        const path = join(dir, 'legacy.db');
        // Hand-build the OLD schema + a granted account and a never-granted one.
        const legacy = new DatabaseSync(path);
        legacy.exec(`
            CREATE TABLE accounts (
                id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL,
                email_verified INTEGER NOT NULL, created_at REAL NOT NULL, signup_ip TEXT
            );
            CREATE TABLE ledger (
                id TEXT PRIMARY KEY, account_id TEXT NOT NULL, kind TEXT NOT NULL,
                amount REAL NOT NULL, hold_id TEXT, reason TEXT NOT NULL, created_at REAL NOT NULL
            );
            INSERT INTO accounts VALUES ('old-1','gsub-1','x@e.com',1,10,NULL);
            INSERT INTO accounts VALUES ('old-2','gsub-2','y@e.com',1,11,NULL);
            INSERT INTO ledger VALUES ('l1','old-1','signup_grant',20,NULL,'grant',10);
        `);
        legacy.close();

        const store = new SqliteCreditsStore(path);
        // google_sub became a 'google' identity, ledger balance preserved.
        const id1 = await store.getIdentity('google', 'gsub-1');
        expect(id1?.accountId).toBe('old-1');
        expect(id1?.grantedCredits).toBe(true); // had a signup_grant
        const id2 = await store.getIdentity('google', 'gsub-2');
        expect(id2?.grantedCredits).toBe(false); // never granted
        expect(await new Ledger(store, () => 100).balance('old-1')).toBe(20);
        // The legacy column is gone; the account round-trips in the new shape.
        expect(await store.getAccountById('old-1')).toEqual({
            id: 'old-1',
            email: 'x@e.com',
            emailVerified: true,
            createdAt: 10,
        });
        // Re-opening the already-migrated DB is a clean no-op.
        store.close();
        const reopened = new SqliteCreditsStore(path);
        expect((await reopened.getIdentity('google', 'gsub-1'))?.accountId).toBe('old-1');
        reopened.close();
    });
});
