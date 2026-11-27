/**
 * Native mobile sign-in (Capacitor): Google + Apple via
 * @capgo/capacitor-social-login (meditation-pal-tpj4).
 *
 * The web GIS button and Apple JS SDK can't run from the capacitor:// origin
 * (not a valid OAuth JavaScript origin), so the native app uses the plugin's
 * account-picker flows. Both hand back an OIDC ID token, passed into the SAME
 * server calls the web/desktop flows use (googleSignIn / appleSignIn), so
 * there's no new server surface; the server just has to accept the native
 * client IDs as token audiences.
 *
 * Config (build-time, inlined by Vite; see vite-env.d.ts):
 *   - VITE_GOOGLE_IOS_CLIENT_ID  iOS OAuth client id.
 *   - VITE_GOOGLE_CLIENT_ID      the web client id, reused as the plugin's
 *                                webClientId (Android/token audience).
 *   - VITE_APPLE_CLIENT_ID       the Apple Services ID.
 *   - VITE_APPLE_REDIRECT_URL    only Android's Apple flow needs it (iOS ignores
 *                                it). Absent means iOS-only Apple.
 *
 * All a no-op off Capacitor: the render functions return false when not native
 * or the provider isn't configured, so sign-in-modal.ts drops the button and
 * falls back to email. The plugin is lazy-imported to keep it out of web/desktop
 * bundles.
 *
 * App Store Guideline 4.8: an iOS app offering Google sign-in must ALSO offer
 * Apple, so configure both for the iOS store build.
 */

import type { SignInHandlers } from './google-signin.js';
import {
    googleClientId,
    appleClientId,
    googleSignIn,
    appleSignIn,
    type AuthResponse,
} from './cloud-auth.js';
import { isCapacitor, capacitorPlatform } from './is-desktop.js';
import { t } from './i18n.js';

function googleIosClientId(): string {
    return import.meta.env.VITE_GOOGLE_IOS_CLIENT_ID ?? '';
}
function appleNativeRedirectUrl(): string {
    return import.meta.env.VITE_APPLE_REDIRECT_URL ?? '';
}

/**
 * Available when we're in the app and hold the client id the platform's flow
 * needs: iOS its own OAuth client id, Android the web client id. Without it,
 * no button, and email carries the modal.
 */
export function isNativeGoogleConfigured(): boolean {
    if (!isCapacitor()) return false;
    return capacitorPlatform() === 'ios' ? googleIosClientId() !== '' : googleClientId() !== '';
}
/**
 * Native Apple is available:
 *   - iOS: ALWAYS. Sign in with Apple is a first-party system capability keyed
 *     to the bundle id and needs no Services ID (that's the web/Android redirect
 *     flow). The server verifies the native token's `aud` = bundle id, so
 *     APPLE_CLIENT_IDS must include it, and the app must carry the Sign in with
 *     Apple entitlement (App.entitlements).
 *   - Android: only with a Services ID + redirect URL (the web-style flow).
 *     Leave either unset and Apple is iOS-only.
 */
export function isNativeAppleConfigured(): boolean {
    if (!isCapacitor()) return false;
    if (capacitorPlatform() === 'ios') return true;
    return appleClientId() !== '' && appleNativeRedirectUrl() !== '';
}

// Lazy plugin load + one-time initialize(), memoized: the first render/login
// triggers it, later callers await the same promise.
type SocialLogin = typeof import('@capgo/capacitor-social-login').SocialLogin;
let initPromise: Promise<SocialLogin> | null = null;
function ensureInit(): Promise<SocialLogin> {
    if (initPromise) return initPromise;
    initPromise = (async () => {
        const { SocialLogin } = await import('@capgo/capacitor-social-login');
        const options: Parameters<SocialLogin['initialize']>[0] = {};
        // exactOptionalPropertyTypes: build each config with only the keys we
        // actually have, never assigning `undefined` to an optional field.
        if (googleIosClientId() || googleClientId()) {
            options.google = {
                mode: 'online',
                ...(googleIosClientId() ? { iOSClientId: googleIosClientId() } : {}),
                ...(googleClientId() ? { webClientId: googleClientId() } : {}),
            };
        }
        // On iOS with no Services ID this is an empty apple config, which is
        // valid and still turns the provider on (the system flow keys off the
        // bundle id, so clientId is optional).
        if (isNativeAppleConfigured()) {
            options.apple = {
                ...(appleClientId() ? { clientId: appleClientId() } : {}),
                ...(appleNativeRedirectUrl() ? { redirectUrl: appleNativeRedirectUrl() } : {}),
            };
        }
        await SocialLogin.initialize(options);
        return SocialLogin;
    })();
    return initPromise;
}

// English catalog keys here and in missingToken: t() where they're used, since
// the language can change after this module loads.
const SIGNIN_INCOMPLETE = "Sign-in didn't complete.";

/** Compact, greppable rendering of a plugin rejection for adb logcat - the raw
 *  object logs as "[object Object]" and tells you nothing. */
export function describeAuthError(err: unknown): string {
    const src = (typeof err === 'object' && err !== null ? err : {}) as Record<string, unknown>;
    const parts = ['code', 'message', 'errorMessage']
        .map((k) => (src[k] === undefined ? '' : `${k}=${String(src[k])}`))
        .filter(Boolean);
    return parts.length ? parts.join(' ') : String(err);
}

/**
 * Plugin rejections arrive as Error-ish values whose `message` is often empty
 * (or "[object Object]" once stringified), with the only real signal in a
 * numeric `code`. A blank message painted a blank line, so a hard failure looked
 * like the button doing nothing - Android status 10 is a package + signing-cert
 * mismatch, and it cost a day of guessing on a Play-signed build. Always returns
 * something sayable, including for a claimed cancellation.
 *
 * Server-side auth errors (googleSignIn/appleSignIn) are NOT routed through
 * here: postAuthAndCache already throws a self-contained message.
 */
export function nativeAuthErrorMessage(err: unknown, provider: string): string {
    const src = (typeof err === 'object' && err !== null ? err : {}) as {
        message?: unknown;
        errorMessage?: unknown;
        code?: unknown;
    };
    const found = [src.message, src.errorMessage].find(
        (v) => typeof v === 'string' && v.trim() !== ''
    );
    let text = typeof found === 'string' ? found.trim() : '';
    if (text.startsWith('[object')) text = '';
    const code =
        typeof src.code === 'string' || typeof src.code === 'number' ? String(src.code).trim() : '';

    // A claimed cancellation gets a neutral line rather than silence: the
    // plugin also reports hard config failures as USER_CANCELLED (a missing
    // Android OAuth client arrives as "cancelled by user"), and we can't tell
    // them apart from a message the plugin writes. True either way, and a
    // breadcrumb when it wasn't a cancel (meditation-pal-7bi9).
    if (/cancel|dismiss|abort/i.test(text) || code === '12501' || code === '1001') {
        return t(SIGNIN_INCOMPLETE);
    }

    if (text) return code && !text.includes(code) ? `${text} (code ${code})` : text;
    return code
        ? t('{provider} sign-in failed (code {code}). Try again, or use email below.', { provider, code })
        : t('{provider} sign-in failed. Try again, or use email below.', { provider });
}

interface NativeProvider {
    name: 'Google' | 'Apple';
    configured: () => boolean;
    className: string;
    /** The plugin flow, resolving to the OIDC ID token (null/undefined if none). */
    login: (social: SocialLogin) => Promise<string | null | undefined>;
    /** Trade the token for an aloud session. */
    exchange: (idToken: string) => Promise<AuthResponse>;
    missingToken: string;
}

const GOOGLE: NativeProvider = {
    name: 'Google',
    configured: isNativeGoogleConfigured,
    className: 'btn btn-secondary signin-google-native-btn',
    login: async (social) => {
        // No explicit scopes: both platforms default to email/profile/openid,
        // and passing ANY scopes on Android trips the plugin's "modify the
        // main activity" guard (custom scopes need onActivityResult wiring in
        // MainActivity; the defaults don't).
        const { result } = await social.login({ provider: 'google', options: {} });
        // Online mode returns idToken; we never hit the offline branch
        // (serverAuthCode) because we initialize with mode:'online'.
        return 'idToken' in result ? result.idToken : null;
    },
    exchange: googleSignIn,
    missingToken: 'Google sign-in did not return an ID token.',
};

const APPLE: NativeProvider = {
    name: 'Apple',
    configured: isNativeAppleConfigured,
    // The web button's look (logo, theme-picked black or white), sized up
    // in app-base.css: App Review judges a custom Sign in with Apple button
    // against Apple's rules, and the ones that bite are in that CSS.
    className: 'apple-signin-button signin-apple-native-btn',
    login: async (social) => {
        const { result } = await social.login({
            provider: 'apple',
            options: { scopes: ['email', 'name'] },
        });
        return result.idToken;
    },
    exchange: appleSignIn,
    missingToken: 'Apple sign-in did not return an identity token.',
};

/** Returns false without rendering when not applicable, so the caller drops the
 *  host element. */
export function renderNativeGoogleSignInButton(
    container: HTMLElement,
    handlers: SignInHandlers
): Promise<boolean> {
    return renderNativeButton(GOOGLE, container, handlers);
}

/** Returns false when not applicable. Pair with Google on iOS (App Store
 *  Guideline 4.8). */
export function renderNativeAppleSignInButton(
    container: HTMLElement,
    handlers: SignInHandlers
): Promise<boolean> {
    return renderNativeButton(APPLE, container, handlers);
}

async function renderNativeButton(
    provider: NativeProvider,
    container: HTMLElement,
    handlers: SignInHandlers
): Promise<boolean> {
    if (!provider.configured()) return false;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = provider.className;
    btn.textContent = t('Continue with {provider}', { provider: provider.name });
    btn.addEventListener('click', () => void runNativeSignIn(provider, btn, handlers));
    container.appendChild(btn);
    return true;
}

async function runNativeSignIn(
    provider: NativeProvider,
    btn: HTMLButtonElement,
    handlers: SignInHandlers
): Promise<void> {
    const original = btn.textContent;
    btn.disabled = true;
    btn.textContent = t('Signing in…');
    try {
        let idToken: string | null | undefined;
        try {
            idToken = await provider.login(await ensureInit());
        } catch (err) {
            console.warn(
                `[native-signin] ${provider.name.toLowerCase()} failed: ${describeAuthError(err)}`
            );
            handlers.onError?.(new Error(nativeAuthErrorMessage(err, provider.name)));
            return;
        }
        if (!idToken) throw new Error(t(provider.missingToken));
        handlers.onSignedIn(await provider.exchange(idToken));
    } catch (err) {
        handlers.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
        btn.disabled = false;
        btn.textContent = original;
    }
}
