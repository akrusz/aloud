/**
 * The pop-out over the session's level control that picks what flies: "By
 * season" first, then the kinds the theme offers. While gazing, it also picks
 * what is gazed at.
 */

import type { GazeObject } from './gaze-object.js';
import { t } from './i18n.js';
import type { ParticleChoice, ParticleFamily, ParticleKind } from './particle-kinds.js';
import { SEASON_ICON, kindsFor } from './particle-kinds.js';

export interface PickerOptions {
    family: ParticleFamily;
    choice: ParticleChoice;
    /** What "By season" comes to today. */
    seasonal: ParticleKind;
    /** What is gazed at, while gazing; null otherwise. */
    gaze: GazeObject | null;
    pick(choice: ParticleChoice): void;
    pickGaze(o: GazeObject): void;
}

const GAZE_ICONS: Record<GazeObject, string> = {
    orb: '<circle cx="12" cy="12" r="9"/><circle class="f" cx="12" cy="12" r="4.5"/>',
    candle: '<path class="f" d="M12 2.5c1.7 2.1 2.5 3.5 2.5 4.7a2.5 2.5 0 0 1-5 0c0-1.2.8-2.6 2.5-4.7z"/><path d="M9.5 12h5v9h-5zM5 21h14"/>',
};

let open: { pop: HTMLElement; anchor: HTMLElement; close: () => void } | null = null;

export function closeParticlePicker(): void {
    open?.close();
}

/** Open the picker over `anchor` (the caret), or close it if it is open. */
export function toggleParticlePicker(anchor: HTMLElement, o: PickerOptions): void {
    if (open) {
        const was = open.anchor;
        open.close();
        if (was === anchor) return;
    }
    const lit = o.family === 'day' ? 0 : 1;
    const icon = (svg: string, colour = ''): string =>
        `<span class="particle-opt-icon"><svg viewBox="0 0 24 24" aria-hidden="true"${colour ? ` style="--c:${colour}"` : ''}>${svg}</svg></span>`;
    const option = (id: string, label: string, svg: string, pressed: boolean, colour = '', extra = ''): string =>
        `<button type="button" class="particle-opt${extra}" data-id="${id}" aria-pressed="${pressed}">${icon(svg, colour)}<span>${label}</span></button>`;

    const pop = document.createElement('div');
    pop.className = 'particle-picker';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', t('Particles'));
    pop.innerHTML =
        `<button type="button" class="particle-opt particle-opt-wide" data-id="season" aria-pressed="${o.choice === 'season'}">` +
        icon(SEASON_ICON) +
        `<span>${t('By season')}<small>${t('Now: {kind}', { kind: t(o.seasonal.name) })}</small></span></button>` +
        kindsFor(o.family)
            .map((k) => option(k.id, t(k.name), k.icon, o.choice === k.id, k.lit[lit]))
            .join('') +
        (o.gaze
            ? `<div class="particle-picker-head">${t('Gaze at')}</div>` +
              option('gaze:orb', t('Orb'), GAZE_ICONS.orb, o.gaze === 'orb') +
              option('gaze:candle', t('Candle'), GAZE_ICONS.candle, o.gaze === 'candle')
            : '');

    const place = (): void => {
        const r = anchor.closest('.ember-level')?.getBoundingClientRect() ?? anchor.getBoundingClientRect();
        const width = pop.offsetWidth;
        const left = Math.min(window.innerWidth - width - 8, Math.max(8, r.left + r.width / 2 - width / 2));
        pop.style.left = `${left}px`;
        pop.style.bottom = `${window.innerHeight - r.top + 10}px`;
    };

    const close = (): void => {
        pop.remove();
        anchor.setAttribute('aria-expanded', 'false');
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', place);
        open = null;
    };
    const outside = (e: PointerEvent): void => {
        const target = e.target as Node;
        if (!pop.contains(target) && !anchor.contains(target)) close();
    };
    const onKey = (e: KeyboardEvent): void => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
        anchor.focus();
    };

    pop.addEventListener('click', (e) => {
        const btn = (e.target as HTMLElement).closest<HTMLElement>('.particle-opt');
        const id = btn?.dataset['id'];
        if (!id) return;
        close();
        if (id.startsWith('gaze:')) o.pickGaze(id.slice(5) as GazeObject);
        else o.pick(id as ParticleChoice);
    });

    document.body.appendChild(pop);
    place();
    anchor.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', place, { passive: true });
    open = { pop, anchor, close };
    pop.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
}
