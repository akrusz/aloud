/**
 * Durable CreditsStore over SQLite (Node's built-in `node:sqlite`). Same
 * contract as MemoryCreditsStore; ledger.ts doesn't know which store is injected.
 *
 * SQLite not Postgres at this stage: the deploy is one small always-on box
 * (meditation-pal-a3u) at trial scale. A file on a persistent volume is durable
 * across restarts (the one thing MemoryCreditsStore can't do), gives the
 * append-only audit trail billing disputes need, and answers the metrics
 * aggregates with indexed queries. The same interface ports to Postgres if we
 * outgrow one box, with no change above this file.
 *
 * The ledger is append-only: only INSERT, never UPDATE or DELETE a ledger row.
 * Balance is summed from entries, so the table IS the audit log.
 *
 * `node:sqlite` is still flagged experimental by Node (one warning at first use),
 * but the synchronous API is stable enough for trial-scale single-process use.
 */

import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type {
    Account,
    ClientSeen,
    CreditsStore,
    Gift,
    GiftStatus,
    Identity,
    IdentityProvider,
    LedgerEntry,
    LedgerKind,
    RetreatInvite,
    RetreatMembership,
    RetreatPass,
    RetreatPassStatus,
} from './store.js';
import type { Incident, IncidentKind } from './incidents.js';
import type { AiReport } from './ai-reports.js';
import type { JudgeCallCount, JudgeOutcome, JudgeScoreCount } from './judge-counts.js';
import type { UsageEvent, UsageKind, UsagePurpose } from './usage.js';
import type { ClientPlatform } from '../contract.js';
import { normalizeEmail } from '../auth/email-key.js';
import { log } from '../logger.js';

/** SQL DDL, created on open if absent. Idempotent (IF NOT EXISTS). */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
    id            TEXT PRIMARY KEY,
    email         TEXT NOT NULL,
    email_verified INTEGER NOT NULL,
    created_at    REAL NOT NULL,
    signup_ip     TEXT,
    -- Soft-delete tombstone (meditation-pal-8jc): set ⇒ anonymized + can't sign
    -- in; the row stays so the append-only ledger's FKs survive.
    deleted_at    REAL,
    -- Canonical mailbox (normalizeEmail: case, +tag, Gmail dots). The
    -- one-account-per-mailbox key for sign-in linking + the duplicate guard.
    -- Backfilled and uniquely indexed (live rows only) by migrateAddCanonicalEmail.
    -- NULL on a tombstone: deletion scrubs it with the email.
    canonical_email TEXT,
    -- Opt-in to occasional product-update emails (strictly opt-in, default off).
    email_updates INTEGER NOT NULL DEFAULT 0,
    -- Session tokens issued before this (epoch seconds) no longer authenticate.
    -- NULL: nothing has ever been revoked. Added by migrateAddSessionsValidAfter.
    sessions_valid_after REAL,
    -- The app build last signed in on (Account.lastClient), all three or none.
    -- Added by migrateAddLastClient.
    last_client_version  TEXT,
    last_client_platform TEXT,
    last_client_seen_at  REAL
);
-- Sign-in identities (meditation-pal-116). (provider, sub) is globally unique:
-- one external identity → at most one account, ever. granted_credits records
-- whether connecting it produced the free grant (so it can't re-trigger).
CREATE TABLE IF NOT EXISTS identities (
    provider        TEXT NOT NULL,
    sub             TEXT NOT NULL,
    account_id      TEXT NOT NULL REFERENCES accounts(id),
    email_verified  INTEGER NOT NULL,
    granted_credits INTEGER NOT NULL DEFAULT 0,
    created_at      REAL NOT NULL,
    secret_hash     TEXT,
    PRIMARY KEY (provider, sub)
);
CREATE INDEX IF NOT EXISTS idx_identities_account ON identities(account_id);
-- Gift clouds (meditation-pal-bd5). Funded by a cleared Stripe payment; granted
-- once - to the recipient on accept, or to the buyer when they claim one that
-- came back 'returned' (declined or expired). Lifecycle: credits/gifts.ts.
CREATE TABLE IF NOT EXISTS gifts (
    id                TEXT PRIMARY KEY,
    buyer_account_id  TEXT NOT NULL REFERENCES accounts(id),
    recipient_email   TEXT NOT NULL,
    credits           REAL NOT NULL,
    stripe_session_id TEXT NOT NULL UNIQUE,
    status            TEXT NOT NULL,
    created_at        REAL NOT NULL,
    resolved_at       REAL
);
CREATE INDEX IF NOT EXISTS idx_gifts_recipient ON gifts(recipient_email, status);
CREATE TABLE IF NOT EXISTS ledger (
    id         TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    kind       TEXT NOT NULL,
    amount     REAL NOT NULL,
    hold_id    TEXT,
    reason     TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ledger_account ON ledger(account_id);
-- Idempotent purchases (meditation-pal-0g6 / du9): at most one credit per
-- payment proof. A purchase reason embeds the unique external ref (Stripe
-- session id, or x402 settlement tx hash), so a replayed webhook / resubmitted
-- settlement hits this constraint instead of double-crediting. Partial index:
-- only 'purchase' rows are constrained; debits/holds/grants are unaffected.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_purchase_ref
    ON ledger(reason) WHERE kind = 'purchase';
-- Idempotent clawbacks (meditation-pal-7tl): a refund/dispute reason embeds the
-- charge/dispute id, so a replayed reversal webhook claws back exactly once.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_refund_ref
    ON ledger(reason) WHERE kind = 'refund';
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
-- Grant-eligibility keys (anti-farming, meditation-pal-8jc). Append-only log of
-- hashed keys that have ever received a free grant: the mailbox for the connect
-- grant (auth/email-key.ts), plus the beta bonus's account/identity/mailbox keys
-- (quota/beta-bonus.ts). Outlives the accounts/identities it came from, so
-- deleting and recreating an account can't re-claim the freebie. Never stores
-- the address.
CREATE TABLE IF NOT EXISTS grant_keys (
    key_hash   TEXT PRIMARY KEY,
    created_at REAL NOT NULL
);
-- Raw per-call usage telemetry (cost attribution), separate from the money
-- ledger above. One row per metered provider call. provider_cost_usd is full
-- precision; credits is the fractional amount debited. See usage.ts.
CREATE TABLE IF NOT EXISTS usage_events (
    id                TEXT PRIMARY KEY,
    account_id        TEXT NOT NULL REFERENCES accounts(id),
    session_id        TEXT,
    ts                REAL NOT NULL,
    kind              TEXT NOT NULL,
    provider          TEXT NOT NULL,
    model             TEXT NOT NULL,
    tokens_in         INTEGER NOT NULL,
    tokens_out        INTEGER NOT NULL,
    cache_read        INTEGER NOT NULL,
    cache_creation    INTEGER NOT NULL,
    seconds           REAL NOT NULL,
    chars             INTEGER NOT NULL,
    provider_cost_usd REAL NOT NULL,
    credits           REAL NOT NULL,
    -- Retreat pass that covered this call (meditation-pal-414), or NULL when
    -- metered normally. Lets the admin attribute per-retreat spend.
    pass_id           TEXT,
    -- Subset of cache_creation written at the 1h TTL (the retired anchor
    -- breakpoint), billed at 2x input. Added after the table existed → also a migration.
    cache_creation_1h INTEGER NOT NULL DEFAULT 0,
    purpose           TEXT -- LLM rows: 'facilitation' | 'utility' | 'keepalive', NULL predates the tag; STT rows: 'setup' or NULL
);
CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage_events(ts);
CREATE INDEX IF NOT EXISTS idx_usage_account ON usage_events(account_id);
-- Incident log (meditation-pal-xtgh): what went wrong on metered calls, for
-- the admin panel. Content-free by construction (credits/incidents.ts).
CREATE TABLE IF NOT EXISTS incidents (
    id         TEXT PRIMARY KEY,
    ts         REAL NOT NULL,
    -- NULL = no account: a public route (voice preview) or a server sweep.
    account_id TEXT REFERENCES accounts(id),
    session_id TEXT,
    kind       TEXT NOT NULL,
    source     TEXT NOT NULL,
    provider   TEXT NOT NULL,
    model      TEXT NOT NULL,
    detail     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_incidents_ts ON incidents(ts);
-- AI content reports (meditation-pal-3xit): a facilitator line flagged from the
-- app. No account, session or IP column on purpose (credits/ai-reports.ts);
-- rows older than AI_REPORT_RETENTION_DAYS are deleted by the hourly sweep.
CREATE TABLE IF NOT EXISTS ai_reports (
    id       TEXT PRIMARY KEY,
    ts       REAL NOT NULL,
    text     TEXT NOT NULL,
    provider TEXT NOT NULL,
    model    TEXT NOT NULL,
    mode     TEXT NOT NULL,
    language TEXT NOT NULL,
    version  TEXT NOT NULL,
    platform TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_reports_ts ON ai_reports(ts);
-- Judge score counts (the admin panel's Health view): per UTC day (day = its
-- midnight, epoch seconds), the answers each classifier's asks got at each
-- score in hundredths, and each classifier's calls by outcome and latency
-- bucket. Counts only: no utterance, account or session column on purpose
-- (credits/judge-counts.ts). Kept like usage_events and incidents.
CREATE TABLE IF NOT EXISTS judge_scores (
    day        INTEGER NOT NULL,
    classifier TEXT NOT NULL,
    ask        TEXT NOT NULL,
    score      INTEGER NOT NULL,
    n          INTEGER NOT NULL,
    PRIMARY KEY (day, classifier, ask, score)
);
CREATE TABLE IF NOT EXISTS judge_calls (
    day        INTEGER NOT NULL,
    classifier TEXT NOT NULL,
    outcome    TEXT NOT NULL, -- 'answered' | 'failed'
    latency_ms INTEGER NOT NULL, -- the bucket's lower edge
    n          INTEGER NOT NULL,
    PRIMARY KEY (day, classifier, outcome, latency_ms)
);
-- NOTE: idx_usage_pass (on the pass_id column) is created in the constructor
-- AFTER migrateAddUsagePassId(), not here. On a DB created before retreat passes
-- the usage_events table predates pass_id, so indexing it inside SCHEMA (which
-- runs before the column migration) throws "no such column: pass_id". See the
-- constructor.
-- Retreat passes (meditation-pal-414). Operator-created, time-boxed unlimited
-- access: a member's metered calls bypass billing while now is inside the
-- window and status='active'. Members are added by the admin (no shareable
-- code), so there's no seat cap - the operator controls the roster.
CREATE TABLE IF NOT EXISTS retreat_passes (
    id                     TEXT PRIMARY KEY,
    label                  TEXT NOT NULL,
    starts_at              REAL NOT NULL,
    ends_at                REAL NOT NULL,
    -- Per-attendee daily credit-equivalent ceiling; NULL = truly unlimited.
    per_attendee_daily_cap REAL,
    status                 TEXT NOT NULL,
    created_at             REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS retreat_memberships (
    pass_id    TEXT NOT NULL REFERENCES retreat_passes(id),
    account_id TEXT NOT NULL REFERENCES accounts(id),
    joined_at  REAL NOT NULL,
    PRIMARY KEY (pass_id, account_id)
);
CREATE INDEX IF NOT EXISTS idx_retreat_members_account ON retreat_memberships(account_id);
-- Pending invites (meditation-pal-n9kd): a pass member added by email before
-- they have an account. Resolved to a membership on their first sign-in.
CREATE TABLE IF NOT EXISTS retreat_invites (
    pass_id    TEXT NOT NULL REFERENCES retreat_passes(id),
    email      TEXT NOT NULL,
    invited_at REAL NOT NULL,
    PRIMARY KEY (pass_id, email)
);
CREATE INDEX IF NOT EXISTS idx_retreat_invites_email ON retreat_invites(email);
`;

type Row = Record<string, string | number | bigint | Uint8Array | null>;

function isConstraintViolation(err: unknown): boolean {
    return String(err).includes('UNIQUE') || String(err).includes('constraint');
}

function rowToAccount(r: Row): Account {
    const account: Account = {
        id: String(r['id']),
        email: String(r['email']),
        emailVerified: Number(r['email_verified']) !== 0,
        createdAt: Number(r['created_at']),
    };
    // exactOptionalPropertyTypes: attach only when actually present.
    if (r['signup_ip'] != null) account.signupIp = String(r['signup_ip']);
    if (r['deleted_at'] != null) account.deletedAt = Number(r['deleted_at']);
    if (Number(r['email_updates']) !== 0) account.emailUpdates = true;
    if (r['sessions_valid_after'] != null) account.sessionsValidAfter = Number(r['sessions_valid_after']);
    if (r['last_client_version'] != null && r['last_client_platform'] != null && r['last_client_seen_at'] != null) {
        account.lastClient = {
            version: String(r['last_client_version']),
            platform: String(r['last_client_platform']) as ClientPlatform,
            seenAt: Number(r['last_client_seen_at']),
        };
    }
    return account;
}

function rowToIdentity(r: Row): Identity {
    const identity: Identity = {
        provider: String(r['provider']) as IdentityProvider,
        sub: String(r['sub']),
        accountId: String(r['account_id']),
        emailVerified: Number(r['email_verified']) !== 0,
        grantedCredits: Number(r['granted_credits']) !== 0,
        createdAt: Number(r['created_at']),
    };
    if (r['secret_hash'] != null) identity.secretHash = String(r['secret_hash']);
    return identity;
}

function rowToGift(r: Row): Gift {
    const gift: Gift = {
        id: String(r['id']),
        buyerAccountId: String(r['buyer_account_id']),
        recipientEmail: String(r['recipient_email']),
        credits: Number(r['credits']),
        stripeSessionId: String(r['stripe_session_id']),
        status: String(r['status']) as GiftStatus,
        createdAt: Number(r['created_at']),
    };
    if (r['resolved_at'] != null) gift.resolvedAt = Number(r['resolved_at']);
    return gift;
}

function rowToEntry(r: Row): LedgerEntry {
    const entry: LedgerEntry = {
        id: String(r['id']),
        accountId: String(r['account_id']),
        kind: String(r['kind']) as LedgerKind,
        amount: Number(r['amount']),
        reason: String(r['reason']),
        createdAt: Number(r['created_at']),
    };
    if (r['hold_id'] != null) entry.holdId = String(r['hold_id']);
    return entry;
}

function rowToIncident(r: Row): Incident {
    return {
        id: String(r['id']),
        ts: Number(r['ts']),
        accountId: r['account_id'] != null ? String(r['account_id']) : '',
        sessionId: r['session_id'] != null ? String(r['session_id']) : null,
        kind: String(r['kind']) as IncidentKind,
        source: String(r['source']) as Incident['source'],
        provider: String(r['provider']),
        model: String(r['model']),
        detail: String(r['detail']),
    };
}

function rowToAiReport(r: Row): AiReport {
    return {
        id: String(r['id']),
        ts: Number(r['ts']),
        text: String(r['text']),
        provider: String(r['provider']),
        model: String(r['model']),
        mode: String(r['mode']),
        language: String(r['language']),
        version: String(r['version']),
        platform: String(r['platform']),
    };
}

function rowToJudgeScore(r: Row): JudgeScoreCount {
    return {
        day: Number(r['day']),
        classifier: String(r['classifier']),
        ask: String(r['ask']),
        score: Number(r['score']),
        n: Number(r['n']),
    };
}

function rowToJudgeCall(r: Row): JudgeCallCount {
    return {
        day: Number(r['day']),
        classifier: String(r['classifier']),
        outcome: String(r['outcome']) as JudgeOutcome,
        latencyMs: Number(r['latency_ms']),
        n: Number(r['n']),
    };
}

function rowToUsage(r: Row): UsageEvent {
    return {
        id: String(r['id']),
        accountId: String(r['account_id']),
        sessionId: r['session_id'] != null ? String(r['session_id']) : null,
        passId: r['pass_id'] != null ? String(r['pass_id']) : null,
        purpose: r['purpose'] != null ? (String(r['purpose']) as UsagePurpose) : null,
        ts: Number(r['ts']),
        kind: String(r['kind']) as UsageKind,
        provider: String(r['provider']),
        model: String(r['model']),
        tokensIn: Number(r['tokens_in']),
        tokensOut: Number(r['tokens_out']),
        cacheRead: Number(r['cache_read']),
        cacheCreation: Number(r['cache_creation']),
        cacheCreation1h: Number(r['cache_creation_1h'] ?? 0),
        seconds: Number(r['seconds']),
        chars: Number(r['chars']),
        providerCostUsd: Number(r['provider_cost_usd']),
        credits: Number(r['credits']),
    };
}

function rowToRetreatPass(r: Row): RetreatPass {
    return {
        id: String(r['id']),
        label: String(r['label']),
        startsAt: Number(r['starts_at']),
        endsAt: Number(r['ends_at']),
        perAttendeeDailyCap:
            r['per_attendee_daily_cap'] != null ? Number(r['per_attendee_daily_cap']) : null,
        status: String(r['status']) as RetreatPassStatus,
        createdAt: Number(r['created_at']),
    };
}

function rowToInvite(r: Row): RetreatInvite {
    return {
        passId: String(r['pass_id']),
        email: String(r['email']),
        invitedAt: Number(r['invited_at']),
    };
}

export class SqliteCreditsStore implements CreditsStore {
    private readonly db: DatabaseSync;

    /** @param path DB file path, or ':memory:' for an ephemeral one (the
     *  store-parity tests use it to exercise the real SQL). */
    constructor(path: string) {
        this.db = new DatabaseSync(path);
        // WAL: better read/write concurrency and a durable, crash-safe journal,
        // the right default for an always-on server holding a credit ledger.
        // Harmless no-op for an in-memory database.
        this.db.exec('PRAGMA journal_mode = WAL');
        // FULL, not the perf-oriented NORMAL litestream suggests: this is a money
        // ledger, so fsync the WAL on every commit. A purchase the webhook
        // acknowledged must be durable on the volume immediately, not only at the
        // next checkpoint; otherwise a commit sitting in the WAL page-cache is
        // lost if the VM goes away first (the meditation-pal-5iv4 failure mode).
        // Cheap at trial write volume.
        this.db.exec('PRAGMA synchronous = FULL');
        this.db.exec('PRAGMA foreign_keys = ON');
        this.db.exec(SCHEMA);
        this.migrateLegacyGoogleSub();
        this.migrateAddDeletedAt();
        this.migrateAddCanonicalEmail();
        this.migrateScrubTombstoneCanonicalEmail();
        this.migrateAddUsagePassId();
        this.migrateAddUsageCacheCreation1h();
        this.migrateAddUsagePurpose();
        this.migrateAddEmailUpdates();
        this.migrateAddSessionsValidAfter();
        this.migrateAddLastClient();
        this.migrateIncidentAccountNullable();
        // Index on pass_id AFTER the column migration above: on a pre-retreat
        // -passes DB the column doesn't exist until migrateAddUsagePassId runs,
        // so this can't live in SCHEMA (which runs first).
        this.db.exec('CREATE INDEX IF NOT EXISTS idx_usage_pass ON usage_events(pass_id)');
    }

    /** Add usage_events.cache_creation_1h to a DB predating the 1h cache anchor.
     *  Existing rows default to 0: no 1h writes were billed before it. */
    private migrateAddUsageCacheCreation1h(): void {
        if (this.hasColumn('usage_events', 'cache_creation_1h')) return;
        this.db.exec('ALTER TABLE usage_events ADD COLUMN cache_creation_1h INTEGER NOT NULL DEFAULT 0');
    }

    /** Add usage_events.purpose to a DB predating the tag. Existing rows stay
     *  NULL, which the report reads as "guess" (facilitationFilter). */
    private migrateAddUsagePurpose(): void {
        if (this.hasColumn('usage_events', 'purpose')) return;
        this.db.exec('ALTER TABLE usage_events ADD COLUMN purpose TEXT');
    }

    /** Add usage_events.pass_id to a DB predating retreat passes
     *  (meditation-pal-414). */
    private migrateAddUsagePassId(): void {
        if (this.hasColumn('usage_events', 'pass_id')) return;
        this.db.exec('ALTER TABLE usage_events ADD COLUMN pass_id TEXT');
    }

    /** Add accounts.email_updates to a DB predating the update-emails opt-in.
     *  Existing rows default to 0: nobody is opted in without checking the box. */
    private migrateAddEmailUpdates(): void {
        if (this.hasColumn('accounts', 'email_updates')) return;
        this.db.exec('ALTER TABLE accounts ADD COLUMN email_updates INTEGER NOT NULL DEFAULT 0');
    }

    /** Add accounts.sessions_valid_after to a DB predating session revocation.
     *  Existing rows stay NULL: every token already out there keeps working
     *  until its account revokes. */
    private migrateAddSessionsValidAfter(): void {
        if (this.hasColumn('accounts', 'sessions_valid_after')) return;
        this.db.exec('ALTER TABLE accounts ADD COLUMN sessions_valid_after REAL');
    }

    /** Add the accounts.last_client_* columns to a DB predating them. Existing
     *  rows stay NULL until that account's next app load. */
    private migrateAddLastClient(): void {
        const columns = [
            ['last_client_version', 'TEXT'],
            ['last_client_platform', 'TEXT'],
            ['last_client_seen_at', 'REAL'],
        ] as const;
        for (const [column, type] of columns) {
            if (!this.hasColumn('accounts', column)) this.db.exec(`ALTER TABLE accounts ADD COLUMN ${column} ${type}`);
        }
    }

    /** incidents.account_id was NOT NULL, so a row with no account (the public
     *  voice preview, the model sweep) failed the FK and was dropped
     *  (meditation-pal-shfl). SQLite can't relax a column constraint in place,
     *  so rebuild the table. Nothing references incidents, so FKs stay on. */
    private migrateIncidentAccountNullable(): void {
        const cols = this.db.prepare('PRAGMA table_info(incidents)').all() as Row[];
        const accountId = cols.find((c) => String(c['name']) === 'account_id');
        if (!accountId || Number(accountId['notnull']) === 0) return;
        this.db.exec('BEGIN');
        try {
            // DROP TABLE takes idx_incidents_ts with it.
            this.db.exec(`
                CREATE TABLE incidents_new (
                    id         TEXT PRIMARY KEY,
                    ts         REAL NOT NULL,
                    account_id TEXT REFERENCES accounts(id),
                    session_id TEXT,
                    kind       TEXT NOT NULL,
                    source     TEXT NOT NULL,
                    provider   TEXT NOT NULL,
                    model      TEXT NOT NULL,
                    detail     TEXT NOT NULL
                );
                INSERT INTO incidents_new
                    SELECT id, ts, account_id, session_id, kind, source, provider, model, detail FROM incidents;
                DROP TABLE incidents;
                ALTER TABLE incidents_new RENAME TO incidents;
                CREATE INDEX idx_incidents_ts ON incidents(ts);
            `);
            this.db.exec('COMMIT');
        } catch (err) {
            this.db.exec('ROLLBACK');
            throw err;
        }
    }

    /** Add accounts.canonical_email + its live-only unique index (meditation-pal
     *  duplicate-account guard). Canonicalization (Gmail dots, +tag, case) is JS,
     *  not SQL, so the backfill runs row by row. The UNIQUE index is partial
     *  (WHERE deleted_at IS NULL) so tombstones don't collide and a deleted
     *  mailbox can sign up fresh. Creating it THROWS if duplicate live accounts
     *  already share a mailbox; we catch, warn, and carry on. The app-level
     *  guard still blocks new dupes, and the index is created on the next boot
     *  once the operator resolves the duplicate in the admin panel. */
    private migrateAddCanonicalEmail(): void {
        if (!this.hasColumn('accounts', 'canonical_email')) {
            this.db.exec('ALTER TABLE accounts ADD COLUMN canonical_email TEXT');
        }
        // Backfill live rows missing it (none on a fresh DB, all on an existing
        // one). Tombstones keep their NULL (markAccountDeleted): refilling one
        // here would only be cleared again by migrateScrubTombstoneCanonicalEmail,
        // on every boot.
        const stale = this.db
            .prepare('SELECT id, email FROM accounts WHERE canonical_email IS NULL AND deleted_at IS NULL')
            .all() as Row[];
        const set = this.db.prepare('UPDATE accounts SET canonical_email = ? WHERE id = ?');
        for (const r of stale) set.run(normalizeEmail(String(r['email'])), String(r['id']));

        try {
            this.db.exec(
                `CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_canonical_live
                 ON accounts(canonical_email) WHERE deleted_at IS NULL`
            );
        } catch (err) {
            // Duplicate live mailboxes block the index. Don't fail startup; log
            // loudly so the operator deletes a dup in the admin panel, after
            // which the next restart creates it.
            log.warn('canonical_email unique index deferred - duplicate live accounts share a mailbox', {
                err: String(err),
            });
        }
    }

    /** Tombstones deleted before markAccountDeleted cleared canonical_email
     *  still hold the mailbox (lowercased, +tag and Gmail dots removed). Clear
     *  it. Once done this matches no row, so later boots change nothing. */
    private migrateScrubTombstoneCanonicalEmail(): void {
        const result = this.db
            .prepare('UPDATE accounts SET canonical_email = NULL WHERE deleted_at IS NOT NULL AND canonical_email IS NOT NULL')
            .run();
        const scrubbed = Number(result.changes);
        if (scrubbed > 0) log.info('canonical_email scrubbed from deleted accounts', { scrubbed });
    }

    /** Add accounts.deleted_at to a DB predating soft-delete
     *  (meditation-pal-8jc). SCHEMA's CREATE only covers fresh DBs, so a deployed
     *  prod DB needs this ALTER. No-op once the column is there. */
    private migrateAddDeletedAt(): void {
        if (this.hasColumn('accounts', 'deleted_at')) return;
        this.db.exec('ALTER TABLE accounts ADD COLUMN deleted_at REAL');
    }

    /**
     * One-time migration from the original 1:1 accounts.google_sub schema to the
     * accounts ↔ identities model (meditation-pal-116). If the legacy
     * `google_sub` column is present, backfill a 'google' identity per account,
     * setting granted_credits from whether the account already has a signup_grant
     * in the ledger (so we neither re-grant nor wrongly block a never-granted
     * account), then rebuild `accounts` without the column. No-op on a fresh or
     * already-migrated DB.
     */
    private migrateLegacyGoogleSub(): void {
        if (!this.hasColumn('accounts', 'google_sub')) return;

        // Backfill identities from the legacy column (idempotent via OR IGNORE).
        this.db.exec(`
            INSERT OR IGNORE INTO identities
                (provider, sub, account_id, email_verified, granted_credits, created_at)
            SELECT 'google', a.google_sub, a.id, a.email_verified,
                   CASE WHEN EXISTS (
                       SELECT 1 FROM ledger l
                       WHERE l.account_id = a.id AND l.kind = 'signup_grant'
                   ) THEN 1 ELSE 0 END,
                   a.created_at
            FROM accounts a
            WHERE a.google_sub IS NOT NULL;
        `);

        // Rebuild accounts without google_sub. FK off + a transaction so the
        // ledger/usage/identities rows referencing accounts(id) survive the
        // DROP/RENAME (ids are preserved, so the by-name FK re-resolves).
        this.db.exec('PRAGMA foreign_keys = OFF');
        this.db.exec('BEGIN');
        try {
            this.db.exec(`
                CREATE TABLE accounts_new (
                    id            TEXT PRIMARY KEY,
                    email         TEXT NOT NULL,
                    email_verified INTEGER NOT NULL,
                    created_at    REAL NOT NULL,
                    signup_ip     TEXT
                );
                INSERT INTO accounts_new (id, email, email_verified, created_at, signup_ip)
                    SELECT id, email, email_verified, created_at, signup_ip FROM accounts;
                DROP TABLE accounts;
                ALTER TABLE accounts_new RENAME TO accounts;
            `);
            this.db.exec('COMMIT');
        } catch (err) {
            this.db.exec('ROLLBACK');
            throw err;
        } finally {
            this.db.exec('PRAGMA foreign_keys = ON');
        }
    }

    /** The first row `sql` selects, mapped; undefined when there is none. */
    private one<T>(sql: string, map: (r: Row) => T, ...params: SQLInputValue[]): T | undefined {
        const row = this.db.prepare(sql).get(...params) as Row | undefined;
        return row ? map(row) : undefined;
    }

    /** Every row `sql` selects, mapped. */
    private many<T>(sql: string, map: (r: Row) => T, ...params: SQLInputValue[]): T[] {
        return (this.db.prepare(sql).all(...params) as Row[]).map(map);
    }

    private hasColumn(table: string, column: string): boolean {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[];
        return cols.some((c) => String(c['name']) === column);
    }

    /** Release the file handle (tests and graceful shutdown). */
    close(): void {
        this.db.close();
    }

    async getAccountById(id: string): Promise<Account | undefined> {
        return this.one('SELECT * FROM accounts WHERE id = ?', rowToAccount, id);
    }

    async createAccount(account: Account): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO accounts (id, email, email_verified, created_at, signup_ip, canonical_email, email_updates)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                account.id,
                account.email,
                account.emailVerified ? 1 : 0,
                account.createdAt,
                account.signupIp ?? null,
                normalizeEmail(account.email),
                account.emailUpdates ? 1 : 0
            );
    }

    async setAccountEmailVerified(accountId: string, email?: string): Promise<void> {
        this.db
            .prepare('UPDATE accounts SET email_verified = 1, email = COALESCE(?, email) WHERE id = ?')
            .run(email ?? null, accountId);
    }

    async setSessionsValidAfter(accountId: string, ts: number): Promise<void> {
        this.db.prepare('UPDATE accounts SET sessions_valid_after = ? WHERE id = ?').run(ts, accountId);
    }

    async setAccountEmailUpdates(accountId: string, optIn: boolean): Promise<void> {
        this.db
            .prepare('UPDATE accounts SET email_updates = ? WHERE id = ?')
            .run(optIn ? 1 : 0, accountId);
    }

    async setAccountLastClient(accountId: string, seen: ClientSeen): Promise<void> {
        this.db
            .prepare(
                'UPDATE accounts SET last_client_version = ?, last_client_platform = ?, last_client_seen_at = ? WHERE id = ?'
            )
            .run(seen.version, seen.platform, seen.seenAt, accountId);
    }

    async findLiveAccountByEmail(email: string): Promise<Account | undefined> {
        // Oldest live row wins if duplicates coexist (index temporarily absent).
        // rowid is monotonic with INSERT, so it stands in for created_at.
        return this.one(
            `SELECT * FROM accounts
             WHERE canonical_email = ? AND deleted_at IS NULL
             ORDER BY rowid LIMIT 1`,
            rowToAccount,
            normalizeEmail(email)
        );
    }

    async getIdentity(provider: IdentityProvider, sub: string): Promise<Identity | undefined> {
        return this.one('SELECT * FROM identities WHERE provider = ? AND sub = ?', rowToIdentity, provider, sub);
    }

    async createIdentity(identity: Identity): Promise<void> {
        try {
            this.db
                .prepare(
                    `INSERT INTO identities
                        (provider, sub, account_id, email_verified, granted_credits, created_at, secret_hash)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    identity.provider,
                    identity.sub,
                    identity.accountId,
                    identity.emailVerified ? 1 : 0,
                    identity.grantedCredits ? 1 : 0,
                    identity.createdAt,
                    identity.secretHash ?? null
                );
        } catch (err) {
            // Match MemoryCreditsStore: a duplicate identity is a domain error.
            if (isConstraintViolation(err)) {
                throw new Error('identity already linked to an account');
            }
            throw err;
        }
    }

    async getIdentitiesForAccount(accountId: string): Promise<Identity[]> {
        return this.many('SELECT * FROM identities WHERE account_id = ? ORDER BY created_at', rowToIdentity, accountId);
    }

    async markIdentityGranted(provider: IdentityProvider, sub: string): Promise<void> {
        this.db
            .prepare('UPDATE identities SET granted_credits = 1 WHERE provider = ? AND sub = ?')
            .run(provider, sub);
    }

    async setIdentitySecret(
        provider: IdentityProvider,
        sub: string,
        secretHash: string
    ): Promise<void> {
        this.db
            .prepare('UPDATE identities SET secret_hash = ? WHERE provider = ? AND sub = ?')
            .run(secretHash, provider, sub);
    }

    async deleteIdentity(provider: IdentityProvider, sub: string): Promise<void> {
        this.db.prepare('DELETE FROM identities WHERE provider = ? AND sub = ?').run(provider, sub);
    }

    async deleteIdentitiesForAccount(accountId: string): Promise<void> {
        this.db.prepare('DELETE FROM identities WHERE account_id = ?').run(accountId);
    }

    async markAccountDeleted(
        accountId: string,
        deletedAt: number,
        anonymizedEmail: string
    ): Promise<void> {
        this.db
            .prepare(
                `UPDATE accounts SET deleted_at = ?, email = ?, canonical_email = NULL, email_verified = 0,
                     signup_ip = NULL, email_updates = 0,
                     last_client_version = NULL, last_client_platform = NULL, last_client_seen_at = NULL
                 WHERE id = ?`
            )
            .run(deletedAt, anonymizedEmail, accountId);
    }

    async clearSignupIpsBefore(cutoff: number): Promise<number> {
        const result = this.db
            .prepare(
                'UPDATE accounts SET signup_ip = NULL WHERE signup_ip IS NOT NULL AND created_at <= ?'
            )
            .run(cutoff);
        return Number(result.changes);
    }

    async hasGrantKey(keyHash: string): Promise<boolean> {
        const row = this.db
            .prepare('SELECT 1 FROM grant_keys WHERE key_hash = ?')
            .get(keyHash) as Row | undefined;
        return row != null;
    }

    async recordGrantKey(keyHash: string, createdAt: number): Promise<boolean> {
        const result = this.db
            .prepare('INSERT OR IGNORE INTO grant_keys (key_hash, created_at) VALUES (?, ?)')
            .run(keyHash, createdAt);
        return Number(result.changes) > 0;
    }

    async createGift(gift: Gift): Promise<void> {
        try {
            this.db
                .prepare(
                    `INSERT INTO gifts
                        (id, buyer_account_id, recipient_email, credits, stripe_session_id, status, created_at, resolved_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    gift.id,
                    gift.buyerAccountId,
                    gift.recipientEmail,
                    gift.credits,
                    gift.stripeSessionId,
                    gift.status,
                    gift.createdAt,
                    gift.resolvedAt ?? null
                );
        } catch (err) {
            // Idempotent on the funding payment: a webhook retry for the same
            // checkout session must not create a second gift.
            if (isConstraintViolation(err)) return;
            throw err;
        }
    }

    async getGiftById(id: string): Promise<Gift | undefined> {
        return this.one('SELECT * FROM gifts WHERE id = ?', rowToGift, id);
    }

    async getGiftByStripeSession(stripeSessionId: string): Promise<Gift | undefined> {
        return this.one('SELECT * FROM gifts WHERE stripe_session_id = ?', rowToGift, stripeSessionId);
    }

    async getPendingGiftsForEmail(email: string): Promise<Gift[]> {
        return this.many(
            "SELECT * FROM gifts WHERE recipient_email = ? AND status = 'pending' ORDER BY created_at",
            rowToGift, email
        );
    }

    async getReturnedGiftsForBuyer(buyerAccountId: string): Promise<Gift[]> {
        return this.many(
            "SELECT * FROM gifts WHERE buyer_account_id = ? AND status = 'returned' ORDER BY created_at",
            rowToGift, buyerAccountId
        );
    }

    async allGifts(): Promise<Gift[]> {
        return this.many('SELECT * FROM gifts ORDER BY created_at', rowToGift);
    }

    async pendingGiftsCreatedBefore(cutoff: number): Promise<Gift[]> {
        return this.many(
            "SELECT * FROM gifts WHERE status = 'pending' AND created_at <= ? ORDER BY created_at",
            rowToGift, cutoff
        );
    }

    async resolveGift(
        id: string,
        status: Exclude<GiftStatus, 'pending'>,
        resolvedAt: number
    ): Promise<boolean> {
        // Conditional on still-pending, so concurrent accept/decline/expire can't
        // double-resolve and thus can't double-grant. changes() = rows updated.
        const result = this.db
            .prepare("UPDATE gifts SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'")
            .run(status, resolvedAt, id);
        return Number(result.changes) > 0;
    }

    async transitionGift(
        id: string,
        from: GiftStatus,
        to: GiftStatus,
        resolvedAt: number
    ): Promise<boolean> {
        // Atomic CAS: only the caller that finds it in `from` makes the change.
        const result = this.db
            .prepare('UPDATE gifts SET status = ?, resolved_at = ? WHERE id = ? AND status = ?')
            .run(to, resolvedAt, id, from);
        return Number(result.changes) > 0;
    }

    async appendEntry(entry: LedgerEntry): Promise<void> {
        try {
            this.db
                .prepare(
                    `INSERT INTO ledger (id, account_id, kind, amount, hold_id, reason, created_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?)`
                )
                .run(
                    entry.id,
                    entry.accountId,
                    entry.kind,
                    entry.amount,
                    entry.holdId ?? null,
                    entry.reason,
                    entry.createdAt
                );
        } catch (err) {
            // Idempotent purchases (idx_ledger_purchase_ref) and clawbacks
            // (idx_ledger_refund_ref): a duplicate (kind, reason) is a replayed
            // payment proof - a Stripe webhook retry, a resubmitted x402
            // settlement, or a re-delivered refund/dispute. Swallow it so the
            // account moves exactly once. Any other constraint failure is a real
            // bug, so only these external-ref kinds are forgiven.
            if (
                (entry.kind === 'purchase' || entry.kind === 'refund') &&
                isConstraintViolation(err)
            ) {
                return;
            }
            throw err;
        }
    }

    async listEntries(accountId: string): Promise<LedgerEntry[]> {
        // ORDER BY rowid = insertion order (oldest first), per the store
        // contract. The UUID `id` is random, so it can't order; SQLite's implicit
        // rowid is monotonic with INSERT.
        return this.many('SELECT * FROM ledger WHERE account_id = ? ORDER BY rowid', rowToEntry, accountId);
    }

    async findLedgerEntry(kind: 'purchase' | 'refund', reason: string): Promise<LedgerEntry | undefined> {
        return this.one('SELECT * FROM ledger WHERE kind = ? AND reason = ?', rowToEntry, kind, reason);
    }

    async allAccounts(): Promise<Account[]> {
        return this.many('SELECT * FROM accounts', rowToAccount);
    }

    async allEntries(): Promise<LedgerEntry[]> {
        return this.many('SELECT * FROM ledger', rowToEntry);
    }

    async appendUsage(event: UsageEvent): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO usage_events
                 (id, account_id, session_id, ts, kind, provider, model,
                  tokens_in, tokens_out, cache_read, cache_creation,
                  seconds, chars, provider_cost_usd, credits, pass_id,
                  cache_creation_1h, purpose)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                event.id,
                event.accountId,
                event.sessionId,
                event.ts,
                event.kind,
                event.provider,
                event.model,
                event.tokensIn,
                event.tokensOut,
                event.cacheRead,
                event.cacheCreation,
                event.seconds,
                event.chars,
                event.providerCostUsd,
                event.credits,
                event.passId,
                event.cacheCreation1h ?? 0,
                event.purpose ?? null
            );
    }

    async allUsage(): Promise<UsageEvent[]> {
        return this.many('SELECT * FROM usage_events ORDER BY ts', rowToUsage);
    }

    async appendIncident(incident: Incident): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO incidents
                 (id, ts, account_id, session_id, kind, source, provider, model, detail)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                incident.id,
                incident.ts,
                incident.accountId || null,
                incident.sessionId,
                incident.kind,
                incident.source,
                incident.provider,
                incident.model,
                incident.detail
            );
    }

    async incidentsSince(sinceTs: number): Promise<Incident[]> {
        return this.many('SELECT * FROM incidents WHERE ts >= ? ORDER BY ts DESC', rowToIncident, sinceTs);
    }

    async appendAiReport(report: AiReport): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO ai_reports (id, ts, text, provider, model, mode, language, version, platform)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                report.id,
                report.ts,
                report.text,
                report.provider,
                report.model,
                report.mode,
                report.language,
                report.version,
                report.platform
            );
    }

    async aiReportsSince(sinceTs: number): Promise<AiReport[]> {
        return this.many('SELECT * FROM ai_reports WHERE ts >= ? ORDER BY ts DESC', rowToAiReport, sinceTs);
    }

    async deleteAiReportsBefore(cutoff: number): Promise<number> {
        return Number(this.db.prepare('DELETE FROM ai_reports WHERE ts < ?').run(cutoff).changes);
    }

    async addJudgeCounts(scores: JudgeScoreCount[], calls: JudgeCallCount[]): Promise<void> {
        const score = this.db.prepare(
            `INSERT INTO judge_scores (day, classifier, ask, score, n) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(day, classifier, ask, score) DO UPDATE SET n = n + excluded.n`
        );
        const call = this.db.prepare(
            `INSERT INTO judge_calls (day, classifier, outcome, latency_ms, n) VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(day, classifier, outcome, latency_ms) DO UPDATE SET n = n + excluded.n`
        );
        // One transaction: one fsync for the batch, and never half of it.
        this.db.exec('BEGIN');
        try {
            for (const r of scores) score.run(r.day, r.classifier, r.ask, r.score, r.n);
            for (const r of calls) call.run(r.day, r.classifier, r.outcome, r.latencyMs, r.n);
            this.db.exec('COMMIT');
        } catch (e) {
            this.db.exec('ROLLBACK');
            throw e;
        }
    }

    async judgeCountsSince(sinceDay: number): Promise<{ scores: JudgeScoreCount[]; calls: JudgeCallCount[] }> {
        return {
            scores: this.many('SELECT * FROM judge_scores WHERE day >= ?', rowToJudgeScore, sinceDay),
            calls: this.many('SELECT * FROM judge_calls WHERE day >= ?', rowToJudgeCall, sinceDay),
        };
    }

    async getSetting(key: string): Promise<string | undefined> {
        const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
            | Row
            | undefined;
        return row ? String(row['value']) : undefined;
    }

    async setSetting(key: string, value: string): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO settings (key, value) VALUES (?, ?)
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value`
            )
            .run(key, value);
    }

    async createRetreatPass(pass: RetreatPass): Promise<void> {
        this.db
            .prepare(
                `INSERT INTO retreat_passes
                    (id, label, starts_at, ends_at, per_attendee_daily_cap, status, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                pass.id,
                pass.label,
                pass.startsAt,
                pass.endsAt,
                pass.perAttendeeDailyCap,
                pass.status,
                pass.createdAt
            );
    }

    async getRetreatPass(id: string): Promise<RetreatPass | undefined> {
        return this.one('SELECT * FROM retreat_passes WHERE id = ?', rowToRetreatPass, id);
    }

    async listRetreatPasses(): Promise<RetreatPass[]> {
        return this.many('SELECT * FROM retreat_passes ORDER BY created_at DESC', rowToRetreatPass);
    }

    async revokeRetreatPass(id: string): Promise<void> {
        this.db.prepare("UPDATE retreat_passes SET status = 'revoked' WHERE id = ?").run(id);
    }

    async deleteRetreatPass(id: string): Promise<void> {
        // Children first: the FKs into retreat_passes have no ON DELETE CASCADE
        // and foreign_keys is ON, so the pass row can't go while a membership or
        // invite references it. One transaction so roster and pass never end up
        // half-deleted. usage_events keep their pass_id (telemetry).
        this.db.exec('BEGIN');
        try {
            this.db.prepare('DELETE FROM retreat_invites WHERE pass_id = ?').run(id);
            this.db.prepare('DELETE FROM retreat_memberships WHERE pass_id = ?').run(id);
            this.db.prepare('DELETE FROM retreat_passes WHERE id = ?').run(id);
            this.db.exec('COMMIT');
        } catch (e) {
            this.db.exec('ROLLBACK');
            throw e;
        }
    }

    async addRetreatMember(membership: RetreatMembership): Promise<void> {
        this.db
            .prepare(
                `INSERT OR IGNORE INTO retreat_memberships (pass_id, account_id, joined_at)
                 VALUES (?, ?, ?)`
            )
            .run(membership.passId, membership.accountId, membership.joinedAt);
    }

    async listRetreatMembers(passId: string): Promise<RetreatMembership[]> {
        return this.many(
            'SELECT * FROM retreat_memberships WHERE pass_id = ? ORDER BY joined_at',
            (r) => ({
                passId: String(r['pass_id']),
                accountId: String(r['account_id']),
                joinedAt: Number(r['joined_at']),
            }),
            passId
        );
    }

    async activeRetreatPassForAccount(
        accountId: string,
        now: number
    ): Promise<RetreatPass | undefined> {
        return this.one(
            `SELECT p.* FROM retreat_passes p
             JOIN retreat_memberships m ON m.pass_id = p.id
             WHERE m.account_id = ?
               AND p.status = 'active'
               AND p.starts_at <= ? AND p.ends_at >= ?
             ORDER BY p.ends_at DESC
             LIMIT 1`,
            rowToRetreatPass,
            accountId,
            now,
            now
        );
    }

    async usageCreditsSince(accountId: string, sinceTs: number): Promise<number> {
        const row = this.db
            .prepare(
                'SELECT COALESCE(SUM(credits), 0) AS c FROM usage_events WHERE account_id = ? AND ts >= ?'
            )
            .get(accountId, sinceTs) as { c: number };
        return Number(row.c);
    }

    async addRetreatInvite(invite: RetreatInvite): Promise<void> {
        this.db
            .prepare(
                'INSERT OR IGNORE INTO retreat_invites (pass_id, email, invited_at) VALUES (?, ?, ?)'
            )
            .run(invite.passId, invite.email, invite.invitedAt);
    }

    async listRetreatInvites(passId: string): Promise<RetreatInvite[]> {
        return this.many('SELECT * FROM retreat_invites WHERE pass_id = ? ORDER BY invited_at', rowToInvite, passId);
    }

    async invitesForEmail(email: string): Promise<RetreatInvite[]> {
        return this.many('SELECT * FROM retreat_invites WHERE email = ? ORDER BY invited_at', rowToInvite, email);
    }

    async removeRetreatInvite(passId: string, email: string): Promise<void> {
        this.db
            .prepare('DELETE FROM retreat_invites WHERE pass_id = ? AND email = ?')
            .run(passId, email);
    }
}
