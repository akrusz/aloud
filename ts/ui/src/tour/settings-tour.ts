/**
 * Settings' "Quick tour": a short look round the page, one card per section
 * saying what it is for, after an opening card with the hills in small. It
 * sets nothing. Started only by its button by the Settings title
 * (views/settings.ts wireFooter).
 */

import { t, uiLang } from '../i18n.js';
import { footerHtml, getNavHeight, placeCard } from './tour-common.js';
import { trackOverlay } from '../overlay-stack.js';
import { capacitorPlatform } from '../is-desktop.js';
import { miniHillsHTML } from '../setup-hills.js';

interface Stop {
    /** The section's id in views/settings.ts. */
    section: string;
    title: () => string;
    text: () => string;
}

export const STOPS: readonly Stop[] = [
    {
        section: 'settings-tts',
        title: () => t('Voice and language'),
        text: () => t('You can change the app language and the voice. There are a lot of voice options, so give them a listen.'),
    },
    {
        section: 'settings-llm',
        title: () => modelCardTitle(listedProviders()),
        text: () => modelCardText(listedProviders()),
    },
    {
        section: 'settings-sessions',
        title: () => t('Sessions'),
        text: () => t("The facilitator's pacing: how long it waits, how often it checks in, how much it says."),
    },
    { section: 'settings-privacy', title: () => t('Privacy and history'), text: () => privacyCardText(capacitorPlatform()) },
    {
        section: 'settings-advanced',
        title: () => t('Advanced'),
        text: () => t('Rarely needed things, like the one-page setup screen and setup resets.'),
    },
];

/** The AI model card, given the provider menu's values. The menu lists only
 *  what this platform can reach, so the card speaks of the others only where
 *  they are there, and of a computer only with Ollama among them. */
export function modelCardText(listed: readonly string[]): string {
    const others = listed.filter((v) => v !== 'aloud');
    // The desktop app starts on Ollama (app-settings.ts), so only elsewhere
    // is aloud cloud the default.
    const local = others.includes('ollama');
    const text = local
        ? t('The AI behind the facilitator. aloud cloud needs no setup.')
        : t('The AI behind the facilitator. aloud cloud is the default and needs no setup.');
    if (others.length === 0) return text;
    return then(text, local ? t('You can run others on your computer, or use your own API keys with providers.') : t('The others use your own account with a provider.'));
}

/** The card's title names the provider only where there is one to choose. */
export function modelCardTitle(listed: readonly string[]): string {
    return listed.some((v) => v !== 'aloud') ? t('AI model and provider') : t('AI model');
}

function listedProviders(): string[] {
    return [...document.querySelectorAll<HTMLOptionElement>('#s-provider option')].map((o) => o.value);
}

/** The privacy card: the phone apps can back transcripts up, which is off
 *  until asked for (renderPrivacySection). */
export function privacyCardText(platform: 'ios' | 'android' | 'web'): string {
    if (platform === 'web') return then(t('Session transcripts stay on this device.'), t('You can disable them entirely.'));
    return then(
        t('Session transcripts are saved on this device by default.'),
        t('You can turn that off, or also back them up to {cloud}.', { cloud: platform === 'ios' ? 'iCloud' : 'Google' })
    );
}

/** Two sentences, with no space after a Chinese full stop. */
function then(first: string, second: string): string {
    return first + (uiLang() === 'zh' ? '' : ' ') + second;
}

const PADDING = 10;

/** The opening card, then the stops whose sections this platform shows. */
let steps: Array<Stop | null> = [];
let current = 0;
let overlayEl: HTMLDivElement | null = null;
let spotlightEl: HTMLDivElement | null = null;
let cardEl: HTMLDivElement | null = null;
let lastWidth = 0;
let resizeTimer: ReturnType<typeof setTimeout> | null = null;

function sectionOf(stop: Stop): HTMLElement | null {
    const el = document.getElementById(stop.section);
    return el && el.getClientRects().length > 0 ? el : null;
}

function show(index: number): void {
    const stop = steps[index];
    if (stop === undefined) return;
    current = index;
    if (stop === null) {
        if (spotlightEl) spotlightEl.style.display = 'none';
        showCard(
            miniHillsHTML() + '<h3 id="settings-tour-title">' + t('A quick look around') + '</h3><p id="settings-tour-text">' + t("Let's take a quick look through Settings. Changes save as you make them, but you can undo.") + '</p>',
            'tour-welcome tour-has-art'
        );
        return;
    }
    const section = sectionOf(stop);
    if (!section) return;
    const top = Math.max(0, window.scrollY + section.getBoundingClientRect().top - getNavHeight());
    const settle = Math.abs(top - window.scrollY) < 2 ? 0 : 300;
    window.scrollTo({ top, behavior: 'smooth' });
    setTimeout(function () {
        // Closed, or moved on, while the page scrolled.
        if (!overlayEl || current !== index) return;
        positionSpotlight(section);
        showCard('<h3 id="settings-tour-title">' + stop.title() + '</h3><p id="settings-tour-text">' + stop.text() + '</p>', 'tour-tooltip');
        if (cardEl) placeCard(cardEl, section.getBoundingClientRect());
    }, settle);
}

function showCard(body: string, className: string): void {
    cardEl?.remove();
    const last = current === steps.length - 1;
    cardEl = document.createElement('div');
    cardEl.className = className;
    cardEl.setAttribute('role', 'dialog');
    cardEl.setAttribute('aria-labelledby', 'settings-tour-title');
    cardEl.setAttribute('aria-describedby', 'settings-tour-text');
    cardEl.innerHTML = body + footerHtml({ back: current > 0, next: !last, done: last, skip: !last }, steps.length, current, 'skip');
    document.body.appendChild(cardEl);
    overlayEl?.classList.toggle('tour-overlay-flat', className.startsWith('tour-welcome'));
    cardEl.querySelectorAll<HTMLElement>('[data-action]').forEach(function (btn) {
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            const action = btn.dataset['action'];
            if (action === 'next') show(current + 1);
            else if (action === 'back') show(current - 1);
            else closeSettingsTour();
        });
    });
    // Announced as a dialog, with no ring round the whole card (app-base.css).
    cardEl.tabIndex = -1;
    cardEl.focus({ preventScroll: true });
}

function positionSpotlight(el: HTMLElement): void {
    if (!spotlightEl) return;
    const rect = el.getBoundingClientRect();
    spotlightEl.style.top = rect.top + window.scrollY - PADDING + 'px';
    spotlightEl.style.left = rect.left + window.scrollX - PADDING + 'px';
    // A settings section draws its divider as its own border-bottom, under its
    // padding. Stop the box short of it, keeping a sliver of that padding as a
    // gap so the rule reads as outside the highlight.
    const cs = getComputedStyle(el);
    const rule = parseFloat(cs.borderBottomWidth) || 0;
    const below = rule ? parseFloat(cs.paddingBottom) || 0 : 0;
    const padBottom = rule ? Math.min(PADDING, Math.max(0, below - 4)) : PADDING;
    spotlightEl.style.width = rect.width + PADDING * 2 + 'px';
    spotlightEl.style.height = rect.height - rule - below + PADDING + padBottom + 'px';
    spotlightEl.style.display = '';
}

function onScroll(): void {
    const stop = steps[current];
    const section = stop ? sectionOf(stop) : null;
    if (section && spotlightEl?.style.display !== 'none') positionSpotlight(section);
}

function onResize(): void {
    // Width only: a phone's soft keyboard and a mobile browser's URL bar
    // resize the height mid-scroll.
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => overlayEl && show(current), 150);
}

function onKeyDown(e: KeyboardEvent): void {
    if (e.key === 'Escape') closeSettingsTour();
}

/** Walk the page from the opening card. */
export function startSettingsTour(): void {
    closeSettingsTour();
    steps = [null, ...STOPS.filter((stop) => sectionOf(stop) !== null)];
    lastWidth = window.innerWidth;
    overlayEl = document.createElement('div');
    overlayEl.className = 'tour-overlay';
    // The way out on a phone, which has no Escape. A drag fires no click.
    overlayEl.addEventListener('click', closeSettingsTour);
    spotlightEl = document.createElement('div');
    spotlightEl.className = 'tour-spotlight';
    document.body.append(overlayEl, spotlightEl);
    trackOverlay(overlayEl, closeSettingsTour);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('keydown', onKeyDown);
    show(0);
}

/** Skip, Got it, Escape, a tap outside, back, or leaving the page. */
export function closeSettingsTour(): void {
    if (!overlayEl) return;
    const hadFocus = cardEl?.contains(document.activeElement) ?? false;
    overlayEl.remove();
    spotlightEl?.remove();
    cardEl?.remove();
    overlayEl = spotlightEl = cardEl = null;
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('scroll', onScroll);
    document.removeEventListener('keydown', onKeyDown);
    if (hadFocus) document.getElementById('btn-show-tour')?.focus({ preventScroll: true });
}
