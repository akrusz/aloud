# Development Cheatsheet

The commands you need to run, test, build, and release aloud - a TypeScript +
Rust stack under `ts/`. **Command quick-reference only.** For the architecture
(the two TS/Rust stacks, the `/app/v1` vs `/cloud/v1` split, data flow) see
[CLAUDE.md](../CLAUDE.md); for build/signing detail, [desktop.md](desktop.md);
for the iOS/Android (Capacitor) build, [mobile.md](mobile.md); for the hosted
server, [ts-server.md](ts-server.md).

## Running

All `npm` commands run from `ts/`. The root `package.json` delegates the common
ones, so `npm test`, `npm run typecheck`, `npm run ui:dev`, `npm run web:dev`,
`npm run tauri:dev`, and `npm run test:server` also work from the repo root.

Every script lives in a folder of `scripts/` named for what it does, runnable
from any directory, and [scripts/README.md](../scripts/README.md) says in a
line what each does. The top level holds only shortcuts to the ones Alex runs
most, each a three-line file that execs the real script. A new tool goes in
its folder, usually as a thin entry over an npm script (`entry_npm` in
`scripts/lib/entry.sh`: a header comment and two lines), with its line in that
README, which `ts/tests/scripts-folder.test.ts` checks. It gets a top-level
shortcut only when Alex asks for one.

### Desktop app (Tauri) - the primary dev target

```bash
cd ts && npm run tauri:dev       # desktop shell only
cd ts && npm run desktop:dev     # desktop shell + Hono server (:8787) together
scripts/desktop-dev.sh           # desktop:dev from anywhere, after installing if the lockfile moved
```

`tauri:dev` starts Vite (UI on **:4649**) + compiles and runs the Rust shell,
whose embedded backend serves `/app/v1/*` on a loopback port. Hosted features
(accounts/credits/hosted voices) also need the Hono server: without it,
`/cloud/v1/*` calls fail with `ECONNREFUSED` and the UI degrades to "hosted
unavailable" (expected, harmless). `desktop:dev` runs the shell + Hono in one
terminal. Both combined launchers (`desktop:dev`, `web:dev`) go through
`ts/scripts/dev.mjs`: one Ctrl-C stops everything, and either side exiting (e.g.
closing the Tauri window) tears the other down. `scripts/desktop-dev.sh` wraps
`desktop:dev`: it runs `npm ci` first when `package-lock.json` is newer
than `node_modules`, and starts the shell alone when there is no
`ts/server/.env` or `:8787` is already taken.

### Web UI in a browser (Vite)

```bash
scripts/dev/web-dev.sh   # UI (:4649) + Hono server (:8787) together
cd ts && npm run ui:dev  # UI only (:4649) - needs the Hono server too
```

Use `web:dev` for browser preview so STT/voices/providers/billing resolve. The
Vite proxy (`ui/vite.config.ts`) forwards `/app/v1/*` and `/cloud/v1/*` to Hono
on :8787 and `/ollama/*` to the local Ollama daemon on :11434, so with `ui:dev`
alone, start Hono separately (`scripts/server-dev.sh`).

### Phone dev over USB (chrome://inspect port forwarding)

To run the browser preview on a real phone (the mobile *web* path, not the
Capacitor app): `scripts/dev/web-dev.sh` on the laptop, plug the phone in, open
`chrome://inspect#devices` in desktop Chrome, and add a port-forward rule
`4649 → localhost:4649`. Then load **`http://localhost:4649`** on the phone.

- **Use `localhost`, not the LAN IP.** `getUserMedia` (and SpeechRecognition)
  only works on a secure origin; `localhost` counts, `192.168.x.x` over plain
  http does not, so the LAN URL gives you an app with no mic.
- One rule is enough: the phone hits Vite, and the Vite proxy carries `/app/v1`
  and `/cloud/v1` to Hono on :8787 on the laptop.
- **The tell that the tunnel dropped**: everything cloud-shaped fails at once
  (voice preview *and* sign-in *and* the catalog) with `Failed to fetch`, while
  the chrome://inspect UI still shows the mapping as active. That is the
  forward, not the app - re-plug or toggle the rule, don't debug auth.
  Cheapest check: load `/cloud/v1/tts/preview?voice=Leda` on the phone
  directly - audio means the tunnel is up.
- The same chrome://inspect page gives you DevTools on the phone's tab
  (console, network) for either the browser preview or the Capacitor WebView.

### Dev URL params

Boot-time overrides, all read off `:4649/?…`. Every one is **dev-only** - gated
on `import.meta.env.DEV`, so `vite build` dead-code-eliminates them and a
deployed visitor can't use them (e.g. to unlock Ollama/BYOK on the hosted site).

Join several with `&`. A private window at `:4649/?mode=web&dev` is a
first-time, signed-out web visitor, which is how to see the setup steps as a
first run meets them and a first session from them (`pacing.md`). `?dev` only skips the
sign-in step: the session runs on the server's dev account and its LLM/STT/TTS
calls are real, billed to the provider keys in `server/.env`.

Settings → Developer (`renderDeveloperSection` in `views/settings.ts`) lists
each param beside the switch it sets, as a link that opens the app with it, so
none of this has to be remembered. Its **URL params** field reloads the app
with whatever is typed, which is the way in where there is no URL bar
(`tauri:dev`, the mobile shells). Add a param to both places.

Anything sticky has to be **adopted at boot** (`main.ts`: `initAppMode`,
`adoptSimulationParams`, `adoptCheckinDebugParam`): the router strips the query
off the URL on its first `replaceState`, so a param read later never sees it.

| Param | Effect | Read in |
|---|---|---|
| `?dev` | Cloud sign-in bypass, and nothing else (it does not turn on developer mode): while signed out, cloud calls authenticate through the server's local `/auth/dev` account instead of the sign-in modal. A stored token wins, so a signed-in tab keeps using its own account. The dev account is metered like any other (free credits, topped up when dry) and its provider calls are real. Needs `ALOUD_ENABLE_DEV_AUTH` on the server. Sticky for the tab; `?dev=off` clears it. | `isDevBypass` in `app-mode.ts` |
| `?mode=web` | Force **web** mode: the hosted demo - Ollama/claude-proxy hidden, BYOK behind a settings checkbox, aloud cloud the default. | `app-mode.ts` |
| `?mode=local` | Force **local** mode: every provider (Ollama + claude-proxy + BYOK + aloud cloud). | `app-mode.ts` |
| `?mode=auto` | Clear the override, back to the build default. (Overrides persist in sessionStorage, so they survive navigation until cleared.) | `app-mode.ts` |
| `?slowboot=<ms>` | Hold the loading logo on screen `<ms>` *before* the first view mounts, so you can eyeball the real loading state (static nav + logo, empty content). On localhost boot is otherwise a blink. | `bootApp` in `app.ts` |
| `?age=<tier>` | Boot as that store-age tier: `child`, `pendingConsent` or `deniedConsent` shows the blocking screen, `teen` changes nothing yet. This load only: it never writes the stored tier and comes off the URL, so a reload is the real app. See [age-tier.md](age-tier.md). | `adoptAgeParam` in `age-tier.ts` |
| `?nomic=<status>` | Simulate a broken mic - `denied`, `no-device`, `no-api`, or `error`. Sticky for the tab; `?nomic=off` clears it. Same switch as Settings → Developer → **Simulate failures → Microphone**. | `mic-check.ts` |
| `?sim=<fault>` | The rest of the simulated failures: a cloud error code (`insufficient_credits`, `unauthenticated`, `email_unverified`, `quota_exceeded`), a recognizer fault (`service-not-allowed`, `network`, `not-allowed`, `whisper-503`), `no-voices`, or `low-balance`. `?sim=off` clears all five (mic included). Also the update screen of a build too old for aloud cloud, for this load only: `?sim=outdated` (this platform's, desktop in a browser), `?sim=outdated-desktop`, `?sim=outdated-android`, `?sim=outdated-ios`. And the notice a phone or tablet's browser gets (`views/mobile-web-notice.ts`), which a dev build otherwise never shows, also for one load: `?sim=mobile-web`. | `dev-sim.ts` |
| `?emberRef=<px>` | Swap the width the ember counts are drawn for (`EMBER_REF_WIDTH`, 1100): lower means more embers at the same width. This load only. An experiment's knob, so not in Settings → Developer: type it into the URL params field. | `refWidth` in `embers.ts` |
| `?soak=1` | Arm the tier-2 soak tap: the session view publishes structured turn/event/LLM records for the Playwright driver to read (holds, classifier routes, echo drops, timer events - none of which the DOM shows). Set by `scripts/test/soak-web.sh`, not usually by hand. See [soak-harness.md](soak-harness.md). | `soak-tap.ts` |

The mode build-default keys off the *environment*, **not** whether a cloud URL
was baked in - aloud cloud ships in every build, so its presence can't signal
"web". Desktop shell + dev server are `local`; a production browser build
(website / mobile webview) is `web`. `?mode=` lets you keep both open in two
tabs with no rebuild.

To see the **failure-to-load** state (orb pulses forever) there's no param:
block the JS bundle in DevTools → Network → Block request URL, or set Network
to Offline, before reloading.

**Preview the "update available" flow** - `?previewUpdate`, or (handy inside the
Tauri webview, where there's no URL bar) Settings → Developer → **Preview update
banner**. Either forces the whole update path without a real release: the brand
lights up the nav "Update" pill + mobile More entry, and the About box renders
the install button - a simulated, non-relaunching download in the desktop shell,
the releases link in a browser. A bare flag pretends one patch above the running
build; `?previewUpdate=2.0.0` sets the version (anything not shaped like a
version is ignored and gets the same one-patch bump, since a link can set this). Unlike the params above
this one is **not** DEV-gated - deliberately, so you can preview inside a bundled
desktop debug build (`scripts/dev/dev-bundle.sh`), which is the only place the
real updater button runs.

The URL param persists in **sessionStorage** (a plain reload keeps it; close
the tab to clear it), the settings field in **localStorage**
`aloud:previewUpdate` until you empty the field. Read in `about.ts`
(`previewUpdateVersion`).

**Check-in / [WAIT] debug HUD** - `?debug=checkin` (also `1`, `pacing`) mounts a
fixed monospace readout in the session view: active timing/content modes, the
effective check-in interval (+ override marker), a countdown, and a rolling log
of `[WAIT]` signals and check-in outcomes. Not DEV-gated (like `previewUpdate`),
so it works in bundled builds too. Sticky for the tab; `?debug=off` clears it
(the Settings toggle is separate and persists). Adopted in `dev-mode.ts`
(`adoptCheckinDebugParam`), read by `isCheckinDebugOn`.

**The effects and what is gazed at, with no session** -
`:4649/particles-dev.html?theme=dark&kind=snow&level=3` (dev server only; the
query is in `ui/src/dev/particles-dev.ts`, with `candle=1` and `campfire=0..4`
for the gaze objects). `node ts/scripts/particles-shoot.mjs dark,snow,3` takes
pictures and frame times off that page, in Chrome or the desktop app's WebKit.

### Stored settings hold only picks

`app:settings` and `preview:setup` hold a field only once someone has picked
it. `saveAppSettings` and `saveSetup` take whole objects but write a field only
when it is already stored or differs from the default the loader would fill in
(`fieldsToStore` in `ui/src/app-settings.ts`, pinned by
`tests/settings-sparse-save.test.ts`). So a default a release changes reaches
everyone who never touched that field, and a field once stored stays stored,
even back at its default. A caller that knows what was chosen (a timer said
aloud, a voice picked) names it to `patchAppSettings`, which stores those
fields whatever their values: "twenty minutes" is a pick even while twenty is
the default. A value resolved from the defaults at use stays in
memory: the voice (`effectiveVoice` in `ui/src/voice-picker.ts`, used by the
setup screen's `loadVoiceCatalog`, the Settings voice button and `sessionVoice`
at Begin in `app.ts`) and speech-to-text (`resolveSttChoice`). Code that saves
such a value, or writes several fields when the person changed one (the voice
along with its speed), freezes today's default for them. The model is the
exception for now: the model picker hands back its promoted default as the
value, so the setup screen and Settings store it on first load, and on the web
the setup screen stores the provider it falls back to (`resolveSetupProvider`).

A stored field that changes scale gets a new name, since an old value can be a
valid new one: the guidance level is `directiveness` (1 to 5) in
`preview:setup`, and a setup saved before that holds the slider position
`dirStep` (0 to 4), read through `upgradeStoredSetup` in `ui/src/settings.ts`
(pinned by `tests/guidance-level.test.ts`; the felt-sense pace likewise).

### Back to defaults (Settings → Advanced → Reset)

Three buttons at the foot of Settings → Advanced, one function each in
`ui/src/settings-reset.ts`: `resetModelAndVoicePicks` (speech-to-text, the
voice and its speed, the house voice, provider and model, the model picker's
shortlist state), `resetSessionSetup` (what the setup screen remembers, the
session clock included) and `resetTourAndTips` (back to a first run, so the
steps drop "Begin now" and the next session is a first one, and the one-time
hints show again; also the way to see a first run without clearing app
data). Each removes what it covers rather than writing today's
default, so a default that depends on there being no stored pick
(`resolveSttChoice`, `setupHostedChoice`, `defaultVoicePick`) reaches that
person again, and a later save of something else leaves it out (above). The
model and the web's provider are stored again on the next visit to the setup
screen or Settings, as on a fresh install.
Sign-in, own keys, history, the age tier, language, theme, the consents and
the Settings page's own preferences are left alone; a new stored key goes in
one of the three areas or in that list, and `tests/settings-reset.test.ts`
pins which.

### Developer mode (hidden settings section)

Tap the **version line in the About box 7 times** to toggle developer mode
(`dev-mode.ts`, persisted in `localStorage aloud:devMode`; the version line
grows a `· dev` marker). Settings then shows the **Developer** section
described above. The check-in debug HUD and the update-preview banner are there
in every build; the `?mode=` override, the `?dev` cloud sign-in bypass and the
simulated failures only in dev builds, behind the same compile-time gate as
their params. A release build therefore honors only `?debug=` and
`?previewUpdate`, typed or not.

Four switches also live there with no URL twin:

- **Cloud mic without echo cancellation** (`isAecOffDebug`, `dev-mode.ts`,
  localStorage `aloud:debugAecOff`) opens the next session's PCM capture with
  `echoCancellation: false` - the Android call-stream measurement; judge it by
  the `[vad] tts window` lines.
- **Save my speech clips** (`isSttClipsDebug`, `dev-mode.ts`): keeps every
  transcription pass's audio and transcript (`stt-clip-recorder.ts`), for
  replaying real sits against other STT models. In a browser they are held in
  memory and downloaded as one `.tar` (`clips/*.wav` + `clips.json`) when the
  session ends. A webview can't download a blob, so the desktop app writes each
  clip as it is transcribed to `<app-data>/stt-clips/<capture>/` (a `.wav` and
  a `.json` per clip, through the shell's `/app/v1/stt-clips/...`). A phone
  posts each clip the same way over USB to `scripts/evals/collect-stt-clips.sh`
  (`ts/scripts/stt-clip-sink.ts`, which runs `adb reverse` and writes the same
  folder layout); debug builds only, since
  `ts/android/app/src/debug/AndroidManifest.xml` is what allows plain http.
  Cloud or local Whisper STT. A clip's `.json` names the hosted model that
  transcribed it (`model`, null for local Whisper or the server's default)
  and whether it went there as a fallback (`fallback`). An incremental pass
  (`incremental` in `whisper-pcm-stt.ts`) records only its piece, with `from`
  (seconds of the turn's audio before it) and the turn's joined text;
  `loadCapture` in the replay script chains the pieces back into each pass's
  whole audio. `scripts/evals/replay-stt.sh`
  (`ts/scripts/stt-replay.ts`) plays a capture against hosted models: a
  no-speech gate, word error against a reference, latency, real cost, and
  the end-of-turn check on each model's own punctuation. Its `--set noise`
  sends generated noise only; every other set sends the recorded voice to
  each model named.
- **Save each session as a file** (`isSessionFilesDebug`, `dev-mode.ts`,
  localStorage `aloud:debugSessionFiles`), browser only: each session's final
  save also downloads it as JSON (see [Sessions](#sessions)).
- **Jev silence classifiers** (`getJevClassifierMode`, `dev-mode.ts`,
  localStorage `aloud:jevClassifiers`), aloud cloud sessions only, read at
  session start: `on` (default) lets Jev decide with the LLM classifier as
  fallback, `shadow` runs both and acts on the LLM - for measuring a question
  change - and `off` is the LLM alone. Every call prints a `[judge]` line.
  `off` drops the judge for the whole session, so it takes the spoken
  commands with it (they have no LLM twin); `shadow` keeps them. The override
  is the hosted rollout only - a BYOK/local sit that opted in gets the judge
  regardless. See [silence-mode.md](silence-mode.md).

Dev mode is also what turns the diagnostic console lines on in a release build
(`diag()`, `ui/src/diag.ts`): `[vad]`, `[stt-cost]`, `[stt-native]`, `[stt-text]`,
`[judge]`, `[command]`, `[turn]`. Dev builds always print them, and one served by Vite
(`tauri:dev`, `web:dev`) also appends the audio lines to
`.probe-data/dev-diag/<date>.log` (`fileLine` in `ui/src/diag.ts`, the
`diag-file` plugin in `ui/vite.config.ts`), so a desktop test pass can be read
afterwards without the Web Inspector. They carry character counts, never
transcript text. Failures stay on `console.warn`/`error`, which is what the
bug-report block records. With dev mode on, "Report a bug" also carries the
last 40 audio lines (`[vad]`, `[stt-*]`, `[echo-guard]`, `[signature]`,
`[turn]`; `recentAudioDiag`), so a tester's phone can send an echo
measurement (`[vad] tts window`) without a Mac attached.

#### Simulate failures (dev builds)

The same section carries five switches for states that are painful to reach on
purpose - a broken **microphone** (`mic-check.ts`, also `?nomic=`), a
**speech recognizer** that only errors, an **aloud cloud** that fails the LLM
and TTS legs (including `insufficient_credits`, which drives the spoken apology
and buy prompt), an **empty voice catalog**, and a **low balance** (the
balance store reads 0.1: the setup pill's "!", its line in the explainer, the
spoken heads-up after the greeting; `simulateBalance`). Each is injected at the real
seam (`dev-sim.ts`, wired in `stt-picker.ts` / `tts-picker.ts` / `voices.ts` /
`cloud-balance.ts` / `buildProvider`), so the handling under test is the shipping handling. All five
live in sessionStorage, reset when the tab closes, and raise a banner while any
is on.

**Outdated app** shows what a build below aloud cloud's minimum sees: the
blocking update screen ([ts-server.md](ts-server.md#minimum-client-version)),
through the real decision with the minimum one patch above the running build.
Pick a variant in the menu, or open `?sim=outdated` (this platform's: the
desktop app's in `tauri:dev`, desktop in a browser), `?sim=outdated-desktop`,
`?sim=outdated-android` or `?sim=outdated-ios`, all from a desktop browser or
the desktop app. It lasts one load: the screen is the whole page, with no
Settings to switch it off from, so a reload (right-click, Reload in the
desktop app) is the real app again. The desktop variant shows with no update
out, and its button fakes a two-second download, then reloads in place of the
relaunch; a phone variant's button opens that store's listing in the browser.

### Hosted server (Hono)

```bash
scripts/server-dev.sh             # :8787, watch mode
scripts/voice/audition-voices.sh  # the voice audition page (paid synthesis; --rebuild is free)
```

Boots with in-memory stores + stubs in dev (no secrets required). Config comes
from `ts/server/.env` - copy `ts/server/.env.example` and fill what you need.
Deeper operational notes: [ts-server.md](ts-server.md).

#### Granting yourself credits (dev)

The dev server has its own ledger (`ALOUD_DB_PATH` in `ts/server/.env`,
`.data/aloud-dev.db`) - balances there are separate from production. To top up
an account, use the admin panel at <http://localhost:8787/cloud/v1/admin>
(paste `ALOUD_ADMIN_TOKEN` from `ts/server/.env`, then open the account under
People), or curl the same endpoint. If the panel 404s, the token is unset in
`.env` - admin is disabled without one. Generate (`openssl rand -hex 32`),
fill it in, restart the server.

```bash
curl -X POST http://localhost:8787/cloud/v1/admin/grant \
  -H "Authorization: Bearer $ALOUD_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"email": "you@example.com", "credits": 100}'
```

Works against production too - swap in the fly.dev origin and its token. Full
admin surface: [ts-server.md](ts-server.md).

### Ports at a glance

| Port | Who |
|------|-----|
| 4649 | Vite UI - both `tauri:dev` and `ui:dev` |
| 8787 | Hono server - both `/cloud/v1` and `/app/v1` (the `ui:dev` `/app` + `/cloud` proxy target) |
| 11434 | Ollama daemon |

## Tests & checks

```bash
# Everything CI gates, from the repo root
npm run typecheck                     # core + UI *and* the server (see below)
npm test && npm run ui:build && npm run test:server

# TS core + UI (vitest) and typecheck
cd ts && npm test
cd ts && npm run typecheck            # tsc over src/, ui/, soak/, tests/, scripts/ and evals/ - not the server

# Hosted server
cd ts/server && npm test
cd ts/server && npx tsc --noEmit -p tsconfig.json   # src/ and tests/

# Rust shell
cargo check --manifest-path ts/src-tauri/Cargo.toml
cargo test  --manifest-path ts/src-tauri/Cargo.toml     # network round-trips are #[ignore]
(cd ts/src-tauri && cargo deny check)                   # supply-chain gate (CI enforces)
node ts/scripts/audit-gate.mjs                          # its npm twin: high/critical advisories, minus its ACCEPTED list

# Android shell (by hand, NOT in CI - plain JVM unit tests, no device: AudioRoutePolicyTest)
(cd ts/android && ./gradlew :app:testDebugUnitTest)

# Model evals (by hand, NOT in CI - real API calls; see ts/evals/README.md)
cd ts && npx tsx evals/protocol-eval.ts
# A real session's replies replayed on other models, then judged beside the one
# really spoken (Claude on the subscription; output stays in ts/evals/out/moments/)
scripts/evals/replay-session.sh <session id> --models sonnet-5.5,opus-5.5 && scripts/evals/replay-session.sh <session id> --judge

# Jev scoring (by hand, NOT in CI - real TypeSafe calls, a few cents). Rerun
# after touching a judge question, example or threshold.
scripts/evals/score-silence-judge.sh  # silence classifiers vs the Haiku prompts
scripts/evals/score-command-judge.sh  # every spoken-command ask, through the gate
scripts/evals/score-setup-judge.sh    # the setup screen's judge tier (voice-commands.md)

# Setup screen by voice (local, free): rescore the synthetic-speech corpus
# against the parser after touching setup-command.ts (it rewrites
# results/summary.txt and misheard.ts, so commit them), and check the clips
scripts/evals/score-setup-voice.sh --summary-only
scripts/voice/check-clips.sh  # every setup line and voice preview has a current clip per house voice
scripts/voice/hear-clips.sh   # play the voice previews nobody has marked heard (--zh, --list)

# STT replay (by hand, NOT in CI - real provider calls, cents; sends a saved
# "Save my speech clips" capture to each model named, see Developer mode above)
scripts/evals/replay-stt.sh <dir> --set noise --models openai,azure   # the no-speech gate: generated noise only
scripts/evals/replay-stt.sh <capture-dir> --models openai,azure       # then the recorded turns

# A sitting by voice (by hand, NOT in CI - the real web UI with a scripted
# recognizer and a mocked model, no mic or keys; needs `scripts/dev/web-dev.sh` up).
# Rerun after touching the session listen loop or the judge-free commands.
scripts/test/check-voice-loop.sh  # = npm run voice:check, node ts/scripts/voice-loop-check.mjs

# Smoke suite (about 10 s): a signed-out first visit against a local build of
# this tree, on its own spare ports (deploy.md "Smoke checks"). Run before a release.
scripts/smoke-test.sh        # node ts/smoke/smoke.mjs alone checks production

# Soak harness (by hand, NOT in CI - an LLM plays the meditator through whole
# sessions; see dev-docs/soak-harness.md). Run before a release.
scripts/test/soak.sh --battery=pre-release            # the release check; report in ts/soak-runs/
scripts/test/soak.sh --battery=smoke --baseline=last  # quick, vs the previous run
scripts/test/soak-web.sh                              # tier 2: real UI, real audio (needs
                                                      # `scripts/dev/web-dev.sh` + BlackHole + Chrome)
```

Then the by-hand pass: **[manual-smoke.md](manual-smoke.md)** - the desktop
shell, permission refusals, real speakers, and phones, none of which the soak
tiers can reach.

**Dependency PRs mostly merge themselves.** Dependabot groups minor+patch into
one weekly PR per ecosystem (`.github/dependabot.yml`), and
`.github/workflows/dependabot-automerge.yml` squash-merges a Dependabot PR once
every check that actually ran is green. Majors stay ungrouped and wait for you -
as does anything red or still pending. Nothing ships from a merge: deploys are
release-gated.

## Building & releasing

```bash
cd ts && npm run tauri:build          # signed/notarized desktop bundle (DMG / MSI+NSIS / AppImage+deb)
```

**Iterating on bundle-only behavior** (the minimal GUI PATH, the app icon, DMG
art - anything `tauri:dev` can't reproduce because it inherits your terminal's
PATH/env): don't round-trip through a GitHub release. Build a debug bundle
locally and launch it through LaunchServices, which gives the app the same
minimal environment as double-clicking the installed app:

```bash
scripts/dev/dev-bundle.sh  # debug .app build + `open` (reads ~/.tauri key, prompts once)
```

Everything else iterates in `tauri:dev`; GitHub RCs are only the final "does
the signed, shipped artifact work" gate.

Landing-page screenshots are generated, not hand-taken. Five slides, shown as a
carousel by `docs/js/shots.js` in this order, each in the site's theme: the
phone apps, three phone shots fanned out in the page's HTML
(`aloud-phone-{session,easy,setup}-{light,dark}.webp`), then desktop shots of an
exploration session (`aloud-session-{light,dark}.webp`), the setup screen's
first step as a first run sees it (`aloud-easy-{light,dark}.webp`), the full
setup screen (`aloud-screen-{light,dark}.webp`), and a session gazing at the orb with the
embers at the easter egg's level 4 (`aloud-kasina-dark.webp`, one file: gazing
turns the app dark). The fan's right phone and the desktop session show a
sliver of the other theme past a glowing line, the other file laid over the
picture, so a shot's two files must keep identical geometry; the "light or dark mode!" button under
them flips the site's theme, and so does a click on the theme button drawn top
right in the desktop setup and session shots. A dot per slide under the picture
shows which one is up.

```bash
scripts/dev/web-dev.sh       # must be up: the shot needs /app/v1
scripts/site-screenshots.sh  # all of them; --width 1000 by default
scripts/site-screenshots.sh --only session      # or phone-session, phone-easy, ...
scripts/site-screenshots.sh --only embers  # the ember slide without gazing, not in the carousel
```

It drives headless Chrome over CDP (no npm deps), tells the web UI to dress as
the desktop shell, and draws the macOS window chrome with ImageMagick. The
phone shots are dressed as the native shell the way the store screenshots are
(`scripts/lib/mobile-shell.mjs`), signed in to a faked account, and get a bezel
and Dynamic Island drawn round them. The
session shots' transcript (`SAMPLE_TURNS`) is an excerpt from a real session of
the developer's, used with his approval and cut only, written into the DOM -
a live exchange needs a mic, an LLM and a person; everything around it is the
live view. The embers move, so that shot takes several frames and keeps the one
with the most ember showing (`--keep` leaves them all). Change `--width` and
update the `width`/`height` attributes on the `<img>`s in `docs/index.html` to
match what it prints, and in `docs/css/style.css` the stage's ratio and the
peeks' cuts (their lines are in `docs/index.html`).

Store screenshots come from the same machinery (`scripts/lib/app-shots.mjs`,
and `mobile-shell.mjs` for the native shell),
at each console's exact pixel size: App Store iPhone large and medium display
(medium is the required slot) and iPad 13", Play phone 9:16 and 10" tablet.
One set per device: the setup screen's first step as a first run sees it (dark), an exploration session
(light), the one-page setup screen (light), gazing at the orb with the embers at
level 4 (dark), a noting circle (dark), each with its theme in `SHOTS`. They land in the gitignored
`assets/store/screenshots/<device>/` as `raw-*.png`, plus a captioned copy
of each as `cap-*.png`: the headline and line in `SHOTS[].caption` over the
shot, framed like the landing page's screenshot. A full run first deletes
the device's old `raw-*`/`cap-*`, so the folder is exactly the set to upload.

```bash
scripts/dev/web-dev.sh        # must be up, as above
scripts/store-screenshots.sh  # every device (~2 min)
scripts/store-screenshots.sh --device iphone-medium --only noting
scripts/store-screenshots.sh --only session --theme dark  # one-off look in the other theme
```

It's the web UI dressed as the native shell (`?mode=web`, `data-platform`,
the safe-area insets, a drawn 9:41 status bar), not a simulator capture. It
fakes a signed-in account by answering `GET /cloud/v1/me` in the browser and
holding every metered call, so nothing is billed. New screens go in `SHOTS`,
each with its own `theme`.

Release (bumps version, lints both stacks, tags, pushes, creates the GitHub
release that triggers CI):

```bash
scripts/release.sh                    # patch (default)
scripts/release.sh minor|major|1.2.3
scripts/release.sh rc                 # patch bump, marked --prerelease (RC / test build)
scripts/release.sh same               # re-release current version (moves tag)
scripts/release.sh replace            # re-release, same title + notes (quick fix cycle)
scripts/release.sh retry              # finish a release that failed after approval
scripts/release.sh ios                # iOS-only fix: HEAD to TestFlight, iOS's version, no tag
scripts/release.sh --help             # every mode and prompt
```

`retry` is for a run that died after you approved the name and notes (push
rejected, `gh` error, `q` at the wait for a clean tree): fix the cause, then
retry. It reuses the saved version, title and notes (kept in
`.git/aloud-release-pending/` until the GitHub release exists) and skips
drafting, prompts and the pre-release check. The script also fetches up front
and stops if the branch is behind its upstream, so a missed pull fails before
any prompts.

`rc` builds are **prereleases**, so they stay off `/releases/latest` - the
updater endpoint - and never auto-update existing installs. Promote to a real
release (the non-prerelease that becomes `latest`) only once an RC checks out.

It bumps `ts/src-tauri/tauri.conf.json` (the version source of truth),
`ts/package.json` (and its lockfile), the Android `versionName`/`versionCode`,
the iOS `MARKETING_VERSION` and, for a stable release, the README download
links, lints TS (`typecheck`) + Rust
(`cargo check`), runs both advisory gates (`audit-gate.mjs`, `cargo deny`), and
offers the pre-release doc check
([pre-release-checklist.md](pre-release-checklist.md)). **Prerequisite:** `gh`
authenticated.

Before the name prompt it drafts release notes from the commits since the last
tag (Claude reads the log + diffstat, not the whole tree). The suggested name is
the default at the prompt (`-` for no name), and the bullets become the release
body unless you pick `e` to edit them, `s` to write your own from an empty file
(both in `$EDITOR`, before anything is pushed), or `n` to write them in gh's
editor once the tag is up. A bullet that reaches only some platforms starts
with a tag: `[iOS]`, `[Android]`, `[Mobile]` (both apps), `[Desktop]`, `[Web]`,
or several (`[iOS, Web]`). GitHub shows every bullet; each store's what's-new
block (`print_whats_new` in `scripts/lib/whats-new.sh`) keeps the untagged
bullets and that store's own, tag stripped, and flags an untagged line naming
the other platform (Apple rejects that, guideline 2.3.10).
`same`/`replace` carry the published notes forward instead, since deleting and
re-creating the release would otherwise drop them.

The pre-release check fixes conservative drift itself and commits it as
`docs: pre-release sync` - dev-docs, README, CLAUDE.md, code/config comments,
perfunctory legal pages. Anything user-facing (app UI copy, marketing site
pages, LLM prompts) it only reports; at the gate, `f` opens an interactive
claude session in the same terminal with the punch list preloaded - fix and
commit together, then exit to resume the release. The script won't go on over
uncommitted changes, there or at the start, so a bailed-out fix can't ship
half-done: it lists them and waits while you commit or stash them in another
terminal, checks again on Enter, and quits on `q` (`wait_for_clean_tree` in
`scripts/lib/clean-tree.sh`; with no terminal it just stops). Commits made
during the wait after the check go through the lint and advisory checks again.

On a stable release the check also recommends whether to raise the oldest app
version aloud cloud serves (Part D of the checklist), handed what Play and the
App Store have live (`scripts/release/store-versions.sh`, looked up just
before it). The script shows its reasoning and the change, asks (Enter is yes),
and writes and commits `ts/server/src/min-client-version.ts` ahead of the
version bump (`scripts/lib/min-version.sh`). It never lowers a minimum, never
raises a phone above what its store has live (Enter is no when it could not
look the store up), and skips the step for a prerelease. What the minimum does: [ts-server.md](ts-server.md#minimum-client-version).

The checklist's Part E lists the prompts changed since the last release
(`scripts/prompts/check-prompts.sh`); Alex restamps the ledger himself in a
terminal (`scripts/prompts/stamp-prompts.sh`), which shows him each one that
waits and asks, Enter or y verifying it. `scripts/stamp-prompts.sh` with no
arguments offers a menu instead, the dev drafts (rubric, judges, personas)
included. The release script reports what waits and offers the stamp just
before the pre-release check; skipping it does not hold the release. Right
after that, without asking, it rebuilds the model evals page if it is out of
date and redraws the site's share cards, and commits each that changed on its
own (`evals_page_step` in
`scripts/lib/evals-page.sh`, `share_cards_step` in `scripts/lib/share-cards.sh`).

**CI**: publishing the release runs `tauri-release.yml` (desktop bundles for all
three platforms, signed updater artifacts) and `deploy-release.yml` (server,
then web app). Build/signing detail: [desktop.md](desktop.md); the deploy side:
[deploy.md](deploy.md).

**Mobile** is not built by CI. Once the release is out, one question picks the
stores (default both): Play runs `scripts/release/android-aab.sh --no-bump
--no-notes`, App Store runs `scripts/release/ios-archive.sh` and its upload
(below). With App Store picked, a second asks for iOS's version: the new one,
or keep the one iOS is on so the build usually skips beta review
([mobile-signing.md](mobile-signing.md)). A failed build leaves the release as
it is, and each script reruns on its own. It closes on a reminder that the
`.aab` still has to go into the Play Console by hand, with the release notes
printed last, one block per store built, for Play's "What's new" and
TestFlight's What to Test.

### Mobile (Capacitor - iOS / Android)

```bash
cd ts
npm run cap:android:run  # ui:build + cap sync + Gradle build + install/launch on
                         # the connected device - no Android Studio. THE way to
                         # run the current code on a phone.
npm run cap:sync       # ui:build + cap sync (both platforms)
npm run cap:ios        # + open Xcode
npm run cap:android    # + open Android Studio
```

Rebuilding from *inside* Android Studio never rebuilds `ui/dist`, so web-side
changes only reach the device through the `cap:*` scripts above.

**Play Store release bundle** (`cap:android:run` installs a debug APK; Play
uploads need the signed `.aab`):

```bash
scripts/release/android-aab.sh  # bump versionCode + sync versionName from package.json,
                                # ui:build + cap sync + gradlew bundleRelease
# → ts/android/app/build/outputs/bundle/release/app-release.aab
```

Pass `--no-bump` to rebuild the current version (`release.sh` does, having
taken a `versionCode` in its own bump). The script commits the
`build.gradle` version bump itself once the bundle builds, and prints the latest
stable release's notes, Play's block, for the "What's new" box last (`print_whats_new` in
`scripts/lib/whats-new.sh`; `--no-notes` skips them).

**TestFlight archive**:

```bash
scripts/release/ios-archive.sh           # sync MARKETING_VERSION from package.json,
                                         # ui:build + cap sync ios + archive, signed
                                         # with App.entitlements and checked
                                         # (--version X.Y.Z stamps an older one)
# → ts/ios/App/archive/App.xcarchive
scripts/release/ios-archive.sh --upload  # distribution signing + upload to App Store
                                         # Connect, from the archive that's there
```

Keystore, Play App Signing and why the iOS archive is built unsigned:
[mobile-signing.md](mobile-signing.md). Everything else mobile
(adapters, native config, the patched speech plugin): **[mobile.md](mobile.md)**.

## Config & environment

- **Hosted server**: `ts/server/.env` (copy `.env.example`, which annotates
  every var). What each key turns on, and what degrades without it: the table
  in [ts-server.md](ts-server.md#configuration).
- **UI build**: `VITE_ALOUD_CLOUD_URL` - the hosted origin baked into a
  static/desktop/mobile build so `/app/v1` + `/cloud/v1` resolve off-origin.
  Committed default in `ts/ui/.env.production` (production builds only; dev
  uses the Vite proxy); an env var / CI repo var overrides it.
- **Vite dev overrides**: `ALOUD_CLOUD_URL` (Hono - both `/app` and `/cloud`
  proxy targets), `OLLAMA_URL`.
- **BYOK keys** live on the device (localStorage; native Preferences on
  mobile, `ui/src/api-keys.ts`) and sessions call the provider directly. Only
  the model-list lookup (`x-provider-key` to `/app/v1/models`) and the
  desktop's own-TypeSafe-key judge relay (`/app/v1/judge`, on-device) carry
  one; nothing is persisted server-side.

## Adding a hosted model

The checklist lives as the comment above the `MODELS` table in
`ts/server/src/pricing/providers.ts` - read it before adding an entry. The
short version: check the endpoint's **caching policy first** (cacheRead drives
$/hr, not list price), run the rates through `estimate.ts`, list the real
OpenRouter endpoints, pin the US or EU ones (`pricing/openrouter-hosts.ts`,
which also says why the Kimi entry's id is not the model it serves) and update
the privacy policy's provider list, confirm
reasoning can be disabled (or pinned low), place it in the hand-ordered table
(default first), and ear-test the control tokens in a real session.

## Sessions

Web/mobile builds store session state in the browser (localStorage) via
`ts/src/platform/storage.ts`. The desktop shell instead writes one JSON file per
session under `<app-data>/sessions/`, through `/app/v1/sessions` and
`ui/src/adapters/backend-session-store.ts` (`BackendSessionStore`, wired in
`state.ts` only when `isTauri()`).

To get web sessions onto disk, turn on Settings → Developer → **Save each
session as a file**: each session's final save to History then downloads
`aloud-session-<sessionId>.json`, the state as stored (`downloadSessionFile` in
`ui/src/session-file-log.ts`). A plain browser only, and nothing for a session
ended without saving or with "Save session logs (locally)" off. Alex's own
web sessions are kept one file each in `.probe-data/sessions/web/`
(gitignored), moved there from his downloads folder or split out of a History →
Export sessions file.

A saved session's `run` (`SessionRunRecord`, `ts/src/facilitation/session.ts`;
absent on older ones) holds the build, an allowlist of the settings behind the
prompt and turn loop, and the frozen system prompt, for replays and eval
fixtures: built in `ui/src/session-run-record.ts`, stamped by `stampRunRecord`
in `ui/src/views/session.ts`. A noting circle's is stamped in
`ui/src/views/noting-session.ts`, with the build and settings but no prompt.

A saved session's `sttTiming` (`SttTurnTiming`, `ts/src/platform/stt.ts`;
absent on older sessions and on the browser's and phone's own recognizers)
times each turn the PCM engine transcribed, numbers only: the pause, any hold
for a speculative pass, then the final request leaving, its upload, the
service answering, and the handoff, plus every request's model, audio seconds
and time. The upload's own time (`upMs`) is recorded only for aloud cloud
requests with Developer mode on (`createServerAloudStt` in
`ui/src/adapters/stt-picker.ts`): it needs XMLHttpRequest's upload `load`
event (`ui/src/adapters/upload-timed-fetch.ts`), since fetch has none, and
everyone else's requests stay on fetch.
`scripts/evals/compare-stt-latency.sh` reads it from the desktop app's
sessions, History exports in `~/Downloads`, and with `--phone` an Android
debug build over USB, and compares GPT with Hybrid.

A facilitator reply's exchange carries `signals` (`Exchange.signals`, e.g.
`['HOLD']` or `['NEXT', 'WAIT:300s']`; `turnSignalNames` in
`ts/src/facilitation/modes.ts`) for the turn signals stripped from its
`content`; absent on a reply with none, on sessions saved before the field, and
on the earlier replies a continued session loads (`buildResumeContext` keeps
role, content and kind), and never sent to a model.

## Dev gotchas

- **UI strings are localized**: any user-visible literal in `ts/ui/src` goes
  through `t()` with a matching entry in `ui/src/i18n/zh.ts`; rewording English
  orphans the zh entry and `tests/i18n.test.ts` fails until it's re-keyed. See
  [language.md](language.md).
- **whisper.cpp's `whisper_model_load:` dump** is silenced
  (`whisper_rs::install_logging_hooks()` in `server.rs`); enable whisper-rs's
  `log_backend` feature to see those internals again.
- **`/app/v1` path differs by build**: desktop hits the Rust loopback directly
  (injected base); `ui:dev` proxies it to the Hono server on :8787. So a UI
  fetch that works in the browser preview but not in `tauri:dev` (or vice-versa)
  usually means the wrong backend is the one running.
- **No mic in a browser at :4649?** Whisper STT is **desktop-only** (the Rust
  loopback backend; Hono has no whisper route), so the picker only offers
  "Whisper (local)" under Tauri (`isTauri()` gate in `stt-picker.ts`).
  In a browser, STT falls to **web-speech** (Chrome/Edge only) or **aloud cloud**
  (needs the Hono server + sign-in). So a Chrome tab works out of the box;
  Firefox needs the Hono server running + a signed-in cloud session. Not iOS
  either: WebKit exposes `webkitSpeechRecognition` but can't drive the listen
  loop with it, so `isWebSpeechSupported` reports false there
  (`isIosWeb`, `is-desktop.ts`) and every iOS browser falls through to aloud cloud.
- **No browser voices in Firefox on a Mac**, on purpose: each utterance there
  ends in a loud speaker pop since macOS 27 (meditation-pal-cdzu), so
  `macVoicesOff` (`adapters/browser-tts.ts`) hides them and aloud cloud's
  default voice speaks instead. `scripts/tools/check-firefox-pop.py` says where
  the fix stands upstream; once it ships, that function returns false.

## Licensing & third-party code

aloud is AGPL-3.0 (`LICENSE`) with an App Store distribution exception
(`LICENSE-EXCEPTION.md`). The same file withholds the brand (AGPL §7(e)): the
name, the wordmark, the orb, the app icons and the signature sounds stay under
the AGPL as files, but a fork may not be named or promoted with them.
Anything **vendored** into the repo and shipped in the bundles - currently the
Silero VAD model at `ts/ui/src/assets/silero_vad_op18_ifless.onnx` (MIT;
provenance + upgrade notes in `ts/ui/src/assets/README.md`) and the Lucide
flame path inlined in `ts/ui/src/embers.ts` (ISC) - needs an entry in
`THIRD-PARTY-NOTICES.md`. Declared npm/Cargo dependencies don't; the manifests
cover those.

## Landing site

Static site in `docs/` (hand-written; layout in `docs/README.md`), published to
GitHub Pages by `.github/workflows/deploy-web.yml` together with the built app
at `docs/app/`. Marketing pages publish on every push to `main` that touches
`docs/`; the app only moves on a release. Detail:
[deploy.md](deploy.md#release-deploys-one-tag-ships-everything).

```bash
npx serve docs                        # serves docs/ on a printed localhost port
```
