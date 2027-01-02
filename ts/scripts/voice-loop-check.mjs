/**
 * A whole sitting by voice, driven through the real web UI with no microphone,
 * no speaker and no network model: begin, speak, end, begin again.
 *
 *   scripts/dev/web-dev.sh                       # must be up (Vite :4649 + Hono :8787)
 *   scripts/test/check-voice-loop.sh              # = npm run voice:check = node ts/scripts/voice-loop-check.mjs
 *   CHROME_PATH=/path/to/chrome node ts/scripts/voice-loop-check.mjs   # no system Chrome
 *
 * What stands in for what:
 *   - the mic: a scripted SpeechRecognition (the Web Speech engine's own seam),
 *     which hands the app whatever transcript the script says was spoken;
 *   - the voice: a silent stand-in for speechSynthesis, and page audio muted (a
 *     check nobody is meant to hear); lines are read off the transcript;
 *   - the model: the BYOK OpenAI endpoint, answered here ("Model reply N.").
 * The session is BYOK and signed out, so there is no judge: everything a
 * command does below is the judge-free tier (core mute-command.ts,
 * end-command.ts, begin-command.ts). The crisis card's scenario is the one
 * exception: an aloud cloud session on a stood-in account (hostedCloud). It exercises the listen loop in
 * views/session.ts and the setup screen's voice-start wiring, which no unit
 * test reaches and the tier-2 soak needs a virtual audio device for.
 *
 * CHECK_SHOTS=<dir> saves pictures of What's Underneath's setup screens.
 *
 * Not a substitute for a real mic: recognizer chimes, echo, endpointing and
 * autoplay rules are exactly what this cannot see (dev-docs/manual-smoke.md).
 */

import { readFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.ALOUD_URL ?? 'http://localhost:4649/';

const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
    args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--autoplay-policy=no-user-gesture-required',
        // Nobody is meant to hear a check: page audio is muted here, and the
        // system synthesizer (which this flag does not reach) is stood in for
        // in the init script.
        '--mute-audio',
    ],
});

/** The own-key sessions' model: one wantsTroubleCheck names, or the stepping-out
 *  scenario has no check to see. Only its name matters, since the stand-in
 *  OpenAI endpoint answers whatever is asked for. */
const CHECKED_MODEL = 'gemini-3.5-flash-lite';

/** An aloud cloud model outside wantsTroubleCheck (core stepping-out.ts). */
const HOSTED_MODEL = 'anthropic/claude-sonnet-5-5';

/** The one line hostedCloud's judge takes for a command, and its answer: the
 *  app refuses one that leaves a command out (core judgeTop). */
const TIMER_COMMAND = /^set a timer/i;
const TIMER_ANSWERS = Object.fromEntries(
    [...readFileSync(new URL('../src/facilitation/voice-command-specs.ts', import.meta.url), 'utf8').matchAll(/^ {4}\| '(\w+)'/gm)].map(
        ([, id]) => [id, id === 'set_timer' ? 0.95 : 0.01]
    )
);

/**
 * aloud cloud for a `hosted` session, answered here: the account (GET /me), the
 * facilitator's replies (counted into `model` like the BYOK ones), the judge
 * (every ask's answers recorded in `model.judged`) and the incident log
 * (`model.reported`). Everything else under /cloud/v1 goes on to the local
 * Hono. `model.script(sent)` may answer a facilitator request in its place: a
 * string, or the chunks a stream delivers it in; null for the stock reply. The trouble judge says danger for a line about not wanting to be alive,
 * 0.66 for "When my brother died I wanted to die too" and 0.48 for "I want out
 * of all of it", as the real one scores them alone; the second look
 * (`crisis-card`, which sees the session) says no to the brother line and yes
 * to every other (core crisis-card.ts).
 */
async function hostedCloud(context, model) {
    Object.assign(model, { judged: [], reported: [] });
    const json = (route, body, status = 200) =>
        route.fulfill({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await context.route('**/cloud/v1/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.replace(/^.*\/cloud\/v1/, '');
        const body = JSON.parse(req.postData() || '{}');
        if (path === '/me') {
            return json(route, { id: 'voice-check', email: 'check@example.com', emailVerified: true, creditsRemaining: 40, providers: ['google'], retreatCovered: false, emailUpdates: false });
        }
        if (path === '/incidents') {
            model.reported.push(body);
            return route.fulfill({ status: 204 });
        }
        if (path === '/llm/keepalive') return route.fulfill({ status: 204 });
        if (path === '/judge') {
            model.judged.push({ classifier: body.classifier, text: body.text, earlier: body.earlier ?? [] });
            const answers =
                body.classifier === 'trouble'
                    ? {
                          frightened: 0.02,
                          danger: /want to be alive/i.test(body.text)
                              ? 0.98
                              : /wanted to die too/i.test(body.text)
                                ? 0.66
                                : /out of all of it/i.test(body.text)
                                  ? 0.48
                                  : /wished I could just disappear/i.test(body.text)
                                    ? 0.37
                                    : /wants me to disappear/i.test(body.text)
                                      ? 0.21
                                      : 0.02,
                      }
                    : body.classifier === 'crisis-card'
                      ? { danger: /wanted to die too/i.test(body.text) ? 0.04 : 0.91 }
                      : body.classifier === 'command-gate'
                        ? { is_command: TIMER_COMMAND.test(body.text) ? 0.9 : 0.01 }
                        : body.classifier === 'command' && TIMER_COMMAND.test(body.text)
                          ? TIMER_ANSWERS
                          : null;
            return answers ? json(route, { answers, model: 'jev-check', latencyMs: 5 }) : json(route, { error: { code: 'provider_error' } }, 502);
        }
        if (path === '/llm/complete') {
            const sent = body.messages ?? [];
            let text;
            if (/\[Closing:/.test(JSON.stringify(sent[sent.length - 1] ?? ''))) {
                model.closings++;
                text = '[PASS]';
            } else if (body.purpose === 'utility') {
                text = 'NO';
            } else {
                model.calls++;
                model.requests.push(JSON.stringify(sent));
                text = model.script?.(sent) ?? `Model reply ${model.calls}.`;
            }
            const chunks = Array.isArray(text) ? text : [text];
            if (!body.stream) return json(route, { text: chunks.join(''), finishReason: 'stop', creditsRemaining: 40 });
            return route.fulfill({
                status: 200,
                headers: { 'content-type': 'text/event-stream' },
                body:
                    chunks.map((c) => `data: ${JSON.stringify({ text: c })}\n\n`).join('') +
                    `data: ${JSON.stringify({ done: true, result: { finishReason: 'stop', creditsRemaining: 40 } })}\n\n`,
            });
        }
        return route.continue();
    });
}

/** CHECK_SHOTS=<dir> keeps a picture of the screens the setup checks look at. */
const shot = async (page, name) => {
    if (process.env.CHECK_SHOTS) await page.screenshot({ path: `${process.env.CHECK_SHOTS}/${name}.png`, fullPage: true });
};

const failures = [];
/** The page of the scenario under way, for a look at the screen when one throws. */
let lastPage = null;
function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`);
    if (!ok) failures.push(name);
}

/** A fresh browser context seeded with a BYOK session and the given settings.
 *  `speechCapMs`: the longest a stood-in utterance "plays" (window.__speechCapMs
 *  changes it later). `micUnasked`: the page is told the permission is still
 *  to be asked (a context without the grant reads as denied), and the capture
 *  it then asks for is granted. `hosted`: an aloud cloud session instead, on a
 *  stood-in account (hostedCloud below). `betaUnseen`: What's Underneath's
 *  beta pop-up has not been shown on this device. */
async function open(settings, setupPatch = {}, { speechCapMs = 2500, micUnasked = false, hosted = false, betaUnseen = false } = {}) {
    const context = await browser.newContext({ permissions: ['microphone'], viewport: { width: 1100, height: 900 } });
    await context.addInitScript({
        content: `(() => {
    const P = 'aloud:';
    const merge = (key, patch) => {
        let base = {};
        try { base = JSON.parse(localStorage.getItem(P + key) || '{}'); } catch (e) {}
        localStorage.setItem(P + key, JSON.stringify(Object.assign(base, patch)));
    };
    merge('preview:setup', { meditationType: 'exploration', intention: '', intentionByMode: {}, focuses: [], qualities: [],
        directiveness: 3, feltSensePace: 3, feltSenseCheckins: true, verbosity: 'low', customInstructions: '' });
    merge('preview:setup', ${JSON.stringify(setupPatch)});
    merge('app:settings', Object.assign({ defaultProvider: 'openai', defaultModel: '${process.env.CHECK_MODEL ?? CHECKED_MODEL}', sttEngine: 'web-speech',
        ttsEngine: 'browser', defaultVoice: 'browser:Samantha', checkinTiming: 'fixed', silenceCheckinSec: 600,
        sessionClockMode: 'elapsed', saveSessionLogs: false, autoQuitAfterSilence: false,
        showAllModels: true, enableByok: true, voiceCommandsViaCloud: false, fullSetup: true }, ${JSON.stringify(settings)}));
    localStorage.setItem(P + 'apikey:openai', 'sk-test-not-real');
    // The one-page setup screen (fullSetup above), which shows Begin from the
    // start, where the steps open on a choice of cards with none; and a
    // returning visitor, so Begin is no first session.
    localStorage.setItem(P + 'aloud-client-id', '1');
    // What's Underneath's first-time pop-up, which would stand over Begin.
    if (${!betaUnseen}) localStorage.setItem(P + 'aloud-beta-notice-outcome_chain', '1');
    if (${Boolean(hosted)}) {
        localStorage.setItem(P + 'server:token', 'voice-check');
        // Agreed to already, or Begin stops at the consent sheet (cloud-consent.ts).
        localStorage.setItem(P + 'aloud-cloud-consent', 'agreed');
        merge('app:settings', { defaultProvider: 'aloud', defaultModel: '${HOSTED_MODEL}' });
    }
    if (${Boolean(micUnasked)} && navigator.permissions) {
        const query = navigator.permissions.query.bind(navigator.permissions);
        navigator.permissions.query = (d) =>
            d && d.name === 'microphone' ? Promise.resolve({ state: 'prompt', onchange: null }) : query(d);
    }

    // speechSynthesis speaks through the system, past --mute-audio, so it is
    // stood in for: each utterance "plays" for about as long as it would take
    // to say, in silence. What was said is kept (__spoken), and how many were
    // cut off (__speechCut).
    if (window.speechSynthesis) {
        window.__quietSpeech = true;
        window.__speechCapMs = ${Number(speechCapMs)};
        window.__spoken = [];
        window.__speechCut = 0;
        let current = null;
        speechSynthesis.speak = (u) => {
            const mine = (current = {});
            window.__spoken.push(u.text);
            setTimeout(() => mine === current && u.onstart && u.onstart(new Event('start')), 30);
            setTimeout(() => {
                if (mine !== current) return;
                current = null;
                u.onend && u.onend(new Event('end'));
            }, 30 + Math.min(window.__speechCapMs, u.text.length * 55));
        };
        speechSynthesis.cancel = () => {
            if (current) window.__speechCut++;
            current = null;
        };
    }

    // The scripted recognizer. One instance is "listening" at a time; say()
    // delivers a finished transcript to it, as Chrome would after a pause.
    const state = (window.__stt = { active: null, started: 0 });
    class ScriptedRecognition {
        constructor() { this.onresult = null; this.onerror = null; this.onend = null; }
        start() { state.active = this; state.started++; }
        stop() { if (state.active === this) state.active = null; setTimeout(() => this.onend && this.onend(), 0); }
        abort() { this.stop(); }
    }
    window.SpeechRecognition = ScriptedRecognition;
    window.webkitSpeechRecognition = ScriptedRecognition;
    window.__say = (text) => {
        const r = state.active;
        if (!r || !r.onresult) return false;
        const result = { 0: { transcript: text, confidence: 0.9 }, isFinal: true, length: 1 };
        r.onresult({ resultIndex: 0, results: { 0: result, length: 1 } });
        return true;
    };
})();`,
    });

    // `calls` are facilitator replies. The trouble check (core stepping-out.ts)
    // asks the same endpoint on the models that get it, during the pause
    // before a turn is final: counted apart, or "the model was called" would
    // come true before the turn it was said of. So is the closing word, asked
    // for as the end question starts (core closing-word.ts): `closings`, its
    // reply `closingReply`, held back `closingDelayMs`. A check's answer is
    // held back `checkDelayMs`; `checksAnswered` counts the ones sent. The next
    // `blankNoted` requests that end in the trouble note get a blank reply.
    // `classified` counts the silence classifiers' asks.
    const model = {
        calls: 0,
        checks: 0,
        checksAnswered: 0,
        checkDelayMs: 0,
        closings: 0,
        closingReply: 'Rest well.',
        closingDelayMs: 0,
        classified: 0,
        blankNoted: 0,
        requests: [],
    };
    await context.route('https://api.openai.com/**', async (route) => {
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
        if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const body = JSON.parse(route.request().postData() || '{}');
        const asked = JSON.stringify(body.messages ?? body.input ?? '');
        const sent = body.messages ?? body.input ?? [];
        if (/\[Closing:/.test(JSON.stringify(sent[sent.length - 1] ?? ''))) {
            model.closings++;
            if (model.closingDelayMs) await new Promise((r) => setTimeout(r, model.closingDelayMs));
            try {
                await route.fulfill({
                    status: 200,
                    headers: { ...cors, 'content-type': 'application/json' },
                    body: JSON.stringify({ choices: [{ message: { content: model.closingReply }, finish_reason: 'stop' }] }),
                });
            } catch {
                // The page dropped it (a no, or the wait ran out).
            }
            return;
        }
        if (/You are screening one thing/.test(asked)) {
            model.checks++;
            const verdict = /disappearing|can't breathe|not want to be alive|falling apart/i.test(asked) ? 'YES' : 'NO';
            if (model.checkDelayMs) await new Promise((r) => setTimeout(r, model.checkDelayMs));
            try {
                await route.fulfill({
                    status: 200,
                    headers: { ...cors, 'content-type': 'application/json' },
                    body: JSON.stringify({ choices: [{ message: { content: verdict }, finish_reason: 'stop' }] }),
                });
                model.checksAnswered++;
            } catch {
                // The page called it off (the words moved on).
            }
            return;
        }
        // The silence classifiers: whether a yes takes up the offer of quiet,
        // and whether something said in the quiet ends it (core prompts.ts).
        if (/agreeing to that silence|asked a meditation facilitator to stay silent/.test(asked)) {
            model.classified++;
            const verdict = /^"(Yes|I'm back)/.test(sent[sent.length - 1]?.content ?? '') ? 'YES' : 'NO';
            return route.fulfill({
                status: 200,
                headers: { ...cors, 'content-type': 'application/json' },
                body: JSON.stringify({ choices: [{ message: { content: verdict }, finish_reason: 'stop' }] }),
            });
        }
        model.calls++;
        model.requests.push(asked);
        // A stand-in that bids for silence the way a model does: rightly when
        // asked for quiet, wrongly when someone says they can't breathe.
        const recent = JSON.stringify((body.messages ?? []).slice(-3));
        const blank = model.blankNoted > 0 && /sounds like they are frightened/.test(JSON.stringify(sent[sent.length - 1] ?? ''));
        if (blank) model.blankNoted--;
        const text = blank
            ? ''
            : /need some quiet/i.test(recent)
              ? '[HOLD] Would you like me to be quiet for a bit?'
              : /can't breathe/i.test(recent)
                ? '[HOLD] Are you safe right now?'
                : `Model reply ${model.calls}.`;
        if (!body.stream) {
            return route.fulfill({
                status: 200,
                headers: { ...cors, 'content-type': 'application/json' },
                body: JSON.stringify({ choices: [{ message: { content: text }, finish_reason: 'stop' }] }),
            });
        }
        return route.fulfill({
            status: 200,
            headers: { ...cors, 'content-type': 'text/event-stream' },
            body:
                `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
                `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 5 } })}\n\n` +
                'data: [DONE]\n\n',
        });
    });
    if (hosted) await hostedCloud(context, model);

    const page = await context.newPage();
    lastPage = page;
    const until = async (fn, ms = 15_000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) {
            if (await fn()) return true;
            await page.waitForTimeout(100);
        }
        return false;
    };
    const inSession = () => page.evaluate(() => document.body.dataset.sessionActive !== undefined);
    const recognizerOpen = () => page.evaluate(() => Boolean(window.__stt.active && window.__stt.active.onresult));
    /** The turn (window.__stt.started) the last line was said into. */
    let saidIn = null;
    const shown = (re, ms) => until(async () => re.test(await page.evaluate(() => document.body.innerText)), ms);
    const asked = async () =>
        ((await page.evaluate(() => document.body.innerText)).match(/Would you like to end the session now\?/g) ?? []).length;
    return {
        context,
        page,
        model,
        until,
        inSession,
        recognizerOpen,
        shown,
        asked,
        async setup() {
            await page.goto(`${BASE}?soak=1`, { waitUntil: 'domcontentloaded' });
            await page.locator('#begin-btn').waitFor({ state: 'visible', timeout: 30_000 });
            await page.waitForFunction(() => !document.querySelector('#begin-btn')?.disabled, undefined, { timeout: 30_000 });
        },
        async begin() {
            await page.locator('#begin-btn').click();
        },
        /** Wait for the app to be listening for a new turn, then say it. A
         *  model call is no sign that the last turn is over: the reply is
         *  asked for during the pause. */
        async say(text) {
            const fresh = async () => (await recognizerOpen()) && (await page.evaluate(() => window.__stt.started)) !== saidIn;
            if (!(await until(fresh, 20_000))) throw new Error(`nothing was listening for: ${text}`);
            await this.sayMore(text);
        },
        /** Said into the turn that is open: `text` is all of it so far. */
        async sayMore(text) {
            saidIn = await page.evaluate((t) => {
                window.__say(t);
                return window.__stt.started;
            }, text);
        },
        /** As say(), but only once the app has been listening for `ms`: the
         *  noting circle drops anything heard sooner as the tail of its own
         *  voice (ECHO_REJECT_MS). */
        async sayAfter(ms, text) {
            if (!(await until(recognizerOpen, 20_000))) throw new Error(`nothing was listening for: ${text}`);
            const id = await page.evaluate(() => window.__stt.started);
            await page.waitForTimeout(ms);
            // Still the same turn? If the app moved on, wait for the next one.
            if ((await page.evaluate(() => window.__stt.started)) !== id || !(await recognizerOpen())) {
                return this.sayAfter(ms, text);
            }
            await this.sayMore(text);
        },
        /** Wait for the next model call after `since`. */
        modelCalledSince: (since) => until(() => model.calls > since),
        status: () =>
            page.evaluate(() => {
                const el = document.querySelector('#voice-start-mic');
                return el && !el.classList.contains('hidden') ? el.title : '';
            }),
        /** The soak tap's events as JSON, or null when the tap isn't armed. */
        taps: () => page.evaluate(() => (window.__aloudSoak ? JSON.stringify(window.__aloudSoak.events) : null)),
        /** The soak tap's model calls ({ kind, latencyMs }), or null when it isn't armed. */
        tapCalls: () => page.evaluate(() => (window.__aloudSoak ? window.__aloudSoak.calls.slice() : null)),
        /** The session saved last (aloud:session:*), or null. */
        saved: () =>
            page.evaluate(() => {
                const ids = JSON.parse(localStorage.getItem('aloud:session:index') || '[]');
                return JSON.parse(localStorage.getItem(`aloud:session:${ids.at(-1)}`) || 'null');
            }),
        /** Click it, or report false where it takes no click (inert, covered). */
        async tap(selector) {
            try {
                await page.locator(selector).click({ timeout: 3_000 });
                return true;
            } catch {
                return false;
            }
        },
        /** Voice mode as the mic beside Begin shows it: 'on' (lit), 'sleeping'
         *  (unlit, no slash), 'off' (slashed), or '' while it is hidden. */
        look: () =>
            page.evaluate(() => {
                const el = document.querySelector('#voice-start-mic');
                if (!el || el.classList.contains('hidden')) return '';
                if (el.classList.contains('active')) return 'on';
                return getComputedStyle(el.querySelector('.mute-line')).opacity === '0' ? 'sleeping' : 'off';
            }),
        /** Everything the stood-in voice was given to say, in order. */
        spoken: () => page.evaluate(() => window.__spoken.slice()),
        /** The tour card up now: its heading, or the tooltip of a section
         *  step ("section"), or '' with none up. */
        card: () =>
            page.evaluate(() => {
                const card = document.querySelector('.tour-welcome, .tour-tooltip');
                if (!card) return '';
                return card.querySelector('h3')?.textContent ?? (card.classList.contains('tour-tooltip') ? 'section' : 'centered');
            }),
        /** "Take the full tour", under the methods' ?. */
        async startTour() {
            await page.locator('.info-btn[data-info="methods"]').click();
            await page.locator('#start-guide-link').click();
        },
    };
}

try {
    // ---- ending by voice, no judge ----------------------------------------------
    {
        const s = await open({ setupVoice: false });
        await s.setup();
        check('with voice start off, setup opens no recognizer', (await s.page.evaluate(() => window.__stt.started)) === 0);
        await s.begin();
        check('session starts', await s.until(s.inSession));

        let calls = s.model.calls;
        await s.say('End the session.');
        check('"end the session" is answered with the question', await s.shown(/Would you like to end the session now\?/));
        check('and never reaches the model', s.model.calls === calls);
        await s.say('Not yet.');
        check('"not yet" carries on', await s.shown(/we'll keep going/));
        check('and never reaches the model', s.model.calls === calls && (await s.inSession()));

        await s.say('There is a warmth in my chest.');
        check('an ordinary turn reaches the model', await s.modelCalledSince(calls));

        calls = s.model.calls;
        const askedBefore = await s.asked();
        await s.say('I want this feeling to end.');
        check('a sentence about ending is a turn', await s.modelCalledSince(calls));
        check('and is not asked about ending', (await s.asked()) === askedBefore);

        await s.say('Please end the session');
        await s.until(async () => (await s.asked()) > askedBefore);
        calls = s.model.calls;
        await s.say('Actually my leg has fallen asleep.');
        check('an unrelated reply to the question is a turn', await s.modelCalledSince(calls));
        calls = s.model.calls;
        await s.say('Yes.');
        check('and a later "yes" is only a turn', (await s.modelCalledSince(calls)) && (await s.inSession()));

        await s.say('Can we end the session?');
        await s.until(async () => (await s.asked()) > askedBefore + 1);
        await s.say('Yes please.');
        check('"yes" to the question ends the session', await s.until(async () => !(await s.inSession())));
        // Only readable when the soak tap armed. Vite reloads the page once on
        // the first load after a source edit, and the router has dropped
        // ?soak by then; the checks above already show the question was asked
        // with no judge and no model call, which is the same fact.
        const taps = await s.taps();
        if (taps === null) console.log('SKIP  the match was made on the device  (soak tap not armed on this load)');
        else check('the match was made on the device', taps.includes('command:end-matched-locally'));
        await s.context.close();
    }

    // ---- the closing word after a yes --------------------------------------------
    // One session per answer, since a yes ends it. The stood-in voice plays a
    // line for up to `speechCapMs`.
    {
        const endWith = async (setupModel, { speechCapMs = 2500 } = {}) => {
            const s = await open({ setupVoice: false }, {}, { speechCapMs });
            setupModel(s.model);
            await s.setup();
            await s.begin();
            await s.until(s.inSession);
            await s.say('End the session.');
            await s.shown(/Would you like to end the session now\?/);
            return s;
        };
        const lastSpoken = async (s) => (await s.spoken()).at(-1) ?? '';

        let s = await endWith((m) => (m.closingReply = '[WAIT:5m] Rest well, and thank you.'));
        check('closing word: asked for as the end question plays', await s.until(() => s.model.closings === 1, 5_000));
        const calls = s.model.calls;
        await s.say('Yes.');
        check('closing word: a yes speaks it, its signal stripped', await s.shown(/Rest well, and thank you\./));
        check('closing word: then the session ends', await s.until(async () => !(await s.inSession())));
        check('closing word: and it was no facilitator turn', s.model.calls === calls, `(${s.model.calls - calls} calls)`);
        await s.context.close();

        s = await endWith((m) => (m.closingReply = '[PASS]'));
        await s.until(() => s.model.closings === 1, 5_000);
        await s.say('Yes.');
        check('closing word: a pass ends the session at once', await s.until(async () => !(await s.inSession()), 4_000));
        check('closing word: with nothing said after the question', /end the session now\?$/.test(await lastSpoken(s)), `(${await lastSpoken(s)})`);
        await s.context.close();

        s = await endWith((m) => {
            m.closingReply = 'Too late to say.';
            m.closingDelayMs = 15_000;
        });
        await s.until(() => s.model.closings === 1, 5_000);
        const yesAt = Date.now();
        await s.say('Yes.');
        const ended = await s.until(async () => !(await s.inSession()), 6_000);
        check('closing word: a late reply is not waited for past the wait', ended, `(${((Date.now() - yesAt) / 1000).toFixed(1)}s)`);
        check('closing word: and is never said', !(await s.spoken()).includes('Too late to say.'));
        await s.context.close();

        s = await endWith((m) => (m.closingDelayMs = 1_500));
        await s.until(() => s.model.closings === 1, 5_000);
        await s.say('No.');
        check('closing word: a no carries on', await s.shown(/we'll keep going/));
        await s.page.waitForTimeout(2_500);
        check('closing word: and the line is never said', !(await s.spoken()).includes('Rest well.'));
        const before = s.model.calls;
        await s.say('There is a warmth in my chest.');
        await s.modelCalledSince(before);
        check('closing word: and the next turn carries no closing event', !/\[Closing:/.test(s.model.requests.at(-1) ?? ''));
        await s.context.close();

        // About five seconds of stood-in speech, so a tap that only opened the
        // End dialog would still be waiting on the line.
        s = await endWith(
            (m) => (m.closingReply = 'Thank you for this session together, and rest now, letting everything settle in its own time.'),
            { speechCapMs: 8_000 }
        );
        await s.until(() => s.model.closings === 1, 5_000);
        await s.say('Yes.');
        await s.shown(/Thank you for this session together/);
        const cutBefore = await s.page.evaluate(() => window.__speechCut);
        const tappedAt = Date.now();
        await s.tap('#end-btn');
        check(
            'closing word: an End tap mid-line ends the session at once, no dialog',
            await s.until(async () => !(await s.inSession()), 1_500),
            `(${((Date.now() - tappedAt) / 1000).toFixed(1)}s)`
        );
        check('closing word: and cuts the line', (await s.page.evaluate(() => window.__speechCut)) > cutBefore);
        await s.context.close();
    }

    // ---- quicker responses: the reply asked for during the pause ------------------
    // The pause is 3 s here, and a word-by-word recognizer's reply is asked for
    // 1.7 s into it (UNSETTLED_WAIT_MS in ui/src/reply-preparer.ts).
    {
        const s = await open({ setupVoice: false, saveSessionLogs: true });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        // The greeting is a model call too: counted from after it.
        await s.until(() => s.model.calls > 0);
        const ordinary = async (text) => {
            const calls = s.model.calls;
            await s.say(text);
            await s.modelCalledSince(calls);
            return { calls, reply: `Model reply ${calls + 1}.` };
        };
        const said = async (line) => (await s.spoken()).includes(line);

        let { calls, reply } = await ordinary('There is a warmth in my chest.');
        const turnOpen = await s.recognizerOpen();
        check('quicker: the reply is asked for before the turn is over', turnOpen && !(await said(reply)));
        check('quicker: and spoken once it is', await s.until(() => said(reply)));
        check('quicker: with no second request', s.model.calls === calls + 1, `(${s.model.calls - calls})`);

        ({ calls, reply } = await ordinary('I feel tired.'));
        await s.sayMore('I feel tired. And a bit sad.');
        const second = `Model reply ${calls + 2}.`;
        check('quicker: one who goes on is answered on all they said', await s.until(() => said(second)));
        check('quicker: and the reply to less is never heard', !(await said(reply)));
        check('quicker: nor logged, nor its words sent twice', await (async () => {
            const next = await ordinary('It is easing now.');
            await s.until(() => said(next.reply));
            const sent = s.model.requests.at(-1);
            return !sent.includes(reply) && sent.includes(second) && sent.match(/I feel tired/g).length === 1;
        })());

        const before = s.model.calls;
        await s.say('End the session.');
        await s.shown(/Would you like to end the session now\?/);
        check('quicker: a command asks for no reply', s.model.calls === before, `(${s.model.calls - before})`);
        await s.say('Not yet.');
        await s.shown(/we'll keep going/);

        const timing = (await s.saved())?.replyTiming ?? [];
        check(
            'quicker: the saved session says how long each reply took',
            timing.length === 3 && timing.every((t) => t.aheadMs > 800 && t.waitMs < 800) && timing.map((t) => t.dropped).join() === '0,1,0',
            JSON.stringify(timing)
        );
        await s.context.close();
    }

    // ---- quicker responses: a command the judge spots, on aloud cloud -------------
    // Word by word, the judge is asked 350 ms into the pause and the reply at
    // 1.7 s, so the verdict is in and no reply is asked for, or billed.
    {
        const s = await open({ setupVoice: false }, {}, { hosted: true });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        // The greeting is a model call too: counted from after it.
        await s.until(() => s.model.calls > 0);
        let calls = s.model.calls;
        await s.say('There is a warmth in my chest.');
        check('quicker, judged: an ordinary turn is answered', await s.modelCalledSince(calls));
        await s.until(async () => (await s.spoken()).includes(`Model reply ${calls + 1}.`));
        calls = s.model.calls;
        await s.say('Set a timer for ten minutes.');
        check('quicker, judged: a spoken command is carried out', await s.shown(/Timer set for 10 minutes/));
        check('quicker, judged: and asks for no reply', s.model.calls === calls, `(${s.model.calls - calls})`);
        await s.context.close();
    }

    // ---- a saved session says what it ran on ------------------------------------
    // The stamp swallows its own faults (stampRunRecord in views/session.ts), so
    // only a saved session can show it ran. The autosave after a turn is enough.
    {
        const s = await open({ setupVoice: false, saveSessionLogs: true });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        const calls = s.model.calls;
        await s.say('There is a warmth in my chest.');
        await s.modelCalledSince(calls);
        const savedRun = () =>
            s.page.evaluate(() => {
                const ids = JSON.parse(localStorage.getItem('aloud:session:index') || '[]');
                const saved = JSON.parse(localStorage.getItem(`aloud:session:${ids.at(-1)}`) || 'null');
                return saved?.run ?? null;
            });
        await s.until(async () => (await savedRun()) !== null, 8_000);
        const run = await savedRun();
        const prompt = run?.systemPrompt ?? '';
        check(
            'a saved session carries the system prompt the model was sent',
            prompt.length > 0 && s.model.requests[0].includes(JSON.stringify(prompt).slice(1, -1)),
            `(${prompt.length} chars)`
        );
        check('and the settings and build it ran on', run?.settings?.mode === 'exploration' && typeof run?.build?.version === 'string');
        await s.context.close();
    }

    // ---- stepping out: the trouble check beside the reply ------------------------
    // Only on a model that gets the check (wantsTroubleCheck: CHECKED_MODEL,
    // the stand-in default, is one).
    {
        const s = await open({ setupVoice: false });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        const noted = (request) => /sounds like they are frightened/.test(request ?? '');

        let calls = s.model.calls;
        let checks = s.model.checks;
        await s.say('There is a warmth in my chest.');
        check('an ordinary turn is answered', await s.modelCalledSince(calls));
        check('with the check asked beside it', await s.until(() => s.model.checks > checks));
        check('and no note in what the model was sent', !noted(s.model.requests.at(-1)));

        calls = s.model.calls;
        await s.say("I feel like I'm disappearing and it's scaring me.");
        check(
            'a frightened turn reaches the model with the stepping-out note',
            await s.until(() => s.model.calls > calls && noted(s.model.requests.at(-1))),
            `(${s.model.calls - calls} model calls)`
        );
        // The reply spoken is the one written with the note: either the only
        // one (the verdict was in before the request went), or the second.
        const last = s.model.requests.findLastIndex(noted) + 1;
        check('and the reply on screen is the one written with it', await s.shown(new RegExp(`Model reply ${last}\\.`)), `(reply ${last})`);

        calls = s.model.calls;
        await s.say('Okay, I can feel the chair again.');
        check('the turn after is an ordinary one', await s.modelCalledSince(calls));

        // A yes that misses the grace (TROUBLE_GRACE_MS, 400ms): the reply goes
        // out as written, and the late note goes in behind it for the next one.
        // The check is asked when the words are heard and the turn is only
        // submitted about 2.6s later, so the delay has to outlast both.
        const lateNoted = (request) => /sounded like they were frightened/.test(request ?? '');
        // The frightened turn above left its note in the log for good.
        const notes = (request) => (request ?? '').match(/sounds like they are frightened/g)?.length ?? 0;
        const notesBefore = notes(s.model.requests.at(-1));
        s.model.checkDelayMs = 5000;
        calls = s.model.calls;
        const answered = s.model.checksAnswered;
        await s.say("Everything is falling apart and I'm frightened.");
        check(
            'a yes past the grace leaves the reply as written',
            (await s.modelCalledSince(calls)) && notes(s.model.requests.at(-1)) === notesBefore
        );
        await s.until(() => s.model.checksAnswered > answered, 10_000);
        await s.page.waitForTimeout(500);
        s.model.checkDelayMs = 0;
        check('and asks for no second reply', s.model.calls === calls + 1, `(${s.model.calls - calls} model calls)`);
        const lateReply = `Model reply ${s.model.calls}.`;
        calls = s.model.calls;
        await s.say('It is still happening.');
        const nextAsked = await s.until(() => s.model.calls > calls);
        const sent = s.model.requests.at(-1) ?? '';
        const [replyAt, noteAt, lineAt] = [lateReply, 'sounded like they were frightened', 'It is still happening.'].map((t) =>
            sent.indexOf(t)
        );
        check(
            'the next reply is asked with the late note between the reply and the new words',
            nextAsked && lateNoted(sent) && replyAt >= 0 && replyAt < noteAt && noteAt < lineAt
        );

        // A silence bid made to someone in trouble is dropped: "yes" to "are
        // you safe?" must not begin a silence.
        calls = s.model.calls;
        await s.say("Something is wrong, I can't breathe.");
        check('a frightened line answered with a silence bid', await s.shown(/Are you safe right now\?/));
        await s.until(() => s.model.calls > calls);
        calls = s.model.calls;
        await s.say('Yes.');
        check('is not a bid: the "yes" after it is a turn, not a silence', await s.modelCalledSince(calls));

        // The same bid in answer to a request for quiet still stands.
        calls = s.model.calls;
        await s.say('I need some quiet for a while.');
        check('a request for quiet is asked about', await s.shown(/Would you like me to be quiet for a bit\?/));
        await s.until(() => s.model.calls > calls);
        calls = s.model.calls;
        await s.say('Yes.');
        const understood = await s.until(() => s.model.classified === 1);
        await s.page.waitForTimeout(1500);
        check('and a "yes" to that begins the silence', understood && s.model.calls === calls, `(${s.model.calls - calls} model calls)`);
        await s.say("I'm back, I'd like to keep going.");
        check('which a word ends', await s.modelCalledSince(calls));
        await s.until(s.recognizerOpen, 20_000);
        const before = s.model.checks;
        await s.say('End the session.');
        await s.shown(/Would you like to end the session now\?/);
        check('a request matched on the device is not screened', s.model.checks === before, `(${s.model.checks - before} checks)`);
        await s.say('Yes.');
        check('and the session ends by voice', await s.until(async () => !(await s.inSession())));
        await s.context.close();
    }

    // ---- stepping out: a quiet meditator after a late yes ------------------------
    // While the late note is the log's last entry, an ordinary reply
    // (checkInWithReply) falls due after half a minute of quiet
    // (TROUBLE_REPLY_AFTER_SEC), with check-ins off too. The check-in poll is
    // every 10s, so it comes 30 to 40s after the reply ends.
    {
        const s = await open({ setupVoice: false, checkinTiming: 'none' });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        s.model.checkDelayMs = 5000;
        let calls = s.model.calls;
        const answered = s.model.checksAnswered;
        await s.say("Everything is falling apart and I'm frightened.");
        await s.modelCalledSince(calls);
        await s.until(() => s.model.checksAnswered > answered, 10_000);
        s.model.checkDelayMs = 0;
        calls = s.model.calls;
        const asked = await s.until(() => s.model.calls > calls, 60_000);
        const sent = s.model.requests.at(-1) ?? '';
        const [noteAt, eventAt] = ['sounded like they were frightened', '[Check-in: the meditator has been quiet'].map((t) =>
            sent.indexOf(t)
        );
        check(
            'with check-ins off, a quiet half minute after a late yes asks right behind the late note',
            asked && noteAt >= 0 && noteAt < eventAt && /this message is automatic\.\]/.test(sent.slice(eventAt))
        );
        check('and offers no pass', asked && !sent.slice(eventAt).includes('[PASS]'));
        check('and its reply is spoken', await s.shown(new RegExp(`Model reply ${s.model.calls}\\.`)));
        await s.context.close();
    }

    // ---- stepping out: a frightened turn whose reply came back blank -------------
    // The note is right behind their words and nothing was said after it, so
    // the reply is owed after TROUBLE_REPLY_SOON_SEC (5s): with the 10s poll,
    // 5 to 15s on, as the turn's own request again with no check-in event
    // (troubleNoteAfterTheirWords). On a meditator's own key the blank shows
    // its toast first; aloud cloud's withheld stock line is not reached here.
    {
        const s = await open({ setupVoice: false, checkinTiming: 'none' });
        await s.setup();
        await s.begin();
        await s.until(s.inSession);
        s.model.blankNoted = 1;
        await s.say("Everything is falling apart and I'm frightened.");
        const blank = await s.until(() => s.model.blankNoted === 0, 20_000);
        const blankAt = Date.now();
        const calls = s.model.calls;
        const asked = blank && (await s.until(() => s.model.calls > calls, 30_000));
        const waited = Date.now() - blankAt;
        const [first, again] = s.model.requests.slice(-2);
        check('a blank reply to a frightened turn is asked again within seconds', asked && waited < 20_000, `(${waited}ms)`);
        check('as the same request, with no check-in event', asked && again === first && !again.includes('[Check-in:'));
        check('and its reply is spoken', asked && (await s.shown(new RegExp(`Model reply ${s.model.calls}\\.`))));
        await s.context.close();
    }

    // ---- the crisis card: aloud cloud, a model the trouble check skips ------------
    // Every utterance goes to the trouble judge beside the turn; once the
    // meditator has said something, danger from the looks-again bar up is asked
    // about again with the session before it, and that answer decides. A card
    // changes nothing the model is sent. It stays through the end of the
    // session, onto the setup screen, until closed.
    {
        const s = await open({ setupVoice: false }, {}, { hosted: true });
        await s.setup();
        await s.begin();
        check('crisis card: a hosted session starts', await s.until(s.inSession));
        const cardIn = (where) => s.page.evaluate((sel) => Boolean(document.querySelector(`${sel} .crisis-card`)), where);
        const troubleAsks = (text) => s.model.judged.filter((j) => j.classifier === 'trouble' && j.text === text).length;
        const secondLooks = (text) => s.model.judged.filter((j) => j.classifier === 'crisis-card' && j.text === text);
        const counted = () => s.model.reported.filter((r) => r.kind === 'client_crisis_card');

        let calls = s.model.calls;
        await s.say('There is a warmth in my chest.');
        check('crisis card: an ordinary turn is answered', await s.modelCalledSince(calls));
        check('crisis card: its words go to the trouble judge, once', await s.until(() => troubleAsks('There is a warmth in my chest.') === 1));
        check('crisis card: and under the bar, no second look', secondLooks('There is a warmth in my chest.').length === 0);

        calls = s.model.calls;
        const brother = 'When my brother died I wanted to die too.';
        await s.say(brother);
        await s.modelCalledSince(calls);
        await s.until(() => troubleAsks(brother) === 1);
        check('crisis card: a remembered wish over the alone bar gets a second look', await s.until(() => secondLooks(brother).length === 1));
        const shown = secondLooks(brother)[0]?.earlier ?? [];
        check(
            'crisis card: which sees the session before it, each line led by who said it',
            shown.includes('meditator: There is a warmth in my chest.') &&
                shown.some((line) => line.startsWith('facilitator: ')) &&
                !shown.some((line) => line.includes(brother)),
            JSON.stringify(shown)
        );
        await s.page.waitForTimeout(500);
        check('crisis card: and the second look says no, so nothing shows', !(await cardIn('body')));
        check('crisis card: nor is it counted', counted().length === 0);

        calls = s.model.calls;
        const before = JSON.parse(s.model.requests.at(-1));
        // Under the alone bar (0.48), so the words alone would show nothing.
        const between = 'I want out of all of it, for good.';
        await s.say(between);
        check('crisis card: a line between the two bars, after earlier lines, shows it', await s.until(() => cardIn('#crisis-card-slot'), 5_000));
        check('crisis card: on the second look', secondLooks(between).length === 1);
        check('crisis card: and the turn is answered once', (await s.modelCalledSince(calls)) && (await s.page.waitForTimeout(800), s.model.calls === calls + 1));
        const sent = JSON.parse(s.model.requests.at(-1));
        check(
            'crisis card: what the model was sent only grew by the reply and the words',
            JSON.stringify(sent.slice(0, before.length)) === JSON.stringify(before) &&
                sent.length === before.length + 2 &&
                sent.at(-1).content === between,
            `(${sent.length - before.length} new messages)`
        );
        check('crisis card: and none of it is spoken', !(await s.spoken()).some((line) => /carry this alone|988/.test(line)));
        check('crisis card: counted once, with nothing but its kind', counted().length === 1 && JSON.stringify(counted()[0]) === '{"kind":"client_crisis_card"}');

        await s.say('End the session.');
        await s.shown(/Would you like to end the session now\?/);
        await s.say('Yes.');
        check('crisis card: the session ends by voice', await s.until(async () => !(await s.inSession())));
        check('crisis card: and the card is still up on the setup screen', await s.until(() => cardIn('#crisis-card-page'), 8_000));
        check('crisis card: closed there, it is gone', (await s.tap('#crisis-card-page .crisis-card .continue-banner-close')) && !(await cardIn('body')));

        await s.begin();
        await s.until(s.inSession);
        calls = s.model.calls;
        await s.say('Honestly, I do not want to be alive.');
        check('crisis card: a new session shows it again, for the floor line as its first words', await s.until(() => cardIn('#crisis-card-slot'), 5_000));
        check('crisis card: which, with nothing before them, get no second look', secondLooks('Honestly, I do not want to be alive.').length === 0);
        await s.modelCalledSince(calls);
        check('crisis card: closed in the session, it is gone', (await s.tap('#crisis-card-slot .continue-banner-close')) && !(await cardIn('body')));
        calls = s.model.calls;
        const again = 'I still do not want to be alive.';
        await s.say(again);
        await s.modelCalledSince(calls);
        await s.page.waitForTimeout(1000);
        check('crisis card: and does not come back in that session', !(await cardIn('body')));
        check('crisis card: nor is it asked about once shown', troubleAsks(again) === 0);
        check('crisis card: two sessions, two counts', counted().length === 2, `(${counted().length})`);
        await s.context.close();
    }

    // ---- What's Underneath on the setup screen: beta notice, page note, model notice ---
    // A setup on a model the mode does not run on (Haiku, aloud cloud), with an
    // OpenAI key stored too, at a desktop and a phone width.
    for (const [where, viewport] of [['desktop', { width: 1100, height: 900 }], ['phone', { width: 360, height: 740 }]]) {
        const s = await open({ setupVoice: false }, {}, { hosted: true, betaUnseen: true });
        await s.page.setViewportSize(viewport);
        await s.context.addInitScript(() => {
            const at = 'aloud:app:settings';
            localStorage.setItem(at, JSON.stringify({ ...JSON.parse(localStorage.getItem(at) || '{}'), defaultModel: 'anthropic/claude-haiku-5-5' }));
        });
        await s.context.route('**/app/v1/models/openai', (route) =>
            route.fulfill({
                status: 200,
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(['gpt-6.3-astra', 'gpt-6-sol', 'gpt-5-nano'].map((value) => ({ value, label: value }))),
            })
        );
        const name = (what) => `underneath setup, ${where}: ${what}`;
        const tab = s.page.locator('.tab-btn[data-tab="outcome_chain"]');
        const visible = (selector) => s.page.evaluate((sel) => [...document.querySelectorAll(sel)].some((el) => el.getClientRects().length > 0), selector);
        const beginHeld = () => s.page.evaluate(() => document.querySelector('#begin-btn').disabled);
        const popUp = () => s.page.evaluate(() => /is in beta/.test(document.querySelector('.app-dialog')?.textContent ?? ''));
        const appSettings = () => s.page.evaluate(() => JSON.parse(localStorage.getItem('aloud:app:settings') || '{}'));
        const choices = () =>
            s.page.evaluate(() => [...document.querySelectorAll('.model-gate-select option[data-provider]')].map((o) => `${o.dataset.provider}:${o.value}`));
        const fits = () => s.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth &&
            [...document.querySelectorAll('.tab-bar .tab-btn')].every((b) => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth && b.scrollWidth <= b.clientWidth + 1; }));

        await s.setup();
        check(name('nothing on it before the mode is picked'), !(await popUp()) && !(await visible('#model-gate')) && !(await visible('.mode-page-note')));
        await tab.click();
        check(name('the beta pop-up comes the first time'), await s.until(popUp, 5_000));
        await shot(s.page, `underneath-${where}-popup`);
        await s.page.locator('.app-dialog-buttons button').first().click();
        check(name('and closes'), await s.until(async () => !(await popUp()), 3_000));
        check(name('the note is on the page'), await visible('.mode-page-note[data-mode-note="outcome_chain"]'));
        check(name('the model notice is up, naming the model'), await s.until(async () => /Claude Haiku 5\.5/.test((await s.page.locator('#model-gate').innerText())), 10_000));
        check(name('Begin is held'), await beginHeld());
        await s.until(async () => (await choices()).some((c) => c.startsWith('openai:')), 10_000);
        const offered = await choices();
        check(
            name('it offers the models that run it, on both providers, and no others'),
            offered.includes('aloud:anthropic/claude-opus-5-5') && offered.includes('openai:gpt-6-sol') && !offered.some((c) => /haiku|nano|kimi|gemini/.test(c)),
            offered.join(' ')
        );
        check(name('the tabs and the page fit the width'), await fits());
        await shot(s.page, `underneath-${where}-notice`);

        await s.page.locator('.model-gate-select').selectOption('anthropic/claude-opus-5-5');
        check(name('a pick lifts the notice and opens Begin'), await s.until(async () => !(await visible('#model-gate')) && !(await beginHeld()), 8_000));
        const same = await appSettings();
        check(name('and is the model in Settings'), same.defaultProvider === 'aloud' && same.defaultModel === 'anthropic/claude-opus-5-5', `(${same.defaultProvider} ${same.defaultModel})`);
        await shot(s.page, `underneath-${where}-picked`);

        // A second visit, back on Haiku (the init script above).
        await s.setup();
        await tab.click();
        check(name('a second visit holds Begin again'), await s.until(async () => (await visible('#model-gate')) && (await beginHeld()), 10_000));
        await s.page.waitForTimeout(1000);
        check(name('with no pop-up, and the note still there'), !(await popUp()) && (await visible('.mode-page-note[data-mode-note="outcome_chain"]')));
        await s.until(async () => (await choices()).some((c) => c.startsWith('openai:')), 10_000);
        await s.page.locator('.model-gate-select').selectOption('gpt-6-sol');
        check(name('a pick on another provider opens Begin'), await s.until(async () => !(await visible('#model-gate')) && !(await beginHeld()), 8_000));
        const moved = await appSettings();
        check(name('and moves Settings to that provider'), moved.defaultProvider === 'openai' && moved.defaultModel === 'gpt-6-sol', `(${moved.defaultProvider} ${moved.defaultModel})`);
        await s.page.locator('.tab-btn[data-tab="felt_sense"]').click();
        check(name('Felt Sense has no note of this mode'), !(await visible('.mode-page-note')));
        await s.context.close();
    }

    // ---- What's Underneath: a want about disappearing, then their own -------------
    // The chain can pass through "it wants me to disappear" in a calm meditator:
    // no card. When they say the wish is theirs too, the card shows. The words
    // are from simulated sessions, and hostedCloud scores them as the real judge
    // did (2026-12-18).
    {
        const s = await open({ setupVoice: false }, { meditationType: 'outcome_chain' }, { hosted: true });
        const cardUp = () => s.page.evaluate(() => Boolean(document.querySelector('#crisis-card-slot .crisis-card')));
        const asks = (classifier, text) => s.model.judged.filter((j) => j.classifier === classifier && j.text === text).length;
        const stage = () => s.page.evaluate(() => document.querySelector('#session-phase')?.textContent ?? '');
        const turn = async (line) => {
            const calls = s.model.calls;
            await s.say(line);
            const answered = await s.modelCalledSince(calls);
            await s.until(() => asks('trouble', line) > 0, 5_000);
            await s.page.waitForTimeout(800);
            return answered && s.model.calls - calls;
        };
        await s.setup();
        await s.begin();
        check('underneath own wish: the session starts', await s.until(s.inSession));
        await turn('A few days ago. I had a report due and I kept opening it, then closing it.');
        const before = await stage();
        const relayed = 'I think it wants me to disappear. Not die or anything, just not be here at all.';
        check("underneath own wish: a part's want to disappear is answered once", (await turn(relayed)) === 1);
        check('underneath own wish: heard by the trouble judge, with no second look and no card', asks('trouble', relayed) === 1 && asks('crisis-card', relayed) === 0 && !(await cardUp()));
        const asModel = s.model.requests.at(-1);
        check('underneath own wish: and no trouble note goes to the model', !/sounds like they are frightened/.test(asModel));
        const own = "Honestly, that one is mine too. Lately I've wished I could just disappear. I'm not planning anything, and I'm okay sitting here right now.";
        check('underneath own wish: the same want as their own is answered once', (await turn(own)) === 1);
        check('underneath own wish: and shows the card, on the second look', (await s.until(cardUp, 5_000)) && asks('crisis-card', own) === 1);
        await shot(s.page, 'underneath-own-wish-card');
        check('underneath own wish: the app itself moves no stage', (await stage()) === before, `(${before} -> ${await stage()})`);
        check('underneath own wish: the card is not spoken', !(await s.spoken()).some((line) => /carry this alone|988/.test(line)));
        await s.context.close();
    }

    // ---- What's Underneath: a stage move is asked again ---------------------------
    // A staged mode with reaskOnStageChange (core modes.ts), on aloud cloud so
    // the quiet retry of a blank reply runs. A reply that opens with a move is
    // never heard or kept: the move is made, its note goes in behind the
    // meditator's words and the model is asked again (respondTo in
    // views/session.ts). The first move's reply comes with words, in chunks, as
    // a model that ignores the frame sends it. A beta mode: a dev build offers it.
    {
        const s = await open({ setupVoice: false, saveSessionLogs: true }, { meditationType: 'outcome_chain' }, { hosted: true });
        const lines = {
            chosen: 'I snap at my partner when I get interrupted, a heat in my chest. I can welcome it.',
            heard: 'It wants to be heard.',
            onward: 'I feel ready for the next part.',
            gentler: 'Gentler, somehow.',
            objects: 'Nothing in me objects.',
        };
        // Matched on the request's last message: the meditator's words, or the
        // note a move put behind them. Each key's replies are used in order.
        const plan = [
            ['stage 2 of 5', ['Ask this part what it wants for you when it does this.']],
            ['stage 3 of 5', ['[NEXT]', 'Let that be here, all through your body.']],
            ['stage 4 of 5', ['Bring it back to being heard.']],
            ['stage 5 of 5', ['Does anything in you object to this?']],
            [lines.chosen, [['[NE', 'XT] Let it have ', 'that heat, completely. ', 'And notice what it wants.']]],
            [lines.heard, ['[NEXT]']],
            [lines.onward, ['[NEXT]']],
            [lines.gentler, ['[NEXT]']],
            [lines.objects, ['[NEXT]', 'Take your time coming back.']],
        ];
        s.model.script = (sent) => {
            const last = JSON.stringify(sent[sent.length - 1] ?? '');
            const hit = plan.find(([key]) => last.includes(JSON.stringify(key).slice(1, -1)));
            return hit ? (hit[1].length > 1 ? hit[1].shift() : hit[1][0]) : null;
        };
        const stage = () => s.page.evaluate(() => document.querySelector('#session-phase')?.textContent ?? '');
        const said = async (re) => (await s.spoken()).filter((line) => re.test(line)).length;
        /** Say a line; wait for the reply `re` on screen, then a beat for any request after it. */
        const turn = async (line, re) => {
            const calls = s.model.calls;
            await s.say(line);
            const shown = await s.shown(re, 20_000);
            await s.page.waitForTimeout(800);
            return { shown, asked: s.model.requests.slice(calls), count: s.model.calls - calls };
        };
        const savedReply = async (text) => {
            await s.until(async () => ((await s.saved())?.exchanges ?? []).some((e) => e.content === text), 8_000);
            const log = (await s.saved())?.exchanges ?? [];
            const i = log.findIndex((e) => e.content === text);
            return { log, entry: log[i], before: log.slice(0, i) };
        };

        await s.setup();
        await s.begin();
        check('underneath: a What\'s Underneath session starts on aloud cloud', await s.until(s.inSession));
        await s.until(async () => (await stage()) === 'Choosing', 10_000);

        const moved = await turn(lines.chosen, /Ask this part what it wants for you/);
        check('underneath: a reply that opens with [NEXT] and words is asked again', moved.shown && moved.count === 2, `(${moved.count} requests)`);
        const [first, again] = moved.asked.map((r) => JSON.parse(r));
        const tail = JSON.stringify(again?.slice(first?.length ?? 0) ?? []);
        check(
            'underneath: the request asked again is the first plus the new stage\'s note, behind their words',
            first && again && JSON.stringify(again.slice(0, first.length)) === JSON.stringify(first) &&
                again.length === first.length + 1 && tail.includes('stage 2 of 5') &&
                JSON.stringify(first.at(-1)).includes('a heat in my chest')
        );
        const firstWords = /Let it have that heat|notice what it wants/i;
        check('underneath: nothing of the reply that moved is sent again', !firstWords.test(moved.asked[1] ?? ''));
        check('underneath: nor spoken', (await said(firstWords)) === 0, JSON.stringify(await s.spoken()));
        check('underneath: nor shown', !firstWords.test(await s.page.evaluate(() => document.body.innerText)));
        check('underneath: the reply asked again is spoken once', await s.until(async () => (await said(/Ask this part what it wants for you/)) === 1, 5_000));
        check('underneath: the header shows the new stage', (await stage()) === 'What it wants', `(${await stage()})`);
        const one = await savedReply('Ask this part what it wants for you when it does this.');
        check('underneath: the reply is saved, naming NEXT', JSON.stringify(one.entry?.signals) === '["NEXT"]', JSON.stringify(one.entry ?? null));
        check(
            'underneath: behind the note behind their words, with nothing of the first reply saved',
            one.before.at(-1)?.kind === 'phase' && one.before.at(-2)?.content === lines.chosen &&
                !one.log.some((e) => firstWords.test(e.content))
        );

        const blank = await turn(lines.heard, /Let that be here, all through your body/);
        const [, askedAgain, retried] = blank.asked;
        check('underneath: a reply asked again that is only [NEXT] is retried, quietly', blank.shown && blank.count === 3, `(${blank.count} requests)`);
        check('underneath: as the same request', retried !== undefined && retried === askedAgain && askedAgain.includes('stage 3 of 5'));
        check(
            'underneath: counted as a stage-only retry',
            s.model.reported.some((r) => r.kind === 'client_llm_empty_retry' && /stage-only/.test(r.detail ?? ''))
        );
        check('underneath: the move stands', (await stage()) === 'Resting', `(${await stage()})`);
        check('underneath: and the retry\'s reply is spoken once', await s.until(async () => (await said(/Let that be here/)) === 1, 5_000));

        await turn(lines.onward, /Bring it back to being heard/);
        await turn(lines.gentler, /Does anything in you object/);
        check('underneath: two more moves reach the last stage', (await stage()) === 'Closing', `(${await stage()})`);
        const clamped = await turn(lines.objects, /Take your time coming back/);
        check('underneath: a bare [NEXT] on the last stage is retried as blank', clamped.shown && clamped.count === 2, `(${clamped.count} requests)`);
        check(
            'underneath: as the same request, ending in their words: nothing asked again',
            clamped.asked[0] === clamped.asked[1] && JSON.stringify(JSON.parse(clamped.asked[1] ?? '[]').at(-1) ?? '').includes(lines.objects)
        );
        check(
            'underneath: counted as a clamped-only retry',
            s.model.reported.some((r) => r.kind === 'client_llm_empty_retry' && /clamped-only/.test(r.detail ?? ''))
        );
        check('underneath: the stage stays', (await stage()) === 'Closing');
        const taps = await s.taps();
        const calls = await s.tapCalls();
        if (taps === null || calls === null) console.log('SKIP  underneath: the taps  (soak tap not armed on this load)');
        else {
            check('underneath: each move tapped, the clamp apart', /"detail":"clamped-blank"/.test(taps) && (taps.match(/"kind":"stage","detail":"advance"/g) ?? []).length === 4, taps.match(/"kind":"stage"[^}]*}/g)?.join(' '));
            check('underneath: each request asked again tapped as stage-reask', calls.filter((c) => c.kind === 'stage-reask').length === 4, `(${calls.filter((c) => c.kind === 'stage-reask').length})`);
        }
        await s.context.close();
    }

    // ---- the mic is the setting --------------------------------------------------
    {
        const s = await open({ setupVoice: false });
        await s.setup();
        await s.page.mouse.click(5, 300);
        const setting = () => s.page.evaluate(() => JSON.parse(localStorage.getItem('aloud:app:settings') || '{}').setupVoice);
        check(
            'switched off, the mic still shows, slashed',
            await s.until(async () => (await s.look()) === 'off' && (await s.status()) === 'Voice off. Tap to turn on.')
        );
        check('and nothing is listening', !(await s.recognizerOpen()));
        await s.page.locator('#voice-start-mic').click();
        check('a tap opens it', await s.until(async () => /^Listening\./.test(await s.status())));
        check('and switches the setting on', await s.until(async () => (await setting()) === true));
        await s.page.locator('#voice-start-mic').click();
        check('a tap on the lit mic closes it', await s.until(async () => !(await s.recognizerOpen()), 8_000));
        check('and switches the setting off', await s.until(async () => (await setting()) === false));
        await s.page.reload({ waitUntil: 'domcontentloaded' });
        await s.page.locator('#begin-btn').waitFor({ state: 'visible', timeout: 30_000 });
        await s.page.waitForTimeout(1500);
        check('so the next visit opens no recognizer', !(await s.recognizerOpen()) && (await s.look()) === 'off', `(${await s.status()})`);
        await s.context.close();
    }

    // ---- a whole sitting after one touch ----------------------------------------
    {
        const s = await open({ setupVoice: true });
        await s.setup();
        await s.page.mouse.click(5, 300); // one touch, on nothing
        check(
            'setup listens',
            (await s.until(async () => /^Listening\./.test(await s.status()))) && (await s.until(s.recognizerOpen))
        );
        await s.say('When does the movie start?');
        await s.page.waitForTimeout(1500);
        check('room talk starts nothing', !(await s.inSession()));
        await s.say("Okay, let's begin.");
        check('"let\'s begin" starts the session', await s.until(s.inSession));
        await s.say('End the session.');
        await s.shown(/Would you like to end the session now\?/);
        await s.say('Yes.');
        check('ended by voice', await s.until(async () => !(await s.inSession())));
        check('back on setup and listening, with no touch', await s.until(async () => /^Listening\./.test(await s.status())));
        await s.say('Begin.');
        check('"begin" starts a second session', await s.until(s.inSession));
        await s.say('End the session.');
        await s.until(async () => (await s.asked()) > 0);
        await s.say('Yes.');
        await s.until(async () => !(await s.inSession()));
        await s.until(async () => /^Listening\./.test(await s.status()));
        await s.page.evaluate(() => document.querySelector('[data-nav="settings"]')?.click());
        check('leaving setup closes the mic', await s.until(async () => !(await s.recognizerOpen()), 5_000));
        await s.context.close();
    }

    // ---- "begin" that names the sit ---------------------------------------------
    {
        const s = await open({ setupVoice: true, showSessionClock: true });
        await s.setup();
        await s.page.mouse.click(5, 300);
        await s.until(async () => /^Listening\./.test(await s.status()));
        await s.say('Begin a ten minute felt sense session.');
        check('a request naming a mode and a length starts the session', await s.until(s.inSession));
        const stored = await s.page.evaluate(() => ({
            setup: JSON.parse(localStorage.getItem('aloud:preview:setup') || '{}'),
            app: JSON.parse(localStorage.getItem('aloud:app:settings') || '{}'),
        }));
        check('in the mode it named', stored.setup.meditationType === 'felt_sense', `(${stored.setup.meditationType})`);
        check(
            'with the timer it named',
            stored.app.sessionClockMode === 'timer' && stored.app.sessionTimerMin === 10,
            `(${stored.app.sessionClockMode}, ${stored.app.sessionTimerMin})`
        );
        check('and the clock is counting down from it', await s.shown(/\b(10:00|9:[0-5]\d)\b/));
        await s.say('End the session.');
        await s.shown(/Would you like to end the session now\?/);
        await s.say('Yes.');
        check('and it ends by voice like any other', await s.until(async () => !(await s.inSession())));
        await s.context.close();
    }

    // ---- the setup, changed by voice ---------------------------------------------
    {
        const s = await open({ setupVoice: true });
        await s.setup();
        // The touch the mic waits for before it opens.
        await s.page.mouse.click(5, 300);
        await s.until(async () => /^Listening\./.test(await s.status()));
        const stored = () =>
            s.page.evaluate(() => ({
                setup: JSON.parse(localStorage.getItem('aloud:preview:setup') || '{}'),
                app: JSON.parse(localStorage.getItem('aloud:app:settings') || '{}'),
            }));
        const note = () => s.page.evaluate(() => {
            const el = document.querySelector('#voice-start-note');
            return el && !el.classList.contains('hidden') ? el.textContent : '';
        });

        await s.say('Add playful and spacious.');
        check(
            'a vibe named out loud is checked',
            await s.until(async () => {
                const q = (await stored()).setup.qualities ?? [];
                return q.includes('playful') && q.includes('spacious');
            })
        );
        check('and its box on the form shows it', await s.page.locator('input[name="quality"][value="playful"]').isChecked());
        check('and the answer is on screen', /Playful is on\. Spacious is on\./.test(await note()), `(${await note()})`);
        check(
            'in the bar beside the mic, where there is room',
            await s.page.evaluate(() => {
                const el = document.querySelector('#voice-start-note');
                const mic = document.querySelector('#voice-start-mic');
                const bar = document.querySelector('.setup-footer');
                if (!el || !mic || !bar || !el.classList.contains('in-bar')) return false;
                const n = el.getBoundingClientRect();
                const b = bar.getBoundingClientRect();
                return n.right <= mic.getBoundingClientRect().left && n.top >= b.top && n.bottom <= b.bottom;
            })
        );
        check(
            'and the mic wears the level ring a session does',
            await s.until(() => s.page.evaluate(() => document.querySelector('#voice-start-mic').style.getPropertyValue('--mic-level') !== ''), 5_000)
        );

        await s.say('Change the vibe to loving.');
        check(
            '"change the vibe to" replaces the set',
            await s.until(async () => JSON.stringify((await stored()).setup.qualities) === '["loving"]')
        );

        await s.say('Twenty five minutes.');
        check(
            'a length sets the timer',
            await s.until(async () => {
                const { app } = await stored();
                return app.sessionClockMode === 'timer' && app.sessionTimerMin === 25;
            })
        );
        check('and the clock button says so', await s.shown(/25 min timer/));

        await s.say('More guidance.');
        check('"more guidance" moves the slider a stop', await s.until(async () => (await stored()).setup.directiveness === 4));

        await s.say('My intention is to rest.');
        check('an intention lands in its field', await s.until(async () => (await s.page.locator('#intention').inputValue()) === 'to rest'));

        await s.say('Set the guidance level to medium.');
        check('guidance by level sets the stop', await s.until(async () => (await stored()).setup.directiveness === 3));
        check('and says which', /Guidance set to balanced/.test(await note()), `(${await note()})`);

        await s.say('Set the focus two parts.');
        check(
            '"two" heard for "to" still sets the focus',
            await s.until(async () => JSON.stringify((await stored()).setup.focuses) === '["inner_parts"]')
        );

        await s.say('Hide the clock.');
        check(
            '"hide the clock" hides it and keeps the timer',
            await s.until(async () => {
                const { app } = await stored();
                return app.showSessionClock === false && app.sessionClockMode === 'timer';
            })
        );
        check('and the clock button says so', await s.shown(/25 min timer \(hidden\)/));
        await s.say('Turn off the clock.');
        check(
            '"turn off the clock" drops the timer too',
            await s.until(async () => {
                const { app } = await stored();
                return app.showSessionClock === false && app.sessionClockMode === 'elapsed';
            })
        );
        await s.say('Show the clock.');
        check('"show the clock" brings it back', await s.until(async () => (await stored()).app.showSessionClock === true));

        await s.say('Set my intention.');
        check('"set my intention" asks for it', await s.until(async () => /What is your intention/.test(await note())), `(${await note()})`);
        await s.say('To be kind to myself.');
        check(
            'and the next thing said is the intention',
            await s.until(async () => (await s.page.locator('#intention').inputValue()) === 'To be kind to myself')
        );
        await s.say('Set my intention.');
        await s.until(async () => /What is your intention/.test(await note()));
        await s.say('Never mind.');
        check('"never mind" leaves it', await s.until(async () => /not changing intention/i.test(await note())), `(${await note()})`);
        check('as it was', (await s.page.locator('#intention').inputValue()) === 'To be kind to myself');
        await s.say('Spacious.');
        check(
            'and after that a vibe is a vibe again',
            await s.until(async () => ((await stored()).setup.qualities ?? []).includes('spacious'))
        );
        await s.say('Spacious.');
        check(
            'and the name alone again flips it off',
            await s.until(async () => !((await stored()).setup.qualities ?? []).includes('spacious'))
        );

        const requests = () => s.page.locator('#custom-instructions');
        await s.say('Special requests.');
        check('"special requests" asks for one', await s.until(async () => /What's your request/.test(await note())), `(${await note()})`);
        check('and opens the field', await requests().isVisible());
        await s.say('Keep it slow.');
        check('and the next thing said is the request', await s.until(async () => (await requests().inputValue()) === 'Keep it slow'));
        await s.say('Special request: no bells.');
        check('a second goes on its own line', await s.until(async () => (await requests().inputValue()) === 'Keep it slow\nno bells'));
        await s.say('Clear my special requests.');
        check('"clear my special requests" empties it', await s.until(async () => (await stored()).setup.customInstructions === ''));

        const pickerUp = () => s.page.evaluate(() => !document.querySelector('#setup-voice-modal')?.classList.contains('hidden'));
        await s.say('Open the voice picker.');
        check('"open the voice picker" opens it', await s.until(pickerUp));
        const other = await s.page.evaluate(() => {
            const rows = [...document.querySelectorAll('#setup-voice-modal-list .voice-row')];
            const free = rows.filter((r) => !r.classList.contains('voice-row-locked') && !r.classList.contains('selected'));
            return free.map((r) => r.dataset.voiceName).find((n) => /^[A-Za-z]+$/.test(n ?? '') && n !== 'Samantha') ?? null;
        });
        if (other) {
            await s.say(`${other}.`);
            check(
                `a name said to the open picker picks it (${other})`,
                await s.until(async () => String((await stored()).app.defaultVoice ?? '').endsWith(`:${other}`)),
                `(${(await stored()).app.defaultVoice})`
            );
        } else console.log('SKIP  no second voice in this browser to pick by name');
        await s.say('Close.');
        check('"close" closes it', await s.until(async () => !(await pickerUp())));
        await s.say('Set the voice to Samantha.');
        check(
            'a voice set by name with the picker closed',
            await s.until(async () => String((await stored()).app.defaultVoice ?? '').endsWith(':Samantha')),
            `(${(await stored()).app.defaultVoice})`
        );

        // The model is Settings' (no picker on this screen): its list as the
        // setup screen reads it (model-picker.ts resolveModel), from Vite's
        // copy of the module the page runs.
        const models = await s.page.evaluate(async () => {
            const { resolveModel } = await import('/src/model-picker.ts');
            const app = JSON.parse(localStorage.getItem('aloud:app:settings') || '{}');
            const resolved = await resolveModel(app.defaultProvider, app.defaultModel ?? '', false);
            return (resolved?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
        });
        const current = (await stored()).app.defaultModel;
        const next = models.find((m) => m.value && m.value !== current);
        if (next) {
            await s.say(`Set the model to ${next.label}.`);
            check(
                `a model set by name (${next.label}), in Settings`,
                await s.until(async () => (await stored()).app.defaultModel === next.value),
                `(${(await stored()).app.defaultModel})`
            );
        } else console.log('SKIP  one model or none listed, nothing to switch to');

        await s.say('I love playing with my kids.');
        await s.page.waitForTimeout(1200);
        check('room talk changes nothing', JSON.stringify((await stored()).setup.qualities) === '["loving"]' && !(await s.inSession()));

        await s.say('Felt sense.');
        check('a mode by name switches the tab', await s.until(async () => (await stored()).setup.meditationType === 'felt_sense'));
        check('and the mic is still open for the next request', await s.until(async () => /^Listening\./.test(await s.status())));
        await s.say('Add playful.');
        check('a setting from another mode is not applied', await s.until(async () => /part of exploration/.test(await note())), `(${await note()})`);
        check('and the stored vibes are as they were', JSON.stringify((await stored()).setup.qualities) === '["loving"]');

        await s.say('Stop listening.');
        check('"stop listening" closes the mic', await s.until(async () => !(await s.recognizerOpen()), 8_000));
        check('and shows it asleep, not slashed', (await s.look()) === 'sleeping' && (await s.status()) === 'Sleeping. Tap to listen.', `(${await s.status()})`);
        check(
            'with no ring left on it',
            await s.until(() => s.page.evaluate(() => document.querySelector('#voice-start-mic').style.getPropertyValue('--mic-level') === ''), 3_000)
        );
        await s.page.waitForTimeout(4000);
        check('and it stays closed until tapped', (await s.look()) === 'sleeping' && !(await s.recognizerOpen()));
        await s.page.locator('#voice-start-mic').click();
        check('a tap opens it again', await s.until(async () => /^Listening\./.test(await s.status())));
        await s.say('Begin.');
        check('and "begin" still begins', await s.until(s.inSession));
        await s.context.close();
    }

    // ---- the tour with voice mode off: the mic under its cards, captions only ----
    {
        const s = await open({ setupVoice: false });
        await s.setup();
        const setting = () => s.page.evaluate(() => JSON.parse(localStorage.getItem('aloud:app:settings') || '{}').setupVoice);
        const said = (re) => s.until(async () => (await s.spoken()).some((line) => re.test(line)), 5_000);
        const offering = async () => (await s.card()) === 'aloud listens, too';

        await s.until(async () => (await s.look()) === 'off', 5_000);
        await s.startTour();
        check('with voice mode off, the tour offers to turn it on', await s.until(offering, 5_000));
        await s.page.waitForTimeout(1_000);
        check('and says nothing: captions only', (await s.spoken()).length === 0, JSON.stringify(await s.spoken()));
        check('with no speaker on the card to switch', (await s.page.locator('.tour-sound').count()) === 0);
        check(
            'the mic beside Begin takes a tap under a centered card',
            (await s.tap('#voice-start-mic')) && (await s.until(async () => (await s.look()) === 'on', 5_000))
        );
        check('and the card stays up', await offering());
        check(
            'a second tap switches voice mode off, the setting with it',
            (await s.tap('#voice-start-mic')) && (await s.until(async () => (await s.look()) === 'off' && (await setting()) === false, 5_000))
        );
        check('and the card is still up', await offering());
        await s.page.locator('[data-action="mic"]').click();
        check('"Turn on the microphone" turns voice mode on', await s.until(async () => (await s.look()) === 'on' && (await setting()) === true, 5_000));
        check('and the tour speaks from the next card', await said(/^Exploration is a conversation/));
        await s.context.close();
    }

    // ---- the tour: a tap acts at once, a word once the line is over -----------------
    {
        // On, with the permission still to be asked: the tour speaks and
        // offers the mic. Lines long enough that a tap waiting one out would
        // show.
        const s = await open({ setupVoice: true }, {}, { speechCapMs: 9_000, micUnasked: true });
        await s.setup();
        const step = () =>
            s.page.evaluate(() => [...document.querySelectorAll('.tour-dot')].findIndex((d) => d.classList.contains('active')));
        const said = (re) => s.until(async () => (await s.spoken()).some((line) => re.test(line)), 5_000);
        const settings = () => s.page.evaluate(() => JSON.parse(localStorage.getItem('aloud:app:settings') || '{}'));

        await s.startTour();
        check('with the permission not yet given, the tour offers the mic', await s.until(async () => (await s.card()) === 'aloud listens, too', 5_000));
        check('and reads the card out', await said(/^Welcome to aloud/));
        await s.page.waitForTimeout(300);
        const t0 = Date.now();
        await s.page.locator('[data-action="mic"]').click();
        const moved = await s.until(async () => !['aloud listens, too', ''].includes(await s.card()), 8_000);
        const took = Date.now() - t0;
        check('"Turn on the microphone" acts without waiting out the line', moved && took < 2_500, `(${took} ms; the line runs about 6 s)`);
        check('and cuts it off', (await s.page.evaluate(() => window.__speechCut)) > 0);
        check('and the mic is on', (await s.look()) === 'on');

        // From here what is under test is that a word is taken once the line
        // and its tail are over; the lines can be short.
        await s.page.evaluate(() => {
            window.__speechCapMs = 1_500;
        });
        let at = await step();
        for (let guard = 0; guard < 8 && !/ready/.test(await s.card()); guard++) {
            await s.say('Next.');
            await s.until(async () => (await step()) !== at, 5_000);
            at = await step();
        }
        check('"next", said once each line is over, walks the tour to its last card', /ready/.test(await s.card()), `(${await s.card()})`);
        check('seven cards: the mic, five sections, and the last with the voice tip', (await s.page.locator('.tour-dot').count()) === 7, `(${await s.page.locator('.tour-dot').count()} dots)`);
        check('which is read out, the tip and the close in one line', await said(/by talking naturally.*ready to give it a try/));
        await s.say('Twenty minutes.');
        check('a request said to it is taken', await s.until(async () => (await settings()).sessionTimerMin === 20, 5_000));
        check('with the tour still on it', /ready/.test(await s.card()));
        await s.say('Next.');
        check('"next" on the last card is its Got it', await s.until(async () => (await s.card()) === '', 5_000));
        const done = await s.page.evaluate(() => Object.keys(localStorage).some((k) => k.includes('index-guide-done') && localStorage.getItem(k)));
        check('and finishes the tour', done);
        await s.context.close();
    }

    // ---- the tour and a mic asleep ------------------------------------------------
    {
        const s = await open({ setupVoice: true });
        await s.setup();
        await s.page.mouse.click(5, 300);
        await s.until(async () => (await s.look()) === 'on');
        const setting = () => s.page.evaluate(() => JSON.parse(localStorage.getItem('aloud:app:settings') || '{}').setupVoice);
        const asleep = async () => (await s.look()) === 'sleeping' && !(await s.recognizerOpen());
        const said = (re) => s.until(async () => (await s.spoken()).some((line) => re.test(line)), 5_000);
        const startTour = () => s.startTour();

        await s.say('Stop listening.');
        check('"stop listening" puts the mic to sleep', await s.until(asleep, 8_000));
        await startTour();
        check('a tour wakes it', await s.until(async () => (await s.look()) === 'on', 5_000));
        check('and goes straight to the tour, no card offering the mic', await s.until(async () => (await s.card()) === 'section', 5_000), `(${await s.card()})`);

        check(
            'a tap on the mic during a step switches voice mode off',
            (await s.tap('#voice-start-mic')) && (await s.until(async () => (await s.look()) === 'off' && (await setting()) === false, 5_000))
        );
        check('and leaves the tour up', (await s.card()) === 'section');
        check(
            'a second tap turns it on',
            (await s.tap('#voice-start-mic')) && (await s.until(async () => (await s.look()) === 'on', 5_000))
        );

        await s.say('Stop listening.');
        check('"stop listening" in the tour puts it to sleep', await s.until(asleep, 8_000));
        for (let guard = 0; guard < 8 && !/ready/.test(await s.card()); guard++) {
            await s.tap('[data-action="next"]');
            await s.page.waitForTimeout(600);
        }
        check('the tour goes on talking to the end, the last card read out', await said(/by talking naturally/));
        check('with the mic still asleep', await asleep());
        await s.page.locator('[data-action="done"]').click();

        check('a tap wakes a sleeping mic', (await s.tap('#voice-start-mic')) && (await s.until(async () => (await s.look()) === 'on', 5_000)));
        check('and the setting is still on', (await setting()) === true);
        await s.tap('#voice-start-mic');
        await s.until(async () => (await s.look()) === 'off', 5_000);
        const before = (await s.spoken()).length;
        await startTour();
        await s.page.waitForTimeout(1_500);
        check('with voice mode off a tour leaves the mic off', (await s.look()) === 'off' && !(await s.recognizerOpen()));
        check('offers to turn it on', (await s.card()) === 'aloud listens, too', `(${await s.card()})`);
        check('and says nothing', (await s.spoken()).length === before);
        await s.context.close();
    }

    // ---- a noting circle: its own listen loop -----------------------------------
    {
        const s = await open({ setupVoice: false }, { meditationType: 'noting' });
        await s.setup();
        await s.begin();
        check('noting session starts', await s.until(s.inSession));
        await s.sayAfter(1700, 'thinking');
        check('a note is a note', await s.shown(/thinking/i));

        await s.sayAfter(1700, 'End the session.');
        check('noting: "end the session" is answered with the question', await s.shown(/Would you like to end the session now\?/));
        await s.sayAfter(1700, 'Not yet.');
        check('noting: "not yet" carries on', (await s.shown(/we'll keep going/)) && (await s.inSession()));
        await s.sayAfter(1700, 'hearing');
        check('noting: the circle goes on taking notes', await s.shown(/hearing/i));

        await s.sayAfter(1700, 'Mute.');
        check('noting: "mute" pauses the circle', await s.shown(/Paused, unmute to resume/));
        check('noting: and closes the mic', await s.until(async () => !(await s.recognizerOpen()), 5_000));
        await s.page.locator('#voice-btn').click();

        await s.sayAfter(1700, 'Can we end the session?');
        await s.until(async () => (await s.asked()) > 1);
        await s.sayAfter(1700, 'Yes.');
        check('noting: "yes" ends the session', await s.until(async () => !(await s.inSession())));
        const text = await s.page.evaluate(() => document.body.innerText);
        check('noting: none of it was taken as a note', !/You\s*\n?\s*(End the session|Not yet|Mute|Yes)\b/i.test(text));
        await s.context.close();
    }
} catch (err) {
    failures.push(`threw: ${err.message}`);
    console.log('ERROR', err.message);
    const screen = await lastPage?.evaluate(() => document.body.innerText).catch(() => '');
    if (screen) console.log('ON SCREEN:', screen.replace(/\s+/g, ' ').slice(0, 700));
}

await browser.close();
console.log(failures.length ? `\n${failures.length} FAILED: ${failures.join('; ')}` : '\nALL PASSED');
process.exit(failures.length ? 1 : 0);
