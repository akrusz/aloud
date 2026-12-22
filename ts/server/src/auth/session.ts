/**
 * Our own session tokens. Once an identity is proven (Google/Apple/email), we
 * mint an HS256 JWT (90 days, sliding) carrying just the account id; later
 * requests send it as a bearer token, so we don't re-verify with the provider on
 * every call.
 *
 * Minimal claims: account id + expiry. No email, no profile - less PII in the
 * token means less leaks if one is captured.
 */

import { SignJWT, jwtVerify } from 'jose';

const ISSUER = 'aloud-cloud';
const TTL_SECONDS = 60 * 60 * 24 * 90; // 90 days

/** The admin gate (routes/admin.ts) accepts a session token only this young, so
 *  the long TTL above never becomes a 90-day operator credential. */
export const ADMIN_MAX_TOKEN_AGE_SECONDS = 60 * 60 * 24 * 7;

/** Age past which an authenticated request gets a re-minted token in the
 *  X-Session-Refresh response header (auth/middleware.ts), adopted client-side
 *  (ui cloud-auth.ts fetchMe). Makes the 90-day TTL SLIDING for anyone opening
 *  the app in that time; only a 90+ day absence forces an interactive
 *  re-sign-in. A day, not every request, keeps the header off the hot path and
 *  token churn low. */
export const REFRESH_AFTER_SECONDS = 60 * 60 * 24; // 1 day

export interface SessionClaims {
    accountId: string;
    /** iat, seconds since epoch. Drives the sliding refresh above. */
    issuedAtSeconds: number;
}

/**
 * Has this token outlived a revocation? A token is a signature over an account
 * id and nothing is stored about it, so one that leaks keeps working, and
 * keeps renewing itself, until it expires. The account's sessionsValidAfter is
 * the one lever: everything issued before it is dead (credits/store.ts).
 * Whole seconds on both sides. The moment is set a second ahead
 * (auth/identity.ts revokeSessions), so a token from the very second of the
 * revocation dies too, and the one that replaces it is dated to match
 * (issueSessionToken).
 */
export function tokenStillValid(claims: SessionClaims, account: { sessionsValidAfter?: number }): boolean {
    return account.sessionsValidAfter == null || claims.issuedAtSeconds >= account.sessionsValidAfter;
}

function key(secret: string): Uint8Array {
    return new TextEncoder().encode(secret);
}

/** `validAfter` is the account's sessionsValidAfter: a token is never dated
 *  before it, or one minted right after a revocation would be born dead. */
export async function issueSessionToken(accountId: string, secret: string, validAfter = 0): Promise<string> {
    return new SignJWT({})
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(accountId)
        .setIssuer(ISSUER)
        .setIssuedAt(Math.max(Math.floor(Date.now() / 1000), validAfter))
        .setExpirationTime(`${TTL_SECONDS}s`)
        .sign(key(secret));
}

/** Returns the claims, or undefined if the token is missing/invalid/expired. */
export async function verifySessionToken(
    token: string,
    secret: string
): Promise<SessionClaims | undefined> {
    try {
        const { payload } = await jwtVerify(token, key(secret), { issuer: ISSUER });
        if (typeof payload.sub === 'string' && payload.sub) {
            // We always mint with setIssuedAt(), so a missing iat means an
            // old/foreign token: treat as maximally stale so it refreshes.
            return { accountId: payload.sub, issuedAtSeconds: payload.iat ?? 0 };
        }
        return undefined;
    } catch {
        return undefined;
    }
}
