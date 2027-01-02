#!/usr/bin/env node
/**
 * Shoot the app-store screenshots: each screen in SHOTS, on each device in
 * DEVICES, in the theme that shot carries, at the exact pixel size the store
 * asks for. In listing order: the setup screen's first step as a first run
 * sees it, a session, the full setup form, gazing at the orb with the embers
 * at the easter egg's level, and a noting circle.
 *
 * Same approach as site-screenshots.mjs (headless Chrome over CDP, no npm
 * dependencies): the web UI is the mobile app's UI, so it's shot in Chrome
 * dressed as the native shell rather than from a simulator, in the store
 * build's app mode (?mode=web). The dressing and the devices are in
 * lib/mobile-shell.mjs (dressAsMobile, DEVICES), which the landing page's
 * phone shots share.
 *
 * Every session leg here is hosted (a fresh profile picks a hosted voice, and
 * the mobile app has no local model), so Begin gates on sign-in. The run
 * answers GET /cloud/v1/me itself with a signed-in account and holds every
 * metered call (LLM, STT, TTS, judge) unanswered, so nothing is billed or
 * spoken and no dev sign-in is needed (interceptRequests in
 * lib/app-shots.mjs).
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
    capture,
    clearTransients,
    emberEgg,
    EMBERS_EGG,
    EMBERS_TOP,
    enterSession,
    gaze,
    interceptRequests,
    launchChrome,
    loadApp,
    preflight,
    quietOrb,
    SAMPLE_TURNS,
    SAMPLE_VIBES,
    sleep,
    toVibeStep,
    waitFor,
} from '../lib/app-shots.mjs';
import { DEVICES, dressAsMobile, emulateDevice } from '../lib/mobile-shell.mjs';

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
 *  session; any other boots a returning one, with `setup` seeded over the
 *  default session setup and `settings` over its app settings. Either opens
 *  on the setup screen's first step, its cards, unless `settings` asks for
 *  the one-page setup screen (fullSetup), which keeps `setup`'s mode.
 *  `vibes` walks on to Custom's vibe step and leaves exactly those picked.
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
        caption: ['start in one tap', 'pick a preset, or build your own in three steps.'],
    },
    {
        id: 'session',
        theme: 'light',
        session: true,
        caption: ['meditate by talking', "say what you're noticing. it listens, and asks short questions back."],
    },
    {
        // Named for the one-page form it once showed.
        id: 'setup',
        theme: 'light',
        session: false,
        vibes: SAMPLE_VIBES,
        caption: ['customize your session', 'make the practice your own by choosing the focus and vibe'],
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
        caption: ['cozy seasonal visuals', 'if you prefer eyes open, tap the orb and it becomes a light to rest your gaze on.'],
    },
    {
        id: 'noting',
        theme: 'dark',
        session: true,
        // Two voices rather than the default circle's sound participant,
        // whose turns show as a bracketed sound name.
        setup: { meditationType: 'noting', notingParticipants: [aiParticipant('Harper'), aiParticipant('Ethan')] },
        settings: { fullSetup: true },
        turns: NOTING_TURNS,
        // The meditator's turn, as startUserTurn (views/noting-session.ts)
        // words it.
        status: 'Your turn. Say something you notice now, 1-2 words.',
        caption: ['try noting meditation', 'add sound effects or virtual participants to help you stay present and alert'],
    },
];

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

/** The landing page's tokens (docs/css/style.css), per theme: the land's
 *  where it sets its own, since that is where the page's screenshot frame
 *  sits. */
const SITE = {
    light: { ground: '#fff6dc', card: '#ffffff', heading: '#6d0c34', secondary: '#54402f', border: '#ecd693', mark: '#ffdf4d' },
    dark: { ground: '#1c1510', card: '#221a13', heading: '#ffe3ad', secondary: '#c4b49e', border: '#3a2e1e', mark: '#7a5d10' },
};
/** The page's heading face (its 'aloud-display'). */
const DISPLAY_FONT = pathToFileURL(join(ROOT, 'docs/assets/fonts/fredoka.woff2')).href;

const escapeHtml = (text) =>
    text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/**
 * The captioned copy of a finished shot: a headline and a line under it,
 * over the shot in the landing page's screenshot frame - a section title with
 * its marker underline, the mat, the neutral sticker shadow. Rendered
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
        @font-face { font-family: 'aloud-display'; src: url('${DISPLAY_FONT}') format('woff2'); font-weight: 500 600; }
        html, body { margin: 0; height: 100%; }
        body {
            background: ${c.ground};
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
            -webkit-font-smoothing: antialiased;
            display: flex; flex-direction: column; align-items: center;
            padding: ${px(64)} ${px(24)} ${px(44)}; box-sizing: border-box;
        }
        /* One height for every caption (a line of title, two of lead), so
           the frames line up across the set. */
        header { min-height: ${px(112)}; display: flex; flex-direction: column; align-items: center; }
        h1 { font-family: 'aloud-display', sans-serif; font-size: ${px(34)}; font-weight: 600; line-height: 1.2; color: ${c.heading}; margin: 0; text-align: center; }
        .hl {
            background-image: linear-gradient(${c.mark}, ${c.mark});
            background-size: calc(100% - 0.5em) 0.26em; background-position: 50% 94%; background-repeat: no-repeat;
            padding: 0.05em 0.35em;
        }
        p { font-size: ${px(19)}; line-height: 1.4; color: ${c.secondary}; margin: ${px(12)} 0 0; text-align: center; text-wrap: balance; max-width: ${px(380)}; }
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
    // The load event doesn't wait for the heading face, and the fit below
    // measures the title in it.
    await cdp.eval(`document.fonts.load("600 34px aloud-display").then(() => true)`);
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
        await interceptRequests(cdp);
        for (const [deviceId, device] of devices) {
            await emulateDevice(cdp, device);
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
                await loadApp(cdp, URL_BASE, {
                    theme,
                    firstRun: shot.firstRun,
                    signedIn: true,
                    setup: shot.setup,
                    settings: shot.settings,
                    embers: shot.embers,
                });
                await waitFor(cdp, '#begin-btn');
                await dressAsMobile(cdp, device, theme);
                if (shot.vibes) await toVibeStep(cdp, shot.vibes);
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
