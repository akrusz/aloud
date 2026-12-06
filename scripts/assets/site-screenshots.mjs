#!/usr/bin/env node
/**
 * Re-shoot the app screenshots on the landing page. The site shows them as a
 * carousel (docs/js/shots.js), in SHOTS order:
 *   easy     aloud-easy-{light,dark}.webp     Easy Setup, as a first run sees it
 *   session  aloud-session-{light,dark}.webp  an exploration session
 *   setup    aloud-screen-{light,dark}.webp   the full form ("Make your own")
 *   kasina   aloud-kasina-dark.webp           a session gazing at the orb, embers
 *                                             at their top level (dark only:
 *                                             gazing turns the theme dark)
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
 * Embers are moving particles, so a shot with them up takes EMBER_FRAMES
 * frames with the orb held at the height of its breath and keeps the one with
 * the most ember showing (emberScore); --keep leaves all of them to compare.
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
    bootApp,
    clearTransients,
    enterSession,
    launchChrome,
    preflight,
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

/** The ember control's top level (EMBER_TOP_LEVEL in ts/ui/src/embers.ts),
 *  not the easter egg's one past it. */
const EMBERS_TOP = 3;
/** How many frames an ember shot picks from, and how far apart. */
const EMBER_FRAMES = 8;
const EMBER_FRAME_GAP_MS = 700;
/** Animation time run through at speed before an ember shot's frames: a
 *  session's embers all set out from the bottom together, and take about a
 *  minute to spread up the window the way they look for the rest of it. */
const EMBER_WARMUP_MS = 60_000;
const EMBER_WARMUP_RATE = 20;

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
        session: { turns: SAMPLE_TURNS.slice(0, 2), embers: EMBERS_TOP, kasina: true },
    },
    {
        id: 'embers',
        file: (theme) => `aloud-embers-${theme}.webp`,
        extra: true,
        // The first exchange only, so the embers have open window to rise
        // through: they fly behind the bubbles.
        session: { turns: SAMPLE_TURNS.slice(0, 2), embers: EMBERS_TOP },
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
    };
    // Kept in plain localStorage, not under the app's prefix (embers.ts).
    if (shot.session?.embers !== undefined) storage['aloud-embers'] = String(shot.session.embers);
    await bootApp(cdp, URL_BASE, storage);
}

/** Wait out the rings the orb puts out: the signature sound's three ripples
 *  as a session opens (orb-pulse.ts, .orb-ripple) and the glow while the app
 *  speaks (orb-voice.ts, html[data-app-speaking]). In a still either reads as
 *  a stray circle round the orb. */
async function quietOrb(cdp) {
    for (let i = 0; i < 100; i++) {
        const busy = await cdp.eval(`(() => {
            if (document.querySelector('.orb-ripple')) return 'ripple';
            if (document.documentElement.hasAttribute('data-app-speaking')) return 'speaking';
            return '';
        })()`);
        if (!busy) return;
        if (i === 0) console.log(`  waiting for the orb (${busy})`);
        await sleep(100);
    }
    throw new Error('the orb never went quiet (a ripple, or the app speaking)');
}

/** Into gaze mode, as a tap on the orb does. */
async function gaze(cdp) {
    await cdp.eval(`(() => {
        const toggle = document.querySelector('#kasina-toggle');
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change'));
    })()`);
}

/** Run the page's animations through `ms` of their time at `rate`x, so the
 *  embers are spread the way they are a minute into a session. */
async function fastForward(cdp, ms, rate) {
    await cdp.send('Animation.setPlaybackRate', { playbackRate: rate });
    await sleep(ms / rate);
    await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
}

/** Hold the orb at the height of its breath (breathe/breatheNav, or the gaze
 *  orb's kasinaPulse) and the bright point of its flicker: a moment it comes
 *  to on every breath, picked rather than waited for. */
async function orbAtPeak(cdp) {
    await cdp.eval(`(() => {
        const orb = document.querySelector('#orb');
        const peaks = { breathe: 0.5, breatheNav: 0.5, kasinaPulse: 0.5, orbFlicker: 0.3 };
        for (const a of orb?.getAnimations() ?? []) {
            const at = peaks[a.animationName];
            if (at === undefined) continue;
            const d = a.effect.getComputedTiming().duration;
            a.currentTime = Math.floor((a.currentTime ?? 0) / d) * d + d * at;
        }
    })()`);
}

/**
 * How much ember a frame shows: each ember in the window, lit past a faint
 * glimmer and not behind anything with a background of its own (the embers
 * fly under the page, so a bubble or a bar hides them), counted by its size
 * times how lit it is.
 */
async function emberScore(cdp) {
    return cdp.eval(`(() => {
        const opaque = (el) => {
            for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
                const cs = getComputedStyle(e);
                const m = cs.backgroundColor.match(/[\\d.]+/g);
                const alpha = m ? (m.length > 3 ? Number(m[3]) : 1) : 0;
                if (alpha > 0.5 || cs.backgroundImage !== 'none') return true;
            }
            return false;
        };
        let score = 0;
        let shown = 0;
        for (const ember of document.querySelectorAll('.ember-container .ember')) {
            const lit = Number(getComputedStyle(ember).opacity);
            if (lit < 0.15) continue;
            const r = ember.getBoundingClientRect();
            const x = r.left + r.width / 2;
            const y = r.top + r.height / 2;
            if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
            const hit = document.elementFromPoint(x, y);
            if (hit && opaque(hit)) continue;
            score += lit * r.width;
            shown++;
        }
        return { score: Math.round(score * 10) / 10, shown };
    })()`);
}

async function capture(cdp) {
    const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
    });
    return Buffer.from(data, 'base64');
}

/** An ember shot's frame: EMBER_FRAMES of them, the orb at its peak in each,
 *  the animations held still while one is scored and taken, and the one with
 *  the highest emberScore kept. */
async function bestEmberFrame(cdp, profile, name) {
    await fastForward(cdp, EMBER_WARMUP_MS, EMBER_WARMUP_RATE);
    let best = null;
    for (let i = 0; i < EMBER_FRAMES; i++) {
        if (i > 0) await sleep(EMBER_FRAME_GAP_MS);
        await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
        try {
            await orbAtPeak(cdp);
            const score = await emberScore(cdp);
            const png = await capture(cdp);
            if (KEEP) {
                const raw = join(profile, `${name}-frame${i}.png`);
                await writeFile(raw, png);
                console.log(`  frame ${i}: ${score.shown} embers showing, score ${score.score}  ${raw}`);
            }
            if (!best || score.score > best.score.score) best = { i, score, png };
        } finally {
            await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 });
        }
    }
    console.log(`  kept frame ${best.i} of ${EMBER_FRAMES} (${best.score.shown} embers showing)`);
    return best.png;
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
        // For the ember shots' timeline control (fastForward, bestEmberFrame).
        await cdp.send('Animation.enable');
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
                if (shot.session?.kasina) await gaze(cdp);
                // Let the orb's entrance animation and the theme transition
                // finish before the shutter.
                await sleep(1200);
                await clearTransients(cdp, { session: !!shot.session });
                await quietOrb(cdp);

                const name = `${shot.id}-${theme}`;
                const png =
                    shot.session?.embers !== undefined
                        ? await bestEmberFrame(cdp, profile, name)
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
