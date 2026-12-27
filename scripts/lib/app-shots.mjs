/**
 * Shared plumbing for the screenshot scripts (site-screenshots.mjs for the
 * landing page, store-screenshots.mjs for the store listings): headless Chrome
 * over CDP with no npm dependencies (Node 22's WebSocket + the Chrome you
 * already have), a seeded fresh profile, a faked aloud cloud account, a
 * session view staged with sample copy, and the moment to take it in: the orb
 * quiet and at the height of its breath, and with embers flying, the frame
 * that shows them best. Dressing as the phone shell is in mobile-shell.mjs.
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME =
    process.env['CHROME_PATH'] ??
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function die(msg) {
    console.error(msg);
    process.exit(1);
}

/**
 * The exchange shown in the in-session shots, written into the DOM: a real
 * session needs a mic, an LLM and a person, none of which a screenshot script
 * has. It is an excerpt from a real session of the developer's, used with his
 * approval: his turns lose only disfluencies, the facilitator's lines are
 * verbatim or end at a sentence boundary. Any replacement should keep the way
 * the facilitator actually talks - short questions, no platitudes - so the
 * picture doesn't promise a different app.
 */
export const SAMPLE_TURNS = [
    ['user', "At a glance there is some tingliness in my arms, a little tension in my legs, some pressure in my belly, and curious to see if there's anything beneath all that."],
    ['assistant', "Take your time with that. What's it like when you go toward what's underneath?"],
    ['user', "I'm noticing that different thoughts are coming up and so I'm letting that be, but also returning to the moment more. It's just a little bit of a back and forth process."],
    ['assistant', "Yes... What's the back and forth like, the part where you notice thoughts and then come back? Is there a feel to the shift itself?"],
    ['user', "With the thoughts there's something that comes along with it, like a feeling of needing to engage with it."],
    ['assistant', 'That pull to engage, where do you feel it?'],
];

/** Overlays the app parks in the DOM hidden; any laid-out one is noise in a
 *  screenshot. */
const OVERLAYS = '.voice-modal-overlay, .app-dialog-backdrop, .modal-overlay';

/** Minimal CDP client: one WebSocket, id-matched replies, awaited events, and
 *  standing listeners for events that recur (Fetch.requestPaused). */
export class Cdp {
    #ws;
    #id = 0;
    #pending = new Map();
    #waiters = [];
    #listeners = new Map();

    static async attach(wsUrl) {
        const ws = new WebSocket(wsUrl);
        await new Promise((resolve, reject) => {
            ws.addEventListener('open', resolve, { once: true });
            ws.addEventListener('error', reject, { once: true });
        });
        return new Cdp(ws);
    }

    constructor(ws) {
        this.#ws = ws;
        ws.addEventListener('message', (e) => {
            const msg = JSON.parse(e.data);
            if (msg.id !== undefined) {
                const p = this.#pending.get(msg.id);
                this.#pending.delete(msg.id);
                if (!p) return;
                if (msg.error) p.reject(new Error(msg.error.message));
                else p.resolve(msg.result);
                return;
            }
            for (const fn of this.#listeners.get(msg.method) ?? []) fn(msg.params);
            for (const w of this.#waiters.splice(0)) {
                if (w.method === msg.method) w.resolve(msg.params);
                else this.#waiters.push(w);
            }
        });
    }

    send(method, params = {}) {
        const id = ++this.#id;
        this.#ws.send(JSON.stringify({ id, method, params }));
        return new Promise((resolve, reject) => this.#pending.set(id, { resolve, reject }));
    }

    once(method, timeoutMs = 15000) {
        return new Promise((resolve, reject) => {
            const w = { method, resolve };
            this.#waiters.push(w);
            setTimeout(() => {
                this.#waiters = this.#waiters.filter((x) => x !== w);
                reject(new Error(`timed out waiting for ${method}`));
            }, timeoutMs);
        });
    }

    on(method, fn) {
        if (!this.#listeners.has(method)) this.#listeners.set(method, []);
        this.#listeners.get(method).push(fn);
    }

    /** Evaluate in the page and return the JSON value. */
    async eval(expression) {
        const r = await this.send('Runtime.evaluate', {
            expression,
            returnByValue: true,
            awaitPromise: true,
        });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
        return r.result.value;
    }

    close() {
        this.#ws.close();
    }
}

/** Wait for Chrome to write its debugging port, then find the page target. */
async function chromeEndpoint(profileDir) {
    const portFile = join(profileDir, 'DevToolsActivePort');
    for (let i = 0; i < 100; i++) {
        if (existsSync(portFile)) {
            const [port] = (await readFile(portFile, 'utf8')).split('\n');
            try {
                const res = await fetch(`http://127.0.0.1:${port}/json/list`);
                const targets = await res.json();
                const page = targets.find((t) => t.type === 'page');
                if (page) return page.webSocketDebuggerUrl;
            } catch {
                /* not listening yet */
            }
        }
        await sleep(100);
    }
    throw new Error('Chrome never came up on a debugging port');
}

/** Fail fast, with the fix, on whatever the run can't do without. */
export async function preflight(urlBase) {
    if (!existsSync(CHROME)) die(`No Chrome at ${CHROME} (set CHROME_PATH).`);
    if (spawnSync('magick', ['-version'], { stdio: 'ignore' }).status !== 0) {
        die('ImageMagick (magick) not found - brew install imagemagick');
    }
    try {
        await fetch(urlBase, { signal: AbortSignal.timeout(2000) });
    } catch {
        die(`Nothing serving ${urlBase} - run \`scripts/dev/web-dev.sh\` first.`);
    }
}

/**
 * Start headless Chrome on a fresh profile and attach to its page. `close`
 * kills it and removes the profile (unless `keep`, for the intermediate PNGs
 * written into it).
 */
export async function launchChrome({ width, height }) {
    const profile = await mkdtemp(join(tmpdir(), 'aloud-shot-'));
    const chrome = spawn(
        CHROME,
        [
            '--headless=new',
            '--remote-debugging-port=0',
            `--user-data-dir=${profile}`,
            `--window-size=${width},${height}`,
            '--hide-scrollbars',
            '--force-color-profile=srgb',
            '--disable-extensions',
            '--no-first-run',
            '--mute-audio',
            // Grant the mic to a fake device: without it the session view puts
            // up a "microphone access is blocked" toast over the shot.
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            'about:blank',
        ],
        { stdio: 'ignore' }
    );
    let cdp;
    const close = async ({ keep = false } = {}) => {
        cdp?.close();
        chrome.kill();
        // Chrome is still flushing its profile as it dies; without the retries
        // this throws ENOTEMPTY and hides whatever error brought us here.
        if (!keep) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    };
    try {
        cdp = await Cdp.attach(await chromeEndpoint(profile));
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');
    } catch (err) {
        await close();
        throw err;
    }
    return { cdp, profile, close };
}

/**
 * Navigate to the app with localStorage seeded ahead of the app's own scripts
 * rather than written into a loaded page: theme.ts reads themeMode at boot, and
 * the setup view saves its voice pick into app settings when its catalog
 * lands, which can overwrite a write made after load. `storage` maps raw
 * localStorage keys to string values, written over a cleared localStorage:
 * one Chrome profile serves the whole run, and what an earlier shot's app
 * saved (its setup's mode, say) would otherwise carry into the next.
 * sessionStorage is cleared too: it holds a `?mode=` override for the tab
 * (app-mode.ts), so a phone shot's ?mode=web would carry into a desktop shot
 * loaded after it without one.
 */
export async function bootApp(cdp, url, storage) {
    const writes = Object.entries(storage)
        .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
        .join('\n');
    const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `try { localStorage.clear(); sessionStorage.clear(); ${writes} } catch { /* a document with no storage (about:blank) */ }`,
    });
    await cdp.send('Page.navigate', { url });
    await cdp.once('Page.loadEventFired');
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
}

/** The token loadApp seeds for `signedIn`, and the account interceptRequests
 *  answers it with. */
const SHOT_TOKEN = 'app-shot';
const ACCOUNT = {
    id: 'app-shot',
    email: 'you@example.com',
    emailVerified: true,
    creditsRemaining: 40,
    providers: ['google'],
    retreatCovered: false,
    emailUpdates: false,
};

/**
 * Load the app with a known theme, as a first run or a returning profile.
 * Either has the update nudge's last check at now, so it waits an hour
 * (runUpdateNudge in about.ts): a dev server bakes the app version in when it
 * starts, and one started before the latest release puts an Update pill in
 * the nav.
 *
 * A first run has nothing else stored: setup opens on its first step
 * (ui/src/setup-steps.ts), with a 10 minute timer and a hosted voice. A
 * returning profile has a session started and the tour done, so the steps
 * offer "Begin now"; its app settings run a 20 minute timer, with `settings`
 * merged over that (`fullSetup: true` for the whole form on one page), and
 * `setup` (if any) is the setup view's saved setup. Both kinds of saved state
 * are partial, merged over the defaults on load. Setup in steps always opens
 * on Exploration's first step, whatever mode `setup` names.
 *
 * `signedIn` seeds a token, which the faked account answers
 * (interceptRequests); `embers` is the level a session's embers start at.
 */
export async function loadApp(cdp, url, { theme, firstRun = false, welcome = false, signedIn = false, settings = {}, setup, embers }) {
    const storage = {
        themeMode: theme,
        'aloud:lastUpdateCheck': String(Date.now()),
        // The first run's welcome (ui/src/welcome.ts), over the first step.
        ...(!welcome && { 'aloud:aloud-welcomed': '1' }),
        // Signed in has agreed to aloud cloud (ui/src/cloud-consent.ts), or its
        // consent sheet stops Begin and slashes the setup screen's mic.
        ...(signedIn && { 'aloud:server:token': SHOT_TOKEN, 'aloud:aloud-cloud-consent': 'agreed' }),
        ...(embers !== undefined && emberSeed(embers)),
    };
    if (!firstRun) {
        Object.assign(storage, {
            'aloud:aloud-index-guide-done': '1',
            'aloud:aloud-client-id': '1',
            // Or the setup screen opens on it (ui/src/setup-steps-notice.ts).
            'aloud:aloud-setup-steps-notice': '1',
            // The timer, so the clock in the input row reads as one rather
            // than a two-second elapsed count.
            'aloud:app:settings': JSON.stringify({
                sessionClockMode: 'timer',
                sessionTimerMin: 20,
                showSessionClock: true,
                ...settings,
            }),
            // loadSetup in settings.ts.
            ...(setup && { 'aloud:preview:setup': JSON.stringify(setup) }),
        });
    }
    await bootApp(cdp, url, storage);
}

/** aloud cloud's metered calls (LLM, STT, TTS, judge). */
const METERED = /\/cloud\/v1\/(llm|stt|tts|judge)(\/|$|\?)/;
/** A local model's generation; its model list is another path. */
const OLLAMA_GENERATION = /\/ollama\/api\/(chat|generate)(\/|$|\?)/;

/**
 * The run's one request interception, serving every kind of shot: Fetch keeps
 * one set of patterns, so a second Fetch.enable would drop the first's.
 *
 * - GET /cloud/v1/me is answered with ACCOUNT, signed in. Only a profile with
 *   a token asks (fetchMe), so one loaded without `signedIn` stays signed out.
 * - The metered calls are held unanswered, so nothing is billed or spoken and
 *   a session waits rather than errors. A profile with every leg hosted (the
 *   phone shots) gates Begin on sign-in, hence the account.
 * - Ollama generation is held too: a warm local model returns the opener
 *   within the waits and lands as an extra bubble under the staged transcript.
 *
 * Everything else passes: the rest of /cloud/v1 (voices, config, model rates)
 * to the local Hono, which serves it without auth, and the model list.
 */
export async function interceptRequests(cdp) {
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
        } else if (METERED.test(path) || OLLAMA_GENERATION.test(path)) {
            /* held */
        } else {
            void cdp.send('Fetch.continueRequest', { requestId });
        }
    });
    await cdp.send('Fetch.enable', {
        patterns: [{ urlPattern: '*/cloud/v1/*' }, { urlPattern: '*/ollama/api/*' }],
    });
}

/** Poll until a selector exists - the setup catalogs arrive over fetch, and a
 *  shot taken before them is half-empty. */
export async function waitFor(cdp, selector, tries = 100) {
    for (let i = 0; i < tries; i++) {
        if (await cdp.eval(`!!document.querySelector(${JSON.stringify(selector)})`)) return;
        await sleep(100);
    }
    throw new Error(`never saw ${selector}`);
}

/**
 * Begin a session and stage the transcript: `turns` written straight into the
 * DOM, since a real exchange needs a mic, an LLM and a person. A turn is
 * [role, text], or [role, text, sender] for a view that names who spoke (the
 * noting circle). Whatever the session view put there on mount (an opener, or
 * a provider error, since nothing is configured here) is cleared first.
 */
export async function enterSession(cdp, turns = SAMPLE_TURNS) {
    await cdp.eval(`document.querySelector('#begin-btn').click()`);
    try {
        await waitFor(cdp, '#conversation');
    } catch {
        // Begin has gates (provider, mic, sign-in, credits); say which one
        // stopped us. Overlays sit in the DOM hidden, so only a laid-out one counts.
        const why = await cdp.eval(`(() => {
            if (document.querySelector('#begin-btn')?.disabled) return 'the Begin button is disabled';
            const open = [...document.querySelectorAll(${JSON.stringify(OVERLAYS)})]
                .find((el) => el.getClientRects().length > 0);
            return open ? 'on screen: ' + open.innerText.replace(/\\s+/g, ' ').slice(0, 200) : '';
        })()`);
        throw new Error(`Begin never reached the session view${why ? ` (${why})` : ''}`);
    }
    await sleep(1500);
    await cdp.eval(`(() => {
        const conv = document.querySelector('#conversation');
        const typing = conv.querySelector('.typing-indicator, #typing-indicator');
        // Everything but the typing indicator: bubbles from the opener, and
        // any provider notice ("Loading <model> into memory...").
        for (const child of [...conv.children]) if (child !== typing) child.remove();
        for (const [role, text, sender] of ${JSON.stringify(turns)}) {
            const el = document.createElement('div');
            el.className = 'message ' + (role === 'assistant' ? 'facilitator' : 'user');
            if (sender) {
                const name = document.createElement('div');
                name.className = 'message-sender';
                name.textContent = sender;
                el.appendChild(name);
            }
            const content = document.createElement('div');
            content.className = 'message-content';
            content.textContent = text;
            el.appendChild(content);
            if (typing) conv.insertBefore(el, typing);
            else conv.appendChild(el);
        }
        if (typing) typing.classList.add('hidden');
        // More than fits: scrolled to the end, the oldest bubble shows half
        // under the top edge, which in a still reads as a cropping mistake.
        // Drop the oldest until the first starts below that edge: it sits at
        // the top padding, so it is cut once the overflow is more than that.
        const pad = parseFloat(getComputedStyle(conv).paddingTop);
        while (conv.scrollHeight - conv.clientHeight > pad && conv.firstElementChild && conv.firstElementChild !== typing) {
            conv.firstElementChild.remove();
        }
        conv.scrollTop = conv.scrollHeight;
    })()`);
}

/** Last pass before the shutter: anything transient that drifted in while we
 *  waited (toasts, dialogs) is noise in a screenshot, and a session's status
 *  line should read as between turns (`status`) rather than mid-error. */
export async function clearTransients(cdp, { session, status = 'Listening…' }) {
    await cdp.eval(`(() => {
        for (const el of document.querySelectorAll('.error-toast, ${OVERLAYS}')) el.remove();
        ${
            session
                ? `const status = document.querySelector('#voice-status');
                   if (status) status.textContent = ${JSON.stringify(status)};`
                : ''
        }
    })()`);
}

/** The ember control's levels (embers.ts): its top one, and the easter egg's
 *  one past it, which four more presses of + at the top unlock. */
export const EMBERS_TOP = 3;
export const EMBERS_EGG = 4;

/**
 * The localStorage entry that starts a session's embers at `level`, for
 * bootApp. Kept in plain localStorage, not under the app's prefix; a session
 * starts at the top level at most, so the egg's is raised after (emberEgg).
 */
export function emberSeed(level) {
    return { 'aloud-embers': String(Math.min(level, EMBERS_TOP)) };
}

/** Raise a session's embers from the top level to the egg's, as four quick
 *  presses of + do: the control grows its fourth flame, the level lands with
 *  a burst of 100 embers (gone in a few seconds), and stays for the session. */
export async function emberEgg(cdp) {
    await cdp.eval(`(() => {
        const plus = document.querySelector('#ember-plus');
        for (let i = 0; i < 4; i++) plus.click();
    })()`);
    await waitFor(cdp, `.ember-block[data-level="${EMBERS_EGG}"].filled:not(.growing)`);
}

/** Into gaze mode, as a tap on the orb does. Gazing turns the theme dark. */
export async function gaze(cdp) {
    await cdp.eval(`(() => {
        const toggle = document.querySelector('#kasina-toggle');
        toggle.checked = true;
        toggle.dispatchEvent(new Event('change'));
    })()`);
}

/** Wait out the rings the orb puts out: the signature sound's three ripples
 *  as a session opens (orb-pulse.ts, .orb-ripple) and the glow while the app
 *  speaks (orb-voice.ts, html[data-app-speaking]). In a still either reads as
 *  a stray circle round the orb. */
export async function quietOrb(cdp) {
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

export async function capture(cdp) {
    const { data } = await cdp.send('Page.captureScreenshot', {
        format: 'png',
        captureBeyondViewport: false,
    });
    return Buffer.from(data, 'base64');
}

/** How many frames an ember shot picks from, and how far apart. */
const EMBER_FRAMES = 8;
const EMBER_FRAME_GAP_MS = 700;
/** Animation time run through at speed before an ember shot's frames: a
 *  session's embers all set out from the bottom together, and take about a
 *  minute to spread up the window the way they look for the rest of it. */
const EMBER_WARMUP_MS = 60_000;
const EMBER_WARMUP_RATE = 20;

/** Run the page's animations through `ms` of their time at `rate`x. */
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

/**
 * A shot with embers flying, as a PNG: after a minute of animation run through
 * at speed, EMBER_FRAMES frames, the orb at its peak in each and the
 * animations held still while one is scored and taken, and the one with the
 * highest emberScore kept. `keep` is a path prefix to write every frame to,
 * with its score printed, to compare them.
 */
export async function bestEmberFrame(cdp, { keep = null } = {}) {
    await cdp.send('Animation.enable');
    await fastForward(cdp, EMBER_WARMUP_MS, EMBER_WARMUP_RATE);
    let best = null;
    for (let i = 0; i < EMBER_FRAMES; i++) {
        if (i > 0) await sleep(EMBER_FRAME_GAP_MS);
        await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
        try {
            await orbAtPeak(cdp);
            const score = await emberScore(cdp);
            const png = await capture(cdp);
            if (keep) {
                const raw = `${keep}-frame${i}.png`;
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

/** The vibes picked in the Custom shots (QUALITIES values in core). */
export const SAMPLE_VIBES = ['playful', 'feeling_good'];

/** From the first step to Custom's vibe step, with exactly `vibes` picked. */
export async function toVibeStep(cdp, vibes) {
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
