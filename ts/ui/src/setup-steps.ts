/**
 * The setup screen in steps (meditation-pal-xzzn): one question at a time, for
 * someone who has never meditated. The first step (`start`) is three hills
 * (setup-hills.ts):
 * "Presets" (core setup-presets.ts), one to pick and Begin with; "Custom",
 * which is Exploration in three steps (what to pay attention to, a vibe, the
 * rest); and "Other Types", a step with a card to each of them, a step each.
 * Settings' one-page setup screen (AppSettings.fullSetup) shows the whole form
 * instead.
 *
 * A way through the form, not a second form: views/setup.ts renders the one
 * form (renderSetupHTML) with each part tagged by the steps it shows on
 * (`data-on`), and app-base.css hides the rest by the step on the view's
 * wrapper (`data-step`). Every change goes through the form's own setters, by
 * tap or by voice, so what shows is the live setup. A step of cards (`start`,
 * `presets`, `types`) belongs to no mode, and going there changes nothing, but
 * for the presets, which open with the last one picked (presets.ts);
 * going to any other selects its mode (stepMode). Each mode keeps its own
 * fields.
 */

import type { SessionClockMode } from './app-settings.js';
import {
    GUIDANCE_STOPS,
    parseTourCommand,
    SETUP_PRESETS,
    type SetupPresetPick,
} from '../../src/facilitation/index.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { trackOverlay } from './overlay-stack.js';
import { betaTagHTML } from './beta-modes.js';
import { defaultSetup, GUIDANCE_LEVEL_LABELS, type MeditationType, type SessionSetup } from './settings.js';
import { hillsHTML, mountHills } from './setup-hills.js';
import { mountSunrise, sunriseHTML } from './setup-sunrise.js';
import { sweepAt, sweepAttrs } from './sweep.js';

export type SetupStep = 'start' | 'presets' | 'types' | 'focus' | 'vibe' | 'finish' | 'felt_sense' | 'noting' | 'outcome_chain';

/** Exploration's steps in order. */
export const EXPLORATION_STEPS: readonly SetupStep[] = ['focus', 'vibe', 'finish'];

/** The mode a step belongs to, or null for a step of cards, which has none. */
export function stepMode(step: SetupStep): MeditationType | null {
    if (step === 'start' || step === 'presets' || step === 'types') return null;
    return step === 'felt_sense' || step === 'noting' || step === 'outcome_chain' ? step : 'exploration';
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
 *  it is one of that mode's own steps. */
export function stepForMode(current: SetupStep, mode: MeditationType): SetupStep {
    return stepMode(current) === mode ? current : modeStep(mode);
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
    presets: 'start',
    types: 'start',
    focus: 'start',
    vibe: 'focus',
    finish: 'vibe',
    felt_sense: 'types',
    noting: 'types',
    outcome_chain: 'types',
};

/** Back from `step`, or null where there is none. While a continuation holds
 *  a mode (`held`), Back never leaves that mode's steps. */
export function backStep(step: SetupStep, held: MeditationType | null): SetupStep | null {
    const back = BACK[step] ?? null;
    if (back === null || held === null) return back;
    return stepMode(back) === held ? back : null;
}

/** The step the screen opens on: the first, or with a History "Continue"
 *  holding a mode, that mode's last. */
export function openingStep(held: MeditationType | null): SetupStep {
    return held === null ? 'start' : beginStep(held);
}

/** The setup as it stands. */
export interface LiveSetup {
    mode: MeditationType;
    /** The preset last picked, by id. */
    selected: string | null;
    /** It is what a session begun now would run on (presets.ts). */
    preset: boolean;
    /** The last session was begun with it (last-begun.ts). */
    same: boolean;
}

/** What a session begun now would be, for the first step's "Begin now". */
export function liveName(live: LiveSetup): string {
    if (live.mode !== 'exploration') return MODE_NAMES[live.mode];
    const preset = live.preset ? SETUP_PRESETS.find((p) => p.id === live.selected) : undefined;
    return preset?.name ?? 'Custom Exploration';
}

export interface StepFooter {
    /** The button in Begin's place: none on a step of cards, which are the
     *  way on, until a preset is picked. */
    primary: 'next' | 'begin' | 'none';
    /** "Begin now" where the estimate goes, for someone who has begun a
     *  session before and can skip the rest. */
    beginNow: boolean;
    /** The ☁ estimate, where the session would spend any. */
    estimate: boolean;
}

/** `picked`: the setup is a preset's. */
export function stepFooter(step: SetupStep, firstRun: boolean, picked = false): StepFooter {
    if (stepMode(step) === null && !(step === 'presets' && picked)) return { primary: 'none', beginNow: step === 'start' && !firstRun, estimate: false };
    if (step === 'focus' || step === 'vibe') return { primary: 'next', beginNow: !firstRun, estimate: false };
    return { primary: 'begin', beginNow: false, estimate: true };
}

/** "Next" or "back" said on the stepped screen (the tour's reading of them,
 *  core tour-command.ts), or null for anything else. */
export function stepCommand(heard: string): 'next' | 'back' | null {
    const command = parseTourCommand(heard);
    return command?.kind === 'next' || command?.kind === 'back' ? command.kind : null;
}

// ---- the timer rocker and the voice chip -----------------------------------

/** The stops the timer rocker moves through. Off sits between the last and
 *  the first, so it wraps. */
export const LENGTH_STOPS: readonly number[] = [5, 10, 15, 20, 25, 30, 45, 60, 75, 90];

/** The corner button keeps this far from the timer and the voice. */
const CORNER_GAP_PX = 8;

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
const PLAY =
    '<svg viewBox="0 0 12 14" width="10" height="12" aria-hidden="true" focusable="false"><path d="M1.5 1.5 L10.5 7 L1.5 12.5 Z" fill="currentColor" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"></path></svg>';
/** Coloured by app-base.css (.step-card-go). */
const CHEVRON_RIGHT =
    '<svg class="step-card-go" viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2 2 L12 12 L2 22"></path></svg>';

/** The other modes' names and lines, on their cards and under their headings. */
const MODE_NAMES: Readonly<Record<Exclude<MeditationType, 'exploration'>, string>> = {
    felt_sense: 'Felt Sense',
    noting: 'Noting',
    outcome_chain: "What's Underneath",
};
const FELT_SENSE_LINE = 'Stay with one thing on your mind, and find words for how it feels in your body.';
const NOTING_LINE = 'Name what you notice, a word or two at a time, alone or taking turns.';
const OUTCOME_CHAIN_LINE = 'Think of a behavioral pattern or a part of yourself, and follow the answers to what it wants most.';

function head(step: SetupStep, title: string, line: string | null, quiet = false, tag = ''): string {
    const p = line === null ? '' : `<p class="${quiet ? 'setup-step-hint' : 'setup-step-line'}">${escapeHtml(t(line))}</p>`;
    return `
    <div class="setup-step-head" data-on="${step}">
        <h1 tabindex="-1">${escapeHtml(t(title))}${tag}</h1>
        ${p}
    </div>`;
}

/** Back, in the footer. */
export function backHTML(): string {
    return `<button type="button" class="setup-step-back hidden" id="setup-step-back">${CHEVRON_LEFT}<span>${t('Back')}</span></button>`;
}

/** Each step's heading, ahead of the form. */
export function stepHeadsHTML(firstRun: boolean): string {
    const sound = firstRun
        ? `<p class="setup-step-hint setup-step-sound" data-on="presets finish felt_sense noting outcome_chain">${t('Be sure your sound is on.')}</p>`
        : '';
    return `
    ${head('start', 'Exploration', 'Our interactive speaking meditation')}
    ${head('presets', 'Presets', null)}
    ${head('types', 'Other Types', null)}
    ${head('focus', 'Custom Exploration', null)}
    ${head('vibe', 'Choose a vibe', 'Pick any, or none.', true)}
    ${head('finish', 'Final touches', 'All optional. You can just begin.', true)}
    ${head('felt_sense', 'Felt Sense', FELT_SENSE_LINE)}
    ${head('noting', 'Noting', NOTING_LINE)}
    ${head('outcome_chain', MODE_NAMES.outcome_chain, OUTCOME_CHAIN_LINE, false, betaTagHTML())}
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

/** The last step's guidance: a question and the slider. It comes ahead of the
 *  intention: under it, people took it for part of that box. `numbers` is the
 *  slider's stops (views/setup.ts). */
export function guidanceAskHTML(numbers: string): string {
    return `
    <div class="form-group guidance-ask" data-on="finish">
        <div class="setup-step-ask"><h2 id="guidance-ask">${t('How much guidance do you want?')}</h2></div>
        <div class="guidance-slider">
            <input type="range" id="directiveness" min="1" max="${GUIDANCE_STOPS}" step="1" value="3" aria-labelledby="guidance-ask">
            ${numbers}
        </div>
        <div class="range-labels">
            <span>${t('Follow me')}</span>
            <span>${t('Guide me')}</span>
        </div>
    </div>`;
}

/** The last step's intention, asked the same way. */
export function intentionAskHTML(): string {
    return `
    <div class="form-group intention-ask" data-on="finish">
        <div class="setup-step-ask"><h2 id="intention-ask">${t('What would you like from this session?')}</h2></div>
        <textarea id="intention" rows="2" aria-labelledby="intention-ask"
            placeholder="${escapeHtml(t('e.g. drop the need to control, find something that feels good'))}"></textarea>
    </div>`;
}

export function paintGuidanceAsk(slider: HTMLInputElement): void {
    const level = Number(slider.value);
    slider.setAttribute('aria-valuetext', t(GUIDANCE_LEVEL_LABELS[level] ?? 'Balanced'));
    slider.closest<HTMLElement>('.guidance-ask')?.style.setProperty('--at', String(level));
}

function cardTextHTML(name: string, line: string, tag = ''): string {
    return `<span class="step-card-text"><span class="step-card-name">${escapeHtml(t(name))}${tag}</span><span class="step-card-line">${escapeHtml(t(line))}</span></span>`;
}

/** A card that goes to a step. */
function stepCardHTML(to: SetupStep, name: string, line: string, at: number, tag = ''): string {
    return `
        <button type="button" class="step-card" data-go="${to}" ${sweepAttrs(at)}>
            ${cardTextHTML(name, line, tag)}
            ${CHEVRON_RIGHT}
        </button>`;
}

/** The steps of cards: the presets pick, the rest go. Each is a run of the sweep
 *  from gold to pink, but the other modes keep their own colours (felt sense
 *  orange, noting gold, what's underneath coral). The sunrise stands under the
 *  last of them (setup-sunrise.ts). */
export function cardsHTML(): string {
    const presets = SETUP_PRESETS.map(
        (preset, i) => `
        <button type="button" class="step-card" data-preset="${escapeHtml(preset.id)}" aria-pressed="false" ${sweepAttrs(sweepAt(i, SETUP_PRESETS.length))}>
            ${cardTextHTML(preset.name, preset.line)}
        </button>`
    ).join('');
    return `
    ${sunriseHTML()}
    ${hillsHTML([
        { to: 'presets', name: 'Presets', line: 'Our favorite combinations, ready to start' },
        { to: 'focus', name: 'Custom', line: 'Build your own session in three easy steps' },
        { to: 'types', name: 'Other Types', line: 'Felt Sense, Noting and more' },
    ])}
    <div class="setup-cards" data-on="presets">${presets}</div>
    <div class="setup-cards" data-on="types">
        ${stepCardHTML('felt_sense', 'Felt Sense', FELT_SENSE_LINE, 0.5)}
        ${stepCardHTML('noting', 'Noting', NOTING_LINE, 0)}
        ${stepCardHTML('outcome_chain', MODE_NAMES.outcome_chain, OUTCOME_CHAIN_LINE, 0.75, betaTagHTML())}
    </div>`;
}

/** The timer rocker and the voice chip, on each step with Begin. */
export function chipsHTML(): string {
    return `
    <div class="setup-chips" data-on="presets finish felt_sense noting outcome_chain">
        <div class="setup-length" role="group" aria-label="${escapeHtml(t('Session length'))}">
            <button type="button" class="setup-length-btn" data-step="-1" aria-label="${escapeHtml(t('Decrease'))}">&minus;</button>
            <button type="button" class="setup-length-value"></button>
            <button type="button" class="setup-length-btn" data-step="1" aria-label="${escapeHtml(t('Increase'))}">+</button>
        </div>
        <button type="button" class="setup-chip setup-voice-chip"><span></span></button>
    </div>
    <div class="no-voices-banner inline hidden" role="alert" data-no-voices data-on="presets finish felt_sense noting outcome_chain">
        <p>${t('No speech voices found.')} <a href="#" data-nav="settings" data-nav-anchor="settings-tts">${t('Set up TTS in Settings')}</a>.</p>
    </div>`;
}

// ---- wiring ----------------------------------------------------------------

/** What the steps need of the setup view. */
export interface SetupStepsHooks {
    /** As a mode tab tap would (views/setup.ts selectMode). False while a
     *  continuation holds another mode. */
    selectMode(mode: MeditationType): boolean;
    /** Pick a preset, in Exploration. */
    usePreset(id: string): void;
    /** The person's own exploration again, not a preset. */
    ownExploration(): void;
    /** The setup as it stands. */
    live(): LiveSetup;
    clock(): ClockState;
    /** The view's own setTimer and clearTimer: the timer and its minutes. */
    setTimer(minutes: number): void;
    clearTimer(): void;
    voice(): VoiceChipState;
    /** What the session would spend an hour, as its badge ("2☁"); empty
     *  where it spends nothing. */
    rate(): string;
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
    /** A card said aloud, as a tap on it. False while a continuation holds a
     *  mode, or for any card but a preset off the steps of cards. */
    choose(pick: SetupPresetPick): boolean;
    next(): boolean;
    back(): boolean;
    /** The mode changed some other way (said aloud, a resume): its step. */
    followMode(mode: MeditationType): void;
    /** A History "Continue" holds `mode` (null: none). Taking hold, it opens
     *  that mode's last step; while it lasts, Back stays inside the mode, so
     *  the first step is out of reach. */
    hold(mode: MeditationType | null): void;
    /** Back to the first step, as a tap on Session or the wordmark asks. Not
     *  while a continuation holds the mode. */
    toStart(): void;
    /** Read the timer, the voice and the setup again. */
    paint(): void;
}

/** Wire the steps on the setup screen `root` the view has just rendered. */
export function mountSetupSteps(root: HTMLElement, hooks: SetupStepsHooks, opts: SetupStepsOptions): SetupStepsHandle | null {
    const view = root.querySelector<HTMLElement>('.setup-view');
    const footer = root.querySelector<HTMLElement>('.setup-footer');
    const backBtn = root.querySelector<HTMLButtonElement>('#setup-step-back');
    if (!view || !footer || !backBtn) return null;
    const cards = [...root.querySelectorAll<HTMLButtonElement>('.step-card[data-go], .hill')];
    const presetCards = [...root.querySelectorAll<HTMLButtonElement>('.step-card[data-preset]')];
    const beginNow = root.querySelector<HTMLButtonElement>('#setup-begin-now');
    const chips = root.querySelector<HTMLElement>('.setup-chips');
    const lengthValue = root.querySelector<HTMLButtonElement>('.setup-length-value');
    const voiceChip = root.querySelector<HTMLButtonElement>('.setup-voice-chip');

    let current = opts.step;
    let held: MeditationType | null = null;
    /** The cards the sunrise stands under, by step. */
    const sunCards = new Map<SetupStep, HTMLElement>();
    for (const step of ['types'] as const) {
        const el = root.querySelector<HTMLElement>(`.setup-cards[data-on="${step}"]`);
        if (el) sunCards.set(step, el);
    }
    const sun = mountSunrise(root, [...sunCards.values()], () => sunCards.get(current) ?? null);
    const hills = mountHills(root);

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
        syncBackPress(hasBack);
    }

    function markPicked(): void {
        const { preset, selected } = hooks.live();
        for (const card of presetCards) {
            const on = preset && card.dataset['preset'] === selected;
            card.classList.toggle('is-picked', on);
            card.setAttribute('aria-pressed', String(on));
        }
    }

    function paintFooter(): void {
        const f = stepFooter(current, opts.firstRun, hooks.live().preset);
        footer!.dataset['primary'] = f.primary;
        footer!.toggleAttribute('data-begin-now', f.beginNow);
        footer!.toggleAttribute('data-no-estimate', !f.estimate);
        if (!beginNow) return;
        // The first step shows nothing of the setup, so there the button says
        // what it begins.
        const live = hooks.live();
        const name = current === 'start' ? t(liveName(live)) : null;
        // It skips the last step, where the estimate is.
        const rate = hooks.rate();
        beginNow.innerHTML =
            (name === null
                ? escapeHtml(t('Begin now'))
                : `${PLAY}<span>${escapeHtml(live.same ? t('Same as last time') : name)}</span>`) +
            (rate ? `<span class="setup-begin-rate">${escapeHtml(rate)}</span>` : '');
        if (name === null) beginNow.removeAttribute('aria-label');
        else beginNow.setAttribute('aria-label', t('Begin now: {name}', { name }) + (rate ? `, ${rate}` : ''));
    }

    /** The room the corner button has under the timer and the voice, so it never
     *  covers them; none set where they scroll under it. */
    function fitCorner(): void {
        const button = [...footer!.querySelectorAll<HTMLElement>('.btn-begin')].find((b) => b.getClientRects().length > 0);
        const box = chips?.getClientRects().length ? chips.lastElementChild!.getBoundingClientRect() : null;
        footer!.style.removeProperty('--corner-room');
        if (!button || !box) return;
        const floor = button.getBoundingClientRect().bottom;
        const over = floor - (box.bottom + window.scrollY);
        if (over <= 0) return;
        const reach = Math.hypot(document.documentElement.clientWidth - box.right, over);
        footer!.style.setProperty('--corner-room', `${Math.floor(reach - CORNER_GAP_PX)}px`);
    }

    function show(step: SetupStep, moved: boolean): void {
        if (view!.hasAttribute('data-sun') && !sunCards.has(step)) sun?.set();
        view!.toggleAttribute('data-sun', sunCards.has(step));
        current = step;
        view!.dataset['step'] = step;
        paintNav();
        hooks.shown(step);
        paint();
        if (moved) window.scrollTo({ top: 0 });
        sun?.place();
        hills?.place();
        if (!moved) return;
        view!.querySelector<HTMLElement>(`.setup-step-head[data-on="${step}"] h1`)?.focus({ preventScroll: true });
    }

    function go(step: SetupStep): boolean {
        const mode = stepMode(step);
        if (held !== null && mode !== held) return false;
        // The presets open with the last one picked, ready to begin.
        const { selected } = hooks.live();
        if (step === 'presets' && selected !== null) return choosePreset(selected);
        if (mode !== null) {
            const was = current;
            going = true;
            current = step;
            const selected = hooks.selectMode(mode);
            if (selected && mode === 'exploration') hooks.ownExploration();
            going = false;
            if (!selected) {
                current = was;
                return false;
            }
        }
        show(step, true);
        return true;
    }

    function choosePreset(id: string): boolean {
        if (held !== null) return false;
        going = true;
        hooks.usePreset(id);
        going = false;
        if (current !== 'presets') show('presets', true);
        return true;
    }

    function choose(pick: SetupPresetPick): boolean {
        if (pick.kind === 'preset') return choosePreset(pick.id);
        return stepMode(current) === null && go(pick.kind === 'build' ? 'focus' : pick.kind);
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
        markPicked();
        paintFooter();
        fitCorner();
    }

    function setLength(minutes: number | null): void {
        if (minutes === null) hooks.clearTimer();
        else hooks.setTimer(minutes);
        paint();
    }

    root.querySelector('#setup-next-btn')?.addEventListener('click', () => next());
    backBtn.addEventListener('click', () => back());
    for (const card of cards) {
        card.addEventListener('click', () => {
            go(card.dataset['go'] as SetupStep);
        });
    }
    for (const card of presetCards) card.addEventListener('click', () => choosePreset(card.dataset['preset']!));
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

    if (chips && 'ResizeObserver' in window) {
        const watch = new ResizeObserver(() => fitCorner());
        watch.observe(chips);
        watch.observe(view);
    }

    show(current, false);

    return {
        step: () => current,
        go,
        choose,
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
                if (selected && mode === 'exploration') hooks.ownExploration();
                going = false;
                if (selected) return show(beginStep(mode), false);
            }
            paintNav();
        },
        toStart() {
            if (held === null) go('start');
        },
        paint,
    };
}
