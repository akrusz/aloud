/**
 * Easter eggs: the list the About box's egg panel hints at (about.ts), and
 * which ones this person has found, kept in localStorage.
 *
 * Adding one is an entry in EGGS (its id, an English hint with its zh in
 * i18n/zh.ts, and `canFire` if it can't fire everywhere) plus a markEggFound
 * call at the moment it fires. The first time, that plays the hatching sound.
 */

import { isCapacitor, isTauri } from './is-desktop.js';
import { macVoicesOff } from './adapters/browser-tts.js';
import { playHatch } from './sound-player.js';

const FOUND_KEY = 'aloud:eggsFound';

interface Egg {
    id: string;
    /** English, passed through t() where shown. */
    hint: string;
    /** Whether it can fire on this device. Absent: everywhere. */
    canFire?: () => boolean;
}

const EGGS = [
    { id: 'fire', hint: 'More fire/flowers' },
    { id: 'rave', hint: 'Lightswitch rave', canFire: canRave },
    { id: 'orb', hint: 'Agitate the orb' },
    { id: 'zarvox', hint: 'Who is Zarvox?', canFire: hasZarvox },
    // Zarvox, or aloud cloud's XR-7 wherever there is none.
    { id: 'alien', hint: 'Sit with an alien' },
    // These two: sweep-eggs.ts.
    { id: 'circle', hint: 'Noting full house' },
    { id: 'vibes', hint: 'All of the above' },
] as const satisfies readonly Egg[];

export type EggId = (typeof EGGS)[number]['id'];

const KNOWN = new Set<string>(EGGS.map((e) => e.id));

function hasSpeechSynthesis(): boolean {
    return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
}

/** The rave counts toggles of the nav theme button, which the phone layout
 *  hides: the More sheet's "Toggle theme" closes the sheet on every tap. */
function canRave(): boolean {
    return !isCapacitor();
}

/** Zarvox is a macOS system voice. The desktop shell lists the Mac's voices
 *  from `say` (tts.rs, macos_voices) and the picker offers them all; elsewhere
 *  it is there when the browser's speech voices include it. */
function hasZarvox(): boolean {
    if (isTauri() && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '')) return true;
    try {
        return hasSpeechSynthesis() && !macVoicesOff() && speechSynthesis.getVoices().some((v) => v.name === 'Zarvox');
    } catch {
        return false;
    }
}

function readFound(): Set<string> {
    try {
        const parsed: unknown = JSON.parse(localStorage.getItem(FOUND_KEY) ?? '[]');
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((id): id is string => typeof id === 'string' && KNOWN.has(id)));
    } catch {
        return new Set();
    }
}

/** Eggs whose hatching has sounded since the page loaded: without storage an
 *  egg is found anew every time it fires. */
const hatched = new Set<EggId>();

/**
 * An egg fired. The first time, it is remembered and the hatching sound plays,
 * with the chick in it for the last one. `after` holds the sound back until
 * the egg has said its own piece. Settles when the sound is over, and at once
 * for an egg found before.
 */
export function markEggFound(id: EggId, after?: Promise<unknown>): Promise<void> {
    const found = readFound();
    if (found.has(id)) return Promise.resolve();
    found.add(id);
    try {
        localStorage.setItem(FOUND_KEY, JSON.stringify([...found]));
    } catch {
        /* storage unavailable: it just isn't remembered */
    }
    if (hatched.has(id)) return Promise.resolve();
    hatched.add(id);
    return playHatch(allEggsFound(), after).done;
}

export interface EggStatus {
    id: EggId;
    hint: string;
    found: boolean;
}

/** The eggs that can fire on this device, in list order. One already found
 *  here is listed whatever its check says now (a voice list still loading). */
export function eggStatus(): EggStatus[] {
    const found = readFound();
    return EGGS.filter((e) => found.has(e.id) || !('canFire' in e) || e.canFire()).map((e) => ({
        id: e.id,
        hint: e.hint,
        found: found.has(e.id),
    }));
}

export function allEggsFound(): boolean {
    return eggStatus().every((e) => e.found);
}
