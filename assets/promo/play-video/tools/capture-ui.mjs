#!/usr/bin/env node
/**
 * Stage 2 of the Play video build: film the real UI, one frame at a time.
 *
 *   npm run web:dev                      # UI :4649 + Hono :8787, from the repo root
 *   node assets/promo/play-video/tools/capture-ui.mjs [--only <shot>] [--url http://localhost:4649/]
 *
 * Reads build/timeline.json (run build-audio.mjs first) and writes one PNG
 * per video frame for each shot to build/ui/<shot>/, plus build/ui/manifest.json
 * for the film to find them. Each shot is the app at phone size in the system
 * Chrome: a session screen, or a control on the setup or Settings page.
 *
 * What is real and what is staged: the app, its layout and its motion are the
 * live UI, and the setup screens are worked by real clicks (Begin is only
 * pressed: the session after it is filmed as a shot of its own). The words in
 * a session transcript are written in from script.md (lib/stage.js says why),
 * and the voice labels read Harper, the voice the soundtrack uses. No model,
 * no speech service and no account is touched, and nothing is heard: the model
 * call is blocked, and the recognizer and the session's voice are stubs.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '../../../../ts/node_modules/playwright-core/index.mjs';
import { BUILD_DIR, VIDEO_DIR } from './lib/script.mjs';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
    const i = args.indexOf(`--${name}`);
    return i === -1 ? fallback : args[i + 1];
};
const URL_BASE = flag('url', 'http://localhost:4649/');
const ONLY = flag('only', null);
const CHROME = process.env['CHROME_PATH'] ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const UI_DIR = join(BUILD_DIR, 'ui');

/** A tall-ish Android phone, in CSS px. */
const PHONE = { width: 412, height: 892 };

const timelinePath = join(BUILD_DIR, 'timeline.json');
if (!existsSync(timelinePath)) die('No build/timeline.json - run tools/build-audio.mjs first.');
const timeline = JSON.parse(readFileSync(timelinePath, 'utf8'));
const FPS = timeline.fps;
const beat = (id) => timeline.beats.find((b) => b.id === id);
const line = (id) => timeline.lines[id];

function die(msg) {
    console.error(msg);
    process.exit(1);
}

/** Clicks on the setup form at `at` seconds into caption `id`. */
const during = (id, steps) => steps.map(([at, selector, value]) => ({ t: line(id).start + at, selector, value }));

/** The preset the opening picks and every exploration session is begun from
 *  (setup-presets.ts). */
const PRESET = 'pleasant';

/**
 * The shots. `from`/`to` are video time; a shot holds a frame for every video
 * frame in between. `boot` is where the shot is filmed: a session begun from
 * setup step `step`, that step itself, or Settings. `region` crops to a part
 * of the page (and the shot then runs at a higher pixel density, because the
 * film enlarges it). An action's `point` is where the film shows the finger:
 * the middle of that element's words.
 */
const shots = [
    // The first screen, a preset and Begin. Begin is pressed, not clicked:
    // the session it opens is the hook shot, filmed on its own, as one begun
    // here would mount at whatever pace the machine has.
    beat('opening') && {
        name: 'opening',
        stage: 'setup',
        boot: 'setup',
        step: 'start',
        dpr: 2,
        voiceChip: true,
        from: 0,
        to: beat('opening').end,
        actions: [
            { selector: '.hill[data-go="presets"]', point: '.hill[data-go="presets"] .hill-name' },
            { selector: `[data-preset="${PRESET}"]`, point: `[data-preset="${PRESET}"] .step-card-name` },
            { selector: '#begin-btn', point: '#begin-btn', press: true },
        ].map((a, i) => ({ ...a, t: timeline.marks.taps[i] })),
    },
    beat('hook') && { name: 'hook', stage: 'hook', boot: 'session', step: 'presets', dpr: 2, from: beat('hook').start, to: beat('hook').end },
    beat('felt') && { name: 'felt', stage: 'felt', boot: 'session', step: 'felt_sense', dpr: 2, from: beat('felt').start, to: beat('felt').end },
    beat('noting') && { name: 'noting', stage: 'noting', boot: 'session', step: 'noting', dpr: 2, from: beat('noting').start, to: beat('noting').end },
    // Custom's vibe step, with its heading, ticked from nothing.
    line('c17') && {
        name: 'customize',
        stage: 'setup',
        boot: 'setup',
        step: 'vibe',
        clear: true,
        dpr: 3,
        region: ['.setup-step-head[data-on="vibe"]', '.setup-vibe-group'],
        from: line('c17').start,
        to: line('c17').end,
        actions: ['compassionate', 'spacious'].map((v, i) => ({ t: timeline.marks.ticks[i], selector: `input[name="quality"][value="${v}"]` })),
    },
    line('c9') && {
        name: 'guidance',
        stage: 'setup',
        boot: 'setup',
        step: 'finish',
        dpr: 3,
        region: ['.setup-guidance-group'],
        from: line('c9').start,
        to: line('c9').end,
        // "more guidance" up to Directing, "or more space" down to Following.
        actions: during('c9', [[0.3, '#directiveness', 4], [0.42, '#directiveness', 5], [1.0, '#directiveness', 4], [1.1, '#directiveness', 3], [1.2, '#directiveness', 2], [1.3, '#directiveness', 1]]),
    },
    line('c10') && {
        name: 'checkin',
        stage: 'setup',
        boot: 'settings',
        dpr: 3,
        region: ['#settings-checkins', '#s-checkin-timing-group'],
        from: line('c10').start,
        to: line('c10').end,
        actions: during('c10', [
            [0.3, 'input[name="s-checkin-mode"][value="simple"]'],
            ...[0.75, 0.95, 1.15, 1.35].map((at) => [at, '.stepper-dec[data-target="s-silence-sec"]']),
        ]),
    },
    line('v1') && {
        name: 'timer',
        stage: 'timer',
        boot: 'session',
        step: 'presets',
        dpr: 2,
        from: timeline.marks.timerAsk,
        to: beat('tune').end,
        note: '#timer',
    },
    // The same moment again, close on the clock, for the film's magnifier.
    line('v1') && {
        name: 'timer-clock',
        stage: 'timer',
        boot: 'session',
        step: 'presets',
        dpr: 6,
        region: ['#timer'],
        pad: [6, 22],
        fixedChrome: true,
        from: timeline.marks.timerAsk,
        to: beat('tune').end,
    },
].filter(Boolean);

try {
    await fetch(URL_BASE, { signal: AbortSignal.timeout(2000) });
} catch {
    die(`Nothing serving ${URL_BASE} - run \`npm run web:dev\` from the repo root first.`);
}
if (!existsSync(CHROME)) die(`No Chrome at ${CHROME} (set CHROME_PATH).`);

const browser = await chromium.launch({
    executablePath: CHROME,
    args: [
        '--mute-audio',
        '--hide-scrollbars',
        '--force-color-profile=srgb',
        // Grant the mic to a fake device, or the session view opens on a
        // "microphone access is blocked" notice.
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
    ],
});

async function openApp(shot) {
    const context = await browser.newContext({
        viewport: shot.region && !shot.fixedChrome ? { width: PHONE.width, height: 1500 } : PHONE,
        deviceScaleFactor: shot.dpr,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
    });
    // A recognizer that listens and never hears: headless Chrome's own fails
    // at once, and the session view answers that with an outage banner.
    await context.addInitScript(() => {
        class SilentRecognizer extends EventTarget {
            start() {
                setTimeout(() => this.onstart?.(new Event('start')), 50);
            }
            stop() {
                setTimeout(() => this.onend?.(new Event('end')), 10);
            }
            abort() {
                this.stop();
            }
        }
        window.SpeechRecognition = SilentRecognizer;
        window.webkitSpeechRecognition = SilentRecognizer;
        // A voice that never speaks. --mute-audio does not cover it: on macOS
        // speechSynthesis hands the words to the system synthesizer, which
        // plays out loud. Each utterance starts and ends on a timer about as
        // long as saying it would take. What the shots show as speaking is
        // set by lib/stage.js, not by this.
        if (window.speechSynthesis) {
            const timers = new Set();
            const later = (ms, fn) => {
                const id = setTimeout(() => {
                    timers.delete(id);
                    fn();
                }, ms);
                timers.add(id);
            };
            speechSynthesis.speak = (utterance) => {
                const words = utterance.text.trim().split(/\s+/).length;
                const ms = Math.max(400, (words / (2.6 * (utterance.rate || 1))) * 1000);
                later(50, () => utterance.dispatchEvent(new Event('start')));
                later(50 + ms, () => utterance.dispatchEvent(new Event('end')));
            };
            speechSynthesis.cancel = () => {
                for (const id of timers) clearTimeout(id);
                timers.clear();
            };
            speechSynthesis.pause = speechSynthesis.resume = () => {};
        }
        // Seeded before the app runs: the theme is read at boot, and the setup
        // page saves its own voice pick when its catalog lands.
        localStorage.setItem('themeMode', 'dark');
        // Not a first run: no welcome and no tour over the shot.
        localStorage.setItem('aloud:aloud-welcomed', '1');
        localStorage.setItem('aloud:aloud-index-guide-done', '1');
        localStorage.setItem('aloud:aloud-client-id', '1');
        // A dev server started before the latest release would put an Update
        // pill in the nav; this says it was looked for just now.
        localStorage.setItem('aloud:lastUpdateCheck', String(Date.now()));
        // aloud cloud, the default provider, and its voices need an account,
        // so Begin would stop at sign-in. Ollama and the browser's voice need
        // none. Voice on the setup screen is off, as the phone apps start it.
        localStorage.setItem('aloud:app:settings', JSON.stringify({ defaultVoice: 'browser:Samantha', defaultProvider: 'ollama', setupVoice: false }));
    });
    // Vite reloads its pages when any source file is saved, and other work
    // goes on in this repo while a shot is filmed: a reload mid-shot kills
    // the capture. Its line to the page opens and never carries anything.
    await context.routeWebSocket(/\/\?token=/, () => {});
    const page = await context.newPage();
    // A session's first act is to load its model. Nothing here needs a reply,
    // so don't wake it, and nothing metered goes out.
    await page.route(/\/ollama\/api\/(chat|generate|pull|create|show|embed)/, (route) => route.abort());
    await page.route(/\/cloud\/v1\/(llm|stt|tts|judge)(\/|$|\?)/, () => {});
    await page.route(/api\.github\.com|accounts\.google\.com/, (route) => route.abort());

    await page.goto(URL_BASE);
    if (await page.evaluate(() => window.speechSynthesis?.speak === SpeechSynthesis.prototype.speak)) {
        throw new Error('The speech stub is not in place, so a session would speak aloud.');
    }
    await page.waitForSelector('.setup-view[data-step="start"]');
    await page.waitForTimeout(800);

    if (shot.boot === 'settings') {
        await page.click('.bottom-nav [data-nav="settings"]');
        await page.waitForSelector('#settings-checkins');
    } else {
        for (const tap of ROUTE[shot.step]) {
            await page.click(tap);
            await page.waitForTimeout(300);
        }
        await page.waitForSelector(`.setup-view[data-step="${shot.step}"]`);
        if (shot.boot === 'setup') {
            // Start from nothing chosen, so the taps in the shot are the
            // choosing. The other step's boxes are hidden, so clicked in the page.
            if (shot.clear) {
                await page.evaluate(() => {
                    for (const box of document.querySelectorAll('input[name="focus"]:checked, input[name="quality"]:checked')) box.click();
                });
            }
            // Greyed until the app has looked for a model and a mic.
            if (shot.actions?.some((a) => a.press)) await page.waitForFunction(() => document.querySelector('#begin-btn')?.disabled === false);
        } else {
            await page.waitForFunction(() => document.querySelector('#begin-btn')?.disabled === false);
            await page.click('#begin-btn');
            await page.waitForSelector('#conversation');
            // Let the session finish mounting (opener, orb, embers) before staging.
            // The noting shot keeps the circle's introduction, so it has to be up.
            if (shot.step === 'noting') await page.waitForSelector('#conversation .message.facilitator');
            await page.waitForTimeout(2500);
        }
    }
    await page.waitForTimeout(600);
    return { context, page };
}

/** The taps from the setup screen's first step to each step a shot starts on. */
const ROUTE = {
    start: [],
    presets: ['[data-go="presets"]', `[data-preset="${PRESET}"]`],
    focus: ['[data-go="focus"]'],
    vibe: ['[data-go="focus"]', '#setup-next-btn'],
    finish: ['[data-go="focus"]', '#setup-next-btn', '#setup-next-btn'],
    felt_sense: ['[data-go="types"]', '[data-go="felt_sense"]'],
    noting: ['[data-go="types"]', '[data-go="noting"]'],
};

/** Where a region shot's elements sit right now: the corner of their union. */
const regionCorner = (page, shot) =>
    page.evaluate((sels) => {
        const rects = sels.map((sel) => document.querySelector(sel)?.getBoundingClientRect());
        if (rects.some((r) => !r)) return null;
        return {
            left: Math.min(...rects.map((r) => r.left)),
            top: Math.min(...rects.map((r) => r.top)),
            right: Math.max(...rects.map((r) => r.right)),
            bottom: Math.max(...rects.map((r) => r.bottom)),
        };
    }, shot.region);

/** The crop for a region shot: the union of its elements, padded, in CSS px.
 *  Returns a function, because a control can move mid-shot (ticking a focus
 *  rewrites the summary line above it) and the crop has to follow. */
async function regionClip(page, shot) {
    if (!shot.fixedChrome) {
        // The bars pinned to the viewport would sit over a cropped control.
        await page.evaluate(() => {
            for (const el of document.querySelectorAll('body *')) {
                const position = getComputedStyle(el).position;
                if (position === 'fixed' || position === 'sticky') el.style.visibility = 'hidden';
            }
        });
        await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'start' }), shot.region[0]);
        await page.evaluate(() => window.scrollBy(0, -120));
        await page.waitForTimeout(300);
    }
    const first = await regionCorner(page, shot);
    if (!first) throw new Error(`${shot.name}: region ${shot.region.join(', ')} not on the page`);
    // A control can grow as it is worked (a vibe ticked opens to its line),
    // and the crop is one size for the whole shot: taps are worked through
    // once and back to find its largest.
    let bottom = first.bottom;
    const taps = shot.actions?.every((a) => a.value === undefined) ? shot.actions.map((a) => a.selector) : [];
    if (taps.length) {
        const work = (sels) => page.evaluate((list) => list.forEach((sel) => document.querySelector(sel).click()), sels);
        await work(taps);
        await page.waitForTimeout(1000);
        bottom = Math.max(bottom, (await regionCorner(page, shot)).bottom);
        await work([...taps].reverse());
        await page.waitForTimeout(1000);
    }
    // Tight enough that the neighbours above and below stay out of the crop.
    const [padY, padX] = shot.pad ?? [8, null];
    // Full phone width unless the shot asks for a tight crop.
    const width = Math.round(padX === null ? PHONE.width : first.right - first.left + 2 * padX);
    const height = Math.round(bottom - first.top + 2 * padY);
    return async () => {
        const now = await regionCorner(page, shot);
        return { x: padX === null ? 0 : Math.round(now.left - padX), y: Math.round(now.top - padY), width, height };
    };
}

async function film(shot) {
    const { context, page } = await openApp(shot);
    try {
        const dir = join(UI_DIR, shot.name);
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(dir, { recursive: true });
        await page.addScriptTag({ path: join(VIDEO_DIR, 'tools', 'lib', 'stage.js') });
        const clipAt = shot.region ? await regionClip(page, shot) : async () => ({ x: 0, y: 0, ...PHONE });
        await page.evaluate(([s, tl]) => window.__film.init(s, tl), [shot, timeline]);
        // Hold the first frame's state long enough for what it put on screen
        // to finish arriving, so the shot doesn't open mid-entrance.
        await page.evaluate((t) => window.__film.settle(t), shot.from);
        await page.waitForTimeout(700);

        const frames = Math.round((shot.to - shot.from) * FPS);
        /** Where each tap landed, in the shot's own CSS px. */
        const taps = [];
        for (let i = 0; i < frames; i++) {
            await page.evaluate((t) => window.__film.frame(t), shot.from + i / FPS);
            const clip = await clipAt();
            for (const tap of await page.evaluate(() => window.__film.taps.splice(0))) {
                taps.push({ t: tap.t, x: Math.round((tap.x - clip.x) * 10) / 10, y: Math.round((tap.y - clip.y) * 10) / 10 });
            }
            await page.screenshot({
                path: join(dir, `${String(i).padStart(4, '0')}.png`),
                clip,
                caret: 'hide',
                scale: 'device',
            });
        }
        const expected = (shot.actions ?? []).filter((a) => a.value === undefined).length;
        if (taps.length !== expected) throw new Error(`${shot.name}: ${taps.length} of ${expected} taps landed inside the shot`);
        const clip = await clipAt();
        const noted = shot.note
            ? await page.evaluate((sel) => {
                  const r = document.querySelector(sel)?.getBoundingClientRect();
                  return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : null;
              }, shot.note)
            : null;
        console.log(`  ${shot.name}: ${frames} frames, ${clip.width * shot.dpr}x${clip.height * shot.dpr}`);
        return {
            from: shot.from,
            to: shot.to,
            frames,
            width: clip.width,
            height: clip.height,
            dpr: shot.dpr,
            ...(noted ? { noted } : {}),
            ...(taps.length ? { taps } : {}),
        };
    } finally {
        await context.close();
    }
}

const manifestPath = join(UI_DIR, 'manifest.json');
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { fps: FPS, shots: {} };
manifest.fps = FPS;
// A cut is one set of timings. Shots from another one can't be mixed in.
if (manifest.cut !== timeline.cut) manifest.shots = {};
manifest.cut = timeline.cut;
const wanted = shots.filter((s) => !ONLY || ONLY.split(',').includes(s.name));
if (wanted.length === 0) die(`No shot named ${ONLY}. Shots: ${shots.map((s) => s.name).join(', ')}`);
if (!ONLY) manifest.shots = {};

try {
    // Three at a time: each is its own tab, and Chrome screenshots are the
    // slow part.
    const queue = [...wanted];
    await Promise.all(
        Array.from({ length: 3 }, async () => {
            for (let shot = queue.shift(); shot; shot = queue.shift()) manifest.shots[shot.name] = await film(shot);
        })
    );
} finally {
    await browser.close();
}
mkdirSync(UI_DIR, { recursive: true });
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
console.log(manifestPath);
