/**
 * App Store credit packs (meditation-pal-6g32). The app buys a consumable with
 * StoreKit 2 and relays the signed transaction here; App Store Server
 * Notifications V2 bring the same purchase (so it lands even if the app dies
 * first), and its refunds. Credits reach the ledger only from a transaction
 * Apple signed, checked with Apple's own library.
 *
 * Trust: a transaction is a JWS whose x5c chain must end at Apple Root CA G3
 * (in-tree beside this file) with Apple's App Store leaf OID on the signing
 * certificate. Do not replace the library with a hand-rolled JWS check: G3
 * also signs the developer-certificate intermediates, so a chain check alone
 * accepts a transaction anyone with a developer account can sign.
 *
 * Tying: the app sets appAccountToken to the buyer's account id (AccountView.id)
 * and the server credits the account the token names, not the caller, so a
 * relay from any signed-in session is harmless.
 *
 * Off (the routes answer "not configured", /me/packs offers no store packs)
 * until APPLE_APP_STORE_ID is set, so the server deploys ahead of the app.
 */

import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { Hono } from 'hono';
import {
    Environment,
    SignedDataVerifier,
    VerificationException,
    VerificationStatus,
    type JWSTransactionDecodedPayload,
} from '@apple/app-store-server-library';
import { apiError, type AppleTransactionRequest, type StoreCreditResponse } from '../contract.js';
import type { Deps } from '../deps.js';
import type { AuthVars } from '../auth/middleware.js';
import { requireAuth } from '../auth/middleware.js';
import type { Account } from '../credits/store.js';
import { recordIncident } from '../credits/incidents.js';
import { errorJson } from '../http.js';
import { log } from '../logger.js';
import {
    isSandboxPurchaseReason,
    storePackById,
    storePurchaseReason,
    storeRefundReason,
    storeRefundReversedReason,
    type StoreSource,
} from './store-packs.js';

// ---- Verified data ------------------------------------------------------------

/** The fields of a verified transaction this module acts on. */
export interface AppleTransaction {
    transactionId: string;
    productId: string;
    bundleId: string;
    environment: 'Production' | 'Sandbox';
    /** The account id the app passed at purchase, lower-cased. */
    appAccountToken?: string;
    /** Set once Apple has refunded or revoked it (ms since epoch). */
    revocationDate?: number;
    /** REFUND_FULL, REFUND_PRORATED or FAMILY_REVOKE. */
    revocationType?: string;
    /** The refunded share for REFUND_PRORATED, in thousandths of a percent. */
    revocationPercentage?: number;
}

export interface AppleNotification {
    notificationType: string;
    subtype?: string;
    notificationUUID?: string;
    /** The transaction the notification is about, verified like a relayed one. */
    transaction?: AppleTransaction;
}

/** A transaction or notification that failed verification. `retryable` is
 *  Apple's OCSP or network being unreachable: answer 5xx so the app keeps the
 *  transaction (or Apple re-sends) instead of giving up on a good purchase.
 *  `misconfigured` is Apple-signed data that fails only on our app id, bundle
 *  id or environment, which a wrong APPLE_APP_STORE_ID or APPLE_BUNDLE_ID
 *  causes: also kept, and the operator is told. */
export class AppleVerifyError extends Error {
    constructor(
        message: string,
        readonly retryable: boolean,
        readonly misconfigured = false
    ) {
        super(message);
        this.name = 'AppleVerifyError';
    }
}

/** Verifies Apple's signed data. The real one wraps Apple's library; tests
 *  inject a fake on Deps.appleVerifier. */
export interface AppleVerifier {
    transaction(signedTransaction: string): Promise<AppleTransaction>;
    notification(signedPayload: string): Promise<AppleNotification>;
}

export interface AppleSettings {
    appStoreId: number;
    bundleId: string;
    sandboxCreditCap: number;
}

export function appleSettings(config: Deps['config']): AppleSettings | undefined {
    if (!config.appleAppStoreId) return undefined;
    return {
        appStoreId: config.appleAppStoreId,
        bundleId: config.appleBundleId,
        sandboxCreditCap: config.appleSandboxCreditCap,
    };
}

/** The App Store channel's settings and verifier, or undefined when off. */
export function appleConfigured(deps: Deps): (AppleSettings & { verifier: AppleVerifier }) | undefined {
    const settings = appleSettings(deps.config);
    if (!settings || !deps.appleVerifier) return undefined;
    return { ...settings, verifier: deps.appleVerifier };
}

const ROOT_CA_FILE = new URL('./apple-root-ca-g3.pem', import.meta.url);

/** Apple Root CA - G3, DER, as the library wants it. */
export function appleRootCaG3(): Buffer {
    return new X509Certificate(readFileSync(ROOT_CA_FILE)).raw;
}

function toVerifyError(err: unknown): AppleVerifyError {
    if (err instanceof AppleVerifyError) return err;
    if (err instanceof VerificationException) {
        return new AppleVerifyError(
            `verification failed: ${VerificationStatus[err.status] ?? err.status}`,
            err.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE,
            isAppOrEnvironmentVerdict(err)
        );
    }
    // Not the library's own verdict, so not proof the data is bad.
    return new AppleVerifyError(`verification error: ${String(err)}`, true);
}

/** Apple-signed data refused only for its app id or environment. From the
 *  Production verifier, possibly Sandbox data: a sandbox notification may
 *  carry no appAppleId, which Production reports as the wrong app before it
 *  gets to the environment, and the Sandbox verifier checks both itself.
 *  After both verifiers, a sign of our own misconfiguration. */
function isAppOrEnvironmentVerdict(err: unknown): boolean {
    return (
        err instanceof VerificationException &&
        (err.status === VerificationStatus.INVALID_ENVIRONMENT ||
            err.status === VerificationStatus.INVALID_APP_IDENTIFIER)
    );
}

/** Narrow a decoded payload to what we act on; anything missing is a bad
 *  transaction, not a retry. Xcode and LocalTesting never get here: no
 *  verifier is built for them. */
export function toAppleTransaction(p: JWSTransactionDecodedPayload): AppleTransaction {
    const { transactionId, productId, bundleId, environment } = p;
    if (!transactionId || !productId || !bundleId) {
        throw new AppleVerifyError('transaction is missing an id, product or bundle', false);
    }
    if (environment !== 'Production' && environment !== 'Sandbox') {
        throw new AppleVerifyError(`transaction from the ${String(environment)} environment`, false);
    }
    return {
        transactionId,
        productId,
        bundleId,
        environment,
        ...(p.appAccountToken ? { appAccountToken: p.appAccountToken.toLowerCase() } : {}),
        ...(p.revocationDate ? { revocationDate: p.revocationDate } : {}),
        ...(p.revocationType ? { revocationType: String(p.revocationType) } : {}),
        ...(typeof p.revocationPercentage === 'number' ? { revocationPercentage: p.revocationPercentage } : {}),
    };
}

/** Apple's library behind the AppleVerifier interface: a Production verifier,
 *  and a Sandbox one for data Production refuses as another environment's.
 *  Online checks on: certificates are checked for revocation (OCSP) against
 *  today's date. */
export function createAppleVerifier(settings: Pick<AppleSettings, 'appStoreId' | 'bundleId'>): AppleVerifier {
    const roots = [appleRootCaG3()];
    return appleVerifierFrom(
        new SignedDataVerifier(roots, true, Environment.PRODUCTION, settings.bundleId, settings.appStoreId),
        new SignedDataVerifier(roots, true, Environment.SANDBOX, settings.bundleId)
    );
}

type LibraryVerifier = Pick<SignedDataVerifier, 'verifyAndDecodeTransaction' | 'verifyAndDecodeNotification'>;

/** The Production-then-Sandbox order around two library verifiers. Exported
 *  for tests, which pass stand-ins for Apple's verifiers. */
export function appleVerifierFrom(production: LibraryVerifier, sandbox: LibraryVerifier): AppleVerifier {
    async function withEither<T>(fn: (v: LibraryVerifier) => Promise<T>): Promise<T> {
        try {
            return await fn(production);
        } catch (err) {
            if (!isAppOrEnvironmentVerdict(err)) throw toVerifyError(err);
        }
        try {
            return await fn(sandbox);
        } catch (err) {
            throw toVerifyError(err);
        }
    }

    return {
        async transaction(signedTransaction) {
            return toAppleTransaction(await withEither((v) => v.verifyAndDecodeTransaction(signedTransaction)));
        },
        async notification(signedPayload) {
            return withEither(async (v) => {
                const decoded = await v.verifyAndDecodeNotification(signedPayload);
                const inner = decoded.data?.signedTransactionInfo;
                const transaction = inner ? toAppleTransaction(await v.verifyAndDecodeTransaction(inner)) : undefined;
                return {
                    notificationType: String(decoded.notificationType ?? ''),
                    ...(decoded.subtype ? { subtype: String(decoded.subtype) } : {}),
                    ...(decoded.notificationUUID ? { notificationUUID: decoded.notificationUUID } : {}),
                    ...(transaction ? { transaction } : {}),
                };
            });
        },
    };
}

// ---- Crediting (the money invariant) -------------------------------------------

export type AppleCreditOutcome =
    | {
          /** credited: added now. duplicate: this transaction was already
           *  credited. refunded/revoked: Apple took the money back first, so
           *  nothing is added. */
          status: 'credited' | 'duplicate' | 'refunded' | 'revoked';
          accountId: string;
          productId: string;
          credits: number;
      }
    | {
          status: 'rejected';
          reason: 'wrong_bundle' | 'unknown_product' | 'no_account_token' | 'unknown_account';
      };

function sourceOf(tx: AppleTransaction): StoreSource {
    return tx.environment === 'Sandbox' ? 'apple-sandbox' : 'apple';
}

/** Tester emails (the App Review demo account among them) and verified admin
 *  emails buy in the sandbox without the lifetime cap. */
function sandboxCapExempt(deps: Deps, account: Account): boolean {
    const email = account.email.toLowerCase();
    if (deps.config.testerEmails.includes(email)) return true;
    return account.emailVerified && deps.config.adminEmails.includes(email);
}

async function sandboxCreditsSoFar(deps: Deps, accountId: string): Promise<number> {
    const entries = await deps.store.listEntries(accountId);
    return entries
        .filter((e) => e.kind === 'purchase' && isSandboxPurchaseReason(e.reason))
        .reduce((sum, e) => sum + e.amount, 0);
}

/** The live account an appAccountToken names. */
async function tokenAccount(deps: Deps, tx: AppleTransaction): Promise<Account | 'no_account_token' | 'unknown_account'> {
    if (!tx.appAccountToken) return 'no_account_token';
    const account = await deps.store.getAccountById(tx.appAccountToken);
    if (!account || account.deletedAt) return 'unknown_account';
    return account;
}

/**
 * Credit a verified transaction to the account its appAccountToken names,
 * exactly once. Called by both the app's relay and the ONE_TIME_CHARGE
 * notification, which can race: the check and the append run under the
 * account's ledger lock, and the purchase reason is unique besides.
 * `afterRefundReversal` credits even though a refund marker exists (the
 * refund came before the credit and Apple has since reversed it).
 */
export async function creditAppleTransaction(
    deps: Deps,
    settings: Pick<AppleSettings, 'bundleId' | 'sandboxCreditCap'>,
    tx: AppleTransaction,
    afterRefundReversal = false
): Promise<AppleCreditOutcome> {
    if (tx.bundleId !== settings.bundleId) return { status: 'rejected', reason: 'wrong_bundle' };
    const pack = storePackById(tx.productId);
    if (!pack) return { status: 'rejected', reason: 'unknown_product' };
    const account = await tokenAccount(deps, tx);
    if (typeof account === 'string') return { status: 'rejected', reason: account };

    const source = sourceOf(tx);
    const reason = storePurchaseReason(pack.productId, source, tx.transactionId);
    const base = { accountId: account.id, productId: pack.productId };
    return deps.ledger.exclusive(account.id, async () => {
        const already = await deps.store.findLedgerEntry('purchase', reason);
        if (already) return { status: 'duplicate', ...base, credits: already.amount };
        if (tx.revocationDate && !afterRefundReversal) return { status: 'revoked', ...base, credits: 0 };
        if (!afterRefundReversal && (await deps.store.findLedgerEntry('refund', storeRefundReason(source, tx.transactionId)))) {
            return { status: 'refunded', ...base, credits: 0 };
        }
        let credits = pack.credits;
        if (source === 'apple-sandbox' && !sandboxCapExempt(deps, account)) {
            const left = settings.sandboxCreditCap - (await sandboxCreditsSoFar(deps, account.id));
            credits = Math.max(0, Math.min(pack.credits, left));
        }
        // Recorded even at 0 (a sandbox buy past the cap), so the transaction
        // reads as handled from then on.
        await deps.ledger.purchase(account.id, credits, reason);
        return { status: 'credited', ...base, credits };
    });
}

/**
 * Claw back a refunded or revoked transaction: the credits its purchase entry
 * added (times the refunded share, for a prorated refund), from the account
 * that got them. May go negative, as a Stripe refund does. With no purchase
 * entry yet, a 0 refund is recorded on the token's account so a credit that
 * arrives later is refused. Idempotent on the refund reason.
 */
export async function clawBackAppleTransaction(
    deps: Deps,
    tx: AppleTransaction
): Promise<{ accountId: string; credits: number } | undefined> {
    const source = sourceOf(tx);
    const purchaseReason = storePurchaseReason(tx.productId, source, tx.transactionId);
    const refundReason = storeRefundReason(source, tx.transactionId);
    const purchase = await deps.store.findLedgerEntry('purchase', purchaseReason);
    let accountId = purchase?.accountId;
    if (!accountId) {
        const account = await tokenAccount(deps, tx);
        if (typeof account === 'string') return undefined;
        accountId = account.id;
    }
    const target = accountId;
    return deps.ledger.exclusive(target, async () => {
        const credited = (await deps.store.findLedgerEntry('purchase', purchaseReason))?.amount ?? 0;
        const share =
            tx.revocationType === 'REFUND_PRORATED' && typeof tx.revocationPercentage === 'number'
                ? Math.min(1, Math.max(0, tx.revocationPercentage / 100_000))
                : 1;
        const credits = Math.round(credited * share);
        await deps.ledger.refund(target, credits, refundReason);
        return { accountId: target, credits };
    });
}

/**
 * Give back what a refund clawed when Apple reverses it. If the refund came
 * before any credit (a 0 marker and no purchase entry), credit the purchase
 * now. A second refund after a reversal is not clawed again: its reason is
 * taken (the same family as meditation-pal-0rf2).
 */
export async function restoreAppleTransaction(
    deps: Deps,
    settings: Pick<AppleSettings, 'bundleId' | 'sandboxCreditCap'>,
    tx: AppleTransaction
): Promise<{ accountId: string; credits: number } | undefined> {
    const source = sourceOf(tx);
    const purchaseReason = storePurchaseReason(tx.productId, source, tx.transactionId);
    const purchase = await deps.store.findLedgerEntry('purchase', purchaseReason);
    if (!purchase) {
        const outcome = await creditAppleTransaction(deps, settings, tx, true);
        return outcome.status === 'rejected' ? undefined : { accountId: outcome.accountId, credits: outcome.credits };
    }
    return deps.ledger.exclusive(purchase.accountId, async () => {
        const refund = await deps.store.findLedgerEntry('refund', storeRefundReason(source, tx.transactionId));
        const credits = refund ? -refund.amount : 0;
        if (credits > 0) {
            await deps.ledger.purchase(
                purchase.accountId,
                credits,
                storeRefundReversedReason(source, tx.transactionId)
            );
        }
        return { accountId: purchase.accountId, credits };
    });
}

// ---- Routes --------------------------------------------------------------------

function noteRejected(deps: Deps, accountId: string, tx: AppleTransaction | undefined, detail: string): void {
    log.error('apple transaction not credited', {
        accountId: accountId || undefined,
        productId: tx?.productId,
        transactionId: tx?.transactionId,
        environment: tx?.environment,
        reason: detail,
    });
    void recordIncident(deps.store, {
        accountId,
        kind: 'billing_error',
        source: 'server',
        provider: 'apple',
        model: tx?.productId ?? '',
        detail: `apple: ${detail}`,
    });
}

/** A transaction or notification kept because it failed only on our app id,
 *  bundle id or environment: the operator's to fix, so error-level and an
 *  incident each time it arrives. */
function noteMisconfigured(deps: Deps, accountId: string, detail: string, via: 'app' | 'notification'): void {
    log.error('apple data kept: app id, bundle id or environment mismatch - check APPLE_APP_STORE_ID and APPLE_BUNDLE_ID', {
        accountId: accountId || undefined,
        reason: detail,
        via,
    });
    void recordIncident(deps.store, {
        accountId,
        kind: 'billing_error',
        source: 'server',
        provider: 'apple',
        detail: `apple: kept, ${detail} (check APPLE_APP_STORE_ID, APPLE_BUNDLE_ID)`,
    });
}

/** The App Store sub-app, mounted at /apple under billingRoutes. */
export function appleRoutes(deps: Deps): Hono<{ Variables: AuthVars }> {
    const app = new Hono<{ Variables: AuthVars }>();

    // The app relays each StoreKit transaction here and finishes it on 200 or
    // 422; anything else leaves it unfinished for StoreKit to hand back later.
    app.post('/transactions', requireAuth(deps), async (c) => {
        const apple = appleConfigured(deps);
        if (!apple) return errorJson(c, 'internal', 'apple billing not configured on this server');
        const caller = c.get('account');
        const body = (await c.req.json().catch(() => ({}))) as Partial<AppleTransactionRequest>;
        if (typeof body.signedTransaction !== 'string' || !body.signedTransaction) {
            return errorJson(c, 'bad_request', 'signedTransaction is required');
        }
        let tx: AppleTransaction;
        try {
            tx = await apple.verifier.transaction(body.signedTransaction);
        } catch (err) {
            const e = toVerifyError(err);
            if (e.retryable) {
                log.warn('apple transaction verification will be retried', { accountId: caller.id, err: e.message });
                return c.json(apiError('internal', 'could not verify the transaction yet'), 503);
            }
            // Trap: not 422. The sandbox never checks the app id, so a wrong APPLE_APP_STORE_ID first shows here, on a real paid purchase, and a 422 would finish it uncredited.
            if (e.misconfigured) {
                noteMisconfigured(deps, caller.id, e.message, 'app');
                return c.json(apiError('internal', 'transaction is for another app or environment than this server'), 503);
            }
            noteRejected(deps, caller.id, undefined, e.message);
            return c.json(apiError('bad_request', 'transaction did not verify'), 422);
        }
        const outcome = await creditAppleTransaction(deps, apple, tx);
        if (outcome.status === 'rejected' && outcome.reason === 'wrong_bundle') {
            noteMisconfigured(deps, caller.id, 'wrong_bundle', 'app');
            return c.json(apiError('internal', 'transaction is for another app or environment than this server'), 503);
        }
        if (outcome.status === 'rejected') {
            noteRejected(deps, caller.id, tx, outcome.reason);
            return c.json(apiError('bad_request', `transaction not credited: ${outcome.reason}`), 422);
        }
        if (outcome.status === 'credited') {
            log.info('apple purchase credited', {
                accountId: outcome.accountId,
                productId: outcome.productId,
                credits: outcome.credits,
                environment: tx.environment,
                via: 'app',
            });
        }
        // Another account's balance is none of the caller's business.
        const mine = outcome.accountId === caller.id;
        return c.json({
            status: outcome.status,
            productId: outcome.productId,
            credits: outcome.credits,
            ...(mine ? { creditsRemaining: await deps.ledger.balance(caller.id) } : {}),
        } satisfies StoreCreditResponse);
    });

    // Apple calls this (App Store Server Notifications V2): no user auth, trust
    // comes from the signed payload, as the Stripe webhook's comes from its
    // signature. A non-2xx makes Apple send it again, over days.
    app.post('/notifications', async (c) => {
        const apple = appleConfigured(deps);
        if (!apple) return errorJson(c, 'internal', 'apple billing not configured on this server');
        const body = (await c.req.json().catch(() => ({}))) as { signedPayload?: unknown };
        if (typeof body.signedPayload !== 'string' || !body.signedPayload) {
            return errorJson(c, 'bad_request', 'signedPayload is required');
        }
        let n: AppleNotification;
        try {
            n = await apple.verifier.notification(body.signedPayload);
        } catch (err) {
            const e = toVerifyError(err);
            if (e.retryable) return c.json(apiError('internal', 'could not verify the notification yet'), 503);
            // Not 401, for the same reason as the relay's 503: Apple re-sends for days.
            if (e.misconfigured) {
                noteMisconfigured(deps, '', e.message, 'notification');
                return c.json(apiError('internal', 'notification is for another app or environment than this server'), 503);
            }
            log.warn('apple notification did not verify', { err: e.message });
            return errorJson(c, 'unauthenticated', 'bad signature');
        }
        const tx = n.transaction;
        const meta = {
            notificationType: n.notificationType,
            subtype: n.subtype,
            notificationUUID: n.notificationUUID,
            productId: tx?.productId,
            transactionId: tx?.transactionId,
            environment: tx?.environment,
        };
        if (!tx || tx.bundleId !== apple.bundleId) {
            log.info('apple notification ignored', meta);
            return c.json({ received: true });
        }
        switch (n.notificationType) {
            case 'ONE_TIME_CHARGE': {
                const outcome = await creditAppleTransaction(deps, apple, tx);
                if (outcome.status === 'rejected') noteRejected(deps, '', tx, outcome.reason);
                else if (outcome.status === 'credited') {
                    log.info('apple purchase credited', { ...meta, accountId: outcome.accountId, credits: outcome.credits, via: 'notification' });
                }
                break;
            }
            case 'REFUND':
            case 'REVOKE': {
                const claw = await clawBackAppleTransaction(deps, tx);
                // error-level: money out, as a Stripe refund is.
                if (claw) log.error('credits clawed back on apple refund', { ...meta, ...claw });
                else log.error('apple refund could not be mapped to an account - manual review needed', meta);
                break;
            }
            case 'REFUND_REVERSED': {
                const back = await restoreAppleTransaction(deps, apple, tx);
                if (back) log.error('credits restored on apple refund reversal', { ...meta, ...back });
                else log.error('apple refund reversal could not be mapped to an account - manual review needed', meta);
                break;
            }
            default:
                log.info('apple notification ignored', meta);
        }
        return c.json({ received: true });
    });

    return app;
}
