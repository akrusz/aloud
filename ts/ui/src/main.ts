import './style.css';
import { bootApp } from './app.js';
import { initOrbLook } from './orb-look.js';
import { applyTheme, initThemeToggle, resolveTheme, watchSystemTheme } from './theme.js';
import { recolorEmbers } from './embers.js';
import { initAbout } from './about.js';
import { isTauri, capacitorPlatform, isIosWeb } from './is-desktop.js';
import { initTauriWindowDrag } from './tauri-chrome.js';
import { initExternalLinks } from './external-links.js';
import { initAppMode } from './app-mode.js';
import { adoptSimulationParams, renderSimBanner } from './dev-sim.js';
import { adoptAgeParam } from './age-tier.js';
import { adoptCheckinDebugParam } from './dev-mode.js';
import { initAndroidBack } from './android-back.js';
import { initSystemBarsTheme } from './system-bars.js';
import { initSliderTouchGuard } from './slider-touch.js';
import { initKeyboardInset } from './keyboard-inset.js';
import { installErrorLog } from './error-log.js';
import { initNativeBugReportMenu } from './bug-report.js';
import { initMediaKeys } from './media-keys.js';
import { syncTopChips } from './top-chips.js';

// First, so the bug-report "Recent errors" block sees boot-time failures too.
installErrorLog();

// macOS desktop: Help > "Report a Bug…" opens the same composer from any page.
initNativeBugReportMenu();

// Desktop: a headset leaving or the Play/Pause key must not cut a line short.
initMediaKeys();

// Capture a dev `?mode=` override (app-mode.ts) NOW, before bootApp's router
// strips the query string off the initial URL.
initAppMode();
// Same reason, same moment: ?sim= / ?nomic= / ?age= must be read before the
// router rewrites the URL. All no-ops outside a dev build.
adoptSimulationParams();
renderSimBanner();
adoptAgeParam();
// And ?debug=checkin, which works in any build.
adoptCheckinDebugParam();

// Stamp the native platform on <html> for CSS that differs per OS - e.g.
// Android reserves the full bottom safe-area inset (system nav bar) where
// iOS trims the home-indicator inset (app-base.css --safe-bottom-clear).
const nativePlatform = capacitorPlatform();
if (nativePlatform !== 'web') {
    document.documentElement.dataset.platform = nativePlatform;
}

// iOS zooms the page in when a text field under 16px takes focus and stays
// zoomed, content cut off at both edges (the phone root is 15px, app-base.css).
// maximum-scale=1 stops that. Safari ignores the limit for pinch, so people can
// still zoom the web app; the app's WKWebView honors it and doesn't zoom at all.
if (isIosWeb()) {
    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (viewport) viewport.content += ', maximum-scale=1';
}

// Android hardware/gesture back closes the overlay on top, else walks in-app
// history instead of exiting.
initAndroidBack();

// A page scroll that starts on a slider must not change the slider.
initSliderTouchGuard();

// The Begin and Save bars stay reachable while the on-screen keyboard is up.
initKeyboardInset();

// Dev only: the dev server shares port 4649 with the retired app, whose service
// worker may still be registered from a past session - it would shadow Vite
// with stale cached assets (the classic "unstyled page until a hard reload").
// Unregister it, drop its caches, reload once (loop-guarded).
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations().then(async (regs) => {
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister()));
        if ('caches' in window) {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if (!sessionStorage.getItem('dev:sw-cleared')) {
            sessionStorage.setItem('dev:sw-cleared', '1');
            location.reload();
        }
    });
}

// Tag the document for the Tauri shell so CSS can apply app-like chrome (block
// text selection, etc.), before first paint to avoid a flash of web chrome.
if (isTauri()) {
    document.documentElement.setAttribute('data-shell', 'tauri');
    // The overlaid title bar (traffic lights over the webview's top-left) is
    // macOS-only - lib.rs gates title_bar_style(Overlay) on Darwin. Only macOS
    // should pad the nav clear of the buttons; Windows/Linux have a native
    // title bar and must not get that left gap.
    if (/Mac|iPhone|iPad/.test(navigator.platform || '')) {
        document.documentElement.setAttribute('data-titlebar', 'overlay');
    }
}

// Apply theme before the app renders so the FOUC is invisible.
initOrbLook();
applyTheme(resolveTheme());
// The page has its real colours from here, so fades may run (app-base.css,
// [data-booting]). The layout read settles those colours first.
void document.body.offsetHeight;
document.documentElement.removeAttribute('data-booting');
initSystemBarsTheme();
// Embers are session-only (the session view mounts the container).
// recolorEmbers is a no-op with no active session, so the theme toggle
// handler below is safe to call it.

/**
 * Measure the floating top chrome's true midline from the brand chip's box and
 * publish it as --top-chrome-mid, overriding the CSS estimate. Fixed top-center chips (setup "?", session phase)
 * center on this so brand, chip, and orb share one midline.
 */
function syncTopChromeMid(): void {
    const brand = document.querySelector<HTMLElement>('.nav-brand');
    if (!brand) return;
    const rect = brand.getBoundingClientRect();
    if (rect.height === 0) return;
    document.documentElement.style.setProperty(
        '--top-chrome-mid',
        `${rect.top + rect.height / 2}px`
    );
}

function setupGlobalChrome(): void {
    const btn = document.querySelector<HTMLElement>('[data-theme-toggle]');
    if (btn) initThemeToggle(btn);
    initAbout();
    initTauriWindowDrag();
    initExternalLinks();
    // Follow OS-level theme flips (e.g. macOS Auto at sunset) without a
    // refresh. The watcher respects Settings/sticky and recent manual toggles.
    watchSystemTheme(() => recolorEmbers());
    syncTopChromeMid();
    // Re-measure on viewport changes (rotation, browser chrome show/hide).
    window.addEventListener('resize', syncTopChromeMid);
    // And whenever the row itself changes: the orb mounting after boot makes it
    // taller and re-centers the brand, with no resize or font event to say so.
    const nav = document.querySelector('.nav');
    if (nav && typeof ResizeObserver !== 'undefined') new ResizeObserver(syncTopChromeMid).observe(nav);
    document.fonts?.ready.then(syncTopChips).catch(() => {});
    window.addEventListener('resize', syncTopChips);
    if (nav && typeof ResizeObserver !== 'undefined') new ResizeObserver(syncTopChips).observe(nav);
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupGlobalChrome, { once: true });
} else {
    setupGlobalChrome();
}

// The ember palette differs between light/dark, so the ones in flight are
// recolored on a theme flip.
document.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('[data-theme-toggle]')) {
        // initThemeToggle has already changed the theme.
        recolorEmbers();
    }
});

bootApp().catch((err) => {
    console.error('App init failed:', err);
    const status = document.getElementById('status');
    if (status) status.textContent = `Init error: ${(err as Error).message}`;
});
