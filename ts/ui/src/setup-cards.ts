/**
 * The setup screen's simple face (meditation-pal-qavo): the preset cards (core
 * setup-presets.ts), "Make your own", a reminder rocker, a voice chip, one line
 * on what Begin does, and Begin.
 *
 * A face over the form, not a second form: the view (views/setup.ts) keeps the
 * full form mounted under it, hidden by CSS while this shows, and every setup
 * change made here goes through SetupForm, the door a click or a request said
 * aloud uses (the reminder sets the session clock through the view's own
 * setter, setReminder). So the form holds the live setup, and what reads as
 * picked here is always read back off it (paint), whoever made the change.
 * Each face keeps a setup of its own (FaceStash), put in place as it is
 * switched to.
 */

import {
    FOCUS_PROMPTS,
    GUIDANCE_STOPS,
    QUALITY_PROMPTS,
    SETUP_PRESETS,
    matchSetupPreset,
    setupPresetChanges,
    type Focus,
    type Quality,
    type SetupPreset,
    type SetupPresetState,
    type Verbosity,
} from '../../src/facilitation/index.js';
import type { SessionClockMode } from './app-settings.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { flyOrb, HOP_MS, navOrb, spotOf, type OrbSpot } from './orb-flight.js';
import { syncTopChips } from './top-chips.js';
import { defaultSetup, VERBOSITY_LABELS, type MeditationType, type SessionSetup } from './settings.js';
import type { SetupForm } from './setup-actions.js';
import { sharedKv } from './state.js';
import { sweepAt, sweepAttrs } from './sweep.js';
import { spendTourOffer, tourOfferPending } from './tour/index-guide.js';

export type SetupFace = 'cards' | 'form';

/** The face last switched to by hand. */
export const SETUP_FACE_KEY = 'aloud-setup-face';

/** The face the setup screen opens on: the one last used, or with none stored,
 *  the cards for someone who has never started a session and the form for
 *  anyone who has. */
export function openingFace(stored: string | null, firstRun: boolean): SetupFace {
    if (stored === 'cards' || stored === 'form') return stored;
    return firstRun ? 'cards' : 'form';
}

export async function loadSetupFace(firstRun: boolean): Promise<SetupFace> {
    return openingFace(await sharedKv.get(SETUP_FACE_KEY), firstRun);
}

/** Set once Easy Setup's button has pulsed on this device: the first time
 *  the full form shows, and again after "Show the tour and tips again". */
export const EASY_SETUP_SEEN_KEY = 'aloud-easy-setup-seen';

export interface EasySetupPulseState {
    /** EASY_SETUP_SEEN_KEY as stored. */
    seen: string | null;
    face: SetupFace;
    /** A continuation holds the form, its button hidden. */
    locked: boolean;
    /** The setup tour is running. */
    touring: boolean;
}

/** Whether Easy Setup's button pulses now: the form showing, with the
 *  button, for the first time on this device, and no tour. */
export function easySetupPulseDue(s: EasySetupPulseState): boolean {
    return s.seen === null && s.face === 'form' && !s.locked && !s.touring;
}

let easySetupSeen = false;

function markEasySetupSeen(): void {
    if (easySetupSeen) return;
    easySetupSeen = true;
    void sharedKv.set(EASY_SETUP_SEEN_KEY, '1');
}

/** Easy Setup's button may pulse again (settings-reset.ts). */
export async function forgetEasySetupSeen(): Promise<void> {
    easySetupSeen = false;
    await sharedKv.delete(EASY_SETUP_SEEN_KEY);
}

/** After the form shows, so the button moves once the page has settled. */
const EASY_SETUP_PULSE_DELAY_MS = 700;
/** Three throbs (app-base.css, easySetupPulse). */
const EASY_SETUP_PULSE_MS = 3 * 1200;

/** Whether `el` is on screen with nothing over it (a dialog, the tour). */
function inSight(el: HTMLElement): boolean {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight) return false;
    const hit = document.elementFromPoint(x, y);
    return hit !== null && el.contains(hit);
}

/** "Make your own": a button to the form, never the picked tile. Its id is
 *  for select(), which opens the form for it. */
export const OWN_TILE = 'own';

/*
 * The two faces keep separate setups: the cards a picked card, the form a
 * setup of its own, and a change on one leaves the other alone. The live setup
 * (the view's, saved as the session setup) belongs to the face in use, and a
 * switch puts the other face's in its place. The first time the form opens it
 * starts from the cards' setup. The timer, voice and model are one setting for
 * both. What the form holds and the cards don't show is at its default on the
 * cards (CARD_PINS).
 */

/** The cards' pick, a preset's id. */
export const CARD_KEY = 'aloud-setup-card';

/** The form's own setup (FormSetup as JSON), kept current while the form is
 *  in use, so it can be put back after the cards. */
export const FORM_SETUP_KEY = 'aloud-setup-form';

/** What the form keeps of its own. */
export interface FormSetup {
    meditationType: MeditationType;
    focuses: Focus[];
    qualities: Quality[];
    directiveness: number;
    verbosity: Verbosity;
    feltSenseCheckins: boolean;
    feltSensePace: number;
    intentionByMode: Partial<Record<MeditationType, string>>;
    customInstructions: string;
}

type Pinned = 'verbosity' | 'feltSenseCheckins' | 'feltSensePace';

/** What a card session always runs with, the form's own kept apart: response
 *  length, and felt sense's own check-in toggle and pace, none of which the
 *  cards show. The Settings page's check-in timing is app-wide, not a face's. */
export const CARD_PINS: Readonly<Pick<FormSetup, Pinned>> = {
    verbosity: defaultSetup.verbosity,
    feltSenseCheckins: defaultSetup.feltSenseCheckins,
    feltSensePace: defaultSetup.feltSensePace,
};

/** Each face's own as the screen opens (loadFaceStash), kept current by the
 *  cards as the faces are used. */
export interface FaceStash {
    /** The picked card's id, or null before the cards have kept one. */
    card: string | null;
    /** The form's setup, or null before the form has kept one. */
    form: FormSetup | null;
}

function presetState(setup: Readonly<SessionSetup>): SetupPresetState {
    return {
        mode: setup.meditationType,
        focuses: setup.focuses,
        qualities: setup.qualities,
        guidance: setup.directiveness,
    };
}

export function formSetupOf(setup: Readonly<SessionSetup>): FormSetup {
    return {
        meditationType: setup.meditationType,
        focuses: [...setup.focuses],
        qualities: [...setup.qualities],
        directiveness: setup.directiveness,
        verbosity: setup.verbosity,
        feltSenseCheckins: setup.feltSenseCheckins,
        feltSensePace: setup.feltSensePace,
        intentionByMode: { ...setup.intentionByMode },
        customInstructions: setup.customInstructions,
    };
}

function atCardPins(setup: Readonly<Pick<SessionSetup, Pinned>>): boolean {
    return (Object.keys(CARD_PINS) as Pinned[]).every((k) => setup[k] === CARD_PINS[k]);
}

/** The live setup as the cards take it: nothing typed, and CARD_PINS in
 *  place. Null when it is that already. */
export function cardsTake(setup: Readonly<SessionSetup>): FormSetup | null {
    if (atCardPins(setup) && !hasTyped(setup)) return null;
    return { ...formSetupOf(setup), ...CARD_PINS, intentionByMode: {}, customInstructions: '' };
}

/** An intention or special requests typed or said into the form. */
export function hasTyped(setup: Readonly<SessionSetup>): boolean {
    return (
        setup.intention.trim() !== '' ||
        Object.values(setup.intentionByMode).some((text) => !!text?.trim()) ||
        setup.customInstructions.trim() !== ''
    );
}

/** Opening on the cards with no form setup kept, whether the live setup is
 *  the form's all the same (from before the faces kept apart) and is to be
 *  kept as it: one holding something the cards pin (CARD_PINS), or else not
 *  a fresh install's, nor a card's with nothing typed. */
export function keepAsForm(setup: Readonly<SessionSetup>, stash: Readonly<FaceStash>): boolean {
    if (stash.form) return false;
    if (!atCardPins(setup)) return true;
    if (isUntouchedSetup(setup)) return false;
    return !matchSetupPreset(presetState(setup)) || hasTyped(setup);
}

/** The card the cards face shows: the one picked last, else the one the setup
 *  makes, else the first. */
export function cardToShow(stash: Readonly<FaceStash>, setup: Readonly<SessionSetup>): SetupPreset | null {
    return (
        SETUP_PRESETS.find((p) => p.id === stash.card) ??
        matchSetupPreset(presetState(setup)) ??
        SETUP_PRESETS[0] ??
        null
    );
}

const MODES: readonly MeditationType[] = ['exploration', 'felt_sense', 'noting'];

/** A stored form setup, or null when there is none or it doesn't read. One
 *  stored before the form kept CARD_PINS' fields takes them from `live`, the
 *  setup as the screen loads, before the cards pin anything. */
export function parseFormSetup(raw: string | null, live: Readonly<Pick<SessionSetup, Pinned>>): FormSetup | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as Partial<FormSetup> | null;
        const listOf = <T extends string>(list: unknown, allowed: readonly T[]): T[] | null =>
            Array.isArray(list) && list.every((x) => allowed.includes(x as T)) ? (list as T[]) : null;
        const isStop = (x: unknown): x is number =>
            typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= GUIDANCE_STOPS;
        const focuses = listOf(v?.focuses, Object.keys(FOCUS_PROMPTS) as Focus[]);
        const qualities = listOf(v?.qualities, Object.keys(QUALITY_PROMPTS) as Quality[]);
        const level = v?.directiveness;
        const verbosity = v?.verbosity ?? live.verbosity;
        const checkins = v?.feltSenseCheckins ?? live.feltSenseCheckins;
        const pace = v?.feltSensePace ?? live.feltSensePace;
        const texts = v?.intentionByMode;
        if (!v || !MODES.includes(v.meditationType as MeditationType) || !focuses || !qualities) return null;
        if (!isStop(level) || !isStop(pace)) return null;
        if (!(Object.keys(VERBOSITY_LABELS) as Verbosity[]).includes(verbosity) || typeof checkins !== 'boolean') return null;
        if (typeof texts !== 'object' || texts === null || Object.values(texts).some((x) => typeof x !== 'string')) return null;
        if (typeof v.customInstructions !== 'string') return null;
        return {
            meditationType: v.meditationType as MeditationType,
            focuses,
            qualities,
            directiveness: level,
            verbosity,
            feltSenseCheckins: checkins,
            feltSensePace: pace,
            intentionByMode: texts,
            customInstructions: v.customInstructions,
        };
    } catch {
        return null;
    }
}

/** Each face's own, `live` being the setup as the screen loads. */
export async function loadFaceStash(live: Readonly<SessionSetup>): Promise<FaceStash> {
    const [card, raw] = await Promise.all([sharedKv.get(CARD_KEY), sharedKv.get(FORM_SETUP_KEY)]);
    const form = parseFormSetup(raw, live);
    // Stored again as read: what a stored one lacked came from the live setup,
    // which the cards may be about to pin.
    if (form && JSON.stringify(form) !== raw) void sharedKv.set(FORM_SETUP_KEY, JSON.stringify(form));
    return { card: SETUP_PRESETS.some((p) => p.id === card) ? card : null, form };
}

/** The stops the reminder rocker moves through. Off sits between the last
 *  and the first, so it wraps. */
export const LENGTH_STOPS: readonly number[] = [5, 10, 15, 20, 25, 30, 45, 60, 75, 90];

/** The timer a fresh install's first look at the cards starts on. */
export const FIRST_LENGTH_MINUTES = 10;

export interface ClockState {
    mode: SessionClockMode;
    timerMin: number;
}

/** The preset the setup makes, by id, or null. */
export function selectedTile(setup: Readonly<SessionSetup>): string | null {
    return matchSetupPreset(presetState(setup))?.id ?? null;
}

/** What the cards' last paint left: the card the orb is on, and whether the
 *  cards showed. */
export interface Painted {
    tile: string | null;
    shown: boolean;
}

/**
 * A paint's move of the orb: the card it hops from (null for no hop) to
 * `tile`, and what the next paint is to take as painted. A tap puts a preset
 * on the form a field at a time and each setter repaints, so the setups in
 * between can match no card. With no mark to go to, the orb stays on its
 * card, and hops from there once the preset is in.
 */
export function orbHop(before: Painted | null, tile: string | null, shown: boolean): { from: string | null; painted: Painted } {
    const stays = before?.shown === true && shown;
    if (tile === null) return { from: null, painted: { tile: stays ? before!.tile : null, shown } };
    const from = stays && before!.tile !== null && before!.tile !== tile ? before!.tile : null;
    return { from, painted: { tile, shown } };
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

/** The setup a fresh install starts with, untouched: the cards' first look
 *  at it sets a short timer too. */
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
    /** The reminder rocker: a timer this long, the clock showing, and the
     *  session going on past it; or (null) no timer and no clock readout. */
    setReminder(minutes: number | null): void;
    voice(): VoiceChipState;
    openVoicePicker(): void;
    /** Put a face's own setup in place of the live one, as the form's
     *  controls would set it. */
    putSetup(setup: FormSetup): void;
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
    /** Each face's own setup (loadFaceStash). The face keeps it current, so
     *  the view passes the same one to every mount. */
    stash: FaceStash;
    /** Where the top bar's orb was seen before this screen came up, if it
     *  was (orb-flight.ts shownNavOrb): opening on the cards, it travels
     *  from there into the picked mark. */
    arriving?: OrbSpot | null;
}

export interface SetupCardsHandle {
    face(): SetupFace;
    /** Read the form again. The view calls it from every setter. */
    paint(): void;
    /** The live setup was saved: while the form is in use, it is the form's
     *  own to keep. */
    setupSaved(): void;
    /** A pending continuation holds the mode tabs: the form, for this visit,
     *  with nothing remembered and no way to the cards while it lasts. */
    lock(locked: boolean): void;
    /** Pick a tile as a tap would: a preset by its id, the face left as it
     *  is, or press OWN_TILE, which opens the form. False when it can't: an
     *  unknown id, or a continuation holding the tabs. */
    select(id: string): boolean;
    /** The cards again, as Easy Setup's button shows them. False while a
     *  continuation holds the tabs. */
    showCards(): boolean;
    /** The picked tile's mark while the cards show (the orb is there), or
     *  null. */
    mark(): HTMLElement | null;
}

const CHEVRON_LEFT =
    '<svg viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M12 2 L2 12 L12 22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
/** "Make your own"'s three chevrons, coloured by app-base.css .setup-card-go. */
const CHEVRONS_RIGHT =
    '<svg class="setup-card-go" viewBox="0 0 31 24" width="21" height="16" aria-hidden="true" focusable="false" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M2 2 L12 12 L2 22"></path><path d="M10.5 2 L20.5 12 L10.5 22"></path><path d="M19 2 L29 12 L19 22"></path></svg>';

/** The preset cards' own six stops on the sweep (sweep.ts), gold to orange in
 *  three steps and on to pink in two. */
export const PRESET_STOPS: readonly number[] = [0, 0.15, 0.325, 0.5, 0.75, 1];

/** Preset card `i` of `count`'s stop: PRESET_STOPS for six, or an even run
 *  if the cards are ever a different count. */
export function presetSweepAt(i: number, count: number): number {
    return count === PRESET_STOPS.length ? PRESET_STOPS[i]! : sweepAt(i, count);
}

/** The picked tile's mark under `section`: its checked radio. */
function pickedMarkIn(section: Element): HTMLElement | null {
    return section.querySelector<HTMLElement>('input[name="setup-card"]:checked');
}

/**
 * The orb leaves the cards for another view, which is still loading: their
 * picked mark empties now (.orb-left) and the top bar may show its orb. False
 * when the cards are not showing.
 */
export function orbLeavesCards(): boolean {
    const section = document.querySelector('.setup-cards:not(.hidden, .orb-left)');
    if (!section) return false;
    section.classList.add('orb-left');
    return true;
}

function cardHTML(preset: SetupPreset, i: number, all: readonly SetupPreset[]): string {
    return `
        <label class="setup-card" ${sweepAttrs(presetSweepAt(i, all.length))}>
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
        <div class="setup-chips">
            <div class="setup-length" role="group" aria-label="${escapeHtml(t('Session length'))}">
                <button type="button" class="setup-length-btn" data-step="-1" aria-label="${escapeHtml(t('Decrease'))}">&minus;</button>
                <button type="button" class="setup-length-value"></button>
                <button type="button" class="setup-length-btn" data-step="1" aria-label="${escapeHtml(t('Increase'))}">+</button>
            </div>
            <button type="button" class="setup-chip setup-voice-chip"><span></span></button>
        </div>
        <div class="setup-cards-tiles">
            <div class="setup-cards-grid" role="radiogroup" aria-label="${escapeHtml(t('Presets'))}">
                ${SETUP_PRESETS.map(cardHTML).join('')}
            </div>
            <div class="setup-cards-own-row">
                <button type="button" class="setup-card setup-card-own">
                    <span class="setup-card-text"><span class="setup-card-name">${t('Make your own')}</span> <span class="setup-card-line">${t('Customize it! Choose the focus, vibe, guidance, and more.')}</span></span>
                    ${CHEVRONS_RIGHT}
                </button>
            </div>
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
    let mounted = false;
    let locked = false;
    // On the form because a continuation held the tabs, not by choice.
    let forced = false;
    let offerSpent = false;
    const stash = opts.stash;

    const section = document.createElement('section');
    section.className = 'setup-cards';
    section.innerHTML = faceHTML(opts.firstRun);
    header.before(section);

    const radios = [...section.querySelectorAll<HTMLInputElement>('input[name="setup-card"]')];
    const own = section.querySelector<HTMLButtonElement>('.setup-card-own')!;
    const lengthValue = section.querySelector<HTMLButtonElement>('.setup-length-value')!;
    const lengthBtns = [...section.querySelectorAll<HTMLButtonElement>('.setup-length-btn')];
    const stepOf = (btn: HTMLButtonElement): 1 | -1 => (btn.dataset['step'] === '1' ? 1 : -1);
    const voiceChip = section.querySelector<HTMLButtonElement>('.setup-voice-chip')!;
    const voiceChipLabel = voiceChip.querySelector<HTMLElement>('span')!;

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

    function keepCard(id: string): void {
        if (stash.card === id) return;
        stash.card = id;
        void sharedKv.set(CARD_KEY, id);
    }

    function keepForm(): void {
        const kept = formSetupOf(hooks.setup());
        const json = JSON.stringify(kept);
        if (stash.form && JSON.stringify(stash.form) === json) return;
        stash.form = kept;
        void sharedKv.set(FORM_SETUP_KEY, json);
    }

    /** The cards take the live setup: their card, with nothing typed and
     *  CARD_PINS in place. */
    function enterCards(): void {
        const card = cardToShow(stash, hooks.setup());
        if (!card) return;
        keepCard(card.id);
        const taken = cardsTake(hooks.setup());
        if (taken) hooks.putSetup(taken);
        if (selectedTile(hooks.setup()) !== card.id) applyPreset(card);
    }

    /** The form takes the live setup back: its own, or the first time, the
     *  cards' to start from. */
    function enterForm(): void {
        if (stash.form) hooks.putSetup(stash.form);
        else keepForm();
    }

    /** A card picked, by a tap or by voice. False for an unknown id. */
    function pick(id: string): boolean {
        const preset = SETUP_PRESETS.find((p) => p.id === id);
        if (!preset) return false;
        keepCard(preset.id);
        applyPreset(preset);
        return true;
    }

    function paintLength(): void {
        const minutes = timerLength(hooks.clock());
        lengthValue.textContent = lengthLabel(minutes);
        lengthValue.setAttribute('aria-pressed', String(minutes !== null));
    }

    function setLength(minutes: number | null): void {
        hooks.setReminder(minutes);
        paint();
    }

    const shown = (): boolean => section.isConnected && !section.classList.contains('hidden');
    const pickedMark = (): HTMLElement | null => pickedMarkIn(section);
    // By the tile, not by what is checked: a tap or an arrow key has already
    // moved the check when the change reaches paint.
    const markOf = (tile: string | null): HTMLElement | null => radios.find((r) => r.value === tile) ?? null;
    let painted: Painted | null = null;

    function inColumns(): boolean {
        const grid = section.querySelector<HTMLElement>('.setup-cards-grid');
        return !!grid && getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length > 1;
    }

    function paint(): void {
        const setup = hooks.setup();
        const tile = selectedTile(setup);
        const hop = orbHop(painted, tile, shown());
        const from = hop.from === null ? null : spotOf(markOf(hop.from), 'mark');
        for (const radio of radios) radio.checked = radio.value === tile;
        painted = hop.painted;
        // Side by side (desktop) a hop would cross the grid at every angle:
        // there the orb fades out of one card and into the next.
        if (from) flyOrb(from, pickedMark(), 'mark', { ms: HOP_MS, fade: inColumns() });
        paintLength();
        voiceChipLabel.textContent = voiceChipText(hooks.voice());
    }

    /** Opening on the cards: the form's setup kept if the live one is its,
     *  then the cards' own. A fresh install's first look gets a short timer
     *  too, so Begin alone works and the choices it makes are on screen. */
    function openOnCards(): void {
        const setup = hooks.setup();
        const fresh = opts.firstRun && isUntouchedSetup(setup);
        if (keepAsForm(setup, stash)) keepForm();
        enterCards();
        if (fresh && hooks.clock().mode !== 'timer') hooks.form.setTimer(FIRST_LENGTH_MINUTES);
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

    // Easy Setup's pulse (easySetupPulseDue): asked as the form shows, and
    // again as a continuation lets go of it, until it has played or is known
    // not to be wanted. Under reduced motion it counts as played.
    let pulseSettled = false;
    let pulseAsking = false;
    async function offerPulse(): Promise<void> {
        if (pulseSettled || pulseAsking || easySetupSeen) return;
        pulseAsking = true;
        try {
            const seen = await sharedKv.get(EASY_SETUP_SEEN_KEY);
            const due = (): boolean =>
                !easySetupSeen &&
                easySetupPulseDue({ seen, face, locked, touring: document.body.classList.contains('guide-running') });
            if (seen !== null) {
                pulseSettled = true;
                return;
            }
            if (!due()) return;
            await new Promise((resolve) => setTimeout(resolve, EASY_SETUP_PULSE_DELAY_MS));
            if (!back.isConnected || !due() || !inSight(back)) return;
            pulseSettled = true;
            markEasySetupSeen();
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
            back.classList.add('easy-setup-pulse');
            setTimeout(() => back.classList.remove('easy-setup-pulse'), EASY_SETUP_PULSE_MS + 100);
        } finally {
            pulseAsking = false;
        }
    }

    /** `moved`: the person switched faces here, so the page goes back to the
     *  top and focus goes with it, off the control that just disappeared. */
    function show(next: SetupFace, remember: boolean, moved = false): void {
        // Where the orb is seen before the switch: read now, since the cards
        // hidden have no boxes.
        const wasShown = shown();
        const from = wasShown ? spotOf(pickedMark(), 'mark') : spotOf(navOrb(), 'nav');
        const switching = mounted && next !== face;
        if (switching && face === 'form') keepForm();
        face = next;
        // The setups swap while the cards are hidden, so no card is hopped
        // through on the way.
        if (next === 'cards') {
            if (switching) enterCards();
            section.classList.remove('hidden');
        } else {
            section.classList.add('hidden');
            if (switching) enterForm();
        }
        if (remember) void sharedKv.set(SETUP_FACE_KEY, next);
        if (next === 'cards') {
            forced = false;
            paint();
        } else {
            hooks.formShown();
            void syncTourOffer();
            void offerPulse();
        }
        if (moved) {
            window.scrollTo({ top: 0 });
            const target = next === 'cards' ? (radios.find((r) => r.checked) ?? own) : back;
            target.focus({ preventScroll: true });
        }
        syncTopChips();
        if (mounted && wasShown !== shown()) {
            flyOrb(from, shown() ? pickedMark() : navOrb(), shown() ? 'mark' : 'nav');
        }
    }

    section.querySelector('.setup-cards-tiles')?.addEventListener('change', (e) => {
        pick((e.target as HTMLInputElement).value);
    });
    own.addEventListener('click', () => show('form', true, true));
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

    if (face === 'cards') openOnCards();
    else keepForm();
    show(face, false);
    mounted = true;
    if (shown() && opts.arriving) flyOrb(opts.arriving, pickedMark(), 'mark');

    return {
        face: () => face,
        paint,
        setupSaved() {
            if (face === 'form') keepForm();
        },
        lock(next) {
            locked = next;
            back.classList.toggle('hidden', next);
            if (next && face === 'cards') {
                forced = true;
                show('form', false);
            } else {
                void syncTourOffer();
                if (!next) void offerPulse();
            }
        },
        select(id) {
            if (locked) return false;
            if (id === OWN_TILE) {
                if (face !== 'form') show('form', true, true);
                return true;
            }
            return pick(id);
        },
        showCards() {
            if (locked) return false;
            if (face !== 'cards') show('cards', true, true);
            return true;
        },
        mark: () => (shown() ? pickedMark() : null),
    };
}
