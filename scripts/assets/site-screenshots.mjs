#!/usr/bin/env node
/**
 * Re-shoot the app screenshots on the landing page. The site shows them as a
 * carousel (docs/js/shots.js), each in the site's own theme, in SHOTS order:
 *   phone-session  aloud-phone-session-{light,dark}.webp  } slide 1: the phone
 *   phone-easy     aloud-phone-easy-{light,dark}.webp     } apps, three phones
 *   phone-setup    aloud-phone-setup-{light,dark}.webp    } fanned out in HTML
 *   session        aloud-session-{light,dark}.webp  an exploration session
 *   easy           aloud-easy-{light,dark}.webp     the setup screen's first
 *                                                   step, as a first run sees
 *                                                   it
 *   setup          aloud-screen-{light,dark}.webp   Custom's second step,
 *                                                   the vibes, two picked
 *   kasina         aloud-kasina-dark.webp           a session gazing at the orb,
 *                                                   embers at the easter egg's
 *                                                   level (dark only: gazing
 *                                                   turns the theme dark)
 * and one more, taken only when named with --only, the alternative to the
 * last: the same session not gazing, the orb in the top bar.
 *   embers         aloud-embers-{light,dark}.webp
 *
 * Two shots carry a sliver of the other theme over them on the page (the fan's
 * right phone and the desktop session), so a shot's light and dark files must
 * keep identical geometry: same canvas, same frame.
 *
 * Drives headless Chrome over CDP, so every release gets the same framing at
 * an exact pixel width in both themes, with no npm dependencies (Node 22's
 * WebSocket + the Chrome you already have + ImageMagick).
 *
 * The frames are drawn here rather than captured. A desktop shot is the web
 * UI told to dress as the desktop shell (data-shell/data-titlebar, which is
 * what insets the brand clear of the traffic lights), then rounded, dotted and
 * outlined by ImageMagick, so the picture matches the desktop app without
 * needing a built desktop app. A phone shot is the web UI dressed as the
 * native shell (lib/mobile-shell.mjs, as the store screenshots are) on the
 * iPhone medium display, signed in to a faked account, then given rounded
 * screen corners, a bezel and the Dynamic Island; no shadow on either.
 *
 * Usage:
 *   scripts/dev/web-dev.sh            # UI :4649 + Hono :8787 (needed: the
 *                                     # setup page reads its catalogs from
 *                                     # /app/v1, and renders bare without them)
 *   scripts/site-screenshots.sh [--width 1000] [--url http://localhost:4649/]
 *   scripts/site-screenshots.sh --only embers --keep   # the alternative, and
 *                                                      # every frame it took
 *
 * Flags: --width (desktop image width in CSS px, clear margin included),
 *        --height, --url, --out <dir>,
 *        --only <phone-session|phone-easy|phone-setup|session|easy|setup|
 *                kasina|embers>,
 *        --keep (leave the intermediate PNGs).
 *
 * Embers are moving particles, so a shot with them up takes several frames
 * with the orb held at the height of its breath and keeps the one with the
 * most ember showing (bestEmberFrame in lib/app-shots.mjs); --keep leaves all
 * of them to compare.
 *
 * The session shots' transcript is an excerpt from a real session of the
 * developer's, used with his approval and cut only, written into the DOM - see
 * SAMPLE_TURNS in lib/app-shots.mjs. Everything else in it is the live view.
 */

import { spawnSync } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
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
    sleep,
    waitFor,
} from '../lib/app-shots.mjs';
import { DEVICES, dressAsMobile, emulateDevice, IPHONE_BAR_HEIGHT } from '../lib/mobile-shell.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? fallback : args[i + 1];
};

/** Total desktop image width, clear margin included - this is the number you
 *  see in the file's dimensions, and the one worth tuning. */
const WIDTH = Number(flag('width', 1000));
const HEIGHT = Number(flag('height', 862));
const URL_BASE = flag('url', 'http://localhost:4649/');
const OUT_DIR = flag('out', join(ROOT, 'docs/assets'));
const KEEP = args.includes('--keep');
/** Shoot one of the SHOTS (by id) instead of all of them. */
const ONLY = flag('only', null);

/** Retina: the page renders at 2x so the webp holds up on any display. */
const DPR = 2;
/** Clear space around the window, in CSS px per side: room for what the page
 *  draws past the window's edge (the peek's line, in docs/index.html). */
const MARGIN = 24;
/** Corner radius of the window, in CSS px (macOS Sonoma is ~10-12). */
const RADIUS = 11;
const WIN_W = WIDTH - MARGIN * 2;
const WIN_H = HEIGHT - MARGIN * 2;

/** The phone the phone shots are taken on, the store's required iPhone slot,
 *  in the store build's app mode (?mode=web, a dev-build override in
 *  app-mode.ts): hosted model, no Ollama. */
const PHONE = DEVICES['iphone-medium'];
const PHONE_URL = (() => {
    const url = new URL(URL_BASE);
    url.searchParams.set('mode', 'web');
    return url.href;
})();
/** The phone's frame, in CSS px: the screen's corner radius, the bezel round
 *  it, and the hairline lighter rim on the bezel's outer edge that keeps the
 *  phone's edge visible on the site's dark ground. */
const SCREEN_RADIUS = 55;
const BEZEL = 10;
const RIM = 1;
const BEZEL_COLOR = '#0c0b0b';
const RIM_COLOR = '#6a625b';
/** The Dynamic Island, in CSS px, centred in the gap the 'iphone' status bar
 *  leaves for it, on the bar's midline. */
const ISLAND_W = 120;
const ISLAND_H = 35;

const THEMES = ['light', 'dark'];

/** The narrator voice for a desktop session shot: any voice that isn't hosted
 *  (see shoot). Never heard - Chrome runs muted - but its name is in the
 *  picture, bottom right of the session view. */
const LOCAL_VOICE = 'browser:Ava (Premium)';

/** The vibes picked in the Custom shots (QUALITIES values in core). */
const VIBES = ['playful', 'feeling_good'];

/** What gets shot, in carousel order. Each entry writes `file(theme)` in each
 *  of `themes` (default both). `phone` shoots it on PHONE rather than as the
 *  desktop window. `firstRun` boots a profile that has never started a
 *  session; any other boots a returning one, with `settings` over its app
 *  settings. Either opens on the setup screen's first step; `vibes` walks on
 *  to Custom's vibe step and leaves exactly those picked. `session` begins one and
 *  stages `turns` (SAMPLE_TURNS unless given), at ember level `embers` if
 *  given, gazing if `kasina`. `extra` shots are taken only when named by
 *  --only.
 *
 *  The "easy" and "setup" shots keep the names of the screens they once
 *  showed, and the desktop one its historic aloud-screen-*: the site points
 *  at them. */
const SHOTS = [
    {
        id: 'phone-session',
        file: (theme) => `aloud-phone-session-${theme}.webp`,
        phone: true,
        session: {},
    },
    {
        id: 'phone-easy',
        file: (theme) => `aloud-phone-easy-${theme}.webp`,
        phone: true,
        firstRun: true,
    },
    {
        id: 'phone-setup',
        file: (theme) => `aloud-phone-setup-${theme}.webp`,
        phone: true,
        vibes: VIBES,
    },
    {
        id: 'session',
        file: (theme) => `aloud-session-${theme}.webp`,
        session: {},
    },
    {
        id: 'easy',
        file: (theme) => `aloud-easy-${theme}.webp`,
        firstRun: true,
    },
    {
        id: 'setup',
        file: (theme) => `aloud-screen-${theme}.webp`,
        vibes: VIBES,
    },
    {
        id: 'kasina',
        // Gazing turns the theme dark whatever it was, so there is one, and
        // the carousel shows it in both themes.
        file: (theme) => `aloud-kasina-${theme}.webp`,
        themes: ['dark'],
        // The session's first exchange only, dimmed behind the orb as gazing
        // dims the transcript: the whole of it reads as clutter there.
        session: { turns: SAMPLE_TURNS.slice(0, 2), embers: EMBERS_EGG, kasina: true },
    },
    {
        id: 'embers',
        file: (theme) => `aloud-embers-${theme}.webp`,
        extra: true,
        // The first exchange only, so the embers have open window to rise
        // through: they fly behind the bubbles.
        session: { turns: SAMPLE_TURNS.slice(0, 2), embers: EMBERS_EGG },
    },
];

/** ImageMagick, through the shell for its parenthesised sub-images. */
function magick(parts) {
    const r = spawnSync('/bin/sh', ['-c', ['magick', ...parts].join(' ')], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('ImageMagick failed');
}

/** Round an image's corners: a white roundrectangle composited into its alpha
 *  channel. Spliced into a magick command after the image. */
const roundCorners = (w, h, r) => [
    '-alpha set',
    `\\( +clone -alpha transparent -background none -fill white -draw 'roundrectangle 0,0 ${w - 1},${h - 1} ${r},${r}' \\)`,
    '-compose DstIn -composite',
    '-compose over',
];

/** The line round the desktop window, by the theme it was shot in: what sets
 *  it off from the page's tile (--bg-card in docs/css/style.css), which is
 *  close to the window's own ground in either theme. */
const OUTLINE = { light: '#c9ad8c', dark: '#56463a' };

/** Post-process one raw desktop capture into the framed webp the site loads. */
function frame(pngPath, outPath, theme) {
    const s = DPR;
    const dot = (cx, color) =>
        `-fill '${color}' -draw 'circle ${cx * s},${22 * s} ${cx * s},${(22 - 6) * s}'`;
    const [w, h] = [WIN_W * s, WIN_H * s];
    // Round the corners, draw the traffic lights and the outline, then grow
    // the canvas to its margin.
    magick([
        `'${pngPath}'`,
        ...roundCorners(WIN_W * s, WIN_H * s, RADIUS * s),
        dot(20, '#ff5f57'),
        dot(40, '#febc2e'),
        dot(60, '#28c840'),
        `-fill none -stroke '${OUTLINE[theme]}' -strokewidth ${s} -draw 'roundrectangle ${s / 2},${s / 2} ${w - 1 - s / 2},${h - 1 - s / 2} ${RADIUS * s},${RADIUS * s}'`,
        '-stroke none',
        `-gravity center -background none -extent ${WIDTH * s}x${HEIGHT * s}`,
        '-define webp:lossless=false -quality 88',
        `'${outPath}'`,
    ]);
}

/** The phone image's size in px: the screen and the bezel round it. */
const PHONE_OUT = PHONE.css.map((n) => (n + BEZEL * 2) * DPR);

/** Post-process one raw phone capture into the framed webp the site loads:
 *  the bezel's outline filled with the rim colour and, inset by the rim, the
 *  bezel's; the screen, its corners rounded and the island drawn on, laid
 *  into it. Transparent round the outside, no shadow. */
function framePhone(pngPath, outPath) {
    const s = DPR;
    const [w, h] = PHONE.css.map((n) => n * s);
    const [W, H] = PHONE_OUT;
    const b = BEZEL * s;
    const rim = RIM * s;
    const r = SCREEN_RADIUS * s;
    const R = r + b;
    const ix = (w - ISLAND_W * s) / 2;
    const iy = (IPHONE_BAR_HEIGHT / 2) * s - (ISLAND_H * s) / 2;
    const ir = (ISLAND_H * s) / 2;
    magick([
        `-size ${W}x${H} xc:none`,
        `-fill '${RIM_COLOR}' -draw 'roundrectangle 0,0 ${W - 1},${H - 1} ${R},${R}'`,
        `-fill '${BEZEL_COLOR}' -draw 'roundrectangle ${rim},${rim} ${W - 1 - rim},${H - 1 - rim} ${R - rim},${R - rim}'`,
        `\\( '${pngPath}'`,
        ...roundCorners(w, h, r),
        `-fill black -draw 'roundrectangle ${ix},${iy} ${ix + ISLAND_W * s - 1},${iy + ISLAND_H * s - 1} ${ir},${ir}'`,
        '\\)',
        `-geometry +${b}+${b} -composite`,
        '-define webp:lossless=false -quality 88',
        `'${outPath}'`,
    ]);
}

/** Wear the desktop shell's clothes: this is what pads the brand clear of the
 *  traffic lights drawn on in post. */
async function dressAsDesktop(cdp, theme) {
    await cdp.eval(`(() => {
        const h = document.documentElement;
        h.setAttribute('data-shell', 'tauri');
        h.setAttribute('data-titlebar', 'overlay');
        h.setAttribute('data-theme', ${JSON.stringify(theme)});
        if (document.activeElement) document.activeElement.blur();
        window.scrollTo(0, 0);
    })()`);
}

/** Size the page as the desktop window, undoing a phone shot's touch screen. */
async function emulateDesktop(cdp) {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: WIN_W,
        height: WIN_H,
        deviceScaleFactor: DPR,
        mobile: false,
    });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

/** From the first step to Custom's vibe step, with exactly `vibes` picked. */
async function toVibeStep(cdp, vibes) {
    await cdp.eval(`document.querySelector('[data-go="focus"]').click()`);
    await sleep(500);
    await cdp.eval(`document.querySelector('#setup-next-btn').click()`);
    await sleep(500);
    await cdp.eval(`(() => {
        const want = new Set(${JSON.stringify(vibes)});
        for (const box of document.querySelectorAll('input[name="quality"]')) {
            if (box.checked !== want.has(box.value)) box.click();
        }
    })()`);
}

/** Stage one shot in one theme and take it, as a PNG. */
async function shoot(cdp, shot, theme, keepPrefix) {
    const { phone, session } = shot;
    if (phone) await emulateDevice(cdp, PHONE, { dpr: DPR });
    else await emulateDesktop(cdp);
    // Begin gates behind sign-in when ANY leg of the session is hosted (LLM,
    // STT or narrator voice). A phone profile is all hosted (the mobile app
    // has no local model), so it signs in to the faked account. A desktop one
    // stays signed out on the local 'ollama' default, but with aloud cloud
    // reachable the setup page fills a blank voice with a hosted one - so a
    // desktop session shot pins a local voice. The setup shots keep the hosted
    // pick, which is what a visitor's first screen shows.
    await loadApp(cdp, phone ? PHONE_URL : URL_BASE, {
        theme,
        firstRun: shot.firstRun,
        signedIn: phone,
        settings: { ...(session && !phone && { defaultVoice: LOCAL_VOICE }), ...shot.settings },
        embers: session?.embers,
    });
    // The setup view is the landing view either way, and Begin lives on it.
    await waitFor(cdp, '#begin-btn');
    if (phone) {
        await dressAsMobile(cdp, PHONE, theme);
        if (session) await enterSession(cdp, session.turns);
    } else {
        if (session) await enterSession(cdp, session.turns);
        await dressAsDesktop(cdp, theme);
    }
    if (shot.vibes) await toVibeStep(cdp, shot.vibes);
    if (session?.embers > EMBERS_TOP) await emberEgg(cdp);
    if (session?.kasina) await gaze(cdp);
    // Let the orb's entrance animation and the theme transition finish before
    // the shutter.
    await sleep(1200);
    await clearTransients(cdp, { session: !!session });
    await quietOrb(cdp);
    if (phone) await cdp.eval(`document.activeElement?.blur(); window.scrollTo(0, 0)`);
    return session?.embers !== undefined ? bestEmberFrame(cdp, { keep: keepPrefix }) : capture(cdp);
}

async function main() {
    if (ONLY && !SHOTS.some((shot) => shot.id === ONLY)) {
        throw new Error(`--only: one of ${SHOTS.map((shot) => shot.id).join(', ')}`);
    }
    await preflight(URL_BASE);

    const { cdp, profile, close } = await launchChrome({
        width: Math.max(WIN_W, PHONE.css[0]),
        height: Math.max(WIN_H, PHONE.css[1]),
    });
    try {
        await mkdir(OUT_DIR, { recursive: true });
        await interceptRequests(cdp);

        for (const shot of SHOTS) {
            if (ONLY ? ONLY !== shot.id : shot.extra) continue;
            for (const theme of shot.themes ?? THEMES) {
                const name = `${shot.id}-${theme}`;
                const png = await shoot(cdp, shot, theme, KEEP && join(profile, name));
                const raw = join(profile, `${name}.png`);
                await writeFile(raw, png);
                const out = join(OUT_DIR, shot.file(theme));
                if (shot.phone) framePhone(raw, out);
                else frame(raw, out, theme);
                const [w, h] = shot.phone ? PHONE_OUT : [WIDTH * DPR, HEIGHT * DPR];
                console.log(`${out}  ${w}x${h}`);
                if (KEEP) console.log(`  raw: ${raw}`);
            }
        }
    } finally {
        await close({ keep: KEEP });
    }

    console.log(
        `\nRemember: docs/index.html hardcodes the img width/height ` +
            `(desktop ${WIDTH * DPR}x${HEIGHT * DPR}, phones ${PHONE_OUT.join('x')}), ` +
            `and docs/css/style.css the stage's and the fan's aspect ratios and the peeks' cuts (with the lines in index.html).`
    );
}

await main();
