/**
 * On phones the setup form's "Easy Setup" and "?" chips sit in the top chrome
 * between the wordmark and the orb (app-base.css, .setup-cards-back). Their
 * widths follow the language and the system's text size, so the stylesheet
 * can't space them: this measures the row and sets where each goes, with the
 * same gap before, between and after them.
 */

const MIN_GAP = 4;

/** Where the two chips go in the stretch from `left` to `right`, or null when
 *  they can't both fit with MIN_GAP around them. */
export function placeTopChips(
    left: number,
    right: number,
    backWidth: number,
    helpWidth: number
): { back: number; help: number } | null {
    const gap = (right - left - backWidth - helpWidth) / 3;
    if (gap < MIN_GAP) return null;
    return { back: left + gap, help: left + gap + backWidth + gap };
}

export function syncTopChips(): void {
    const style = document.documentElement.style;
    const brand = document.querySelector<HTMLElement>('.nav-brand');
    // The orb's round backing, which is narrower than the slot it sits in.
    const orb = document.querySelector<HTMLElement>('#navCenter .nav-session-info') ?? document.getElementById('navCenter');
    const back = document.querySelector<HTMLElement>('.setup-cards-back:not(.hidden)');
    const help = back?.closest('.tab-bar')?.querySelector<HTMLElement>('.info-btn');
    // No width: the form, and the chips with it, is hidden behind the cards.
    const backWidth = back?.getBoundingClientRect().width ?? 0;
    const placed =
        brand && orb && back && help && backWidth > 0 && getComputedStyle(back).position === 'fixed'
            ? placeTopChips(
                  brand.getBoundingClientRect().right,
                  orb.getBoundingClientRect().left,
                  backWidth,
                  help.getBoundingClientRect().width
              )
            : null;
    if (!placed) {
        for (const name of ['--top-back-left', '--top-back-right', '--top-help-left']) style.removeProperty(name);
        return;
    }
    style.setProperty('--top-back-left', `${placed.back}px`);
    style.setProperty('--top-back-right', 'auto');
    style.setProperty('--top-help-left', `${placed.help}px`);
}
