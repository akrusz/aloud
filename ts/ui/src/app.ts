/**
 * Top-level app - routes between Setup, Session, History, Settings, Account.
 * A running session owns the only persistent state; it's torn down before any
 * view switch. Routing uses the History API so browser back/forward (and
 * Android's hardware back under Tauri 2 / Capacitor) walk the in-app history;
 * initial load deep-links from the URL path.
 */

import { mountSetupView, type SetupViewHandle } from './views/setup.js';
import { openAbout, runUpdateNudge } from './about.js';
import { openBugReport } from './bug-report.js';
import { closeIfActive as closeGuideIfActive } from './tour/index-guide.js';
import { closeSettingsTour } from './tour/settings-tour.js';
import { mountSessionView, type SessionViewHandle } from './views/session.js';
import {
    mountNotingSessionView,
    type NotingSessionViewHandle,
} from './views/noting-session.js';
import { mountHistoryView } from './views/history.js';
import { mountSettingsView } from './views/settings.js';
import { mountAccountView } from './views/account.js';
import type { MeditationType, SessionSetup } from './settings.js';
import { hasSpokenUserTurn, type SessionState } from '../../src/facilitation/session.js';
import { modeRunsOn } from '../../src/facilitation/modes.js';
import { applyChromeSettings, keepEarlierProvider, loadAppSettings } from './app-settings.js';
import { detectCapabilities } from './capabilities.js';
import { isCloudBuild } from './cloud-base.js';
import { routePath, appPath } from './route-base.js';
import { ensureCloudAccess, sessionNeedsCloud } from './cloud-gate.js';
import { settleSignedInDevice } from './cloud-consent.js';
import { resolveParticipantVoices, sessionVoice } from './voice-picker.js';
import { sessionModel } from './model-picker.js';
import { describeMicRequirement, micDeniedRoute, micForBegin } from './mic-check.js';
import { openAppSettings } from './open-app-settings.js';
import { discloseMicUse } from './mic-disclosure.js';
import { primeAudioPlayback } from './audio-unlock.js';
import { diag } from './diag.js';
import { preloadOpening, resolveSignatureSound } from './signature-sound.js';
import { navOrbPainted } from './orb-pulse.js';
import { alertDialog, confirmDialog } from './dialog.js';
import { consumePurchaseReturn } from './cloud-billing.js';
import { startStoreBilling } from './store-billing.js';
import { checkAndShowGifts } from './gift-modal.js';
import { showErrorToast, showSuccessToast } from './toast.js';
import { isCapacitor } from './is-desktop.js';
import { isWebMode } from './app-mode.js';
import { getActiveSessionId, clearActiveSession } from './active-session.js';
import { sessionStore } from './state.js';
import { setUiLang, localizeChrome, LANGUAGE_CHANGED_EVENT, t } from './i18n.js';
import { bootAgeTier, isBlockingTier } from './age-tier.js';
import { mountAgeBlockView } from './views/age-block.js';
import { blockIfOutdatedAtBoot, updateBlockAtBegin } from './update-gate.js';
import { mobileWebNotice } from './views/mobile-web-notice.js';
import { trackOverlay } from './overlay-stack.js';
import { probeNativeStt } from './adapters/stt-picker.js';
import { withTimeout } from './net-timeout.js';
import { wireNavBalance } from './nav-balance.js';
import { fetchMe } from './cloud-auth.js';
import { unmountEmberContainer } from './embers.js';

type View = 'setup' | 'session' | 'history' | 'settings' | 'account';

// Paths carry the deploy base ('/' in dev, '/app/' for the hosted subpath
// build) so pushState + refresh resolve under either - see route-base.ts.
const ROUTE_FOR_VIEW: Record<Exclude<View, 'session'>, string> = {
    setup: routePath('/'),
    history: routePath('/history'),
    settings: routePath('/settings'),
    account: routePath('/account'),
};

function viewFromPath(path: string): Exclude<View, 'session'> {
    const p = appPath(path);
    if (p.startsWith('/history')) return 'history';
    if (p.startsWith('/settings')) return 'settings';
    if (p.startsWith('/account')) return 'account';
    return 'setup';
}

let currentSession: SessionViewHandle | null = null;
let currentNoting: NotingSessionViewHandle | null = null;
// The setup screen last mounted, for a tap on Session or the wordmark while it
// is already up (routeTo).
let setupView: SetupViewHandle | null = null;
// Bumped by every go*. A session start awaits the update check, the mic and
// sign-in with the setup screen still up; it gives up after any await once
// another route has begun, and it is the only start while it lasts
// (claimStart).
let routeGen = 0;
let startGen: number | null = null;
// Set while a session view mounts, holding a leave asked for meanwhile
// (routeTo, mountLive).
let mounting: { leave: Exclude<View, 'session'> | null } | null = null;
// null until the first routeTo completes, so the initial-load deep-link isn't
// treated as "already on setup" and skipped.
let currentView: View | null = null;
// True until the #boot-mark has been retired. While set, setActiveNav leaves the
// nav orb slot empty, and settleBootMark fills it.
let bootMarkPending = true;
const NAV_ORB_HTML = '<div class="orb orb-idle orb-nav" id="home-orb"></div>';

function $<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`Missing element: ${id}`);
    return el as T;
}

export async function bootApp(): Promise<void> {
    // Before the first view mounts, so there's no default-style flash.
    await keepEarlierProvider();
    const settings = await loadAppSettings();
    applyChromeSettings(settings);
    // The one language setting drives the UI too (meditation-pal-wbhy).
    // Before the first view mounts and before localizeChrome, so there is no
    // English flash beyond the static HTML itself.
    setUiLang(settings.language);
    localizeChrome();

    // Phones: the app store's age signal, before anything mounts, listens or
    // opens a mic (age-tier.ts). A blocking tier is the whole page.
    const root = $('app-root');
    // A phone or tablet's browser: boot waits behind the notice
    // (views/mobile-web-notice.ts).
    await mobileWebNotice(root, retireBootMark);
    const ageTier = await bootAgeTier((tier) => mountAgeBlockView(root, tier));
    if (isBlockingTier(ageTier)) {
        mountAgeBlockView(root, ageTier);
        retireBootMark();
        return;
    }
    // A build older than aloud cloud serves: the update screen is the whole
    // page (update-gate.ts). Begin checks again.
    if (await blockIfOutdatedAtBoot(root)) {
        retireBootMark();
        return;
    }

    wireLanguageChange();
    await settleSignedInDevice();

    // Android: whether the phone has a speech recognizer at all, before any
    // view resolves a speech recognition pick (stt-picker.ts probeNativeStt).
    // A native call that answers at once; one that doesn't leaves Built-in
    // transcription offered, as before.
    await withTimeout(probeNativeStt(), 1000, 'native STT probe timed out').catch(() => undefined);

    // Read (and clear) any `?purchase=` Stripe appended on return from checkout,
    // before the router normalizes the URL. The toast waits until a view is
    // mounted (end of boot) so it has a surface to show on. (meditation-pal-8sj)
    const purchase = consumePurchaseReturn();

    // Probe the runtime environment (app backend / aloud cloud / Ollama) so menus
    // and desktop-only controls gate themselves to what's reachable.
    // Fire-and-forget: views read the cached value at render and tolerate the
    // initial `false`. (Also populates the is-desktop cache.)
    // Reveal the Account nav on any cloud-capable build, so the tab is a stable
    // fixture rather than blinking out during a transient outage (the page shows
    // a "back soon" notice then). A fully-local build keeps it hidden.
    const revealAccountNav = (): void =>
        document.querySelectorAll('.nav-link-account').forEach((el) => el.classList.remove('hidden'));
    if (isCloudBuild()) revealAccountNav();
    void detectCapabilities().then((caps) => {
        if (caps.cloud) revealAccountNav();
    });

    // Mobile: if Android killed a backgrounded session, offer to resume it on
    // setup (meditation-pal-v73p) by seeding the same continueFrom handoff the
    // History "Continue" flow uses. Must run before routeTo mounts setup, which
    // reads sessionStorage at mount.
    await seedInterruptedResume();

    // iOS: whether aloud cloud sells App Store packs (purchaseChannel() reads
    // the answer when it lands), and relaying any purchase StoreKit still holds.
    startStoreBilling();

    wireNav();
    wireNavBalance();
    wireMobileMore();
    wirePopstate();
    // Dev-only: `?slowboot=<ms>` holds the loading mark on screen *before* the view
    // mounts, to eyeball the loading state. Waiting ahead of routeTo keeps the
    // content area empty during the delay, mirroring a real slow load rather
    // than the finished page sitting behind it. Read the query here because
    // routeTo replaceState's it away. Tree-shaken from production builds.
    if (import.meta.env.DEV) {
        const ms = Number(new URLSearchParams(window.location.search).get('slowboot'));
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
    }
    const initial = viewFromPath(window.location.pathname);
    await routeTo(root, initial, { replace: true });
    // The setup view asks on its own.
    if (initial !== 'setup') void fetchMe().catch(() => null);
    // View mounted and the nav slot in place: fade the loading mark out and
    // the idle nav orb in, then resume normal nav-orb painting.
    settleBootMark();
    bootMarkPending = false;

    // Fulfilment is the server's webhook, so credits are usually already added
    // by the time the user returns; copy avoids promising timing.
    if (purchase === 'success') {
        showSuccessToast(t('Payment received. Your credits have been added.'));
    } else if (purchase === 'cancel') {
        showErrorToast(t('Checkout canceled. You have not been charged.'));
    }

    // Prompt to accept any clouds gifted to this account (no-op when signed out
    // or none pending). meditation-pal-bd5.
    void checkAndShowGifts();
}

/**
 * Offer an interrupted mobile session back through setup's resume modal
 * (meditation-pal-v73p). The session view leaves a durable pointer while live
 * and clears it on a clean end; a pointer surviving into the next launch means
 * the OS killed us mid-session. We verify the transcript still loads with real
 * content, then hand it to setup via the existing continueFrom keys - tagged
 * `resume` so setup shows the modal rather than History's "Continuing from"
 * banner. A stale or empty pointer is cleared so it never nags twice.
 *
 * Mobile-only: web reload has its own semantics (per-tab sessionStorage, the
 * beforeunload prompt) and shouldn't sprout a resume prompt on every refresh.
 */
async function seedInterruptedResume(): Promise<void> {
    if (!isCapacitor()) return;
    if (typeof sessionStorage === 'undefined') return;
    // A queued History continuation already owns the handoff; don't clobber it.
    if (sessionStorage.getItem('continueFrom')) return;
    const id = await getActiveSessionId();
    if (!id) return;
    const state = await sessionStore.load(id);
    if (!state || !hasSpokenUserTurn(state.exchanges)) {
        // Nothing worth resuming - drop the pointer so we don't check again.
        await clearActiveSession();
        return;
    }
    // Noting isn't resumable (goNotingSession ignores continueFrom,
    // meditation-pal-nh53) and it's an odd thing to resume anyway - drop it.
    if (state.meditationType === 'noting') {
        await clearActiveSession();
        return;
    }
    sessionStorage.setItem('continueFrom', id);
    // The 'resume' tag selects the resume modal, which shows mode + elapsed
    // (resumeBannerDetail), not the notes summary, so we don't seed
    // continueFromSummary here.
    sessionStorage.setItem('continueReason', 'resume');
}

/**
 * Retire the first-paint #boot-mark: fade it out, then fade the small idle orb
 * into the nav. setActiveNav left the nav slot empty while bootMarkPending, so
 * the two never show at once.
 */
function settleBootMark(): void {
    const navInfo = document.querySelector<HTMLElement>('.nav-session-info');
    if (!navInfo) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const showNavOrb = (): void => {
        navInfo.innerHTML = NAV_ORB_HTML;
        wireHomeOrbBounce();
        const orb = document.getElementById('home-orb');
        if (orb && !reduce) {
            orb.animate([{ opacity: 0 }, { opacity: getComputedStyle(orb).opacity }], {
                duration: 400,
                easing: 'ease-in',
            });
        }
    };

    retireBootMark(showNavOrb);
}

/** Fade the first-paint #boot-mark out and remove it, then run `after`. */
function retireBootMark(after: () => void = () => {}): void {
    const bootMark = document.getElementById('boot-mark');
    if (!bootMark || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        bootMark?.remove();
        after();
        return;
    }

    const fade = bootMark.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 500,
        easing: 'ease-out',
        fill: 'forwards',
    });
    fade.onfinish = () => {
        bootMark.remove();
        after();
    };
}

/**
 * A language change (Settings fires LANGUAGE_CHANGED_EVENT after setUiLang)
 * re-translates the static chrome in place and remounts the current view so
 * its render-time t() calls pick up the new language. Only idle views remount -
 * a live session can't be on screen while Settings is (views tear sessions
 * down), so the guard is belt-and-braces. Scroll is restored because the
 * remount rebuilds the page from innerHTML and would otherwise jump to top,
 * stranding the user away from the language control they just used.
 */
function wireLanguageChange(): void {
    window.addEventListener(LANGUAGE_CHANGED_EVENT, () => {
        localizeChrome();
        if (!currentView || currentView === 'session' || currentSession || currentNoting) return;
        const view = currentView as Exclude<View, 'session'>;
        currentView = null; // defeat the already-there short-circuit
        const scrollY = window.scrollY;
        void routeTo($('app-root'), view, { replace: true, fromPopstate: true }).then(() => {
            window.scrollTo(0, scrollY);
        });
    });
}

function wireNav(): void {
    // The phone's wordmark floats over the page, and has a ground of its own
    // only while the page's words can be under it (app-base.css .nav-brand).
    const markScrolled = (): void => void document.documentElement.toggleAttribute('data-scrolled', window.scrollY > 4);
    window.addEventListener('scroll', markScrolled, { passive: true });
    document.addEventListener('click', (e) => {
        const target = (e.target as HTMLElement).closest<HTMLElement>('[data-nav]');
        if (!target) return;
        const view = target.dataset['nav'] as View | undefined;
        if (!view || view === 'session') return;
        e.preventDefault();
        // During a live session, route through the session's end-confirm overlay
        // instead of tearing it down silently. Mirrors the popstate guard.
        const live = currentSession ?? currentNoting;
        // A stray touch on the wordmark must not ask to end a session.
        if (target.id === 'navBrand' && (live || mounting)) return;
        if (live) {
            live.requestLeave(view);
            return;
        }
        void routeTo($('app-root'), view, { anchor: target.dataset['navAnchor'] });
    });
}

/**
 * Mobile "More" sheet (bottom-nav ⋯). Actions click through to the already-wired
 * top-nav controls so there's a single source of truth. Fullscreen /
 * window-close are omitted (Tauri-native).
 */
function wireMobileMore(): void {
    const sheet = document.getElementById('mobileMoreSheet');
    if (!sheet) return;
    let untrack: (() => void) | null = null;
    const close = (): void => {
        sheet.classList.add('hidden');
        untrack?.();
        untrack = null;
    };
    const open = (): void => {
        sheet.classList.remove('hidden');
        untrack?.();
        untrack = trackOverlay(sheet, close);
    };
    document.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        if (t.closest('[data-mobile-more-open]')) {
            open();
        } else if (t.closest('[data-mobile-more-close]')) {
            close();
        } else if (t.closest('#moreEnd')) {
            // Session-only: route through the end-confirm overlay, as End does.
            close();
            (currentSession ?? currentNoting)?.requestLeave('setup');
        } else if (t.closest('#moreHistory')) {
            close();
            (currentSession ?? currentNoting)?.requestLeave('history');
        } else if (t.closest('#moreSessionInfo')) {
            close();
            (currentSession ?? currentNoting)?.showInfo();
        } else if (t.closest('#moreKasina')) {
            close();
            (currentSession ?? currentNoting)?.toggleKasina();
        } else if (t.closest('#moreAccount')) {
            // wireNav's global data-nav handler does the routing; just dismiss.
            close();
        } else if (t.closest('#moreAbout') || t.closest('#moreUpdate')) {
            // Update is only visible when one's waiting; like About it just
            // opens the box, where the install button lives.
            close();
            openAbout();
        } else if (t.closest('#moreReportBug')) {
            close();
            void openBugReport();
        } else if (t.closest('#moreTheme')) {
            close();
            document.querySelector<HTMLElement>('.nav-links [data-theme-toggle]')?.click();
        }
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !sheet.classList.contains('hidden')) close();
    });
}

/** Browser back/forward (and Android hardware back): remount the matching view.
 *  No URL push - the browser already changed it. */
function wirePopstate(): void {
    window.addEventListener('popstate', () => {
        const target = viewFromPath(window.location.pathname);
        // Back/forward out of a live session defers to the view's confirm
        // overlay, so every leave prompt shares one UI. The browser has already
        // changed the URL by the time popstate fires, so re-arm '/session'
        // immediately to hold the user in place while the overlay is up: on
        // confirm the view's onEnd routes to `target`, on cancel the re-arm has
        // already restored the URL.
        const live = currentSession ?? currentNoting;
        if (live) {
            window.history.pushState({ view: 'session' }, '', routePath('/session'));
            live.requestLeave(target);
            return;
        }
        void routeTo($('app-root'), target, { fromPopstate: true });
    });
}

/**
 * Single routing entry point: updates the URL, tears down any running session,
 * mounts the target view. `replace` (initial load) avoids a duplicate entry for
 * the page we arrived on; `fromPopstate` skips the URL update entirely.
 */
async function routeTo(
    root: HTMLElement,
    view: Exclude<View, 'session'>,
    options: { replace?: boolean; fromPopstate?: boolean; anchor?: string | undefined } = {}
): Promise<void> {
    // A session view is mounting, writing into root across awaits until it
    // resolves: nothing else may mount there yet. Once it is up it takes this
    // as a leave, the way it would a moment later (mountLive). Back has
    // already moved the URL: held on the session, as wirePopstate does.
    if (mounting) {
        if (options.fromPopstate) window.history.pushState({ view: 'session' }, '', routePath('/session'));
        mounting.leave = view;
        return;
    }
    // Already there with nothing to tear down. currentView is null on the very
    // first mount, so the deep-link still routes.
    if (currentView === view && currentSession === null && currentNoting === null) {
        if (view === 'setup' && !options.fromPopstate) setupView?.toStart();
        return;
    }
    // The update screen went up at Begin: Android's back button must not bring
    // a view back over it.
    if (document.body.dataset['updateBlock'] !== undefined) return;

    const path = ROUTE_FOR_VIEW[view];
    if (!options.fromPopstate) {
        if (options.replace) {
            window.history.replaceState({ view }, '', path);
        } else if (window.location.pathname !== path) {
            window.history.pushState({ view }, '', path);
        }
    }

    if (view === 'setup') await goSetup(root);
    else if (view === 'history') await goHistory(root);
    else if (view === 'settings') await goSettings(root);
    else if (view === 'account') await goAccount(root);

    // Land at the top of the new view (the old view's scroll position would
    // otherwise carry over), or at a link's requested section
    // (data-nav-anchor, e.g. the no-voices banner → the TTS section).
    // Back/forward keeps the browser's own scroll restoration.
    if (!options.fromPopstate) {
        const anchorEl = options.anchor ? document.getElementById(options.anchor) : null;
        // A section folded shut (Settings' Advanced) opens.
        anchorEl?.querySelector<HTMLElement>(':scope > [aria-expanded="false"][aria-controls]')?.click();
        if (anchorEl) anchorEl.scrollIntoView();
        else window.scrollTo(0, 0);
    }
}

function setActiveNav(view: View): void {
    // The tours' overlays live on <body>, not the view root, so navigating
    // away would leave one floating over the new view (and with its setup
    // targets gone the setup guide would skip to the "you're ready" screen).
    // setActiveNav is the one chokepoint every go* transition passes through.
    // Method-tab switches don't route here, so the tour's tab-stepping is safe.
    closeGuideIfActive();
    closeSettingsTour();
    // Throttled to once an hour inside runUpdateNudge, so cheap per transition.
    runUpdateNudge();
    currentView = view;
    document.querySelectorAll<HTMLElement>('[data-nav]').forEach((el) => {
        const active = el.dataset['nav'] === view;
        el.classList.toggle('nav-active', active);
        if (el.classList.contains('bottom-nav-link')) {
            el.classList.toggle('bottom-nav-active', active);
        }
    });
    // Every non-session view shows an idle orb; a session manages its own
    // breathing orb.
    const navCenter = document.getElementById('navCenter');
    if (navCenter && view !== 'session') {
        // settleBootMark fills this slot once the loading mark retires; painting one
        // here while that's pending would briefly show two.
        const orb = bootMarkPending ? '' : NAV_ORB_HTML;
        navCenter.innerHTML = `<div class="nav-session-info">${orb}</div>`;
        if (!bootMarkPending) {
            wireHomeOrbBounce();
            navOrbPainted();
        }
    }
}

/** Click-to-bounce on the idle orb. The class is removed on animationend so
 *  subsequent clicks re-trigger cleanly. */
function wireHomeOrbBounce(): void {
    const orb = document.getElementById('home-orb');
    if (!orb) return;
    orb.addEventListener('click', () => {
        orb.classList.remove('orb-bounce');
        // Reflow so the animation restarts on rapid double-clicks.
        void orb.offsetWidth;
        orb.classList.add('orb-bounce');
    });
    orb.addEventListener('animationend', () => {
        orb.classList.remove('orb-bounce');
    });
}

async function goSetup(root: HTMLElement): Promise<void> {
    routeGen++;
    teardownInflightSessions();
    setActiveNav('setup');
    // Returned, so the setup view knows when a begin attempt is over: it
    // either became a session or was turned back (no mic, sign-in dismissed).
    setupView = await mountSetupView(root, (setup, continueFrom) =>
        setup.meditationType === 'noting' ? goNotingSession(root, setup) : goSession(root, setup, continueFrom)
    );
    void loadAppSettings().then((s) => preloadOpening(resolveSignatureSound(s.signatureSound)));
}

async function goSession(
    root: HTMLElement,
    setup: SessionSetup,
    continueFrom: SessionState | null = null
): Promise<void> {
    const start = claimStart();
    if (!start) return;
    try {
        setActiveNav('setup'); // session is still under Setup tab conceptually
        const outdated = updateBlockAtBegin(root);
        if (outdated && (await outdated)) return;
        if (start.stale() || !(await ensureMicAvailable(setup, setup.meditationType))) return;
        // A voice nobody picked is never stored (app-settings.ts fieldsToStore),
        // and resolved by the setup screen once its catalog loads; a Begin before
        // that resolves it here, ahead of the sign-in check that asks about it.
        setup.voice = await sessionVoice(setup.voice, setup.language);
        setup.model = await sessionModel(setup.provider, setup.model, setup.language === 'zh');
        // A Begin that beat the setup screen's read of the model, in a mode
        // that does not run on it: turned back, and the screen's notice says
        // why once the read lands (mode-model-gate.ts).
        if (setup.model && !modeRunsOn(setup.meditationType, setup.provider, setup.model)) return;
        const settings = await loadAppSettings();
        // Pre-flight hosted sign-in: if this session will hit a credit-metered cloud
        // service (hosted LLM, Cloud STT/TTS - all gated on a session token) and
        // we're not signed in, prompt now rather than failing on the first
        // utterance. Dismissing aborts the start and leaves the user on setup.
        if (start.stale() || !(await ensureCloudAccess(setup, settings, setup.meditationType))) return;
        if (start.stale()) return;
        await mountLive(
            () =>
                mountSessionView(
                    root,
                    setup,
                    (destination) => void routeTo(root, destination ?? 'setup'),
                    continueFrom
                ),
            (handle) => {
                currentSession = handle;
            }
        );
    } finally {
        start.release();
    }
}

/**
 * Claim the one session start allowed at a time: null while another is
 * under way, since a second would mount a whole session beside the first.
 * `stale` turns true once another route has begun. Check it after every
 * await up to the mount: giving up is clean only before it.
 */
function claimStart(): { stale: () => boolean; release: () => void } | null {
    if (startGen === routeGen) return null;
    const gen = ++routeGen;
    startGen = gen;
    return {
        stale: () => gen !== routeGen,
        release: () => {
            if (startGen === gen) startGen = null;
        },
    };
}

/**
 * Mount a session view and make it the live one. It writes into root across
 * awaits before it resolves, so routeTo holds any route asked for meanwhile
 * and this hands it to the session as a leave once it is up.
 */
async function mountLive<H extends SessionViewHandle | NotingSessionViewHandle>(
    mount: () => Promise<H>,
    goLive: (handle: H) => void
): Promise<void> {
    // Give the browser Back button something to pop while the session is live;
    // wirePopstate intercepts it to confirm before leaving. Normal exits
    // route via routeTo, which replaces this URL.
    window.history.pushState({ view: 'session' }, '', routePath('/session'));
    const pending: { leave: Exclude<View, 'session'> | null } = { leave: null };
    mounting = pending;
    const handle = await mount().finally(() => {
        mounting = null;
    });
    goLive(handle);
    if (pending.leave) handle.requestLeave(pending.leave);
}

/**
 * Mic gate, ahead of everything else a session start does.
 *
 * aloud has no text-only mode, so no mic means no sit: better to say that on
 * setup than to drop the user into a session that can't hear them (the main
 * view sat on "Mic unavailable"; noting quietly skipped every one of the user's
 * turns - meditation-pal-j8k1).
 *
 * Runs FIRST so a blocked mic isn't discovered after asking someone to sign in,
 * and runs before the first await in the start path so the permission prompt
 * still carries the Begin click's user gesture (WebKit requires it).
 */
async function ensureMicAvailable(setup: SessionSetup, mode: MeditationType): Promise<boolean> {
    // Same gesture, same reason: the shared <audio> element only earns Safari's
    // playback permission if it is played from the click itself, and the first
    // spoken sentence is many awaits away (audio-unlock.ts).
    primeAudioPlayback();
    diag('[signature] begin');
    // Android's first ask comes after a card saying where speech goes, which
    // is aloud cloud's consent sheet where the session needs aloud cloud.
    const status = await micForBegin(async () =>
        discloseMicUse(mode, sessionNeedsCloud(setup, await loadAppSettings(), isWebMode(), mode))
    );
    if (status === 'cancelled') return false;
    const problem = describeMicRequirement(status);
    if (!problem) return true;
    const route = micDeniedRoute(status);
    if (!route) {
        await alertDialog(problem);
        return false;
    }
    if (await confirmDialog(problem, { okLabel: route.label, cancelLabel: t('Close') })) {
        void openAppSettings();
    }
    return false;
}

async function goNotingSession(root: HTMLElement, setup: SessionSetup): Promise<void> {
    const start = claimStart();
    if (!start) return;
    try {
        setActiveNav('setup');
        const outdated = updateBlockAtBegin(root);
        if (outdated && (await outdated)) return;
        if (start.stale() || !(await ensureMicAvailable(setup, 'noting'))) return;
        setup.voice = await sessionVoice(setup.voice, setup.language);
        setup.model = await sessionModel(setup.provider, setup.model, setup.language === 'zh');
        // Ahead of the sign-in check, which counts the participants' voices.
        resolveParticipantVoices(setup.notingParticipants ?? [], setup.voice);
        const settings = await loadAppSettings();
        // Same sign-in pre-flight as goSession; 'noting' so participant voices
        // count toward the cloud-usage decision.
        if (start.stale() || !(await ensureCloudAccess(setup, settings, 'noting'))) return;
        if (start.stale()) return;
        await mountLive(
            () => mountNotingSessionView(root, setup, (destination) => void routeTo(root, destination ?? 'setup')),
            (handle) => {
                currentNoting = handle;
            }
        );
    } finally {
        start.release();
    }
}

async function goHistory(root: HTMLElement): Promise<void> {
    routeGen++;
    teardownInflightSessions();
    setActiveNav('history');
    await mountHistoryView(root, () => {
        void goSetup(root);
    });
}

async function goSettings(root: HTMLElement): Promise<void> {
    routeGen++;
    teardownInflightSessions();
    setActiveNav('settings');
    await mountSettingsView(root);
}

async function goAccount(root: HTMLElement): Promise<void> {
    routeGen++;
    teardownInflightSessions();
    setActiveNav('account');
    await mountAccountView(root);
}

function teardownInflightSessions(): void {
    if (currentSession) {
        currentSession.teardown();
        currentSession = null;
    }
    if (currentNoting) {
        currentNoting.teardown();
        currentNoting = null;
    }
    // Settings' visuals, if its control was touched.
    unmountEmberContainer();
}
