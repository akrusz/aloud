/**
 * Dependency container: everything the routes need, assembled once at boot and
 * threaded through. No module-level singletons, so tests build a Deps with a
 * MemoryCreditsStore and fake keys, no network.
 */

import type { Config } from './config.js';
import type { CreditsStore } from './credits/store.js';
import { MemoryCreditsStore } from './credits/memory-store.js';
import { SqliteCreditsStore } from './credits/sqlite-store.js';
import { Ledger } from './credits/ledger.js';
import { JudgeCounts } from './credits/judge-counts.js';
import { Forwarder } from './providers/forward.js';
import { DailyCap, FreeGrantBreaker, RateGuard } from './quota/freetier.js';
import { InFlightSum } from './quota/in-flight.js';
import { FloorTally } from './pricing/floor-tally.js';
import { HttpModelProber, ModelLiveness } from './pricing/liveness.js';
import { appleSettings, createAppleVerifier, type AppleVerifier } from './billing/apple.js';

/** A busy sit makes 2-4 judge calls a minute; this leaves room for prefetching
 *  on speculative transcripts while still capping a runaway client. */
const JUDGE_REQUESTS_PER_MINUTE = 90;

/** The judge is free to any account, so this is the cost ceiling on a scripted
 *  one: under $1 a day at the command check's ~$0.00018 a call. A heavy sit (short replies every 15s, each prefetched
 *  once or twice) runs ~600 calls an hour, so this clears a full retreat day;
 *  past it an account with no credits falls back to the LLM classifiers and
 *  loses commands (routes/judge.ts lets one with a balance through). */
const JUDGE_REQUESTS_PER_DAY = 5000;

/** Setup-screen listening on hosted STT (routes/stt.ts, setup=1) is free up to
 *  this many billed audio seconds per account per UTC day; past it the clips
 *  are metered like a session's. One two-minute listening window holds at
 *  most ~120 s of speech and a spoken request bills 2-4 s, so this is five
 *  windows of nonstop talk (a TV in the room) or a hundred-odd requests. At
 *  gpt-transcribe's $0.27/hr it costs at most $0.045 per account per day. */
export const SETUP_STT_SECONDS_PER_DAY = 600;

/** The same allowance across every account together, for the reason
 *  judgeGlobalCap exists: an email signup is free to repeat, so a
 *  per-account cap alone bounds nothing. 100 hours, at most $27 a day; real
 *  use stays far under it until thousands of accounts a day use the setup
 *  screen. */
export const SETUP_STT_SECONDS_PER_DAY_ALL_ACCOUNTS = 360_000;

export interface Deps {
    config: Config;
    store: CreditsStore;
    ledger: Ledger;
    forwarder: Forwarder;
    rateGuard: RateGuard;
    /** /cloud/v1/judge only. Separate from rateGuard on purpose: judge calls
     *  are cheap, frequent and optional, and must never be what gets an LLM
     *  turn refused - nor be starved by a turn's TTS sentences. */
    judgeGuard: RateGuard;
    judgeDailyCap: DailyCap;
    /** Every account's judge calls together, per UTC day: the ceiling the
     *  per-account cap can't give, since an email signup costs nothing to
     *  repeat. Like that cap it only binds accounts with no credits. */
    judgeGlobalCap: DailyCap;
    /** Daily score counts per classifier and ask, gathered in memory and
     *  written a minute later, so a judge answer never waits on the store
     *  (credits/judge-counts.ts). index.ts flushes it at shutdown. */
    judgeCounts: JudgeCounts;
    /** Free setup-screen STT seconds, per account and across all of them
     *  (SETUP_STT_SECONDS_PER_DAY*). Unlike the judge caps these bind every
     *  account: past them a clip is metered, not refused. */
    setupSttDailyCap: DailyCap;
    setupSttGlobalCap: DailyCap;
    grantBreaker: FreeGrantBreaker;
    /** How far the LLM turns an account has in flight could run past their
     *  holds, kept under MAX_UNCOVERED_CREDITS (routes/llm.ts). */
    overdraft: InFlightSum;
    /** STT/TTS calls past the balance gate and not yet debited, so calls
     *  arriving together can't each be admitted on the same balance
     *  (routes/upfront-charge.ts). */
    upfrontPending: InFlightSum;
    /** Audio samples in memory for STT requests, per account and for all of
     *  them together (routes/stt-upload.ts). */
    sttInFlight: InFlightSum;
    /** Each account's running LLM total against the minimum (meter.ts
     *  llmFloorUsd), settled call by call in routes/llm.ts. */
    floorTally: FloorTally;
    /** Which allowlisted models the providers still serve. Everything reads
     *  live until index.ts's hourly sweep proves otherwise; tests never sweep,
     *  so they see the full allowlist unless they stub this. */
    liveness: ModelLiveness;
    /** Where the voice preview's stored takes are read from; absent is
     *  PREVIEW_CLIPS_DIR (providers/preview-clips.ts). Tests point it
     *  elsewhere. */
    previewClipsDir?: string;
    /** Checks App Store signed data; built when APPLE_APP_STORE_ID is set
     *  (billing/apple.ts). Tests put a fake here. */
    appleVerifier?: AppleVerifier;
}

export interface BuildDepsOptions {
    store?: CreditsStore;
}

export function buildDeps(config: Config, options: BuildDepsOptions = {}): Deps {
    // Store precedence: injected (tests) > dbPath SQLite (real deploys) >
    // in-memory (zero-config dev). In-memory loses the ledger on restart, so
    // production (strict) requires a dbPath - see config.ts.
    const store =
        options.store ??
        (config.dbPath ? new SqliteCreditsStore(config.dbPath) : new MemoryCreditsStore());
    const apple = appleSettings(config);
    return {
        ...(apple ? { appleVerifier: createAppleVerifier(apple) } : {}),
        config,
        store,
        ledger: new Ledger(store),
        forwarder: new Forwarder(config.providerKeys),
        rateGuard: new RateGuard(),
        judgeGuard: new RateGuard(JUDGE_REQUESTS_PER_MINUTE),
        judgeDailyCap: new DailyCap(JUDGE_REQUESTS_PER_DAY),
        judgeGlobalCap: new DailyCap(config.judgeCallsPerDay),
        judgeCounts: new JudgeCounts(store),
        setupSttDailyCap: new DailyCap(SETUP_STT_SECONDS_PER_DAY),
        setupSttGlobalCap: new DailyCap(SETUP_STT_SECONDS_PER_DAY_ALL_ACCOUNTS),
        grantBreaker: new FreeGrantBreaker(config.freeGrantBudgetPerHour),
        overdraft: new InFlightSum(),
        upfrontPending: new InFlightSum(),
        sttInFlight: new InFlightSum(),
        floorTally: new FloorTally(),
        liveness: new ModelLiveness(new HttpModelProber(config.providerKeys)),
    };
}
