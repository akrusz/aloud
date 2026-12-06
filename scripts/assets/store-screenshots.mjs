#!/usr/bin/env node
/**
 * Shoot the app-store screenshots: each screen in SHOTS, on each device in
 * DEVICES, in the theme that shot carries, at the exact pixel size the store
 * asks for. In listing order: Easy Setup as a first run sees it, a session,
 * the full setup form, gazing at the orb with the embers at the easter egg's
 * level, and a noting circle.
 *
 * Same approach as site-screenshots.mjs (headless Chrome over CDP, no npm
 * dependencies): the web UI is the mobile app's UI, so it's shot in Chrome
 * dressed as the native shell rather than from a simulator. Dressing means
 * the store build's app mode (?mode=web), the CSS hook main.ts stamps in the
 * app (html[data-platform]), the safe-area insets Capacitor injects
 * (--safe-area-inset-*), a status bar drawn into the top inset (a webview
 * never sees the real one), and the setup's one native-only option, the
 * built-in recognizer. Fonts are the Mac's, so the Android shots set text in
 * SF rather than Roboto.
 *
 * Every session leg here is hosted (a fresh profile picks a hosted voice, and
 * the mobile app has no local model), so Begin gates on sign-in. The run
 * answers GET /cloud/v1/me itself with a signed-in account (ACCOUNT) and
 * holds every metered call (LLM, STT, TTS, judge) unanswered, so nothing is
 * billed or spoken and no dev sign-in is needed.
 *
 * Usage:
 *   scripts/dev/web-dev.sh                # UI :4649 + Hono :8787 (catalogs)
 *   scripts/store-screenshots.sh [--device iphone-medium] [--only noting]
 *                                [--theme dark] [--out <dir>]
 *
 * --theme shoots the selected shots in that theme instead of their own, for a
 * one-off look; the listing set is a run without it.
 *
 * Writes <out>/<device>/raw-<nn>-<shot>-<theme>.png, and cap-<same> with the
 * shot's headline over it (renderCaption). RGB
 * with no alpha channel: both stores reject transparency. The default <out> is
 * assets/store/screenshots/, which is gitignored: the consoles hold the
 * uploaded copies. A full run for a device (no --only, no --theme) first
 * deletes that device's raw-*.png and cap-*.png, so the folder holds exactly
 * the set to upload.
 *
 * The transcripts are written into the DOM: SAMPLE_TURNS (lib/app-shots.mjs)
 * is an excerpt from a real session of the developer's, used with his approval
 * and cut only; NOTING_TURNS here is written copy. Everything around them is
 * the live view. The embers move, so that shot is the best of several frames
 * (bestEmberFrame in lib/app-shots.mjs); --keep leaves them all.
 */

import { spawnSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
    bestEmberFrame,
    bootApp,
    capture,
    clearTransients,
    emberEgg,
    emberSeed,
    EMBERS_EGG,
    EMBERS_TOP,
    enterSession,
    gaze,
    launchChrome,
    preflight,
    quietOrb,
    SAMPLE_TURNS,
    sleep,
    waitFor,
} from '../lib/app-shots.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? fallback : args[i + 1];
};

/** ?mode=web (a dev-build override, app-mode.ts) is the mode a store build
 *  runs in: hosted model, no Ollama, BYOK behind its opt-in. */
const URL_BASE = flag('url', 'http://localhost:4649/?mode=web');
const OUT_DIR = flag('out', join(ROOT, 'assets/store/screenshots'));
const KEEP = args.includes('--keep');
const ONLY_DEVICE = flag('device', null);
const ONLY_SHOT = flag('only', null);
const ONLY_THEME = flag('theme', null);

/**
 * One entry per screenshot slot in the consoles. `css` is the viewport in CSS
 * px, `out` the pixel size the store wants; the page renders at out/css, so
 * text is rasterized at the final size rather than resampled. `safe` is the
 * system bars' inset in CSS px, `bar` which status bar to draw into it.
 *
 * App Store: the console requires the iPhone "Dynamic Island (medium display)"
 * slot, which takes no other size, plus a large-display set; the iPad 13" set
 * covers every iPad. Smaller slots scale from these. Play: phone 9:16 at
 * 1080x1920 is what promotion eligibility asks for; the tablet set is optional.
 */
const DEVICES = {
    'iphone-large': {
        label: 'App Store, iPhone with Dynamic Island (large display)',
        css: [440, 956],
        out: [1320, 2868],
        platform: 'ios',
        safe: { top: 62, bottom: 34 },
        bar: 'iphone',
    },
    'iphone-medium': {
        label: 'App Store, iPhone with Dynamic Island (medium display)',
        css: [402, 874],
        out: [1206, 2622],
        platform: 'ios',
        safe: { top: 62, bottom: 34 },
        bar: 'iphone',
    },
    ipad: {
        label: 'App Store, iPad 13" display',
        css: [1032, 1376],
        out: [2064, 2752],
        platform: 'ios',
        safe: { top: 24, bottom: 20 },
        bar: 'ipad',
    },
    android: {
        label: 'Play, phone',
        css: [405, 720],
        out: [1080, 1920],
        platform: 'android',
        safe: { top: 32, bottom: 24 },
        bar: 'android',
    },
    'android-tablet': {
        label: 'Play, 10" tablet',
        css: [810, 1440],
        out: [1620, 2880],
        platform: 'android',
        safe: { top: 32, bottom: 24 },
        bar: 'android',
    },
};

/**
 * The noting circle's transcript, staged like SAMPLE_TURNS: the circle's
 * opener, then rounds of you and two AI participants, a word or two each
 * (lowercase, as generateNotingLabel returns them). The names have to be the
 * voices the shot seeds into its circle, since that is what the view labels a
 * participant's note with.
 */
const NOTING_TURNS = [
    ['assistant', "On your turn, just say one or two words that describe something in your awareness. Let's begin.", 'Facilitator'],
    ['user', 'breathing', 'You'],
    ['assistant', 'warmth', 'Harper'],
    ['assistant', 'sounds', 'Ethan'],
    ['user', 'tight shoulders', 'You'],
    ['assistant', 'heaviness', 'Harper'],
    ['assistant', 'cool air', 'Ethan'],
    ['user', 'softening', 'You'],
    ['assistant', 'tingling', 'Harper'],
    ['assistant', 'planning', 'Ethan'],
    ['user', 'thinking', 'You'],
    ['assistant', 'stillness', 'Harper'],
    ['assistant', 'birds', 'Ethan'],
    ['user', 'belly rising', 'You'],
    ['assistant', 'smiling', 'Harper'],
    ['assistant', 'ease', 'Ethan'],
];

/** An AI participant in the noting circle, as the setup's add button makes
 *  one (newParticipant in views/setup.ts) but with its own voice. */
const aiParticipant = (voice) => ({ type: 'llm', voice: `aloud:${voice}`, reactive: 'low', timing: 'adaptive', fixedDelaySec: 4 });

/** What gets shot, in listing order (the number prefixes the file name), each
 *  in its own `theme`. `firstRun` boots a profile that has never started a
 *  session, which opens on Easy Setup; any other boots a returning one, which
 *  opens on the form, with `setup` seeded over the default session setup.
 *  `session` begins one and stages `turns` (SAMPLE_TURNS unless given) with
 *  `status` on the status line, at ember level `embers` if given, gazing if
 *  `kasina`. `caption` is the headline and line under it on the captioned
 *  copy, in the landing page's voice (lowercase, like its section titles). */
const SHOTS = [
    {
        id: 'easy',
        theme: 'dark',
        firstRun: true,
        session: false,
        caption: ['pick one and begin', 'six easy presets, or make your own.'],
    },
    {
        id: 'session',
        theme: 'light',
        session: true,
        caption: ['meditate by talking', "say what you're noticing. it listens, and asks short questions back."],
    },
    {
        id: 'setup',
        theme: 'light',
        session: false,
        caption: ['three ways to practice', 'exploration, felt sense, and noting. choose what it focuses on and how much it leads.'],
    },
    {
        id: 'kasina',
        // Gazing turns the theme dark whatever it was.
        theme: 'dark',
        session: true,
        // The first exchange only, dimmed behind the orb as gazing dims the
        // transcript, as on the landing page.
        turns: SAMPLE_TURNS.slice(0, 2),
        embers: EMBERS_EGG,
        kasina: true,
        // The headline is short of the whole phrase, which takes two lines
        // on a phone: it carries on into the line under it.
        caption: ['cozy embers', 'if you prefer eyes open, tap the orb and it becomes a light to rest your gaze on.'],
    },
    {
        id: 'noting',
        theme: 'dark',
        session: true,
        // Two voices rather than the default circle's sound participant,
        // whose turns show as a bracketed sound name.
        setup: { meditationType: 'noting', notingParticipants: [aiParticipant('Harper'), aiParticipant('Ethan')] },
        turns: NOTING_TURNS,
        // The meditator's turn, as startUserTurn (views/noting-session.ts)
        // words it.
        status: 'Your turn. Say something you notice now, 1-2 words.',
        caption: ['try noting meditation', 'add sound effects or virtual participants to help you stay present and alert'],
    },
];

/** The signed-in account the fake GET /cloud/v1/me returns. */
const ACCOUNT = {
    id: 'store-shot',
    email: 'you@example.com',
    emailVerified: true,
    creditsRemaining: 40,
    providers: ['google'],
    retreatCovered: false,
    emailUpdates: false,
};

/** Metered calls: held unanswered, so a session waits rather than errors. */
const METERED = /\/cloud\/v1\/(llm|stt|tts|judge)(\/|$|\?)/;

/**
 * Stand in for aloud cloud's account endpoint and swallow its metered ones.
 * Everything else under /cloud/v1 (voices, config, model rates) passes through
 * to the local Hono, which serves it without auth.
 */
async function fakeSignedIn(cdp) {
    cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
        const path = new URL(request.url).pathname;
        if (path.endsWith('/cloud/v1/me') && request.method === 'GET') {
            void cdp.send('Fetch.fulfillRequest', {
                requestId,
                responseCode: 200,
                responseHeaders: [
                    { name: 'content-type', value: 'application/json' },
                    { name: 'access-control-allow-origin', value: '*' },
                ],
                body: Buffer.from(JSON.stringify(ACCOUNT)).toString('base64'),
            });
        } else if (METERED.test(path)) {
            /* held */
        } else {
            void cdp.send('Fetch.continueRequest', { requestId });
        }
    });
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/cloud/v1/*' }] });
}

/** Status bar glyphs, drawn in currentColor so they follow the theme. Shapes
 *  approximate the system ones at their real size in CSS px. */
const ICONS = {
    iosSignal: `<svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/><rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0" width="3" height="12" rx="1"/></svg>`,
    iosWifi: `<svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 2.6c2.3 0 4.4.9 6 2.4l1.2-1.2A10 10 0 0 0 8 .8 10 10 0 0 0 .8 3.8L2 5c1.6-1.5 3.7-2.4 6-2.4Z"/><path d="M8 6c1.4 0 2.6.5 3.6 1.4l1.2-1.2A6.8 6.8 0 0 0 8 4.2c-1.9 0-3.6.8-4.8 2l1.2 1.2C5.4 6.5 6.6 6 8 6Z"/><path d="M8 9.3c.6 0 1.1.2 1.5.6L8 11.4 6.5 9.9c.4-.4.9-.6 1.5-.6Z"/></svg>`,
    iosBattery: `<svg width="27" height="13" viewBox="0 0 27 13"><rect x="0.5" y="0.5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-opacity="0.4"/><rect x="2" y="2" width="20" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2Z" fill-opacity="0.4"/></svg>`,
    androidWifi: `<svg width="17" height="13" viewBox="0 0 17 13"><path d="M8.5 13 0 3.2A13 13 0 0 1 8.5 0 13 13 0 0 1 17 3.2Z"/></svg>`,
    androidSignal: `<svg width="13" height="13" viewBox="0 0 13 13"><path d="M13 0v13H0Z"/></svg>`,
    androidBattery: `<svg width="8" height="14" viewBox="0 0 8 14"><rect x="2.5" y="0" width="3" height="2" rx="0.5"/><rect x="0" y="1.5" width="8" height="12.5" rx="1.5"/></svg>`,
};

/** The status bar for each device, as HTML laid over the top safe-area inset. */
function statusBar(bar, height) {
    const box = `position:fixed;top:0;left:0;right:0;height:${height}px;z-index:2147483647;pointer-events:none;display:flex;align-items:center;color:var(--text-primary);fill:currentColor;-webkit-font-smoothing:antialiased;`;
    const icons = (gap, ...names) =>
        `<div style="display:flex;align-items:center;gap:${gap}px">${names.map((n) => ICONS[n]).join('')}</div>`;
    switch (bar) {
        case 'iphone':
            // The ears either side of the Dynamic Island (126 wide), items
            // centred on its midline.
            return `<div style="${box}height:60px;font:600 17px/1 -apple-system,system-ui;letter-spacing:-0.2px">
                <div style="flex:1;display:flex;justify-content:center;padding-left:14px">9:41</div>
                <div style="width:126px"></div>
                <div style="flex:1;display:flex;justify-content:center;padding-right:10px">${icons(6, 'iosSignal', 'iosWifi', 'iosBattery')}</div>
            </div>`;
        case 'ipad':
            return `<div style="${box}justify-content:space-between;padding:0 20px;font:600 15px/1 -apple-system,system-ui">
                <div>9:41 AM&nbsp;&nbsp;Tue Jan 9</div>
                <div style="display:flex;align-items:center;gap:6px">${ICONS.iosWifi}<span>100%</span>${ICONS.iosBattery}</div>
            </div>`;
        case 'android':
            return `<div style="${box}justify-content:space-between;padding:0 22px;font:500 15px/1 Roboto,'Google Sans',system-ui">
                <div>9:41</div>
                ${icons(6, 'androidWifi', 'androidSignal', 'androidBattery')}
            </div>`;
        default:
            throw new Error(`no status bar '${bar}'`);
    }
}

/** Wear the native shell's clothes: the platform hook main.ts stamps, the
 *  insets Capacitor injects, and the status bar the OS would draw. */
async function dressAsMobile(cdp, device, theme) {
    const { top, bottom } = device.safe;
    await cdp.eval(`(() => {
        const h = document.documentElement;
        h.dataset.platform = ${JSON.stringify(device.platform)};
        h.setAttribute('data-theme', ${JSON.stringify(theme)});
        h.style.setProperty('--safe-area-inset-top', '${top}px');
        h.style.setProperty('--safe-area-inset-bottom', '${bottom}px');
        h.style.setProperty('--safe-area-inset-left', '0px');
        h.style.setProperty('--safe-area-inset-right', '0px');
        // The one setup option only a native build lists (stt-picker.ts,
        // gated on isCapacitor()), and its default there; Chrome's own
        // recognizer drops out in its favour. The change event is what moves
        // the rate pill off the cloud recognizer and shows the note a native
        // build puts under this pick.
        const stt = document.querySelector('#setup-stt-engine');
        if (stt && !stt.querySelector('option[value="capacitor"]')) {
            stt.querySelector('option[value="web-speech"]')?.remove();
            stt.prepend(new Option('Built-in transcription', 'capacitor', true, true));
            stt.dispatchEvent(new Event('change'));
        }
        const bar = document.createElement('div');
        bar.innerHTML = ${JSON.stringify(statusBar(device.bar, top))};
        document.body.appendChild(bar);
        // Capacitor sets the insets before the app boots; these land after,
        // and main.ts measures the top chrome's midline (which the setup "?"
        // chip hangs from) at boot and on resize.
        window.dispatchEvent(new Event('resize'));
    })()`);
}

/** Load the app with a known theme and a token for the fake account, as a
 *  first run or a returning one with the shot's `setup`, if any. */
async function loadApp(cdp, theme, shot) {
    const storage = {
        themeMode: theme,
        'aloud:server:token': 'store-shot',
        ...(shot.embers !== undefined && emberSeed(shot.embers)),
    };
    // A first run has nothing else stored: Easy Setup opens with its welcome
    // line, the first card picked and a hosted voice.
    if (!shot.firstRun) {
        const settings = {
            // A 20 minute timer, so the clock in the input row reads as a
            // timer rather than a two-second elapsed count. Partial settings
            // are merged over the defaults on load.
            sessionClockMode: 'timer',
            sessionTimerMin: 20,
            showSessionClock: true,
        };
        Object.assign(storage, {
            // Mark a session started and the tour done, or setup opens on
            // the preset cards; and Easy Setup's button already seen, or it
            // throbs the first time the form shows.
            'aloud:aloud-index-guide-done': '1',
            'aloud:aloud-client-id': '1',
            'aloud:aloud-easy-setup-seen': '1',
            'aloud:app:settings': JSON.stringify(settings),
            // The setup view's saved setup (loadSetup in settings.ts), merged
            // over the defaults like the app settings above.
            ...(shot.setup && { 'aloud:preview:setup': JSON.stringify(shot.setup) }),
        });
    }
    await bootApp(cdp, URL_BASE, storage);
}

/** Flatten to RGB at the store's exact size. A fractional out/css ratio can
 *  land a pixel off; that last pixel is resampled rather than rejected. */
function finish(rawPath, outPath, [w, h]) {
    const r = spawnSync(
        'magick',
        [rawPath, '-resize', `${w}x${h}!`, '-background', 'white', '-alpha', 'remove', '-alpha', 'off', `PNG24:${outPath}`],
        { stdio: 'inherit' }
    );
    if (r.status !== 0) throw new Error('ImageMagick failed');
}

/** The landing page's tokens (docs/css/style.css), per theme. */
const SITE = {
    light: { ground: '#fffdf2', card: '#f6d8bf', text: '#1f1a18', secondary: '#5c4a44', border: '#e2d0b8', mark: 'rgba(255, 216, 32, 0.55)' },
    dark: { ground: '#110d08', card: '#221a13', text: '#f5efe6', secondary: '#c4b49e', border: '#302618', mark: 'rgba(232, 184, 32, 0.30)' },
};

const escapeHtml = (text) =>
    text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * The captioned copy of a finished shot: a headline and a line under it,
 * over the shot in the landing page's screenshot frame - a section title with
 * its marker underline, the peach mat, the neutral sticker shadow. Rendered
 * at the device's own metrics, so it comes out at the store size like the
 * plain one. Sizes are the site's at a 956px-tall phone, scaled to the device.
 */
/** How far renderCaption may shrink a title to keep it on one line. */
const TITLE_MIN_SCALE = 0.9;

async function renderCaption(cdp, { shotPath, rawPath, theme, device, caption: [title, lead] }) {
    const c = SITE[theme];
    const s = device.css[1] / 956;
    const px = (n) => `${(n * s).toFixed(2)}px`;
    const html = `<!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1"><style>
        html, body { margin: 0; height: 100%; }
        body {
            background: ${c.ground}; color: ${c.text};
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
            -webkit-font-smoothing: antialiased;
            display: flex; flex-direction: column; align-items: center;
            padding: ${px(64)} ${px(24)} ${px(44)}; box-sizing: border-box;
        }
        /* One height for every caption (a line of title, two of lead), so
           the frames line up across the set. */
        header { min-height: ${px(112)}; display: flex; flex-direction: column; align-items: center; }
        h1 { font-size: ${px(34)}; font-weight: 700; line-height: 1.2; margin: 0; text-align: center; }
        .hl {
            background-image: linear-gradient(100deg, transparent 0.5%, ${c.mark} 4%, ${c.mark} 96%, transparent 99.5%);
            background-size: 100% 0.3em; background-position: 0 92%; background-repeat: no-repeat;
            padding: 0.05em 0.35em;
        }
        p { font-size: ${px(19)}; line-height: 1.4; color: ${c.secondary}; margin: ${px(12)} 0 0; text-align: center; max-width: ${px(380)}; }
        .frame {
            flex: 1; min-height: 0; margin-top: ${px(30)};
            padding: ${px(10)}; background: ${c.card};
            border: 2px solid ${c.border}; border-radius: ${px(28)} / ${px(17)};
            box-shadow: ${px(8)} ${px(8)} 0 ${c.border};
            display: flex;
        }
        .frame img { height: 100%; width: auto; display: block; border-radius: ${px(14)} / ${px(9)}; }
    </style></head><body>
        <header>
            <h1><span class="hl">${escapeHtml(title)}</span></h1>
            <p>${escapeHtml(lead)}</p>
        </header>
        <div class="frame"><img src="${pathToFileURL(shotPath)}"></div>
    </body></html>`;
    const page = rawPath.replace(/\.png$/, '.html');
    await writeFile(page, html);
    await cdp.send('Page.navigate', { url: pathToFileURL(page).href });
    await cdp.once('Page.loadEventFired');
    // A title a little too wide for one line (the iPhones are the tightest)
    // is set smaller, down to TITLE_MIN_SCALE, rather than wrapped: a second
    // line pushes the frame down and out of line with the rest of the set.
    const wraps = await cdp.eval(`(() => {
        const h1 = document.querySelector('h1');
        const full = parseFloat(getComputedStyle(h1).fontSize);
        const twoLines = () => h1.getBoundingClientRect().height > parseFloat(getComputedStyle(h1).fontSize) * 1.2 * 1.5;
        for (let size = full; twoLines() && size > full * ${TITLE_MIN_SCALE}; size -= 0.25) h1.style.fontSize = size + 'px';
        return twoLines();
    })()`);
    if (wraps) console.warn(`  ! "${title}" still takes two lines here: shorten it`);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    await writeFile(rawPath, Buffer.from(data, 'base64'));
}

async function main() {
    const devices = Object.entries(DEVICES).filter(([id]) => !ONLY_DEVICE || id === ONLY_DEVICE);
    if (devices.length === 0) {
        throw new Error(`--device: one of ${Object.keys(DEVICES).join(', ')}`);
    }
    if (ONLY_THEME && !(ONLY_THEME in SITE)) {
        throw new Error(`--theme: one of ${Object.keys(SITE).join(', ')}`);
    }
    await preflight(URL_BASE);

    const [maxW, maxH] = devices.reduce(
        ([w, h], [, d]) => [Math.max(w, d.css[0]), Math.max(h, d.css[1])],
        [0, 0]
    );
    const { cdp, profile, close } = await launchChrome({ width: maxW, height: maxH });
    try {
        await fakeSignedIn(cdp);
        for (const [deviceId, device] of devices) {
            const [cssW, cssH] = device.css;
            await cdp.send('Emulation.setDeviceMetricsOverride', {
                width: cssW,
                height: cssH,
                deviceScaleFactor: device.out[0] / cssW,
                mobile: true,
            });
            await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
            const dir = join(OUT_DIR, deviceId);
            await mkdir(dir, { recursive: true });
            if (!ONLY_SHOT && !ONLY_THEME) {
                for (const file of await readdir(dir)) {
                    if (/^(raw|cap)-.*\.png$/.test(file)) await rm(join(dir, file));
                }
            }
            console.log(`${device.label} (${device.out.join('x')})`);

            for (const [i, shot] of SHOTS.entries()) {
                if (ONLY_SHOT && ONLY_SHOT !== shot.id) continue;
                const theme = ONLY_THEME ?? shot.theme;
                await loadApp(cdp, theme, shot);
                await waitFor(cdp, '#begin-btn');
                await dressAsMobile(cdp, device, theme);
                if (shot.session) await enterSession(cdp, shot.turns);
                if (shot.embers > EMBERS_TOP) await emberEgg(cdp);
                if (shot.kasina) await gaze(cdp);
                // Let the orb's entrance animation and the theme
                // transition finish before the shutter.
                await sleep(1200);
                await clearTransients(cdp, { session: shot.session, status: shot.status });
                await quietOrb(cdp);
                await cdp.eval(`document.activeElement?.blur(); window.scrollTo(0, 0)`);

                const name = `${String(i + 1).padStart(2, '0')}-${shot.id}-${theme}`;
                const raw = join(profile, `${deviceId}-${name}.png`);
                const png =
                    shot.embers !== undefined
                        ? await bestEmberFrame(cdp, { keep: KEEP && join(profile, `${deviceId}-${name}`) })
                        : await capture(cdp);
                await writeFile(raw, png);
                const out = join(dir, `raw-${name}.png`);
                finish(raw, out, device.out);
                console.log(`  ${out}`);

                const captionedRaw = join(profile, `${deviceId}-${name}-captioned.png`);
                await renderCaption(cdp, { shotPath: out, rawPath: captionedRaw, theme, device, caption: shot.caption });
                const captioned = join(dir, `cap-${name}.png`);
                finish(captionedRaw, captioned, device.out);
                console.log(`  ${captioned}`);
            }
        }
    } finally {
        await close({ keep: KEEP });
    }
}

await main();
