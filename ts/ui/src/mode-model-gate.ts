/**
 * A mode that runs only on some models (core ModeSpec.passingModels,
 * modeRunsOn), selected on a setup whose model is not one of them: the notice
 * on the mode's panel, and the models the provider has that would run it.
 * Begin waits while the notice is up (views/setup.ts updateBeginButton), and
 * every other way into a session meets the same gate there.
 */

import { modeRunsOn } from '../../src/facilitation/index.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { sessionModelLabel, type ModelOption } from './model-picker.js';

export interface ModelGate {
    /** The model's display name (sessionModelLabel). */
    name: string;
    /** The provider's models that run the mode, from what its picker lists.
     *  Empty: none, and the way on is another AI, in Settings. */
    choices: ModelOption[];
}

export interface ModelGateInput {
    mode: string;
    provider: string;
    /** The model the session would run, or null while that is still being
     *  read: the notice waits for the read rather than flash. */
    model: string | null;
    /** What the provider's picker lists (resolveModel's options). */
    options: readonly ModelOption[];
}

/** The notice to show, or null: the mode runs on the model, or there is no
 *  model to judge yet. */
export function modelGate({ mode, provider, model, options }: ModelGateInput): ModelGate | null {
    if (!model || modeRunsOn(mode, provider, model)) return null;
    return {
        name: sessionModelLabel(provider, model),
        choices: options.filter((o) => modeRunsOn(mode, provider, o.value)),
    };
}

// Wording from Alex 2026-12-18, edited by Claude, not yet read by him in
// place. What's Underneath? is the one mode with a list, so its name is
// written in, as he wrote it in running text: no question mark.
const WITH_CHOICES =
    "The AI you have chosen ({name}) does not reliably handle the complexity of What's Underneath mode. Please choose a model below.";
const WITHOUT_CHOICES =
    "The AI you have chosen ({name}) does not reliably handle the complexity of What's Underneath mode. Please choose a different AI in Settings.";

/** The notice's inside: its words, then a select of the models that run the
 *  mode with none picked, or where there are none, the way to Settings that
 *  the provider notice has (paintProviderNotice). */
export function modelGateHTML(gate: ModelGate): string {
    const text = t(gate.choices.length > 0 ? WITH_CHOICES : WITHOUT_CHOICES, { name: gate.name });
    const words = `<p class="model-gate-text">${escapeHtml(text)}</p>`;
    if (gate.choices.length === 0) {
        return `${words}<a href="#" class="provider-hint-link" data-nav="settings" data-nav-anchor="settings-llm">${escapeHtml(t('AI provider settings'))}</a>`;
    }
    const options = gate.choices
        .map((o) => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`)
        .join('');
    return `${words}<select class="model-gate-select" aria-label="${escapeHtml(t('Model'))}"><option value="" selected disabled>${escapeHtml(t('Choose a model'))}</option>${options}</select>`;
}
