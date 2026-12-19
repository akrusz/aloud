/**
 * A mode that runs only on some models (core ModeSpec.passingModels,
 * modeRunsOn), selected on a setup whose model is not one of them: the notice
 * on the mode's panel, and the models that would run it on the providers the
 * person can use now (provider-markers.ts usableProviders). Begin waits while
 * the notice is up (views/setup.ts updateBeginButton), and every other way
 * into a session meets the same gate there.
 */

import { modeRunsOn } from '../../src/facilitation/index.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { sessionModelLabel, type ModelOption } from './model-picker.js';

/** A provider and what its picker lists (model-picker.ts resolveModel's
 *  options). */
export interface ProviderModels {
    provider: string;
    /** Its name as Settings' provider menu shows it. */
    label: string;
    options: readonly ModelOption[];
}

export interface GateGroup {
    provider: string;
    label: string;
    /** The models it lists that run the mode. */
    choices: ModelOption[];
}

export interface ModelGate {
    /** The model's display name (sessionModelLabel). */
    name: string;
    /** This setup's provider. */
    provider: string;
    /** The models that run the mode, by provider, this setup's own first.
     *  Empty: none on any provider the person can use. */
    groups: GateGroup[];
    /** The other providers are still being read. */
    pending: boolean;
}

export interface ModelGateInput {
    mode: string;
    provider: string;
    /** The model the session would run, or null while that is still being
     *  read: the notice waits for the read rather than flash. */
    model: string | null;
    /** What this setup's provider's picker lists. */
    options: readonly ModelOption[];
    /** This setup's provider's name in Settings' menu. */
    label?: string;
    /** The other providers the person can use now, in Settings' menu order;
     *  null while they are being read. */
    others?: readonly ProviderModels[] | null;
}

/** The notice to show, or null: the mode runs on the model, or there is no
 *  model to judge yet. */
export function modelGate({ mode, provider, model, options, label, others = [] }: ModelGateInput): ModelGate | null {
    if (!model || modeRunsOn(mode, provider, model)) return null;
    const providers: ProviderModels[] = [
        { provider, label: label ?? provider, options },
        ...(others ?? []).filter((o) => o.provider !== provider),
    ];
    const groups = providers
        .map((p) => ({
            provider: p.provider,
            label: p.label,
            choices: p.options.filter((o) => modeRunsOn(mode, p.provider, o.value)),
        }))
        .filter((g) => g.choices.length > 0);
    return { name: sessionModelLabel(provider, model), provider, groups, pending: others === null };
}

// Wording from Alex 2026-12-18, edited by Claude, not yet read by him in
// place. What's Underneath? is the one mode with a list, so its name is
// written in, as he wrote it in running text: no question mark.
const WITH_CHOICES =
    "The AI you have chosen ({name}) does not reliably handle the complexity of What's Underneath mode. Please choose a model below.";
// Wording from Alex 2026-12-18.
const NO_PROVIDER_HAS_ONE =
    "Your available providers don't have a model verified to handle the complexity of What's Underneath mode. Please add more providers in Settings.";

/** The notice's inside: its words, then a select of the models that run the
 *  mode with none picked, under their provider's name unless all are this
 *  setup's own;
 *  where no provider has one, the way to Settings that the provider notice
 *  has (paintProviderNotice). Empty while that is not known yet. */
export function modelGateHTML(gate: ModelGate): string {
    if (gate.groups.length === 0) {
        if (gate.pending) return '';
        return `<p class="model-gate-text">${escapeHtml(t(NO_PROVIDER_HAS_ONE))}</p><a href="#" class="provider-hint-link" data-nav="settings" data-nav-anchor="settings-llm">${escapeHtml(t('AI provider settings'))}</a>`;
    }
    const optionsOf = (g: GateGroup): string =>
        g.choices
            .map((o) => `<option value="${escapeHtml(o.value)}" data-provider="${escapeHtml(g.provider)}">${escapeHtml(o.label)}</option>`)
            .join('');
    // Unlabelled only when every choice is on this setup's own provider: a
    // pick from any other switches provider, and its name is what says so.
    const list =
        gate.groups.length === 1 && gate.groups[0]!.provider === gate.provider
            ? optionsOf(gate.groups[0]!)
            : gate.groups.map((g) => `<optgroup label="${escapeHtml(g.label)}">${optionsOf(g)}</optgroup>`).join('');
    const words = `<p class="model-gate-text">${escapeHtml(t(WITH_CHOICES, { name: gate.name }))}</p>`;
    return `${words}<select class="model-gate-select" aria-label="${escapeHtml(t('Model'))}"><option value="" selected disabled>${escapeHtml(t('Choose a model'))}</option>${list}</select>`;
}
