/**
 * The setup screen's simple face (meditation-pal-qavo): the preset cards (core
 * setup-presets.ts), a row of length chips, a voice chip, one line on what
 * Begin does, and Begin. Behind a Developer switch for now (dev-mode.ts
 * isSetupCardsOn).
 *
 * A face over the form, not a second form: the view (views/setup.ts) keeps the
 * full form mounted under it, hidden by CSS while this shows, and every change
 * made here goes through SetupForm, the door a click or a request said aloud
 * uses. So the form stays the one copy of the state, and what reads as picked
 * here is always read back off it (paint), whoever made the change.
 */

import {
    GUIDANCE_STOPS,
    SETUP_PRESETS,
    matchSetupPreset,
    setupPresetChanges,
    type Focus,
    type Quality,
    type SetupPreset,
} from '../../src/facilitation/index.js';
import type { SessionClockMode } from './app-settings.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import {
    defaultSetup,
    FOCUS_SHORT_LABELS,
    QUALITY_SHORT_LABELS,
    type MeditationType,
    type SessionSetup,
} from './settings.js';
import type { SetupForm } from './setup-actions.js';
import { sharedKv } from './state.js';
import { spendTourOffer, tourOfferPending } from './tour/index-guide.js';

export type SetupFace = 'cards' | 'form';

/** The face the setup screen opens on: the one last used. */
export const SETUP_FACE_KEY = 'aloud-setup-face';

export async function loadSetupFace(): Promise<SetupFace> {
    return (await sharedKv.get(SETUP_FACE_KEY)) === 'form' ? 'form' : 'cards';
}

/** The tile that reads as picked when the setup is no preset. */
export const OWN_TILE = 'own';

/** The stops the reminder rocker moves through. Off sits between the last
 *  and the first, so it wraps. */
export const LENGTH_STOPS: readonly number[] = [5, 10, 15, 20, 25, 30, 45, 60, 75, 90];

/** The timer a fresh install's first look at the cards starts on. */
export const FIRST_LENGTH_MINUTES = 10;

export interface ClockState {
    mode: SessionClockMode;
    timerMin: number;
}

/** A preset's id, or OWN_TILE. */
export function selectedTile(setup: Readonly<SessionSetup>): string {
    const preset = matchSetupPreset({
        mode: setup.meditationType,
        focuses: setup.focuses,
        qualities: setup.qualities,
        guidance: setup.directiveness,
    });
    return preset?.id ?? OWN_TILE;
}

/** The timer in minutes, or null when there is none. */
export function timerLength(clock: ClockState): number | null {
    return clock.mode === 'timer' ? clock.timerMin : null;
}

export function lengthLabel(minutes: number | null): string {
    return t('Reminder: {length}', { length: minutes === null ? t('Off') : t('{min} min', { min: minutes }) });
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

/** The form's collapsed Customize summary, a line per group. */
export function customizeSummaryLines(focuses: readonly Focus[], qualities: readonly Quality[]): string[] {
    const line = (label: string, words: string[]): string => `${t(label)}: ${words.map((w) => t(w)).join(', ')}`;
    const rows = [
        line('Focus', focuses.length > 0
            ? focuses.map((f) => FOCUS_SHORT_LABELS[f])
            : [FOCUS_SHORT_LABELS.open_awareness]),
    ];
    if (qualities.length > 0) {
        rows.push(line('Vibe', qualities.map((q) => QUALITY_SHORT_LABELS[q])));
    }
    return rows;
}

const MODE_NAMES: Readonly<Record<MeditationType, string>> = {
    exploration: 'Exploration',
    felt_sense: 'Felt Sense',
    noting: 'Noting',
};

/** What "Make your own" says it holds when it is the picked tile. */
export function ownSummary(setup: Readonly<SessionSetup>): string[] {
    if (setup.meditationType !== 'exploration') return [t(MODE_NAMES[setup.meditationType])];
    // Guidance too: a setup one notch off a card would otherwise read as that card.
    return [
        ...customizeSummaryLines(setup.focuses, setup.qualities),
        t('Guidance: {level} of {count}', { level: setup.directiveness, count: GUIDANCE_STOPS }),
    ];
}

/** The line that says something typed in the form still shapes the session,
 *  or null. Felt sense composes no special requests, and noting neither. */
export function appliesLine(setup: Readonly<SessionSetup>): string | null {
    const intention = setup.meditationType !== 'noting' && setup.intention.trim() !== '';
    const requests = setup.meditationType === 'exploration' && setup.customInstructions.trim() !== '';
    if (intention && requests) return t('Your intention and special requests still apply.');
    if (intention) return t('Your intention still applies.');
    if (requests) return t('Your special requests still apply.');
    return null;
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

/** The setup a fresh install starts with, untouched: the only one the cards
 *  may change on their own (to the first card and a short timer). */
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

/** What the face needs of the setup view. */
export interface SetupCardsHooks {
    form: SetupForm;
    /** The setup as it stands. Read only: changes go through `form`. */
    setup(): Readonly<SessionSetup>;
    clock(): ClockState;
    voice(): VoiceChipState;
    openVoicePicker(): void;
    /** The form is back in view: lay out again what measured itself while
     *  hidden. */
    formShown(): void;
    /** The setup tour, as "Take the full tour" starts it. */
    startTour(): void;
}

export interface SetupCardsOptions {
    face: SetupFace;
    /** No session started yet (index-guide.ts isFirstRun). */
    firstRun: boolean;
}

export interface SetupCardsHandle {
    face(): SetupFace;
    /** Read the form again. The view calls it from every setter. */
    paint(): void;
    /** A pending continuation holds the mode tabs: the form, for this visit,
     *  with nothing remembered and no way to the cards while it lasts. */
    lock(locked: boolean): void;
}

const CHEVRON_LEFT =
    '<svg viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M12 2 L2 12 L12 22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
const CHEVRON_RIGHT =
    '<svg class="setup-card-go" viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M2 2 L12 12 L2 22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';

function cardHTML(preset: SetupPreset): string {
    return `
        <label class="setup-card">
            <input type="radio" name="setup-card" value="${escapeHtml(preset.id)}">
            <span class="setup-card-text"><span class="setup-card-name">${escapeHtml(t(preset.name))}</span> <span class="setup-card-line">${escapeHtml(t(preset.line))}</span></span>
        </label>`;
}

function faceHTML(firstRun: boolean): string {
    const welcome = firstRun
        ? `<p class="setup-cards-welcome"><span class="brand-mark">aloud.</span> ${t('is an AI meditation facilitator that listens and responds to your experience in real time.')}</p>`
        : '';
    return `
        ${welcome}
        <div class="setup-cards-tiles">
            <div class="setup-cards-grid" role="radiogroup" aria-label="${escapeHtml(t('Presets'))}">
                ${SETUP_PRESETS.map(cardHTML).join('')}
            </div>
            <div class="setup-cards-own-row">
                <button type="button" class="setup-card setup-card-own">
                    <span class="setup-card-dot" aria-hidden="true"></span>
                    <span class="setup-card-text"><span class="setup-card-name">${t('Make your own')}</span> <span class="setup-card-line">${t('Customize it! Choose the focus, the vibe, guidance level, and more.')}</span><span class="setup-card-summary"></span></span>
                    ${CHEVRON_RIGHT}
                </button>
            </div>
        </div>
        <button type="button" class="setup-cards-applies hidden"></button>
        <div class="setup-chips">
            <div class="setup-length" role="group" aria-label="${escapeHtml(t('Session length'))}">
                <button type="button" class="setup-length-btn" data-step="-1" aria-label="${escapeHtml(t('Decrease'))}">&minus;</button>
                <button type="button" class="setup-length-value"></button>
                <button type="button" class="setup-length-btn" data-step="1" aria-label="${escapeHtml(t('Increase'))}">+</button>
            </div>
            <button type="button" class="setup-chip setup-voice-chip"></button>
        </div>
        <p class="setup-cards-note">${t('You talk out loud, it listens and answers. Be sure sound is on.')}</p>`;
}

/**
 * Put the face on the setup screen `root` the view has just rendered: the cards
 * ahead of the form's header, a way back to them in that header, and the
 * tour's offer at the top of the form.
 */
export function mountSetupCards(
    root: HTMLElement,
    hooks: SetupCardsHooks,
    opts: SetupCardsOptions
): SetupCardsHandle | null {
    const header = root.querySelector<HTMLElement>('.setup-header');
    const form = root.querySelector<HTMLElement>('#setup-form');
    if (!header || !form) return null;

    let face = opts.face;
    let locked = false;
    // On the form because a continuation held the tabs, not by choice.
    let forced = false;
    let offerSpent = false;

    const section = document.createElement('section');
    section.className = 'setup-cards';
    section.innerHTML = faceHTML(opts.firstRun);
    header.before(section);

    const radios = [...section.querySelectorAll<HTMLInputElement>('input[name="setup-card"]')];
    const own = section.querySelector<HTMLButtonElement>('.setup-card-own')!;
    const summary = section.querySelector<HTMLElement>('.setup-card-summary')!;
    const applies = section.querySelector<HTMLButtonElement>('.setup-cards-applies')!;
    const lengthValue = section.querySelector<HTMLButtonElement>('.setup-length-value')!;
    const lengthBtns = [...section.querySelectorAll<HTMLButtonElement>('.setup-length-btn')];
    const stepOf = (btn: HTMLButtonElement): 1 | -1 => (btn.dataset['step'] === '1' ? 1 : -1);
    const voiceChip = section.querySelector<HTMLButtonElement>('.setup-voice-chip')!;

    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'setup-cards-back';
    back.innerHTML = `${CHEVRON_LEFT}<span>${escapeHtml(t('Easy Setup'))}</span>`;
    // In the tab bar, so it shares the tabs' row (app-base.css .setup-cards-back).
    (header.querySelector('.tab-bar') ?? header).prepend(back);

    const offer = document.createElement('div');
    offer.className = 'continue-banner setup-tour-offer hidden';
    offer.innerHTML = `
        <span class="setup-tour-offer-text">${t('New here? Take a quick tour of these controls.')}</span>
        <button type="button" class="btn btn-small btn-secondary" data-offer="take">${t('Take the tour')}</button>
        <button type="button" class="continue-banner-close" data-offer="close" aria-label="${escapeHtml(t('Close'))}">&times;</button>`;
    form.prepend(offer);

    function applyPreset(preset: SetupPreset): void {
        const changes = setupPresetChanges(preset);
        if (hooks.form.selectMode(changes.mode)) {
            if (changes.focuses) hooks.form.setFocuses(changes.focuses);
            if (changes.qualities) hooks.form.setQualities(changes.qualities);
            if (changes.guidance !== undefined) hooks.form.setGuidance(changes.guidance);
        }
        paint();
    }

    function paintLength(): void {
        const minutes = timerLength(hooks.clock());
        lengthValue.textContent = lengthLabel(minutes);
        lengthValue.setAttribute('aria-pressed', String(minutes !== null));
    }

    function setLength(minutes: number | null): void {
        if (minutes === null) hooks.form.clearTimer();
        else hooks.form.setTimer(minutes);
        paint();
    }

    function paint(): void {
        const setup = hooks.setup();
        const tile = selectedTile(setup);
        for (const radio of radios) radio.checked = radio.value === tile;
        own.classList.toggle('selected', tile === OWN_TILE);
        summary.replaceChildren(
            ...(tile === OWN_TILE ? ownSummary(setup) : []).map((text) => {
                const row = document.createElement('span');
                row.textContent = text;
                return row;
            })
        );
        const line = appliesLine(setup);
        applies.textContent = line ?? '';
        applies.classList.toggle('hidden', line === null);
        paintLength();
        voiceChip.textContent = voiceChipText(hooks.voice());
    }

    /** A fresh install's first look: the first card and a short timer, so Begin
     *  alone works and the choices it makes are on screen. */
    function startFresh(): void {
        if (!opts.firstRun || !isUntouchedSetup(hooks.setup())) return;
        const first = SETUP_PRESETS[0];
        if (first) applyPreset(first);
        if (hooks.clock().mode !== 'timer') hooks.form.setTimer(FIRST_LENGTH_MINUTES);
    }

    async function syncTourOffer(): Promise<void> {
        const wanted = (): boolean => face === 'form' && !locked && !forced && !offerSpent;
        const pending = wanted() && (await tourOfferPending());
        offer.classList.toggle('hidden', !(pending && wanted()));
    }

    function spendOffer(): void {
        offerSpent = true;
        offer.classList.add('hidden');
        void spendTourOffer();
    }

    /** `moved`: the person switched faces here, so the page goes back to the
     *  top and focus goes with it, off the control that just disappeared. */
    function show(next: SetupFace, remember: boolean, moved = false): void {
        face = next;
        section.classList.toggle('hidden', next !== 'cards');
        if (remember) void sharedKv.set(SETUP_FACE_KEY, next);
        if (next === 'cards') {
            forced = false;
            paint();
        } else {
            hooks.formShown();
            void syncTourOffer();
        }
        if (!moved) return;
        window.scrollTo({ top: 0 });
        const target = next === 'cards' ? (radios.find((r) => r.checked) ?? own) : back;
        target.focus({ preventScroll: true });
    }

    section.querySelector('.setup-cards-grid[role="radiogroup"]')?.addEventListener('change', (e) => {
        const preset = SETUP_PRESETS.find((p) => p.id === (e.target as HTMLInputElement).value);
        if (preset) applyPreset(preset);
    });
    own.addEventListener('click', () => show('form', true, true));
    applies.addEventListener('click', () => show('form', true, true));
    for (const btn of lengthBtns) {
        btn.addEventListener('click', () => setLength(stepLength(timerLength(hooks.clock()), stepOf(btn))));
    }
    // Off and back on at the length it was: the clock keeps its minutes while off.
    lengthValue.addEventListener('click', () => {
        const clock = hooks.clock();
        setLength(clock.mode === 'timer' ? null : clock.timerMin);
    });
    voiceChip.addEventListener('click', () => hooks.openVoicePicker());
    back.addEventListener('click', () => show('cards', true, true));
    offer.querySelector('[data-offer="take"]')?.addEventListener('click', () => {
        spendOffer();
        hooks.startTour();
    });
    offer.querySelector('[data-offer="close"]')?.addEventListener('click', () => {
        spendOffer();
        back.focus({ preventScroll: true });
    });

    // Only as the screen opens on the cards: a setup put back to the stock one
    // by hand, in the form, is not to be undone on the way back.
    if (face === 'cards') startFresh();
    show(face, false);

    return {
        face: () => face,
        paint,
        lock(next) {
            locked = next;
            back.classList.toggle('hidden', next);
            if (next && face === 'cards') {
                forced = true;
                show('form', false);
            } else void syncTourOffer();
        },
    };
}
