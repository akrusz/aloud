/**
 * Settings' visuals selector. The page's words step aside and the screen shows
 * what a session would, with the session's own control, and its orb to gaze
 * at. Done brings the page back with nothing left flying.
 */

import { emberLevelHTML, mountEmberContainer, unmountEmberContainer, wireEmberControls } from './embers.js';
import type { ParticleSettings } from './embers.js';
import { t } from './i18n.js';
import { initKasinaMode } from './kasina.js';
import { trackOverlay } from './overlay-stack.js';
import { initThemeToggle, updateThemeIcon } from './theme.js';

let close: (() => void) | null = null;

/** The top bar's and this row's, which gazing (always dark) turns over too. */
function syncThemeIcons(): void {
    document.querySelectorAll<HTMLElement>('[data-theme-toggle]').forEach(updateThemeIcon);
}

/** Nothing when it isn't open. The router calls it as any view is left. */
export function closeVisualsStage(): void {
    close?.();
}

export function openVisualsStage(settings: ParticleSettings, save: (patch: Partial<ParticleSettings>) => void): void {
    closeVisualsStage();
    const from = document.activeElement as HTMLElement | null;
    const gone = new AbortController();

    const bar = document.createElement('div');
    bar.className = 'visuals-stage input-controls';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', t('Visuals'));
    bar.innerHTML = `<button type="button" class="theme-toggle" data-theme-toggle
            title="${t('Toggle theme')}" aria-label="${t('Toggle theme')}"></button>
        ${emberLevelHTML()}
        <input type="checkbox" class="hidden">
        <button type="button" class="btn btn-primary">${t('Done')}</button>`;
    document.body.append(bar);
    document.body.classList.add('choosing-visuals');
    const page = document.getElementById('app-root');
    page?.toggleAttribute('inert', true);

    // The session's orb, in the place of the bar's idle one.
    const idle = document.getElementById('home-orb');
    const orb = document.createElement('div');
    orb.className = 'orb orb-breathing orb-nav';
    orb.id = 'orb';
    idle?.classList.add('hidden');
    document.querySelector('.nav-session-info')?.prepend(orb);

    mountEmberContainer({ settings, save });
    wireEmberControls(bar);
    const gazing = bar.querySelector<HTMLInputElement>('input')!;
    initKasinaMode({ orb, root: bar, toggle: gazing, signal: gone.signal });

    // Light and dark each keep a pick of their own, so the theme is a control here.
    initThemeToggle(bar.querySelector<HTMLElement>('.theme-toggle')!);
    const themeWatch = new MutationObserver(syncThemeIcons);
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const untrack = trackOverlay(bar, closeVisualsStage);
    close = () => {
        close = null;
        untrack();
        unmountEmberContainer();
        // Its exit puts the theme back.
        if (gazing.checked) {
            gazing.checked = false;
            gazing.dispatchEvent(new Event('change'));
        }
        themeWatch.disconnect();
        syncThemeIcons();
        gone.abort();
        orb.remove();
        idle?.classList.remove('hidden');
        bar.remove();
        document.body.classList.remove('choosing-visuals');
        page?.removeAttribute('inert');
        from?.focus({ preventScroll: true });
    };
    const done = bar.querySelector<HTMLButtonElement>('.btn-primary')!;
    done.addEventListener('click', closeVisualsStage);
    document.addEventListener('keydown', (e) => e.key === 'Escape' && closeVisualsStage(), { signal: gone.signal });
    bar.querySelector<HTMLElement>('#ember-kind')?.focus({ preventScroll: true });
}
