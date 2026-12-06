#!/usr/bin/env node
/**
 * Re-shoot the app screenshots on the landing page. The site shows them as a
 * carousel (docs/js/shots.js), in SHOTS order:
 *   easy     aloud-easy-{light,dark}.webp     Easy Setup, as a first run sees it
 *   session  aloud-session-{light,dark}.webp  an exploration session
 *   setup    aloud-screen-{light,dark}.webp   the full form ("Make your own")
 *   kasina   aloud-kasina-dark.webp           a session gazing at the orb, embers
 *                                             at the easter egg's level (dark
 *                                             only: gazing turns the theme dark)
 * and one more, taken only when named with --only, the alternative to the
 * last: the same session not gazing, the orb in the top bar.
 *   embers   aloud-embers-{light,dark}.webp
 *
 * Drives headless Chrome over CDP, so every release gets the same framing at
 * an exact pixel width in both themes, with no npm dependencies (Node 22's
 * WebSocket + the Chrome you already have + ImageMagick).
 *
 * The window chrome is drawn here rather than captured: the shot is of the web
 * UI, told to dress as the desktop shell (data-shell/data-titlebar, which is
 * what insets the brand clear of the traffic lights), then rounded, dotted and
 * shadowed by ImageMagick. So the picture matches the desktop app without
 * needing a built desktop app.
 *
 * Usage:
 *   scripts/dev/web-dev.sh            # UI :4649 + Hono :8787 (needed: the
 *                                     # setup page reads its catalogs from
 *                                     # /app/v1, and renders bare without them)
 *   scripts/site-screenshots.sh [--width 1000] [--url http://localhost:4649/]
 *   scripts/site-screenshots.sh --only embers --keep   # the alternative, and
 *                                                      # every frame it took
 *
 * Flags: --width (output image width in CSS px, shadow margin included),
 *        --height, --url, --out <dir>,
 *        --only <easy|session|setup|kasina|embers>,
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

/** Total image width, shadow margin included - this is the number you see in
 *  the file's dimensions, and the one worth tuning. */
const WIDTH = Number(flag('width', 1000));
const HEIGHT = Number(flag('height', 862));
const URL_BASE = flag('url', 'http://localhost:4649/');
const OUT_DIR = flag('out', join(ROOT, 'docs/assets'));
const KEEP = args.includes('--keep');
/** Shoot one of the SHOTS (by id) instead of all of them. */
const ONLY = flag('only', null);

/** Retina: the page renders at 2x so the webp holds up on any display. */
const DPR = 2;
/** Space around the window for the drop shadow, in CSS px per side. */
const MARGIN = 24;
/** Corner radius of the window, in CSS px (macOS Sonoma is ~10-12). */
const RADIUS = 11;
const WIN_W = WIDTH - MARGIN * 2;
const WIN_H = HEIGHT - MARGIN * 2;

const THEMES = ['light', 'dark'];

/** The narrator voice for the session shot: any voice that isn't hosted (see
 *  bootApp). Never heard - Chrome runs muted - but its name is in the picture,
 *  bottom right of the session view. */
const LOCAL_VOICE = 'browser:Ava (Premium)';

/** What gets shot, in carousel order. Each entry writes `file(theme)` in each
 *  of `themes` (default both). `firstRun` boots a profile that has never
 *  started a session, which opens on Easy Setup; any other boots a returning
 *  one, which opens on the form. `session` begins one and stages `turns`
 *  (SAMPLE_TURNS unless given), at ember level `embers` if given, gazing if
 *  `kasina`. `extra` shots are taken only when named by --only.
 *
 *  The setup form keeps its historic aloud-screen-* name. */
const SHOTS = [
    {
        id: 'easy',
        file: (theme) => `aloud-easy-${theme}.webp`,
        firstRun: true,
    },
    {
        id: 'session',
        file: (theme) => `aloud-session-${theme}.webp`,
        session: {},
    },
    {
        id: 'setup',
        file: (theme) => `aloud-screen-${theme}.webp`,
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

/** Post-process one raw capture into the framed webp the site loads. */
function frame(pngPath, outPath) {
    const s = DPR;
    const w = WIN_W * s;
    const h = WIN_H * s;
    const dot = (cx, color) =>
        `-fill '${color}' -draw 'circle ${cx * s},${22 * s} ${cx * s},${(22 - 6) * s}'`;
    // Round the corners (a white roundrectangle composited into the alpha
    // channel), draw the traffic lights, then grow the canvas and lay a soft
    // shadow under it.
    const cmd = [
        'magick',
        `'${pngPath}'`,
        '-alpha set',
        `\\( +clone -alpha transparent -background none -fill white -draw 'roundrectangle 0,0 ${w - 1},${h - 1} ${RADIUS * s},${RADIUS * s}' \\)`,
        '-compose DstIn -composite',
        '-compose over',
        dot(20, '#ff5f57'),
        dot(40, '#febc2e'),
        dot(60, '#28c840'),
        `\\( +clone -background black -shadow 40x${9 * s}+0+${5 * s} \\) +swap`,
        '-background none -layers merge +repage',
        `-gravity center -background none -extent ${WIDTH * s}x${HEIGHT * s}`,
        '-define webp:lossless=false -quality 88',
        `'${outPath}'`,
    ].join(' ');
    const r = spawnSync('/bin/sh', ['-c', cmd], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('ImageMagick failed');
}

/** Load the app with a known theme, as a first run or a returning one. */
async function loadApp(cdp, theme, shot) {
    // A fresh profile is a first run: nothing stored but the theme, so Easy
    // Setup opens with its welcome line, the first card picked and the voice
    // a visitor's first screen shows.
    if (shot.firstRun) {
        await bootApp(cdp, URL_BASE, { themeMode: theme });
        return;
    }
    const settings = {
        // A 20 minute timer, so the clock in the input row reads as a timer
        // rather than a two-second elapsed count. Partial settings are merged
        // over the defaults on load.
        sessionClockMode: 'timer',
        sessionTimerMin: 20,
        showSessionClock: true,
    };
    // Begin gates behind sign-in when ANY leg of the session is hosted (LLM,
    // STT or narrator voice), and no turn is ever sent. The provider stays on
    // the local 'ollama' default, but with aloud cloud reachable the setup
    // page fills a blank voice with a hosted one - so a session shot pins a
    // local voice. The setup shot keeps the hosted pick, which is what a
    // visitor's first screen shows.
    if (shot.session) settings.defaultVoice = LOCAL_VOICE;
    const storage = {
        themeMode: theme,
        // Mark a session started and the tour done, or setup opens on the
        // preset cards; and Easy Setup's button already seen, or it throbs
        // the first time the form shows.
        'aloud:aloud-index-guide-done': '1',
        'aloud:aloud-client-id': '1',
        'aloud:aloud-easy-setup-seen': '1',
        'aloud:app:settings': JSON.stringify(settings),
        ...(shot.session?.embers !== undefined && emberSeed(shot.session.embers)),
    };
    await bootApp(cdp, URL_BASE, storage);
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

async function main() {
    if (ONLY && !SHOTS.some((shot) => shot.id === ONLY)) {
        throw new Error(`--only: one of ${SHOTS.map((shot) => shot.id).join(', ')}`);
    }
    await preflight(URL_BASE);

    const { cdp, profile, close } = await launchChrome({ width: WIN_W, height: WIN_H });
    try {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: WIN_W,
            height: WIN_H,
            deviceScaleFactor: DPR,
            mobile: false,
        });
        await mkdir(OUT_DIR, { recursive: true });
        // Hold the session's own Ollama generation unanswered: a warm local
        // model returns the opener within the waits and lands as an extra
        // bubble under the staged transcript. The model list still passes.
        cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
            if (/\/ollama\/api\/(chat|generate)(\/|$|\?)/.test(new URL(request.url).pathname)) return;
            void cdp.send('Fetch.continueRequest', { requestId });
        });
        await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/ollama/api/*' }] });

        for (const theme of THEMES) {
            for (const shot of SHOTS) {
                if (ONLY ? ONLY !== shot.id : shot.extra) continue;
                if (shot.themes && !shot.themes.includes(theme)) continue;
                await loadApp(cdp, theme, shot);
                // The setup view is the landing view either way, and Begin
                // lives on it.
                await waitFor(cdp, '#begin-btn');
                if (shot.session) await enterSession(cdp, shot.session.turns);
                await dressAsDesktop(cdp, theme);
                if (shot.session?.embers > EMBERS_TOP) await emberEgg(cdp);
                if (shot.session?.kasina) await gaze(cdp);
                // Let the orb's entrance animation and the theme transition
                // finish before the shutter.
                await sleep(1200);
                await clearTransients(cdp, { session: !!shot.session });
                await quietOrb(cdp);

                const name = `${shot.id}-${theme}`;
                const png =
                    shot.session?.embers !== undefined
                        ? await bestEmberFrame(cdp, { keep: KEEP && join(profile, name) })
                        : await capture(cdp);
                const raw = join(profile, `${name}.png`);
                await writeFile(raw, png);
                const out = join(OUT_DIR, shot.file(theme));
                frame(raw, out);
                console.log(`${out}  ${WIDTH * DPR}x${HEIGHT * DPR}`);
                if (KEEP) console.log(`  raw: ${raw}`);
            }
        }
    } finally {
        await close({ keep: KEEP });
    }

    console.log(
        `\nRemember: docs/index.html hardcodes the img width/height (${WIDTH * DPR}x${HEIGHT * DPR}).`
    );
}

await main();
