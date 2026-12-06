/**
 * The setup screen's simple face (meditation-pal-qavo): the preset cards (core
 * setup-presets.ts), "Yours", a reminder rocker, a voice chip, one line on what
 * Begin does, and Begin.
 *
 * A face over the form, not a second form: the view (views/setup.ts) keeps the
 * full form mounted under it, hidden by CSS while this shows, and every setup
 * change made here goes through SetupForm, the door a click or a request said
 * aloud uses (the reminder sets the session clock through the view's own
 * setter, setReminder). So the form stays the one copy of the state, and what
 * reads as picked here is always read back off it (paint), whoever made the
 * change.
 */

import {
    GUIDANCE_STOPS,
    QUALITY_PROMPTS,
    SETUP_PRESETS,
    matchSetupPreset,
    presetMatches,
    setupPresetChanges,
    type Focus,
    type Quality,
    type SetupFocus,
    type SetupPreset,
    type SetupPresetState,
} from '../../src/facilitation/index.js';
import type { SessionClockMode } from './app-settings.js';
import { escapeHtml } from './escape-html.js';
import { t } from './i18n.js';
import { flyOrb, HOP_MS, navOrb, spotOf, type OrbSpot } from './orb-flight.js';
import { syncTopChips } from './top-chips.js';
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

/** "Yours": the combination of one's own, the setup as it stands when no card
 *  makes it, or else the last one kept (on Begin, or on leaving it for a card). */
export const YOURS_TILE = 'yours';

/** Where "Yours" is kept (YoursSnapshot as JSON). */
export const YOURS_KEY = 'aloud-setup-yours';

/** What "Yours" holds. Not the intention or special requests: like the cards,
 *  it leaves those fields alone. */
export interface YoursSnapshot {
    mode: MeditationType;
    focuses: SetupFocus[];
    qualities: Quality[];
    guidance: number;
}

function presetState(setup: Readonly<SessionSetup>): SetupPresetState {
    return {
        mode: setup.meditationType,
        focuses: setup.focuses,
        qualities: setup.qualities,
        guidance: setup.directiveness,
    };
}

/** "Yours" as a preset, so it matches and applies the way a card does: outside
 *  exploration the mode is the whole of it. */
function yoursPreset(yours: YoursSnapshot): SetupPreset {
    const card = { id: YOURS_TILE, name: 'Yours', line: '' };
    return yours.mode === 'exploration'
        ? { ...card, mode: 'exploration', focuses: yours.focuses, qualities: yours.qualities, guidance: yours.guidance }
        : { ...card, mode: yours.mode };
}

/** What to keep as "Yours" when a session begins on `setup`: its combination,
 *  or null when a card makes it. Open awareness has no card on this screen, so
 *  it is left out, as SetupForm.focuses has it. */
export function yoursToSave(setup: Readonly<SessionSetup>): YoursSnapshot | null {
    if (matchSetupPreset(presetState(setup))) return null;
    return {
        mode: setup.meditationType,
        focuses: setup.focuses.filter((f): f is SetupFocus => f !== 'open_awareness'),
        qualities: [...setup.qualities],
        guidance: setup.directiveness,
    };
}

/** The snapshot the tile shows, or null: none kept, or one a card now makes
 *  (the table changed since). */
export function shownYours(yours: YoursSnapshot | null): YoursSnapshot | null {
    if (!yours) return null;
    return matchSetupPreset(yours) ? null : yours;
}

const MODES: readonly MeditationType[] = ['exploration', 'felt_sense', 'noting'];
const SETUP_FOCUSES: readonly SetupFocus[] = ['body_sensations', 'emotions', 'inner_parts'];

/** A stored snapshot, or null when there is none or it doesn't read. */
export function parseYours(raw: string | null): YoursSnapshot | null {
    if (!raw) return null;
    try {
        const v = JSON.parse(raw) as Partial<YoursSnapshot> | null;
        const listOf = <T extends string>(list: unknown, allowed: readonly T[]): T[] | null =>
            Array.isArray(list) && list.every((x) => allowed.includes(x as T)) ? (list as T[]) : null;
        const focuses = listOf(v?.focuses, SETUP_FOCUSES);
        const qualities = listOf(v?.qualities, Object.keys(QUALITY_PROMPTS) as Quality[]);
        const guidance = v?.guidance;
        if (!v || !MODES.includes(v.mode as MeditationType) || !focuses || !qualities) return null;
        if (typeof guidance !== 'number' || !Number.isInteger(guidance) || guidance < 1 || guidance > GUIDANCE_STOPS) return null;
        return { mode: v.mode as MeditationType, focuses, qualities, guidance };
    } catch {
        return null;
    }
}

export async function loadYours(): Promise<YoursSnapshot | null> {
    return parseYours(await sharedKv.get(YOURS_KEY));
}

export function saveYours(yours: YoursSnapshot): Promise<void> {
    return sharedKv.set(YOURS_KEY, JSON.stringify(yours));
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

/** A preset's id, or YOURS_TILE for a combination no card makes: "Yours"
 *  shows the setup as it stands then. */
export function selectedTile(setup: Readonly<SessionSetup>): string {
    return matchSetupPreset(presetState(setup))?.id ?? YOURS_TILE;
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

/** The focus picks (open when none) and the vibes (when any), a line each. */
function focusVibeLines(focuses: readonly Focus[], qualities: readonly Quality[]): string[] {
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

/** What "Yours" says it holds when it is the picked tile. */
export function yoursSummary(setup: Readonly<SessionSetup>): string[] {
    if (setup.meditationType !== 'exploration') return [t(MODE_NAMES[setup.meditationType])];
    // Guidance too: a setup one notch off a card would otherwise read as that card.
    return [
        ...focusVibeLines(setup.focuses, setup.qualities),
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
    /** The reminder rocker: a timer this long, the clock showing, and the
     *  session going on past it; or (null) no timer and no clock readout. */
    setReminder(minutes: number | null): void;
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
    /** The kept "Yours" (loadYours). Its tile shows only where shownYours
     *  has it. */
    yours: YoursSnapshot | null;
    /** Where the top bar's orb was seen before this screen came up, if it
     *  was (orb-flight.ts shownNavOrb): opening on the cards, it travels
     *  from there into the picked mark. */
    arriving?: OrbSpot | null;
}

export interface SetupCardsHandle {
    face(): SetupFace;
    /** Read the form again. The view calls it from every setter. */
    paint(): void;
    /** A pending continuation holds the mode tabs: the form, for this visit,
     *  with nothing remembered and no way to the cards while it lasts. */
    lock(locked: boolean): void;
    /** Pick a tile as a tap would: a preset by its id or YOURS_TILE, the face
     *  left as it is, or press OWN_TILE, which opens the form. False when it
     *  can't: an unknown id, no "Yours", or a continuation holding the tabs. */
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
const CHEVRON_RIGHT =
    '<svg class="setup-card-go" viewBox="0 0 14 24" width="9" height="15" aria-hidden="true" focusable="false">' +
    '<path d="M2 2 L12 12 L2 22" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path></svg>';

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

function cardHTML(preset: SetupPreset): string {
    return `
        <label class="setup-card">
            <input type="radio" name="setup-card" value="${escapeHtml(preset.id)}">
            <span class="setup-card-text"><span class="setup-card-name">${escapeHtml(t(preset.name))}</span> <span class="setup-card-line">${escapeHtml(t(preset.line))}</span></span>
        </label>`;
}

/** In the last row, outside the grid: the radiogroup takes it in (aria-owns),
 *  and its radio shares the cards' name, so the arrow keys reach it too.
 *  Hidden (paint) while there is nothing of one's own to show. */
const YOURS_RADIO_ID = 'setup-card-yours';

function yoursHTML(): string {
    return `
        <label class="setup-card setup-card-yours hidden">
            <input type="radio" name="setup-card" value="${YOURS_TILE}" id="${YOURS_RADIO_ID}">
            <span class="setup-card-text"><span class="setup-card-name">${t('Yours')}</span> <span class="setup-card-line">${t('The settings from your last session.')}</span><span class="setup-card-summary"></span></span>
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
            <div class="setup-cards-grid" role="radiogroup" aria-label="${escapeHtml(t('Presets'))}" aria-owns="${YOURS_RADIO_ID}">
                ${SETUP_PRESETS.map(cardHTML).join('')}
            </div>
            <div class="setup-cards-own-row">
                ${yoursHTML()}
                <button type="button" class="setup-card setup-card-own">
                    <span class="setup-card-text"><span class="setup-card-name">${t('Make your own')}</span> <span class="setup-card-line">${t('Customize it! Choose the focus, vibe, guidance, and more.')}</span></span>
                    ${CHEVRON_RIGHT}
                </button>
            </div>
        </div>
        <button type="button" class="setup-cards-applies hidden"></button>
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
    let yours = shownYours(opts.yours);

    const section = document.createElement('section');
    section.className = 'setup-cards';
    section.innerHTML = faceHTML(opts.firstRun);
    header.before(section);

    const radios = [...section.querySelectorAll<HTMLInputElement>('input[name="setup-card"]')];
    const own = section.querySelector<HTMLButtonElement>('.setup-card-own')!;
    const yoursTile = section.querySelector<HTMLElement>('.setup-card-yours')!;
    const yoursRadio = yoursTile.querySelector<HTMLInputElement>('input')!;
    const yoursSummaryEl = yoursTile.querySelector<HTMLElement>('.setup-card-summary')!;
    const applies = section.querySelector<HTMLButtonElement>('.setup-cards-applies')!;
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

    /** Leaving a combination of one's own for a card: "Yours" keeps it, to
     *  come back to. */
    function keepYours(): void {
        const setup = hooks.setup();
        const mine = yoursToSave(setup);
        if (!mine || (yours && presetMatches(yoursPreset(yours), presetState(setup)))) return;
        yours = mine;
        void saveYours(mine);
    }

    /** A preset's id or YOURS_TILE, as the preset to apply. */
    function presetFor(id: string): SetupPreset | null {
        if (id === YOURS_TILE) return yours ? yoursPreset(yours) : null;
        return SETUP_PRESETS.find((p) => p.id === id) ?? null;
    }

    /** A tile picked, by a tap or by voice. False for an unknown id or no
     *  "Yours". */
    function pick(id: string): boolean {
        const preset = presetFor(id);
        if (!preset) return false;
        if (id !== YOURS_TILE) keepYours();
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

    function paintSummary(el: HTMLElement | null, lines: string[]): void {
        el?.replaceChildren(
            ...lines.map((text) => {
                const row = document.createElement('span');
                row.textContent = text;
                return row;
            })
        );
    }

    const shown = (): boolean => section.isConnected && !section.classList.contains('hidden');
    const pickedMark = (): HTMLElement | null => pickedMarkIn(section);
    // By the tile, not by what is checked: a tap or an arrow key has already
    // moved the check when the change reaches paint.
    const markOf = (tile: string): HTMLElement | null => radios.find((r) => r.value === tile) ?? null;
    // The tile the last paint picked, and whether the cards showed then.
    let painted: { tile: string; shown: boolean } | null = null;

    function inColumns(): boolean {
        const grid = section.querySelector<HTMLElement>('.setup-cards-grid');
        return !!grid && getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length > 1;
    }

    function paint(): void {
        const setup = hooks.setup();
        const tile = selectedTile(setup);
        const before = painted;
        const from = before?.shown && before.tile !== tile && shown() ? spotOf(markOf(before.tile), 'mark') : null;
        const noYours = tile !== YOURS_TILE && !yours;
        yoursTile.classList.toggle('hidden', noYours);
        yoursRadio.disabled = noYours;
        for (const radio of radios) radio.checked = radio.value === tile;
        painted = { tile, shown: shown() };
        // Side by side (desktop) a hop would cross the grid at every angle:
        // there the orb fades out of one card and into the next.
        if (from) flyOrb(from, pickedMark(), 'mark', { ms: HOP_MS, fade: inColumns() });
        paintSummary(yoursSummaryEl, tile === YOURS_TILE ? yoursSummary(setup) : []);
        const line = appliesLine(setup);
        applies.textContent = line ?? '';
        applies.classList.toggle('hidden', line === null);
        paintLength();
        voiceChipLabel.textContent = voiceChipText(hooks.voice());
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
        face = next;
        section.classList.toggle('hidden', next !== 'cards');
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
    mounted = true;
    if (shown() && opts.arriving) flyOrb(opts.arriving, pickedMark(), 'mark');

    return {
        face: () => face,
        paint,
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
            // Already showing the setup as it stands, which may hold what
            // "Yours" leaves out (open awareness).
            if (id === YOURS_TILE && selectedTile(hooks.setup()) === YOURS_TILE) return true;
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
