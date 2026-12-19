/**
 * Provider availability markers shared by the setup picker (`views/setup.ts`)
 * and the settings default-provider picker (`views/settings.ts`).
 *
 * Data comes from `GET /app/v1/providers` (Rust on desktop, Hono on web), a
 * `{ <provider>: { available, installed?, hint? } }` map, plus the local BYOK
 * key store. Options are annotated:
 *   - `✱` installed but not running (e.g. Ollama stopped), still selectable;
 *   - `⚙` not configured (API provider with no key, or not installed).
 * Unknown status (the probe failed) reads as available, so missing information
 * never blocks the UI.
 */
import { appUrl } from './app-base.js';
import { hasApiKey } from './api-keys.js';
import { capabilitiesSync, type Capabilities } from './capabilities.js';
import { ALL_PROVIDERS, listedProviders, providerNeedsKey, type Provider, type ProviderMeta } from './settings.js';

export interface ProviderInfo {
    available: boolean;
    installed?: boolean;
    hint?: string;
}

export type ProviderStatusMap = Record<string, ProviderInfo>;

export interface ProviderMarker {
    /** Text appended to the option label: '', ' ⚙', or ' ✱'. */
    suffix: '' | ' ⚙' | ' ✱';
    /** The provider can't run as configured (key missing / not installed). */
    unavailable: boolean;
}

/** Strip a trailing ⚙/✱ marker so labels can be re-annotated idempotently. */
export function stripMarker(label: string): string {
    return label.replace(/ [⚙✱]$/, '');
}

export function computeProviderMarker(
    provider: string,
    status: ProviderStatusMap | null,
    keyPresent: Record<string, boolean>
): ProviderMarker {
    let info = status?.[provider];
    // Trust the direct /ollama probe over the app backend: browser dev previews
    // talk to Hono, which hardcodes ollama-unavailable, but a daemon reached via
    // the /ollama proxy is genuinely usable.
    if (provider === 'ollama' && capabilitiesSync().ollama) info = { available: true };

    // The key stored here is the whole answer for a key provider: the desktop
    // backend can only see its own environment, which no session reads.
    if (providerNeedsKey(provider as Provider)) {
        const missing = keyPresent[provider] === false;
        return { suffix: missing ? ' ⚙' : '', unavailable: missing };
    }
    if (info && !info.available) {
        return info.installed
            ? { suffix: ' ✱', unavailable: false }
            : { suffix: ' ⚙', unavailable: true };
    }
    return { suffix: '', unavailable: false };
}

export interface UsableOpts {
    status: ProviderStatusMap | null;
    keyPresent: Record<string, boolean>;
    caps: Capabilities;
    /** app-mode.isWebMode(). */
    webMode: boolean;
    /** AppSettings.enableByok, for the menu (settings.ts listedProviders). */
    allowByok?: boolean;
}

/**
 * Whether a session could start on this provider now: what holds the setup
 * screen's Begin (views/setup.ts updateBeginButton). Unknown status (the
 * /providers probe failed) counts as usable, so missing information never
 * blocks.
 */
export function providerUsable(provider: string, { status, keyPresent, caps, webMode }: UsableOpts): boolean {
    // As in computeProviderMarker: the stored key alone decides.
    if (providerNeedsKey(provider as Provider)) return keyPresent[provider] !== false;
    // A running local Ollama daemon (direct probe) is usable even when the
    // app backend can't see it (browser dev preview against Hono).
    if (provider === 'ollama' && caps.ollama) return true;
    // /app/v1/providers (Hono) reports aloud cloud available unconditionally
    // - it can't see the hosted service's health - so gate on the real
    // reachability probe. Signed out still counts: Begin asks for the
    // sign-in (cloud-gate.ts ensureCloudAccess).
    if (provider === 'aloud' && webMode) return caps.cloud;
    const info = status?.[provider];
    return !info || info.available;
}

/** The providers Settings' menu lists here that a session could start on
 *  now, in the menu's order. */
export function usableProviders(opts: UsableOpts): ProviderMeta[] {
    return listedProviders(opts.caps, { webMode: opts.webMode, allowByok: opts.allowByok === true }).filter((p) =>
        providerUsable(p.value, opts)
    );
}

/** GET /app/v1/providers, or null when the app backend isn't answering. */
export async function fetchProviderStatus(): Promise<ProviderStatusMap | null> {
    try {
        const resp = await fetch(appUrl('/providers'));
        return resp.ok ? ((await resp.json()) as ProviderStatusMap) : null;
    } catch {
        return null;
    }
}

/** Which BYOK providers have a key stored, keyed by provider. */
export async function fetchKeyPresence(): Promise<Record<string, boolean>> {
    const entries = await Promise.all(
        ALL_PROVIDERS.filter((p) => p.needsKey).map(
            async (p) => [p.value, await hasApiKey(p.value)] as const
        )
    );
    return Object.fromEntries(entries);
}
