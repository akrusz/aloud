import { describe, expect, it } from 'vitest';
import type { BeginMode, Quality, SetupFocus, Verbosity } from '../src/facilitation/index.js';
import { parseSetupCard, parseSetupCommand, setupOutcomeLines } from '../src/facilitation/index.js';
import { applySetupAction, applySetupActions, type SetupForm } from '../ui/src/setup-actions.js';

/** A setup form with no screen behind it. Its cards take every tile, and
 *  none while locked; 'own' turns them to the form. `smart`: the app's
 *  check-in timing, which ties Exploration's check-ins to the guidance. */
function form(start: Partial<{ mode: BeginMode; locked: boolean; cards: boolean; smart: boolean }> = {}) {
    const state = {
        tiles: [] as string[],
        mode: start.mode ?? ('exploration' as BeginMode),
        timer: null as number | null,
        clockShown: true,
        clockMode: 'elapsed' as 'elapsed' | 'wall',
        focuses: ['body_sensations', 'emotions'] as SetupFocus[],
        qualities: [] as Quality[],
        guidance: 3,
        verbosity: 'medium' as Verbosity,
        intention: '',
        requests: '',
        checkins: true,
        pace: 3,
        cards: start.cards ?? false,
    };
    const f: SetupForm = {
        mode: () => state.mode,
        selectMode: (mode) => {
            if (start.locked && mode !== state.mode) return false;
            state.mode = mode;
            return true;
        },
        setTimer: (minutes) => (state.timer = Math.max(1, Math.min(180, minutes))),
        clearTimer: () => void (state.timer = null),
        setClockVisible: (show) => void (state.clockShown = show),
        setClockMode: (mode) => {
            state.clockMode = mode;
            state.clockShown = true;
        },
        focuses: () => state.focuses,
        setFocuses: (list) => void (state.focuses = list),
        qualities: () => state.qualities,
        setQualities: (list) => void (state.qualities = list),
        guidance: () => state.guidance,
        setGuidance: (level) => void (state.guidance = level),
        verbosity: () => state.verbosity,
        setVerbosity: (value) => void (state.verbosity = value),
        setIntention: (text) => void (state.intention = text),
        specialRequests: () => state.requests,
        setSpecialRequests: (text) => void (state.requests = text),
        checkinsFollowGuidance: () => start.smart ?? true,
        checkins: () => state.checkins,
        setCheckins: (on) => void (state.checkins = on),
        pace: () => state.pace,
        setPace: (level) => void (state.pace = level),
        cardsFace: (id) => {
            if (start.locked) return false;
            state.tiles.push(id);
            if (id === 'own') state.cards = false;
            return true;
        },
        cardsShowing: () => state.cards,
    };
    return { f, state };
}

describe('applySetupAction', () => {
    it('changes the mode and reports the one now on screen', () => {
        const { f, state } = form();
        expect(applySetupAction(f, { kind: 'mode', mode: 'noting' })).toEqual({ kind: 'mode', mode: 'noting' });
        expect(state.mode).toBe('noting');
    });

    it('says so when a continuation holds the mode', () => {
        const { f, state } = form({ locked: true });
        expect(applySetupAction(f, { kind: 'mode', mode: 'noting' })).toEqual({ kind: 'unavailable' });
        expect(state.mode).toBe('exploration');
    });

    it('reports the timer as clamped', () => {
        const { f } = form();
        expect(applySetupAction(f, { kind: 'length', minutes: 500 })).toEqual({ kind: 'length', minutes: 180 });
        expect(applySetupAction(f, { kind: 'no-timer' })).toEqual({ kind: 'no-timer' });
    });

    it('adds and removes without doubling', () => {
        const { f, state } = form();
        applySetupAction(f, { kind: 'quality', quality: 'playful', on: true });
        applySetupAction(f, { kind: 'quality', quality: 'playful', on: true });
        expect(state.qualities).toEqual(['playful']);
        applySetupAction(f, { kind: 'focus', focus: 'body_sensations', on: false });
        expect(state.focuses).toEqual(['emotions']);
        expect(applySetupAction(f, { kind: 'clear', group: 'focus' })).toEqual({ kind: 'cleared', group: 'focus' });
        expect(state.focuses).toEqual([]);
    });

    it('flips a toggle by what the form holds, and says which way it went', () => {
        const { f, state } = form();
        expect(applySetupAction(f, { kind: 'quality', quality: 'playful', on: 'toggle' })).toEqual({
            kind: 'quality',
            quality: 'playful',
            on: true,
        });
        expect(applySetupAction(f, { kind: 'quality', quality: 'playful', on: 'toggle' })).toEqual({
            kind: 'quality',
            quality: 'playful',
            on: false,
        });
        expect(state.qualities).toEqual([]);
        expect(applySetupAction(f, { kind: 'focus', focus: 'emotions', on: 'toggle' })).toEqual({
            kind: 'focus',
            focus: 'emotions',
            on: false,
        });
        expect(state.focuses).toEqual(['body_sensations']);
        expect(applySetupAction(form({ mode: 'noting' }).f, { kind: 'focus', focus: 'emotions', on: 'toggle' })).toEqual({
            kind: 'elsewhere',
            mode: 'exploration',
        });
    });

    it('steps the guidance and stops at the ends', () => {
        const { f, state } = form();
        expect(applySetupAction(f, { kind: 'guidance', to: 'up' })).toEqual({ kind: 'guidance', level: 4 });
        applySetupAction(f, { kind: 'guidance', to: 'up' });
        expect(applySetupAction(f, { kind: 'guidance', to: 'up' })).toEqual({ kind: 'guidance', level: 5 });
        expect(applySetupAction(f, { kind: 'guidance', to: 1 })).toEqual({ kind: 'guidance', level: 1 });
        expect(applySetupAction(f, { kind: 'guidance', to: 'down' })).toEqual({ kind: 'guidance', level: 1 });
        expect(state.guidance).toBe(1);
    });

    it('moves the guidance for more or fewer check-ins under Exploration, on smart timing only', () => {
        const { f, state } = form();
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'guidance', level: 4 });
        applySetupAction(f, { kind: 'checkin-pace', to: 'up' });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'guidance', level: 5 });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'down' })).toEqual({ kind: 'guidance', level: 4 });
        expect(state).toMatchObject({ guidance: 4, pace: 3, checkins: true });

        const fixed = form({ smart: false });
        expect(applySetupAction(fixed.f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'unavailable' });
        expect(fixed.state.guidance).toBe(3);
    });

    it("moves felt sense's own pace, and turns check-ins on for more but never for fewer", () => {
        const { f, state } = form({ mode: 'felt_sense' });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'down' })).toEqual({ kind: 'checkin-pace', level: 2 });
        applySetupAction(f, { kind: 'checkin-pace', to: 'down' });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'down' })).toEqual({ kind: 'checkin-pace', level: 1 });
        expect(state).toMatchObject({ pace: 1, guidance: 3 });

        state.checkins = false;
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'down' })).toEqual({ kind: 'checkins', on: false });
        expect(state).toMatchObject({ pace: 1, checkins: false });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'checkins', on: true });
        expect(state).toMatchObject({ pace: 1, checkins: true });

        expect(applySetupAction(form({ mode: 'noting' }).f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'elsewhere', mode: null });
    });

    it('steps how much is said', () => {
        const { f } = form();
        expect(applySetupAction(f, { kind: 'verbosity', to: 'down' })).toEqual({ kind: 'verbosity', value: 'low' });
        expect(applySetupAction(f, { kind: 'verbosity', to: 'down' })).toEqual({ kind: 'verbosity', value: 'low' });
        expect(applySetupAction(f, { kind: 'verbosity', to: 'high' })).toEqual({ kind: 'verbosity', value: 'high' });
    });

    it('leaves a setting alone under a mode that has no such thing, and says whose it is', () => {
        const { f, state } = form({ mode: 'felt_sense' });
        expect(applySetupAction(f, { kind: 'quality', quality: 'playful', on: true })).toEqual({
            kind: 'elsewhere',
            mode: 'exploration',
        });
        expect(state.qualities).toEqual([]);
        expect(applySetupAction(f, { kind: 'checkins', on: false })).toEqual({ kind: 'checkins', on: false });

        const noting = form({ mode: 'noting' });
        expect(applySetupAction(noting.f, { kind: 'intention', text: 'rest' })).toEqual({ kind: 'elsewhere', mode: null });
        expect(applySetupAction(noting.f, { kind: 'checkins', on: true })).toEqual({ kind: 'elsewhere', mode: 'felt_sense' });
        expect(applySetupAction(noting.f, { kind: 'length', minutes: 10 })).toEqual({ kind: 'length', minutes: 10 });
    });

    it('sets and clears the intention of the mode on screen', () => {
        const { f, state } = form();
        expect(applySetupAction(f, { kind: 'intention', text: 'to rest' })).toEqual({ kind: 'intention', set: true });
        expect(state.intention).toBe('to rest');
        expect(applySetupAction(f, { kind: 'intention', text: '' })).toEqual({ kind: 'intention', set: false });
    });

    it('hides the clock and leaves a timer running, or turns the whole thing off', () => {
        const { f, state } = form();
        applySetupAction(f, { kind: 'length', minutes: 20 });
        expect(applySetupAction(f, { kind: 'clock', show: false })).toEqual({ kind: 'clock', show: false });
        expect(state).toMatchObject({ clockShown: false, timer: 20 });
        expect(applySetupAction(f, { kind: 'clock', show: true })).toEqual({ kind: 'clock', show: true });
        expect(applySetupAction(f, { kind: 'clock', show: false, timerOff: true })).toEqual({ kind: 'clock', show: false, off: true });
        expect(state).toMatchObject({ clockShown: false, timer: null });
        expect(applySetupAction(f, { kind: 'clock-mode', mode: 'wall' })).toEqual({ kind: 'clock-mode', mode: 'wall' });
        expect(state).toMatchObject({ clockShown: true, clockMode: 'wall' });
    });

    it('asks for an intention without changing one, and only where there is a field for it', () => {
        const { f, state } = form();
        applySetupAction(f, { kind: 'intention', text: 'to rest' });
        expect(applySetupAction(f, { kind: 'intention-ask' })).toEqual({ kind: 'intention-ask' });
        expect(state.intention).toBe('to rest');
        expect(applySetupAction(form({ mode: 'noting' }).f, { kind: 'intention-ask' })).toEqual({ kind: 'elsewhere', mode: null });
    });

    it('adds a special request on a line of its own, keeps what was there, and clears', () => {
        const { f, state } = form();
        state.requests = 'No bells.\n';
        expect(applySetupAction(f, { kind: 'special-request', text: 'keep it slow' })).toEqual({
            kind: 'special-request',
            added: true,
        });
        expect(state.requests).toBe('No bells.\nkeep it slow');
        applySetupAction(f, { kind: 'special-request', text: 'Keep it slow' });
        expect(state.requests).toBe('No bells.\nkeep it slow');
        expect(applySetupAction(f, { kind: 'special-request-ask' })).toEqual({ kind: 'special-request-ask' });
        expect(applySetupAction(f, { kind: 'special-request', text: '' })).toEqual({ kind: 'special-request', added: false });
        expect(state.requests).toBe('');
        applySetupAction(f, { kind: 'special-request', text: 'keep it slow' });
        expect(state.requests).toBe('keep it slow');
    });

    it('takes special requests under Exploration only, where the field is', () => {
        for (const mode of ['noting', 'felt_sense'] as const) {
            const { f, state } = form({ mode });
            expect(applySetupAction(f, { kind: 'special-request', text: 'slow' })).toEqual({ kind: 'elsewhere', mode: 'exploration' });
            expect(applySetupAction(f, { kind: 'special-request-ask' })).toEqual({ kind: 'elsewhere', mode: 'exploration' });
            expect(state.requests).toBe('');
        }
    });

    it('picks a tile on the cards as a tap would, and says when it cannot', () => {
        const { f, state } = form({ mode: 'noting' });
        // Under any mode: a card brings its own.
        expect(applySetupAction(f, { kind: 'card', card: 'parts-work' })).toEqual({ kind: 'card', card: 'parts-work' });
        expect(applySetupAction(f, { kind: 'card', card: 'own' })).toEqual({ kind: 'card', card: 'own' });
        expect(applySetupAction(f, { kind: 'cards' })).toEqual({ kind: 'cards' });
        expect(state.tiles).toEqual(['parts-work', 'own', 'cards']);
        // A continuation holding the mode.
        const held = form({ locked: true });
        expect(applySetupAction(held.f, { kind: 'card', card: 'unwind' })).toEqual({ kind: 'unavailable' });
        expect(applySetupAction(held.f, { kind: 'cards' })).toEqual({ kind: 'unavailable' });
        expect(held.state.tiles).toEqual([]);
    });

    it('hands the mic requests back untouched', () => {
        const { f } = form();
        expect(applySetupAction(f, { kind: 'stop-listening' })).toEqual({ kind: 'stop-listening' });
        expect(applySetupAction(f, { kind: 'help' })).toEqual({ kind: 'help' });
    });

    it('answers help with the cards\' own line while they show', () => {
        expect(applySetupAction(form({ cards: true }).f, { kind: 'help' })).toEqual({ kind: 'help', cards: true });
    });
});

describe('a request, start to finish', () => {
    const said = (text: string, f: SetupForm): string[] =>
        setupOutcomeLines(applySetupActions(f, parseSetupCommand(text) ?? []), 'en').map((line) => line.text);

    it('replaces the vibes and says only what is on now', () => {
        const { f, state } = form();
        state.qualities = ['playful', 'loving'];
        expect(said('change the vibe to spacious', f)).toEqual(['Spacious is on.']);
        expect(state.qualities).toEqual(['spacious']);
    });

    it('a mode switched to in the same breath decides where the rest lands', () => {
        const { f, state } = form({ mode: 'noting' });
        expect(said('exploration and playful', f)).toEqual(['Okay, exploration mode.', 'Playful is on.']);
        expect(state.qualities).toEqual(['playful']);
    });

    it('switches the mode first, wherever it was said, so the rest lands in it', () => {
        const { f, state } = form({ mode: 'noting' });
        expect(said('playful exploration', f)).toEqual(['Okay, exploration mode.', 'Playful is on.']);
        expect(state.qualities).toEqual(['playful']);
    });

    it('flips a vibe or a focus said by its name alone, and says which way', () => {
        const { f, state } = form();
        expect(said('Playful.', f)).toEqual(['Playful is on.']);
        expect(said('Playful.', f)).toEqual(['Playful is off.']);
        expect(said('Body.', f)).toEqual(['Body focus is off.']);
        expect(said('add playful', f)).toEqual(['Playful is on.']);
        expect(said('add playful', f)).toEqual(['Playful is on.']);
        expect(said('remove emotions', f)).toEqual(['Emotions focus is off.']);
        expect(said('remove emotions', f)).toEqual(['Emotions focus is off.']);
        expect(state).toMatchObject({ qualities: ['playful'], focuses: [] });
    });

    it('asks for a special request, and says when one is added or cleared', () => {
        const { f, state } = form();
        expect(said('special requests', f)).toEqual(["What's your request?"]);
        expect(said('special request: keep it slow', f)).toEqual(['Added your request.']);
        expect(said('clear my special requests', f)).toEqual(['Special requests are cleared.']);
        expect(state.requests).toBe('');
    });

    it('names the card picked on the cards, and a length said with it', () => {
        const { f } = form();
        const onCards = (text: string): string[] =>
            setupOutcomeLines(applySetupActions(f, parseSetupCard(text, 'cards') ?? []), 'en').map((line) => line.text);
        expect(onCards('Kindness for twenty minutes.')).toEqual(['Okay, kindness and love.', 'Timer set for twenty minutes.']);
        expect(onCards("Let's unwind.")).toEqual(['Okay, unwind.']);
    });

    it('on the cards, opens the form for what only the form holds, and sets it there', () => {
        const { f, state } = form({ cards: true });
        expect(applySetupAction(f, { kind: 'quality', quality: 'playful', on: true })).toEqual({
            kind: 'quality',
            quality: 'playful',
            on: true,
        });
        expect(state).toMatchObject({ tiles: ['own'], cards: false, qualities: ['playful'] });
    });

    it('on the cards, opens the form for response length and check-ins too', () => {
        const shorter = form({ cards: true });
        expect(applySetupAction(shorter.f, { kind: 'verbosity', to: 'low' })).toEqual({ kind: 'verbosity', value: 'low' });
        expect(shorter.state).toMatchObject({ tiles: ['own'], cards: false, verbosity: 'low' });

        const quiet = form({ cards: true, mode: 'felt_sense' });
        expect(applySetupAction(quiet.f, { kind: 'checkins', on: false })).toEqual({ kind: 'checkins', on: false });
        expect(quiet.state).toMatchObject({ tiles: ['own'], cards: false, checkins: false });
    });

    it('on the cards, sets what both faces share without leaving them', () => {
        const { f, state } = form({ cards: true });
        applySetupAction(f, { kind: 'length', minutes: 20 });
        applySetupAction(f, { kind: 'clock', show: false });
        expect(state).toMatchObject({ tiles: [], cards: true, timer: 20, clockShown: false });
    });

    it('answers more or fewer check-ins with the lines there are', () => {
        expect(said('more check-ins', form().f)).toEqual(['Guidance set to somewhat directing.']);
        expect(said('guidance and check-ins two', form().f)).toEqual(['Guidance set to somewhat following.']);
        expect(said('more check-ins', form({ smart: false }).f)).toEqual(["That can't change right now."]);
        expect(said('check in on me more often', form({ mode: 'felt_sense' }).f)).toEqual(['Okay, all set.']);
        const off = form({ mode: 'felt_sense' });
        off.state.checkins = false;
        expect(said('fewer check-ins', off.f)).toEqual(['Check-ins are off.']);
        expect(said('more check-ins', off.f)).toEqual(['Check-ins are on.']);
        expect(said('more check-ins', form({ mode: 'noting' }).f)).toEqual(["This mode doesn't use that."]);
    });

    it('moves Exploration one stop when guidance and check-ins are both asked for', () => {
        const both = form();
        expect(said('more guidance and more check-ins', both.f)).toEqual(['Guidance set to somewhat directing.']);
        expect(both.state.guidance).toBe(4);
        expect(said('more guidance and more check-ins', form({ smart: false }).f)).toEqual([
            'Guidance set to somewhat directing.',
            "That can't change right now.",
        ]);
        const felt = form({ mode: 'felt_sense' });
        said('more guidance and more check-ins', felt.f);
        expect(felt.state).toMatchObject({ guidance: 3, pace: 4 });
    });

    it('on the cards, opens the form for more or fewer check-ins', () => {
        const { f, state } = form({ cards: true });
        expect(applySetupAction(f, { kind: 'checkin-pace', to: 'up' })).toEqual({ kind: 'guidance', level: 4 });
        expect(state).toMatchObject({ tiles: ['own'], cards: false });
    });

    it('says an odd length exactly, for a voice that can', () => {
        const { f } = form();
        expect(said('twenty five minutes', f)).toEqual(['Timer set for 25 minutes.']);
        expect(said('twenty minutes', f)).toEqual(['Timer set for twenty minutes.']);
    });
});
