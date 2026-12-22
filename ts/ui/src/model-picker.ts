/**
 * Model picker - fetches a provider's models from `/app/v1/models/<provider>`
 * and populates a <select>. The BYOK key (localStorage) is forwarded as
 * `x-provider-key` for the backend to query with (OpenRouter needs none,
 * claude_proxy is static).
 *
 * When nothing comes back - no key, backend unreachable, or a provider with no
 * live list - we render a reason, NOT a free-text box: a model picker should
 * only appear when we can list the provider's currently-accessible models.
 */

import { cloudUrl } from './cloud-base.js';
import { appUrl } from './app-base.js';
import { getApiKey, hasApiKey } from './api-keys.js';
import { probeOllamaDirect } from './ollama-direct.js';
import { rateSuffix } from './credit-rate.js';
import { setCloudSttCreditsPerHour } from './adapters/stt-picker.js';
import { loadAppSettings, patchAppSettings } from './app-settings.js';
import { t, uiLang } from './i18n.js';
import { escapeHtml } from './escape-html.js';
import { providerNeedsKey, type Provider } from './settings.js';
import type { KvStorage } from '../../src/platform/storage.js';
import { compareVersions, modelLine } from '../../src/llm/model-line.js';
import { OPENAI_DEFAULT_MODEL } from '../../src/llm/openai.js';
import { createKv } from './adapters/kv.js';
import { isHiddenModel } from './hidden-options.js';

/** Display names for the aloud cloud allowlist, so the dropdown reads "Claude
 *  Opus 5" not "claude-opus-5". Unknown ids fall back to prettyModelName.
 *  The option VALUE keeps the raw id; only the label changes. */
const CLOUD_MODEL_NAMES: Record<string, string> = {
    'claude-fable-5-2': 'Claude Fable 5.2',
    'claude-fable-5-1': 'Claude Fable 5.1',
    'claude-fable-5': 'Claude Fable 5',
    'claude-opus-5-6': 'Claude Opus 5.6',
    'claude-opus-5-5': 'Claude Opus 5.5',
    'claude-opus-5': 'Claude Opus 5',
    'claude-opus-4-8': 'Claude Opus 4.8',
    'claude-opus-4-5': 'Claude Opus 4.5',
    'claude-3-opus-20240229': 'Claude Opus 3',
    'claude-sonnet-5-5': 'Claude Sonnet 5.5',
    'claude-sonnet-5': 'Claude Sonnet 5',
    'claude-sonnet-4-6': 'Claude Sonnet 4.6',
    'claude-haiku-5-5': 'Claude Haiku 5.5',
    'claude-haiku-4-5-20251001': 'Claude Haiku 4.5',
    'gemini-3.5-flash-lite': 'Gemini 3.5 Flash Lite',
    'gpt-6-sol': 'GPT-6 Sol',
    'gpt-6.3-astra': 'GPT-6.3 Astra',
    'gpt-6.2-astra': 'GPT-6.2 Astra',
    'gpt-6-luna': 'GPT-6 Luna',
    'gpt-5.6-sol': 'GPT-5.6 Sol',
    'gpt-6.1-terra': 'GPT-6.1 Terra',
    'gpt-5.6-terra': 'GPT-5.6 Terra',
    'gpt-5.5': 'GPT-5.5',
    // The slot's id outlived its model: aloud cloud serves it with K2.6
    // (server/src/pricing/openrouter-hosts.ts).
    'moonshotai/kimi-k2': 'Kimi K2.6',
};

export function prettyModelName(model: string): string {
    const known = CLOUD_MODEL_NAMES[model];
    if (known) return known;
    return model
        .replace(/[-_]\d{6,8}$/, '') // strip a trailing yyyymmdd date stamp
        .split('/')
        .pop()!
        .split(/[-_]/)
        .map((w) => (/^\d/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
}

/**
 * ⭐ TWEAK ME to change which models carry the "may be slower" note. Reasoning
 * is disabled wherever possible, so only models that must think before their
 * first token belong here (Fable at effort `low` measured close enough to Opus
 * on 2026-09-01 to drop off; Mythos stays until measured). The Astras can't
 * turn reasoning off: 6.3 took 1.23s to first text (p50) in the 2026-12-13
 * sweep, 6 Sol 0.59s. Substring-matched against the model id/alias, so one
 * entry covers every variant - cloud "provider/model" values, own-key ids and
 * bare claude_proxy aliases alike.
 */
export const SLOW_MODEL_MARKERS: readonly string[] = ['mythos', 'astra'];

/** Providers whose list is a shortlist with the rest behind "Show all". */
function hasTiers(provider: string): boolean {
    return provider === 'aloud' || provider === 'claude_proxy';
}

/** Off the hosted dropdown's shortlist in this language. In Chinese the
 *  shortlist is rebuilt from the zh flags (the GPT family reads native there;
 *  the Claudes don't). English keeps the plain expanded flag. */
export function offShortlist(m: ModelOption, zh: boolean): boolean {
    return zh ? !m.zhCurated && (m.zhExpanded === true || m.expanded === true) : m.expanded === true;
}

/** The hosted model this language pre-selects: the zh default in Chinese
 *  when it is on that shortlist, else the flagged default. */
export function defaultModelFor(models: readonly ModelOption[], zh: boolean): ModelOption | undefined {
    return (zh ? models.find((m) => m.zhDefault && !offShortlist(m, zh)) : undefined) ?? models.find((m) => m.isDefault);
}

/** The model a session runs: the pick; a hosted one this platform hides
 *  (hidden-options.ts), the language's default; with none, what the picker
 *  would settle on (resolveModel), for a Begin that beat the setup screen's
 *  own reading of it. '' with no list, which buildProvider refuses. */
export async function sessionModel(provider: string, model: string, zh: boolean): Promise<string> {
    if (provider === 'aloud' && isHiddenModel(model)) {
        const models = await fetchModels('aloud');
        return (models && defaultModelFor(models, zh)?.value) ?? '';
    }
    if (model) return model;
    return (await resolveModel(provider, model, zh))?.value ?? '';
}

/** Whether a model id from a key's own list names a hosted catalog entry
 *  (`anthropic/claude-opus-5-5`). Ids differ by source: Anthropic's list may
 *  carry a date stamp, OpenRouter writes `anthropic/claude-opus-5.5`. */
function namesCatalogModel(id: string, catalogValue: string, exact: boolean): boolean {
    const bare = catalogValue.slice(catalogValue.indexOf('/') + 1);
    return [bare, catalogValue].some((c) => {
        if (c === id) return true;
        if (exact) return false;
        const a = modelLine(c);
        const b = modelLine(id);
        return a !== null && b !== null && a.line === b.line && compareVersions(a.version, b.version) === 0;
    });
}

/** What runs on a key when nothing is named, for when the hosted catalog
 *  cannot be read. A key's list comes newest first, and OpenAI's newest is
 *  its dearest (GPT-6.3 Astra at $8/$40 in Dec 2026). */
const OWN_KEY_FALLBACKS: Record<string, string> = { openai: OPENAI_DEFAULT_MODEL };

/**
 * The model an own-key picker pre-selects when nothing is saved: the key's
 * model that sits highest in the hosted dropdown for this language. The
 * dropdown's default first (Opus on an Anthropic key), then its shortlist,
 * then the models behind "Show all", each in catalog order. With no catalog,
 * or no model of the key's in it, the provider's fallback if the key has it.
 * Undefined leaves the caller to take the first on the key's list.
 */
export function ownKeyDefault(
    provider: string,
    models: readonly ModelOption[],
    catalog: readonly ModelOption[] | null,
    zh: boolean
): ModelOption | undefined {
    const tier = (c: ModelOption): number =>
        zh && c.zhDefault ? 0 : c.isDefault ? 1 : offShortlist(c, zh) ? 3 : 2;
    const ranked = (catalog ?? [])
        .filter((c) => !c.utilityOnly)
        .map((c, at) => ({ c, at }))
        .sort((x, y) => tier(x.c) - tier(y.c) || x.at - y.at);
    for (const { c } of ranked) {
        const hit =
            models.find((m) => namesCatalogModel(m.value, c.value, true)) ??
            models.find((m) => namesCatalogModel(m.value, c.value, false));
        if (hit) return hit;
    }
    const fallback = OWN_KEY_FALLBACKS[provider];
    return fallback ? models.find((m) => m.value === fallback) : undefined;
}

export function isSlowModel(value: string): boolean {
    const v = value.toLowerCase();
    return SLOW_MODEL_MARKERS.some((m) => v.includes(m));
}

/** Shown under the picker (and in the session info panel) when a slow model is
 *  selected. Copy - tune freely. */
export const SLOW_MODEL_NOTE =
    'This model responds more slowly than others.';

/** The Sonnet the subscription's shortlist offers (claude_proxy_models() in
 *  providers.rs says why it is not the latest). */
const SUBSCRIPTION_SONNET = 'claude-sonnet-5-5';

/**
 * The nearest still-standard Claude subscription model, for when the selected
 * one can't be served (e.g. Anthropic pulls Fable from the subscription). Fable
 * → Opus, an exact version → the latest of its family, Opus → Sonnet 5.5,
 * everything else → Sonnet 5.5, the dependable default. Null when there is
 * nothing dependable left to try.
 */
export function nearestSubscriptionModel(model: string): string | null {
    const m = model.toLowerCase();
    if (m.includes('fable')) return 'opus';
    const family = /^claude-(opus|sonnet|haiku)-\d/.exec(m)?.[1];
    if (family) return family;
    if (m === 'opus' || m.includes('claude-3-opus') || m.includes('opus-')) return SUBSCRIPTION_SONNET;
    if (m === 'sonnet' || m === 'haiku') return null;
    return SUBSCRIPTION_SONNET;
}

/** Subscription aliases resolve to "the latest of this family", so there's no
 *  exact version to show - label them "(latest)" as the picker does. Mirrors
 *  claude_proxy_models() in providers.rs. */
const SUBSCRIPTION_ALIAS_NAMES: Record<string, string> = {
    opus: 'Opus (latest)',
    fable: 'Fable (latest)',
    sonnet: 'Sonnet (latest)',
    haiku: 'Haiku (latest)',
};

/**
 * Readable model name for history + the session info panel. Cloud values are
 * "provider/model" (strip the provider); claude_proxy uses bare aliases resolved
 * to "(latest)". The provider is recorded separately, so this is model only.
 */
export function sessionModelLabel(provider: string, model: string): string {
    if (!model) return prettyModelName(provider);
    if (provider === 'aloud') {
        const slash = model.indexOf('/');
        return prettyModelName(slash > 0 ? model.slice(slash + 1) : model);
    }
    if (provider === 'claude_proxy') {
        const alias = SUBSCRIPTION_ALIAS_NAMES[model.toLowerCase()];
        return alias ? t(alias) : prettyModelName(model);
    }
    return prettyModelName(model);
}

type ProbeStatus = 'available' | 'unavailable' | 'cli_missing' | 'unknown';

/**
 * Ask the desktop shell whether the local Claude subscription can serve `model`
 * right now (a small cached probe against the `claude` CLI). Meaningful only on
 * desktop for claude_proxy; anywhere else, or on error, 'unknown' leaves the
 * model shown optimistically.
 */
export async function probeClaudeProxyModel(model: string): Promise<ProbeStatus> {
    try {
        const resp = await fetch(appUrl(`/llm/claude_proxy/probe?model=${encodeURIComponent(model)}`));
        if (!resp.ok) return 'unknown';
        const data = (await resp.json()) as { status?: ProbeStatus };
        return data.status ?? 'unknown';
    } catch {
        return 'unknown';
    }
}

export interface ModelOption {
    value: string;
    label: string;
    /** Typical-session credits/hr for a hosted model (/me/models), absent for
     *  free providers. Lets the setup screen sum a session estimate without
     *  re-fetching. */
    creditsPerHour?: number | null;
    /** Pre-select when the user hasn't chosen (aloud cloud only, from
     *  /me/models). At most one option carries it. */
    isDefault?: boolean;
    /** Expanded-tier (aloud cloud and the Claude subscription): hidden until the
     *  user opts into "Show all available models". Older and niche models with
     *  distinct voices; on the subscription, exact versions. */
    expanded?: boolean;
    /** Flagged server-side as the background-utility model (recap refreshes).
     *  Not a picker concern - it is carried in this payload so the choice stays in the
     *  pricing table. See cloudUtilityModel below. */
    utility?: boolean;
    /** Carried for cloudUtilityModel only; the picker never offers it. */
    utilityOnly?: boolean;
    /** zh shortlist overrides (pricing/providers.ts zh flags): in a Chinese
     *  app language the picker pre-selects zhDefault, shortlists zhCurated
     *  even though expanded, and hides zhExpanded behind the show-all toggle. */
    zhDefault?: boolean;
    zhCurated?: boolean;
    zhExpanded?: boolean;
    /** Older picks of this model's line are not moved onto it (aloud cloud
     *  only, pricing/providers.ts noAutoUpgrade). See lineSuccessor. */
    noAutoUpgrade?: boolean;
}

/** The "Show all available models" state, shared by every mounted picker
 *  (setup + settings) and persisted in AppSettings.showAllModels. Cached at
 *  module level so a re-render doesn't wait on storage. */
let showAllModels: boolean | null = null;

async function loadShowAllModels(): Promise<boolean> {
    if (showAllModels === null) showAllModels = (await loadAppSettings()).showAllModels;
    return showAllModels;
}

async function setShowAllModels(value: boolean): Promise<void> {
    showAllModels = value;
    await patchAppSettings({ showAllModels: value });
}

/**
 * Shortlist follow-through (aloud cloud): a saved pick that has left the
 * curated list, or the catalog altogether, moves to the newer version of its
 * own line (lineSuccessor). Failing that, a pick still in the catalog moves to
 * the model nearest its cost (nearestCost) and a delisted one to the default.
 * So dropping a model from the shortlist moves the people on it with it - no
 * per-model migration. Two exceptions, both for a model still in the catalog
 * (a delisted one has nowhere to stay):
 *  - picks made while ALREADY off the shortlist (via "Show all") are
 *    deliberate and stay. Recorded here, in their own key rather than
 *    AppSettings, because the Settings view saves its whole in-memory settings
 *    object and would clobber a concurrent picker write.
 *  - AppSettings.keepModelOffShortlist opts out entirely.
 * A pick saved before this existed has no record, so a model already off the
 * shortlist moves once on upgrade.
 */
const DELIBERATE_PICKS_KEY = 'model-picks-off-shortlist';
let lazyKv: KvStorage | null = null;
function kv(): KvStorage {
    if (!lazyKv) lazyKv = createKv();
    return lazyKv;
}
let deliberatePicks: Set<string> | null = null;
let keepOffShortlist = false;

async function loadShortlistState(): Promise<void> {
    keepOffShortlist = (await loadAppSettings()).keepModelOffShortlist;
    if (deliberatePicks) return;
    try {
        deliberatePicks = new Set(JSON.parse((await kv().get(DELIBERATE_PICKS_KEY)) ?? '[]') as string[]);
    } catch {
        deliberatePicks = new Set();
    }
}

function saveDeliberatePicks(): void {
    if (deliberatePicks) void kv().set(DELIBERATE_PICKS_KEY, JSON.stringify([...deliberatePicks])).catch(() => {});
}

/** Forget the deliberate picks and the cached "Show all" state, so the next
 *  picker reads both fresh (settings-reset.ts). A kept cache would write the
 *  old picks back with the next one. */
export async function forgetModelPickerState(): Promise<void> {
    deliberatePicks = null;
    showAllModels = null;
    await kv().delete(DELIBERATE_PICKS_KEY);
}

/**
 * Where a pick that has left the shortlist goes: the newest shortlisted model
 * of its own line (src/llm/model-line.ts) that is newer than it.
 *  - a model: move there (Fable 5.1 to 5.2).
 *  - 'stay': that model is flagged noAutoUpgrade, so the line's older picks
 *    are left on what they chose.
 *  - null: nothing newer of its line is shortlisted, or the id has no line.
 *    The caller's fallback applies.
 * Only ever upward: a pick newer than the shortlist's (its model was pulled)
 * takes the fallback path, not the older version.
 */
export function lineSuccessor(pick: string, shortlist: readonly ModelOption[]): ModelOption | 'stay' | null {
    const from = modelLine(pick);
    if (!from) return null;
    let newest: { model: ModelOption; version: readonly [number, number] } | null = null;
    for (const model of shortlist) {
        const at = modelLine(model.value);
        if (!at || at.line !== from.line || compareVersions(at.version, from.version) <= 0) continue;
        if (!newest || compareVersions(at.version, newest.version) > 0) newest = { model, version: at.version };
    }
    if (!newest) return null;
    return newest.model.noAutoUpgrade ? 'stay' : newest.model;
}

/** A model's family for follow-through: its value with the model name taken
 *  off. That is the provider (`openai`, `anthropic`), and on OpenRouter the
 *  vendor as well (`openrouter/moonshotai`), since one host carries many
 *  families there. */
function modelFamily(value: string): string {
    const at = value.lastIndexOf('/');
    return at < 0 ? value : value.slice(0, at);
}

/**
 * Where a demoted pick goes when its line has nothing newer shortlisted: the
 * one nearest its cost among the shortlisted models of its family and the
 * language's default, the cheaper on a tie (GPT-6 Sol to 6.1 Terra, not to
 * Opus). Cost is the catalog's typical-session credits/hr (/me/models
 * creditsPerHour), which counts prompt caching, where most of a session's
 * cost lies. Undefined when the pick or every candidate has no rate.
 */
function nearestCost(
    pick: ModelOption,
    shortlist: readonly ModelOption[],
    languageDefault: ModelOption | undefined
): ModelOption | undefined {
    const cost = pick.creditsPerHour;
    if (typeof cost !== 'number') return undefined;
    const family = modelFamily(pick.value);
    const candidates = shortlist.filter((m) => modelFamily(m.value) === family);
    if (languageDefault && !candidates.includes(languageDefault)) candidates.push(languageDefault);
    // Rates come at 2dp: the gap is compared in hundredths so that float
    // error cannot break a tie.
    const gap = (rate: number): number => Math.round(Math.abs(rate - cost) * 100);
    let best: { model: ModelOption; rate: number } | undefined;
    for (const model of candidates) {
        const rate = model.creditsPerHour;
        if (typeof rate !== 'number') continue;
        if (!best || gap(rate) < gap(best.rate) || (gap(rate) === gap(best.rate) && rate < best.rate)) {
            best = { model, rate };
        }
    }
    return best?.model;
}

/**
 * A saved pick after shortlist follow-through (see DELIBERATE_PICKS_KEY): the
 * pick itself while it is shortlisted or kept, its line's successor once it
 * has left the shortlist or the catalog (the shortlisted one, or for a pick
 * gone from the catalog any listed one), else for a pick still in the catalog
 * the model nearest its cost, and '' when the default should take over.
 * A pick that lands off the shortlist is added to `deliberate`, or the next
 * load would move it again; the caller saves the set.
 */
export function followShortlist(
    pick: string,
    models: readonly ModelOption[],
    opts: {
        offShortlist: (m: ModelOption) => boolean;
        keepOffShortlist: boolean;
        deliberate: Set<string>;
        /** The model this language pre-selects (zhDefault in Chinese). */
        languageDefault?: ModelOption | undefined;
    }
): string {
    if (!pick) return '';
    const current = models.find((m) => m.value === pick);
    if (current && (!opts.offShortlist(current) || opts.keepOffShortlist || opts.deliberate.has(pick))) return pick;
    const shortlist = models.filter((m) => !opts.offShortlist(m));
    let next = lineSuccessor(pick, shortlist);
    if (next === null && current) next = nearestCost(current, shortlist, opts.languageDefault) ?? null;
    // A pick gone from the catalog whose line lives on only off the
    // shortlist (6.2 Astra to 6.3) was made there, so it follows there.
    if (next === null && !current) next = lineSuccessor(pick, models);
    // 'stay' needs somewhere to stay: a delisted pick has only the default.
    if (next === 'stay') return current ? pick : '';
    if (next && opts.offShortlist(next)) opts.deliberate.add(next.value);
    return next?.value ?? '';
}

/**
 * Shortlist follow-through on the Claude subscription: a pick that has left the
 * shortlist moves to the shortlisted model of its family, whichever way that
 * goes, since `sonnet` and `claude-sonnet-5-5` swap places as the latest proves
 * itself or not. A pick made off the shortlist stays, as on aloud cloud.
 */
export function followSubscription(
    pick: string,
    models: readonly ModelOption[],
    opts: { keepOffShortlist: boolean; deliberate: ReadonlySet<string> }
): string {
    const current = models.find((m) => m.value === pick);
    if (!current?.expanded || opts.keepOffShortlist || opts.deliberate.has(pick)) return pick;
    const family = /opus|fable|sonnet|haiku/.exec(pick)?.[0];
    return models.find((m) => !m.expanded && family !== undefined && m.value.includes(family))?.value ?? pick;
}

const cache = new Map<string, ModelOption[]>();
let providerStatusCache: Record<string, { available: boolean; models?: string[] }> | null = null;

/** ☁/hr the background-assistant leg (Haiku classifiers/summaries + the
 *  recap model) adds to every aloud-cloud session, on top of the picked model's
 *  badge. Seed matches the server's UTILITY_CREDITS_PER_HOUR; /me/models
 *  overwrites it when the catalog loads, so it can't drift into a real charge. */
const FALLBACK_UTILITY_CREDITS_PER_HOUR = 0.15;

let utilityCreditsPerHour = FALLBACK_UTILITY_CREDITS_PER_HOUR;

/** The background leg for the composed session estimate. Only aloud-cloud
 *  sessions are metered for it - BYOK/subscription/local run the utility model
 *  on their own key or reuse the facilitation model - so callers gate on the
 *  provider being 'aloud'. */
export function cloudUtilityCreditsPerHour(): number {
    return utilityCreditsPerHour;
}

/** Fetch model options for a provider. Null when the endpoint isn't reachable
 *  (e.g. no app backend), so callers can render an empty state. */
export async function fetchModels(provider: string): Promise<ModelOption[] | null> {
    if (cache.has(provider)) return cache.get(provider)!;

    // aloud cloud publishes its allowlisted models with pricing at
    // /cloud/v1/me/models (public, no auth). The value encodes provider/model
    // so buildProvider can route the turn - model ids can contain slashes
    // themselves (openrouter), so the LEADING segment is the provider.
    if (provider === 'aloud') {
        try {
            const resp = await fetch(cloudUrl('/me/models'));
            if (!resp.ok) return null;
            const data = (await resp.json()) as {
                sttCreditsPerHour?: number | null;
                sttCreditsPerHourByModel?: Record<string, number | null> | null;
                utilityCreditsPerHour?: number | null;
                models?: Array<{
                    provider: string;
                    model: string;
                    creditsPerHour?: number | null;
                    default?: boolean;
                    expanded?: boolean;
                    utility?: boolean;
                    utilityOnly?: boolean;
                    zhDefault?: boolean;
                    zhCurated?: boolean;
                    zhExpanded?: boolean;
                    noAutoUpgrade?: boolean;
                }>;
            };
            if (!data.models?.length) return null;
            // The hosted STT leg is included in this payload (it has no catalog of
            // its own) so the setup footer's model + stt + voice sum uses the
            // server's rate, not a client-side copy that drifts.
            setCloudSttCreditsPerHour(data.sttCreditsPerHour, data.sttCreditsPerHourByModel);
            if (typeof data.utilityCreditsPerHour === 'number' && data.utilityCreditsPerHour > 0) {
                utilityCreditsPerHour = data.utilityCreditsPerHour;
            }
            // Hosted models cost credits, so the label carries the cloud-rate
            // badge ("N☁") - the only provider where the picker shows it.
            // A model this platform hides is not offered at all; a saved
            // pick of it then follows as one gone from the catalog.
            const offered = data.models.filter((m) => !isHiddenModel(`${m.provider}/${m.model}`));
            const opts: ModelOption[] = offered.map((m) => ({
                value: `${m.provider}/${m.model}`,
                label: `${prettyModelName(m.model)}${rateSuffix(m.creditsPerHour)}`,
                creditsPerHour: m.creditsPerHour ?? null,
                isDefault: m.default ?? false,
                expanded: m.expanded ?? false,
                utility: m.utility ?? false,
                ...(m.utilityOnly ? { utilityOnly: true } : {}),
                ...(m.zhDefault ? { zhDefault: true } : {}),
                ...(m.zhCurated ? { zhCurated: true } : {}),
                ...(m.zhExpanded ? { zhExpanded: true } : {}),
                ...(m.noAutoUpgrade ? { noAutoUpgrade: true } : {}),
            }));
            cache.set(provider, opts);
            return opts;
        } catch {
            return null;
        }
    }

    // Ollama models come from the app backend's curated /app/v1/providers list.
    // Without that backend (e.g. Vite dev alone), probe the Ollama daemon
    // directly via the /ollama proxy - the same source capabilities.ts trusts -
    // so local models still populate.
    if (provider === 'ollama') {
        const status = await fetchProviderStatus();
        const fromBackend = status?.['ollama']?.models ?? [];
        const names = fromBackend.length ? fromBackend : (await probeOllamaDirect()).models;
        if (!names.length) return null;
        const opts: ModelOption[] = names.map((m: string) => ({ value: m, label: m }));
        cache.set(provider, opts);
        return opts;
    }

    try {
        // The BYOK key travels only to the app's own backend (loopback on
        // desktop, the cloud origin cross-origin on the hosted web app), which
        // uses it to query the provider and keeps nothing.
        const key = await getApiKey(provider as Provider);
        const resp = await fetch(appUrl(`/models/${encodeURIComponent(provider)}`), {
            headers: key ? { 'x-provider-key': key } : {},
        });
        if (!resp.ok) return null;
        const data = (await resp.json()) as ModelOption[];
        if (!Array.isArray(data) || data.length === 0) return null;
        cache.set(provider, data);
        return data;
    } catch {
        return null;
    }
}

/**
 * The hosted model the server flags for background utility work (`utility` in
 * server/src/pricing/providers.ts). Reuses the cached /me/models payload the
 * picker already fetches, so a billed call's model lives in the pricing table
 * rather than pinned in a view.
 *
 * Null when the catalog is unreachable or no entry carries the flag - callers
 * fall back to the ordinary utility provider, which costs more and still works.
 */
export async function cloudUtilityModel(): Promise<{ provider: string; model: string } | null> {
    const hit = (await fetchModels('aloud'))?.find((o) => o.utility);
    // Split on the FIRST slash only (see fetchModels).
    const slash = hit?.value.indexOf('/') ?? -1;
    if (!hit || slash < 0) return null;
    return { provider: hit.value.slice(0, slash), model: hit.value.slice(slash + 1) };
}

async function fetchProviderStatus(): Promise<typeof providerStatusCache | null> {
    if (providerStatusCache !== null) return providerStatusCache;
    try {
        const resp = await fetch(appUrl('/providers'));
        if (!resp.ok) return null;
        const data = (await resp.json()) as Record<
            string,
            { available: boolean; models?: string[] }
        >;
        providerStatusCache = data;
        return data;
    } catch {
        return null;
    }
}

/**
 * What a picker on `provider`'s `models` shows: the options on view, and the
 * one selected. That is the saved pick after shortlist follow-through
 * (followShortlist, followSubscription), shown even off the shortlist, or unmatched, the
 * default it promotes: the language's flagged default, else an own key's
 * best-placed model (ownKeyDefault), else the first. So it always names a
 * concrete model, never a "(provider default)".
 */
function settlePick(
    provider: string,
    models: readonly ModelOption[],
    saved: string,
    catalog: readonly ModelOption[] | null,
    zh: boolean
): { visible: ModelOption[]; value: string } {
    const expandedHere = (m: ModelOption): boolean => offShortlist(m, zh);
    let value = saved;
    if (hasTiers(provider) && deliberatePicks) {
        // A model back on the shortlist is no longer a deliberate
        // off-list pick; forget it so a later drop moves its sitters too.
        let pruned = false;
        for (const m of models) {
            if (!expandedHere(m) && deliberatePicks.delete(m.value)) pruned = true;
        }
        const kept = deliberatePicks.size;
        value =
            provider === 'claude_proxy'
                ? followSubscription(value, models, { keepOffShortlist, deliberate: deliberatePicks })
                : followShortlist(value, models, {
                      offShortlist: expandedHere,
                      keepOffShortlist,
                      deliberate: deliberatePicks,
                      languageDefault: defaultModelFor(models, zh),
                  });
        if (pruned || deliberatePicks.size !== kept) saveDeliberatePicks();
    }
    // Curated vs expanded tier: expanded models hide until the user opts in,
    // EXCEPT the currently-selected one - toggling off must never silently
    // switch an existing choice.
    const visible =
        hasTiers(provider) && showAllModels !== true ? models.filter((m) => !expandedHere(m) || m.value === value) : [...models];
    const promoted =
        visible.find((m) => m.value === value) ??
        (zh ? visible.find((m) => m.zhDefault) : undefined) ??
        visible.find((m) => m.isDefault) ??
        (provider === 'aloud' ? undefined : ownKeyDefault(provider, visible, catalog, zh)) ??
        visible[0];
    return { visible, value: promoted?.value ?? value };
}

/** A provider's models as a picker offers them, and what settlePick needs
 *  loaded besides; null when there are none to offer. */
async function pickerModels(
    provider: string,
    saved: string,
    fetched: ModelOption[] | null
): Promise<{ models: ModelOption[]; catalog: ModelOption[] | null } | null> {
    // A saved pick of one then reads as a model that left the catalog, and
    // moves the way those do.
    const models = fetched?.filter((m) => !m.utilityOnly) ?? [];
    if (models.length === 0) return null;
    // The tier toggle's persisted state must be known before the first
    // hosted render, or the curated filter would flicker.
    if (hasTiers(provider)) {
        await Promise.all([loadShowAllModels(), loadShortlistState()]);
        return { models, catalog: null };
    }
    if (!providerNeedsKey(provider as Provider) || models.some((m) => m.value === saved)) return { models, catalog: null };
    // Nothing saved on an own key: its default follows the hosted
    // dropdown's order. The catalog is public and asked for without the
    // key. An own-key setup must not wait on aloud cloud, so a slow answer
    // is skipped.
    const catalog = await Promise.race([
        fetchModels('aloud'),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    return { models, catalog };
}

export interface ResolvedModel {
    value: string;
    /** Its credits/hr, 0 for a free provider. */
    creditsPerHour: number;
    /** What the picker would list, for a model named aloud. */
    options: ModelOption[];
    /** What a mode that runs only on some models picks its own from
     *  (mode-model-gate.ts): on aloud cloud the whole catalog, shortlisted or
     *  not, since passing there is that mode's shortlist; elsewhere `options`. */
    forModes: ModelOption[];
}

/**
 * The model `provider` runs with `saved` picked, read the way a picker would
 * settle it (settlePick), with no picker on screen: the setup screen's, since
 * the provider and model are chosen in Settings alone. A subscription model
 * the account can no longer use falls to its nearest peer, as the picker's
 * own check moves it. Null when the provider's models can't be listed.
 */
export async function resolveModel(provider: string, saved: string, zh: boolean): Promise<ResolvedModel | null> {
    const loaded = await pickerModels(provider, saved, await fetchModels(provider));
    if (!loaded) return null;
    const { visible, value: settled } = settlePick(provider, loaded.models, saved, loaded.catalog, zh);
    let value = settled;
    if (provider === 'claude_proxy' && /fable/i.test(value) && (await probeClaudeProxyModel(value)) === 'unavailable') {
        const fallback = nearestSubscriptionModel(value) ?? SUBSCRIPTION_SONNET;
        value = (loaded.models.find((m) => m.value === fallback) ?? loaded.models[0])?.value ?? value;
    }
    // Less the one the account can't use, if that is what moved it.
    const options = value === settled ? visible : visible.filter((m) => m.value !== settled);
    return {
        value,
        creditsPerHour: loaded.models.find((m) => m.value === value)?.creditsPerHour ?? 0,
        options,
        forModes: provider === 'aloud' ? [...loaded.models] : options,
    };
}

/** A model picked away from a picker (named aloud on the setup screen): kept
 *  as a deliberate pick when it is off the shortlist, as a pick in the
 *  picker is. */
export function noteModelPick(provider: string, value: string, options: readonly ModelOption[]): void {
    if (!hasTiers(provider) || !deliberatePicks) return;
    const picked = options.find((m) => m.value === value);
    if (picked && offShortlist(picked, uiLang() === 'zh')) {
        deliberatePicks.add(picked.value);
        saveDeliberatePicks();
    }
}

/**
 * Render a <select> of model options for a provider, or an explanatory empty
 * state when none can be listed (see renderUnavailable - no free-text fallback).
 * The returned refresh(provider) re-populates the same DOM slot when the
 * provider changes.
 */
export function mountModelPicker(
    container: HTMLElement,
    initialProvider: string,
    initialValue: string,
    onChange: (value: string) => void
): { refresh: (provider: string) => Promise<void>; getRate: () => number } {
    let currentValue = initialValue;
    // Loaded options, so getRate() can map the selection to credits/hr without
    // another fetch.
    let currentModels: ModelOption[] = [];
    // The hosted catalog, read only to rank an own key's models (ownKeyDefault).
    let hostedCatalog: ModelOption[] | null = null;

    container.innerHTML = `
        <select id="model-select" disabled>
            <option value="">${t('Loading models…')}</option>
        </select>`;

    function renderSelect(provider: string, models: ModelOption[]): void {
        currentModels = models;
        const showAll = showAllModels === true;
        const zh = uiLang() === 'zh';
        const expandedHere = (m: ModelOption): boolean => offShortlist(m, zh);
        const settled = settlePick(provider, models, currentValue, hostedCatalog, zh);
        const visible = settled.visible;
        currentValue = settled.value;
        const optionsHTML = visible
            .map((m) => `<option value="${escapeHtml(m.value)}">${escapeHtml(m.label)}</option>`)
            .join('');
        // The tier toggle sits under the hosted selector in the rate legend's
        // slot, hence the class.
        const toggle =
            hasTiers(provider)
                ? `<p class="credit-rate-legend"><button type="button" class="btn-link" id="model-show-all">${escapeHtml(
                      showAll ? t('Show fewer models ▲') : t('Show all available models ▼')
                  )}</button></p>`
                : '';
        container.innerHTML = `
            <select id="model-select" data-provider="${escapeHtml(provider)}">${optionsHTML}</select>${toggle}
            <p class="model-slow-note hidden" id="model-slow-note">${escapeHtml(t(SLOW_MODEL_NOTE))}</p>`;
        const sel = container.querySelector<HTMLSelectElement>('#model-select')!;
        const slowNote = container.querySelector<HTMLElement>('#model-slow-note')!;
        container
            .querySelector<HTMLButtonElement>('#model-show-all')
            ?.addEventListener('click', () => {
                void setShowAllModels(!showAll);
                renderSelect(provider, models);
            });
        if (visible.some((m) => m.value === currentValue)) sel.value = currentValue;
        const updateSlowNote = (): void => {
            slowNote.classList.toggle('hidden', !isSlowModel(currentValue));
        };
        updateSlowNote();
        // Notify after every (re)load, promoted or matched, so consumers (e.g.
        // the setup session-cost estimate) always learn the settled selection
        // once a provider's models arrive.
        onChange(currentValue);
        sel.addEventListener('change', () => {
            currentValue = sel.value;
            if (hasTiers(provider) && deliberatePicks) {
                const picked = models.find((m) => m.value === currentValue);
                if (picked && expandedHere(picked)) {
                    deliberatePicks.add(picked.value);
                    saveDeliberatePicks();
                }
            }
            updateSlowNote();
            onChange(currentValue);
        });
        // Can the local `claude` CLI still serve a listed-but-removable model
        // (Fable)? Non-blocking - the dropdown renders immediately.
        if (provider === 'claude_proxy') {
            void annotateSubscriptionAvailability(sel, updateSlowNote);
        }
    }

    /**
     * Probe removable subscription models (currently just Fable) and reflect it
     * in the live <select>: an unavailable model is disabled + relabelled, and a
     * selected one switches to its nearest peer with a notify. Best-effort - an
     * 'unknown' result leaves everything as shown.
     */
    async function annotateSubscriptionAvailability(
        sel: HTMLSelectElement,
        updateSlowNote: () => void
    ): Promise<void> {
        const listed = new Set(Array.from(sel.options, (o) => o.value));
        const removable = currentModels.filter((m) => /fable/i.test(m.value) && listed.has(m.value));
        for (const m of removable) {
            const status = await probeClaudeProxyModel(m.value);
            if (status !== 'unavailable') continue;
            const opt = Array.from(sel.options).find((o) => o.value === m.value);
            if (opt) {
                opt.disabled = true;
                opt.textContent = t('{label} - unavailable on your subscription', { label: m.label });
            }
            if (currentValue === m.value) {
                const fallback = nearestSubscriptionModel(m.value) ?? SUBSCRIPTION_SONNET;
                const target =
                    currentModels.find((o) => o.value === fallback) ?? currentModels[0];
                if (target) {
                    sel.value = target.value;
                    currentValue = target.value;
                    updateSlowNote();
                    onChange(currentValue);
                }
            }
        }
    }

    /** No model list could be fetched (and no free-text fallback, see the file
     *  header). Show why (missing key vs unreachable) so the user knows what
     *  to fix. */
    async function renderUnavailable(provider: string): Promise<void> {
        const reason =
            providerNeedsKey(provider as Provider) && !(await hasApiKey(provider as Provider))
                ? t('Add an API key to load models.')
                : t("Couldn't load {provider} models. Check the key or your connection.", {
                      provider,
                  });
        container.innerHTML = `<p class="model-unavailable" id="model-none"><span>${escapeHtml(reason)}</span></p>`;
    }

    /** Ollama empty state: naming a model is useless when the daemon has none to
     *  run, so point at the Ollama manager below. */
    function renderOllamaEmpty(): void {
        container.innerHTML = `
            <p class="ollama-rec-hint" id="model-ollama-empty">
                ${t('No local models found. Install Ollama and download a model below.')}
            </p>`;
    }

    /** A first miss is usually a network blip - a "connecting" note beats an
     *  error while we retry. */
    function renderCloudConnecting(): void {
        container.innerHTML = `
            <p class="model-cloud-waking" id="model-cloud-waking">
                ${t('Connecting to aloud cloud…')}
            </p>`;
    }

    /** No answer after several retries. Say so plainly, with a manual Retry. */
    function renderCloudUnreachable(): void {
        container.innerHTML = `
            <p class="model-unavailable" id="model-cloud-down">
                <span>${t("Can't reach aloud cloud. Check your connection and")}
                <button type="button" class="model-retry-btn" id="model-cloud-retry">${t('try again')}</button>.</span>
            </p>`;
        container
            .querySelector<HTMLButtonElement>('#model-cloud-retry')
            ?.addEventListener('click', () => void refresh('aloud'));
    }

    async function refresh(provider: string): Promise<void> {
        currentModels = [];
        container.innerHTML = `
            <select disabled><option>${t('Loading models…')}</option></select>`;
        let models = await fetchModels(provider);
        // A miss may be a transient network hiccup rather than a real outage,
        // so retry with backoff before giving up.
        if (!models && provider === 'aloud') {
            for (const ms of [1500, 2500, 4000, 6000]) {
                renderCloudConnecting();
                await new Promise((resolve) => setTimeout(resolve, ms));
                models = await fetchModels(provider);
                if (models) break;
            }
        }
        const loaded = await pickerModels(provider, currentValue, models);
        if (loaded) {
            hostedCatalog = loaded.catalog;
            renderSelect(provider, loaded.models);
        } else if (provider === 'ollama') {
            renderOllamaEmpty();
        } else if (provider === 'aloud') {
            renderCloudUnreachable();
        } else {
            await renderUnavailable(provider);
        }
    }

    void refresh(initialProvider);
    return {
        refresh,
        // Credits/hr of the selected hosted model, 0 for free providers, summed
        // into the setup session estimate.
        getRate: () => currentModels.find((m) => m.value === currentValue)?.creditsPerHour ?? 0,
    };
}
