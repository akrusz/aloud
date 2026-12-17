/**
 * The setup screen in steps (meditation-pal-xzzn): one question at a time, for
 * someone who has never meditated. Exploration takes three (what to pay
 * attention to, a vibe, the rest), and from its first step "More meditation
 * types" leads to the other two modes, a step each. Settings' full setup
 * screen (AppSettings.fullSetup) shows the whole form on one page instead.
 *
 * A way through the form, not a second form: views/setup.ts renders the one
 * form (renderSetupHTML) with each part tagged by the steps it shows on
 * (`data-on`), and app-base.css hides the rest by the step on the view's
 * wrapper (`data-step`). Every change goes through the form's own setters, by
 * tap or by voice, so what shows is the live setup. Each step belongs to a
 * mode (stepMode), and going to a step selects that mode; each mode keeps its
 * own fields.
 */

import type { SessionClockMode } from './app-settings.js';
import { parseTourCommand } from '../../src/facilitation/index.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { trackOverlay } from './overlay-stack.js';
import { defaultSetup, type MeditationType, type SessionSetup } from './settings.js';
import { sweepAttrs } from './sweep.js';

export type SetupStep = 'focus' | 'vibe' | 'finish' | 'types' | 'felt_sense' | 'noting';

/** Exploration's steps in order, one progress dot each. */
export const EXPLORATION_STEPS: readonly SetupStep[] = ['focus', 'vibe', 'finish'];

export function stepMode(step: SetupStep): MeditationType {
    return step === 'felt_sense' || step === 'noting' ? step : 'exploration';
}

/** Where a mode said aloud lands: Exploration's first step, or the mode's own. */
export function modeStep(mode: MeditationType): SetupStep {
    return mode === 'exploration' ? 'focus' : mode;
}

/** A mode's last step, the one with Begin, where a History "Continue" opens. */
export function beginStep(mode: MeditationType): SetupStep {
    return mode === 'exploration' ? 'finish' : mode;
}

/** The step a mode selected from `current` lands on: `current` itself when
 *  it is one of that mode's own steps. "More meditation types" is no
 *  Exploration step of its own, so a mode named there leaves it. */
export function stepForMode(current: SetupStep, mode: MeditationType): SetupStep {
    return current !== 'types' && stepMode(current) === mode ? current : modeStep(mode);
}

/** The step with `mode`'s intention field, or null for a mode with none. */
export function intentionStep(mode: MeditationType): SetupStep | null {
    return mode === 'noting' ? null : beginStep(mode);
}

export function nextStep(step: SetupStep): SetupStep | null {
    const at = EXPLORATION_STEPS.indexOf(step);
    return at >= 0 ? (EXPLORATION_STEPS[at + 1] ?? null) : null;
}

const BACK: Readonly<Partial<Record<SetupStep, SetupStep>>> = {
    vibe: 'focus',
    finish: 'vibe',
    types: 'focus',
    felt_sense: 'types',
    noting: 'types',
};

/** Back from `step`, or null where there is none. While a continuation holds
 *  a mode (`held`), Back never leaves that mode's steps. */
export function backStep(step: SetupStep, held: MeditationType | null): SetupStep | null {
    const back = BACK[step] ?? null;
    if (back === null || held === null) return back;
    return back !== 'types' && stepMode(back) === held ? back : null;
}

/** The step the screen opens on: Exploration's first, or with a History
 *  "Continue" holding a mode, that mode's last. */
export function openingStep(held: MeditationType | null): SetupStep {
    return held === null ? 'focus' : beginStep(held);
}

/** Which of Exploration's three dots `step` is, or null off them. */
export function progressAt(step: SetupStep): number | null {
    const at = EXPLORATION_STEPS.indexOf(step);
    return at >= 0 ? at : null;
}

export interface StepFooter {
    /** The button in Begin's place. */
    primary: 'next' | 'begin' | null;
    /** "Begin now" where the estimate goes, for someone who has begun a
     *  session before and can skip the rest. */
    beginNow: boolean;
    /** The ☁ estimate, where the session would spend any. */
    estimate: boolean;
}

export function stepFooter(step: SetupStep, firstRun: boolean): StepFooter {
    if (step === 'focus' || step === 'vibe') return { primary: 'next', beginNow: !firstRun, estimate: false };
    if (step === 'types') return { primary: null, beginNow: false, estimate: false };
    return { primary: 'begin', beginNow: false, estimate: true };
}

/** "Next" or "back" said on the stepped screen (the tour's reading of them,
 *  core tour-command.ts), or null for anything else. */
export function stepCommand(heard: string): 'next' | 'back' | null {
    const command = parseTourCommand(heard);
    return command?.kind === 'next' || command?.kind === 'back' ? command.kind : null;
}

export interface ProviderOption {
    value: string;
    /** It can run as it is: no mark from provider-markers.ts
     *  computeProviderMarker (keyless, not installed, not running). */
    usable: boolean;
}

export interface ProviderPickState {
    stepped: boolean;
    /** The providers offered here, the provider select's options. */
    options: readonly ProviderOption[];
    selected: string;
    /** The session would call a model (settings.ts sessionNeedsLlm). */
    needsLlm: boolean;
}

/**
 * Whether the provider and model pickers show. On the full form, the provider
 * only when there is a choice, and the model always. In steps, only when
 * there is something to decide: two providers or more that can run, or a
 * selected one that can't. Phones and the web with no keys of their own have
 * aloud cloud alone, and see neither. Nor does a noting circle with no AI.
 */
export function providerPickers(s: ProviderPickState): { provider: boolean; model: boolean } {
    if (!s.stepped) return { provider: s.options.length > 1, model: true };
    if (!s.needsLlm) return { provider: false, model: false };
    const usable = s.options.filter((o) => o.usable);
    const shown = usable.length > 1 || !usable.some((o) => o.value === s.selected);
    return { provider: shown, model: shown };
}

// ---- the timer rocker and the voice chip -----------------------------------

/** The stops the timer rocker moves through. Off sits between the last and
 *  the first, so it wraps. */
export const LENGTH_STOPS: readonly number[] = [5, 10, 15, 20, 25, 30, 45, 60, 75, 90];

/** The timer a fresh install's first look at the steps starts on. */
export const FIRST_LENGTH_MINUTES = 10;

export interface ClockState {
    mode: SessionClockMode;
    timerMin: number;
}

/** The timer in minutes, or null when there is none. */
export function timerLength(clock: ClockState): number | null {
    return clock.mode === 'timer' ? clock.timerMin : null;
}

export function lengthLabel(minutes: number | null): string {
    return t('Timer: {length}', { length: minutes === null ? t('Off') : t('{min} min', { min: minutes }) });
}

/**
 * One press of the rocker: the next stop that way, from wherever the timer is
 * (a length said aloud or set in the clock dialog need not be a stop). Null is
 * off, which is what lies past either end.
 */
export function stepLength(minutes: number | null, dir: 1 | -1): number | null {
    const stops = dir === 1 ? LENGTH_STOPS : [...LENGTH_STOPS].reverse();
    if (minutes === null) return stops[0] ?? null;
    return stops.find((stop) => (dir === 1 ? stop > minutes : stop < minutes)) ?? null;
}

export interface VoiceChipState {
    /** The voice's display name, or null when none is resolved yet. */
    name: string | null;
    /** The catalog has voices (the form's button says "Default" then). */
    loaded: boolean;
}

export function voiceChipText(voice: VoiceChipState): string {
    if (voice.name) return t('Voice: {name}', { name: voice.name });
    return voice.loaded ? t('Voice: {name}', { name: t('Default') }) : t('Voice');
}

/** The setup a fresh install starts with, untouched: its first look at the
 *  steps sets a short timer too, so Begin alone works. */
export function isUntouchedSetup(setup: Readonly<SessionSetup>): boolean {
    const same = (have: readonly string[], want: readonly string[]): boolean =>
        have.length === want.length && want.every((v) => have.includes(v));
    return (
        setup.meditationType === defaultSetup.meditationType &&
        same(setup.focuses, defaultSetup.focuses) &&
        same(setup.qualities, defaultSetup.qualities) &&
        setup.directiveness === defaultSetup.directiveness &&
        setup.intention.trim() === '' &&
        Object.values(setup.intentionByMode).every((text) => !text?.trim()) &&
        setup.customInstructions.trim() === ''
    );
}

// ---- markup (renderSetupHTML places it) ------------------------------------

const CHEVRON_LEFT =
    '<svg viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M12 2 L2 12 L12 22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
/** Three chevrons, each coloured by app-base.css (.step-card-go). */
const CHEVRONS_RIGHT =
    '<svg class="step-card-go" viewBox="0 0 31 24" width="21" height="16" aria-hidden="true" focusable="false" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2 2 L12 12 L2 22"></path><path d="M10.5 2 L20.5 12 L10.5 22"></path><path d="M19 2 L29 12 L19 22"></path></svg>';

/** The two other modes' lines, on their cards and under their headings. */
const FELT_SENSE_LINE = 'Stay with one thing on your mind, and find words for how it feels in your body.';
const NOTING_LINE = 'Name what you notice, a word or two at a time, alone or taking turns.';

function head(step: SetupStep, title: string, line: string | null, quiet = false): string {
    const p = line === null ? '' : `<p class="${quiet ? 'setup-step-hint' : 'setup-step-line'}">${escapeHtml(t(line))}</p>`;
    return `
    <div class="setup-step-head" data-on="${step}">
        <h1 tabindex="-1">${escapeHtml(t(title))}</h1>
        ${p}
    </div>`;
}

/** Back, the progress dots, and each step's heading, ahead of the form. */
export function stepHeadsHTML(firstRun: boolean): string {
    const dots = EXPLORATION_STEPS.map((_, i) => `<span ${sweepAttrs(i / (EXPLORATION_STEPS.length - 1))}></span>`).join('');
    const sound = firstRun
        ? `<p class="setup-step-hint setup-step-sound" data-on="finish felt_sense noting">${t('Be sure your sound is on.')}</p>`
        : '';
    return `
    <div class="setup-step-nav">
        <button type="button" class="setup-step-back hidden" id="setup-step-back">${CHEVRON_LEFT}<span>${t('Back')}</span></button>
        <div class="setup-step-dots" role="img">${dots}</div>
    </div>
    ${head(
        'focus',
        'Exploration',
        "Meditate by talking. Say what you're experiencing in the moment, and an AI facilitator asks questions to help you go deeper, play, or follow an intention."
    )}
    ${head('vibe', 'Choose a vibe', 'Pick any, or none.', true)}
    ${head('finish', 'Final touches', 'All optional. You can just begin.', true)}
    ${head('types', 'More meditation types', null)}
    ${head('felt_sense', 'Felt sense', FELT_SENSE_LINE)}
    ${head('noting', 'Noting', NOTING_LINE)}
    ${sound}`;
}

/** The focus step's question, over its cards. */
export function focusAskHTML(): string {
    return `
    <div class="setup-step-ask">
        <h2>${t('What do you want to pay attention to?')}</h2>
        <p class="setup-step-hint">${t('Pick any, or none.')}</p>
    </div>`;
}

export function moreTypesHTML(): string {
    return `<button type="button" class="setup-more-types" id="setup-more-types" data-on="focus">${t('More meditation types')}</button>`;
}

function stepCardHTML(to: SetupStep, name: string, line: string, at: number): string {
    return `
        <button type="button" class="step-card" data-go="${to}" ${sweepAttrs(at)}>
            <span class="step-card-text"><span class="step-card-name">${escapeHtml(t(name))}</span><span class="step-card-line">${escapeHtml(t(line))}</span></span>
            ${CHEVRONS_RIGHT}
        </button>`;
}

/** "More meditation types": a card to each other mode, in its own colour
 *  (felt sense orange, noting gold). They go, they don't pick. */
export function typesHTML(): string {
    return `
    <div class="setup-types" data-on="types">
        ${stepCardHTML('felt_sense', 'Felt sense', FELT_SENSE_LINE, 0.5)}
        ${stepCardHTML('noting', 'Noting', NOTING_LINE, 0)}
    </div>`;
}

/** The timer rocker and the voice chip, on each step with Begin. */
export function chipsHTML(): string {
    return `
    <div class="setup-chips" data-on="finish felt_sense noting">
        <div class="setup-length" role="group" aria-label="${escapeHtml(t('Session length'))}">
            <button type="button" class="setup-length-btn" data-step="-1" aria-label="${escapeHtml(t('Decrease'))}">&minus;</button>
            <button type="button" class="setup-length-value"></button>
            <button type="button" class="setup-length-btn" data-step="1" aria-label="${escapeHtml(t('Increase'))}">+</button>
        </div>
        <button type="button" class="setup-chip setup-voice-chip"><span></span></button>
    </div>
    <div class="no-voices-banner inline hidden" role="alert" data-no-voices data-on="finish felt_sense noting">
        <p>${t('No speech voices found.')} <a href="#" data-nav="settings" data-nav-anchor="settings-tts">${t('Set up TTS in Settings')}</a>.</p>
    </div>`;
}

// ---- wiring ----------------------------------------------------------------

/** What the steps need of the setup view. */
export interface SetupStepsHooks {
    /** As a mode tab tap would (views/setup.ts selectMode). False while a
     *  continuation holds another mode. */
    selectMode(mode: MeditationType): boolean;
    clock(): ClockState;
    /** The view's own setTimer and clearTimer: the timer and its minutes. */
    setTimer(minutes: number): void;
    clearTimer(): void;
    voice(): VoiceChipState;
    openVoicePicker(): void;
    /** A step is up: lay out what measures itself only while it shows. */
    shown(step: SetupStep): void;
}

export interface SetupStepsOptions {
    /** No session started yet (index-guide.ts isFirstRun). */
    firstRun: boolean;
    /** The step to show first. */
    step: SetupStep;
}

export interface SetupStepsHandle {
    step(): SetupStep;
    /** Go to a step as a tap would, its mode with it. False where it can't:
     *  a continuation holding another mode. */
    go(step: SetupStep): boolean;
    next(): boolean;
    back(): boolean;
    /** The mode changed some other way (said aloud, a resume): its step. */
    followMode(mode: MeditationType): void;
    /** A History "Continue" holds `mode` (null: none). Taking hold, it opens
     *  that mode's last step; while it lasts, Back stays inside the mode and
     *  "More meditation types" is gone. */
    hold(mode: MeditationType | null): void;
    /** Back to the first step, in Exploration, as a tap on Session or the
     *  wordmark asks. Not while a continuation holds the mode. */
    toStart(): void;
    /** Read the timer and the voice again. */
    paint(): void;
}

/** Wire the steps on the setup screen `root` the view has just rendered. */
export function mountSetupSteps(root: HTMLElement, hooks: SetupStepsHooks, opts: SetupStepsOptions): SetupStepsHandle | null {
    const view = root.querySelector<HTMLElement>('.setup-view');
    const footer = root.querySelector<HTMLElement>('.setup-footer');
    const backBtn = root.querySelector<HTMLButtonElement>('#setup-step-back');
    const dots = root.querySelector<HTMLElement>('.setup-step-dots');
    if (!view || !footer || !backBtn || !dots) return null;
    const nav = root.querySelector<HTMLElement>('.setup-step-nav');
    const moreTypes = root.querySelector<HTMLElement>('#setup-more-types');
    const lengthValue = root.querySelector<HTMLButtonElement>('.setup-length-value');
    const voiceChip = root.querySelector<HTMLButtonElement>('.setup-voice-chip');

    let current = opts.step;
    let held: MeditationType | null = null;
    // A step being gone to selects its mode, and the view tells followMode
    // of the change: that one is this step's, not a mode said aloud.
    let going = false;
    let untrackBack: (() => void) | null = null;

    /** Android's back button steps back while Back shows (overlay-stack.ts).
     *  Registered once while it shows, so a picker opened over it stays
     *  above it. */
    function syncBackPress(shows: boolean): void {
        if (shows && !untrackBack) {
            untrackBack = trackOverlay(backBtn!, () => {
                untrackBack = null;
                back();
            });
        } else if (!shows && untrackBack) {
            untrackBack();
            untrackBack = null;
        }
    }

    function paintNav(): void {
        const hasBack = backStep(current, held) !== null;
        backBtn!.classList.toggle('hidden', !hasBack);
        const at = progressAt(current);
        dots!.classList.toggle('hidden', at === null);
        if (at !== null) dots!.setAttribute('aria-label', t('Step {n} of {count}', { n: at + 1, count: EXPLORATION_STEPS.length }));
        [...dots!.children].forEach((dot, i) => {
            dot.classList.toggle('is-current', i === at);
            dot.classList.toggle('is-done', at !== null && i < at);
        });
        nav?.classList.toggle('hidden', !hasBack && at === null);
        moreTypes?.classList.toggle('hidden', held !== null);
        syncBackPress(hasBack);
    }

    function show(step: SetupStep, moved: boolean): void {
        current = step;
        view!.dataset['step'] = step;
        const f = stepFooter(step, opts.firstRun);
        footer!.dataset['primary'] = f.primary ?? 'none';
        footer!.toggleAttribute('data-begin-now', f.beginNow);
        footer!.toggleAttribute('data-no-estimate', !f.estimate);
        paintNav();
        hooks.shown(step);
        paint();
        if (!moved) return;
        window.scrollTo({ top: 0 });
        view!.querySelector<HTMLElement>(`.setup-step-head[data-on="${step}"] h1`)?.focus({ preventScroll: true });
    }

    function go(step: SetupStep): boolean {
        if (held !== null && stepMode(step) !== held) return false;
        const was = current;
        going = true;
        current = step;
        const selected = hooks.selectMode(stepMode(step));
        going = false;
        if (!selected) {
            current = was;
            return false;
        }
        show(step, true);
        return true;
    }

    function next(): boolean {
        const to = nextStep(current);
        return to !== null && go(to);
    }

    function back(): boolean {
        const to = backStep(current, held);
        return to !== null && go(to);
    }

    function paint(): void {
        if (lengthValue) {
            const minutes = timerLength(hooks.clock());
            lengthValue.textContent = lengthLabel(minutes);
            lengthValue.setAttribute('aria-pressed', String(minutes !== null));
        }
        const label = voiceChip?.querySelector('span');
        if (label) label.textContent = voiceChipText(hooks.voice());
    }

    function setLength(minutes: number | null): void {
        if (minutes === null) hooks.clearTimer();
        else hooks.setTimer(minutes);
        paint();
    }

    root.querySelector('#setup-next-btn')?.addEventListener('click', () => next());
    backBtn.addEventListener('click', () => back());
    moreTypes?.addEventListener('click', () => go('types'));
    root.querySelectorAll<HTMLButtonElement>('.step-card[data-go]').forEach((card) => {
        card.addEventListener('click', () => {
            const to = card.dataset['go'];
            if (to === 'felt_sense' || to === 'noting') go(to);
        });
    });
    root.querySelectorAll<HTMLButtonElement>('.setup-length-btn').forEach((btn) => {
        const dir = btn.dataset['step'] === '1' ? 1 : -1;
        btn.addEventListener('click', () => setLength(stepLength(timerLength(hooks.clock()), dir)));
    });
    // Off and back on at the length it was: the clock keeps its minutes while off.
    lengthValue?.addEventListener('click', () => {
        const clock = hooks.clock();
        setLength(clock.mode === 'timer' ? null : clock.timerMin);
    });
    voiceChip?.addEventListener('click', () => hooks.openVoicePicker());

    show(current, false);

    return {
        step: () => current,
        go,
        next,
        back,
        followMode(mode) {
            if (going) return;
            const to = stepForMode(current, mode);
            if (to !== current) show(to, true);
        },
        hold(mode) {
            if (mode === held) return paintNav();
            held = mode;
            if (mode !== null && current !== beginStep(mode)) {
                going = true;
                const selected = hooks.selectMode(mode);
                going = false;
                if (selected) return show(beginStep(mode), false);
            }
            paintNav();
        },
        toStart() {
            if (held === null) go('focus');
        },
        paint,
    };
}
