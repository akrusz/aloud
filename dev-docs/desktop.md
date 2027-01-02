# Desktop shell (Tauri 2)

The desktop build wraps the TS UI (`ts/ui`) in a Tauri 2 native window. It
lives in `ts/src-tauri/`.

## Run it

```bash
cd ts
npm run tauri:dev      # builds the Rust shell, starts Vite, opens the window
npm run tauri:build    # production .app/.dmg (macOS) - see caveat below
```

**Build prerequisites:** the Rust toolchain (rustup), and **cmake** (`brew install
cmake`) plus a C compiler - `whisper-rs` compiles whisper.cpp and `piper-rs`
(via espeak-rs) compiles espeak-ng, both from source. `piper-rs`'s `ort`
backend downloads the matching ONNX Runtime binary at build time, so the same
toolchain works on macOS/Windows/Linux. On first run the app
downloads a Whisper model (default base.en GGML, ~142 MB) to
`<app-data>/models/` (`~/Library/Application Support/app.aloud.meditation/models`
on macOS); STT returns 503 until that finishes loading. The Settings model
size + language pick the file (`whisper_model_file` in `server.rs`; English
gets the `.en` variants, `large` is large-v3); a change retargets the loader
via the session-start warm probe (`GET /stt/whisper/warm`, see the endpoint
list), downloading on demand, and the last-used model persists
(`data_dir/whisper-model`) so the next boot loads it directly. A failed
download or load retries with backoff (`run_whisper_loader`), and the 503 body
plus the `whisper` block in `/app/v1/system-info` report progress / the last
error.

`tauri:dev` runs `beforeDevCommand` (`npm run ui:dev -- --port 4649
--strictPort`) and points the webview at `http://localhost:4649` (`devUrl`). The
port is **pinned** on purpose: Tauri's `devUrl` is a fixed string, so if Vite
were allowed to drift to another port the window would silently load the wrong
server. 4649 is aloud's dev port (see `ui/vite.config.ts`).

## App backend (`/app/v1/*`, native Rust)

The app's own backend (STT/TTS/providers/shell escapes) is served by the **Rust
shell** in both dev and production. It starts an embedded `axum` server
(`src-tauri/src/server.rs`) on an ephemeral loopback port and injects its base as
`window.__ALOUD_API_BASE__` (with the per-launch `__ALOUD_API_TOKEN__`) via an
`initialization_script`, skipped on any http(s) page that isn't localhost /
127.0.0.1 / tauri.localhost, so a remote page that lands in the window (the
Stripe fallback navigation) gets neither (`lib.rs`; a new dev host means
adding it there). `appUrl()` (`ui/src/app-base.ts`) reads it, so `/app/v1/*`
calls hit Rust whether the webview is the Vite dev server (`tauri:dev`) or the
bundled UI (`tauri:build`).
Empty means relative paths, which is the browser case: there the Vite proxy
forwards `/app/v1` and `/cloud/v1` to Hono on :8787. Hosted features
(`/cloud/v1/*`) always go to aloud cloud, via `cloudUrl()` and the build-time
`VITE_ALOUD_CLOUD_URL`.

Why native Rust (`meditation-pal-nn1`): `whisper-rs` (whisper.cpp) for STT and
Piper (ONNX) for TTS, plus thin shims for providers, the `claude` CLI and the
config-folder shell escapes. The web target doesn't share any of it (web users
get cloud forwarding or browser-native STT/TTS), so the Rust choice doesn't
force a parallel Node inference backend.

Endpoints:

- `/app/v1/system-info` - platform + tool availability (`which`), plus bug
  report diagnostics: CPU model + instruction sets (`cpu`) and the last native
  crash (`last_crash`). `src-tauri/src/crash.rs` records that crash:
  last-chance handlers write `last-crash.txt` in the app data dir, with a
  `during` of whisper/whisper-load/piper when the crash hit one of those. A
  Whisper crash on the current version makes the bug report skip its Whisper
  test run, since running it would crash the app again.
- `/app/v1/stt/whisper` - local Whisper via `whisper-rs` (whisper.cpp). The
  request's `model_size`/`lang` params pick the model file (see first-run notes
  above). Body is raw mono PCM: Int16 with `?format=i16` (what current clients
  send - half the bytes), Float32 otherwise.
  An optional `prompt` is Whisper's initial prompt for that request only
  (`stt_prompt`: control characters blanked, the last `MAX_STT_PROMPT_CHARS`
  kept). The setup screen's listener sends the setup vocabulary there
  ([voice-commands.md](voice-commands.md)); a session sends none.
- `/app/v1/stt/whisper/warm` - the session-start probe: GET with the
  session's `model_size`/`lang` proves the route exists (web Hono 404s) and
  starts loading that model during setup, so the first utterance never 503s.
- `/app/v1/stt/whisper/models` - per Settings size for the given `?lang=`:
  mapped file, on-disk state, approx download MB. Drives the Settings badges
  ("downloaded" / "N MB download") and the Download/Remove button state.
- `/app/v1/stt/whisper/download-model` + `/app/v1/stt/whisper/remove-model` -
  the Settings button: explicit pre-fetch (streamed NDJSON progress, same shape
  as the Piper flow below) and delete (unloads too if it's the loaded model).
  Wired in `views/settings.ts` (`downloadWhisperModel`/`removeWhisperModel`).
- `/app/v1/voices` + `/app/v1/voices/preview` - Piper (ONNX via `piper-rs`:
  `ort` + espeak-ng) cross-platform, plus macOS `say` as a Darwin-only local
  engine. See `src-tauri/src/tts.rs`.
- `/app/v1/tts/download-model` + `/app/v1/tts/uninstall-model` - Piper models are
  downloaded **explicitly** via the picker's Download button (streamed NDJSON
  progress), never on demand: a session must not stall on a 100 MB fetch
  mid-synthesis. Multi-speaker voices share one `.onnx`, so
  downloading/uninstalling any speaker affects the whole family; the picker
  re-reads `/app/v1/voices` afterward and all sharing speakers flip state together
  (the `downloaded` flag is per model file). The TS button is wired in
  `views/setup.ts` and `views/settings.ts` via `downloadVoiceModel()` /
  `uninstallVoiceModel()` in `voice-picker.ts`.
- `/app/v1/providers` + `/app/v1/models/<provider>` - `src-tauri/src/providers.rs`.
  Includes the elaborate Ollama recommendation system (total RAM via `sysinfo`,
  fast-GPU detection, curated tier catalog from `DEFAULT_TIERS`, per-tier
  `fits`/`installed` annotations, `other_installed`, version + outdated against
  `MIN_OLLAMA_VERSION`). The TS settings page renders this via
  `ui/src/settings-ollama.ts` (visible only when provider = ollama).
  `/app/v1/models/<provider>` returns the provider's live model list: the UI
  forwards the BYOK key as `x-provider-key` (loopback only) and `providers.rs`
  queries each provider's models API (openai/anthropic/openrouter/venice/groq +
  static claude_proxy), shaping `[{value,label}]`. Empty → the picker's
  free-form text input.
- `/app/v1/judge` - a fixed relay to TypeSafe for a sit that brings its own
  Jev key (`x-provider-key`; `providers.rs` `typesafe_judge`). TypeSafe answers
  no browser origin, so the webview can't call it directly. The UI side is
  `ui/src/adapters/own-key-judge.ts`; see [silence-mode.md](silence-mode.md#the-judge-jev).
- `/app/v1/ollama/pull` (streamed NDJSON progress) + `/app/v1/ollama/delete` - `src-tauri/src/ollama.rs`. Proxies the local Ollama daemon's HTTP API; UI
  drives per-model progress bars + Remove buttons.
- `/app/v1/ollama/restart` + `/app/v1/ollama/upgrade` + `/app/v1/install/{tool}` - `src-tauri/src/ollama_tools.rs`. Manage the daemon itself (vs its models):
  restart detects how Ollama runs and brings it back; upgrade/install use brew
  (macOS) or install.sh (Linux), 400 + download URL where there's no automatic
  path. All stream NDJSON; the settings controls bar drives them.
- `/app/v1/llm/claude_proxy/complete` - spawns the local `claude` CLI via
  `tokio::process` with the provider's flags, prompt encoding, JSON parsing, and
  90 s timeout. See `src-tauri/src/llm.rs`. It runs in an empty app-owned dir
  with `--safe-mode`, so the user's own Claude Code setup (their hooks, every
  CLAUDE.md, plugins, auto-memory) stays out of the facilitator's
  conversation; a CLI older than 2.1.169 rejects the flag, and `run_claude`
  then reruns the call without it and leaves it out for the rest of the
  app's run. `/app/v1/llm/claude_proxy/probe` goes through the same path.
  The live check is the ignored test `claude_cli_leaves_out_user_setup`.
- `/app/v1/llm/claude_proxy/stream` - the facilitator's replies, as NDJSON
  while the CLI writes them (`src-tauri/src/claude_stream.rs`). Each request
  leaves a process started for the next one, with the same model and system
  prompt, waiting on its stdin; it holds about 140 MB and no quota, and is let
  go after 10 minutes. With the facilitator's prompt and a short reply, the
  first sentence came in 1.6 s (median of 5, Opus and Haiku alike) against
  2.4 s and 2.2 s for a whole one-shot run. A CLI too old for the flags
  answers through `/complete`'s path. The live check is the ignored test
  `claude_stream_live`.
- `/app/v1/sessions` (+ `/sessions/{id}`) - desktop session persistence: one
  JSON file per session under `<app-data>/sessions/`, so saved sessions are
  durable, openable files rather than webview localStorage. `{id}` is charset-
  restricted (`safe_session_id`) so an untrusted client can't escape the dir. The
  UI side is `ui/src/adapters/backend-session-store.ts` (`BackendSessionStore`),
  swapped in by `state.ts` only under `isTauri()`.
- `/app/v1/stt-clips/{dir}/{name}/{kind}` - the Developer "Save my speech
  clips" switch: writes one `.wav` or `.json` of a capture to
  `<app-data>/stt-clips/<dir>/`, since a webview can't download a blob. Path
  segments go through `safe_session_id`. UI side: `ui/src/stt-clip-recorder.ts`.
- `/app/v1/mic-permission` - the system's mic grant (`mic_authorization`:
  AVFoundation's status on macOS, `unknown` elsewhere), read before the setup
  screen listens so that listening never raises the prompt itself. WKWebView
  says `prompt` until the page has captured once in a launch, whatever the
  grant is ([voice-commands.md](voice-commands.md#the-mic)).
- `/app/v1/google-oauth` - desktop Google sign-in via the loopback PKCE flow
  (the webview can't run the web GIS popup); hands the result to aloud cloud's
  `/cloud/v1/auth/google/desktop`.
- `/app/v1/open-config-folder`, `/app/v1/open-sessions-folder`,
  `/app/v1/open-session-file/{id}`, `/app/v1/open-voice-settings` - reveal the
  app data dir or the sessions dir (`reveal_dir`), or open one session's JSON;
  voice-settings opens macOS System Settings → Spoken Content on Darwin, 400s
  elsewhere.

## Config notes

- `tauri.conf.json`: identifier `app.aloud.meditation` (matches the Capacitor
  bundle ID). The window (1000×820, min 480×600) is built in
  `src-tauri/src/lib.rs`, not in the conf.
- **Bundle art**: the app icon set (`src-tauri/icons/`) is generated from
  `assets/app-icon.svg` (a plum `#250e13` rounded tile) by
  `scripts/assets/generate-app-icons.sh`, which runs `npx tauri icon` and covers
  the store and phone icons too. `build.rs` marks `icons/` and
  `Info.plist` as build inputs so `tauri:dev` rebuilds when either changes -
  without that, a dev run keeps yesterday's icon set and yesterday's usage
  strings (the merged plist is embedded in the binary, which is what macOS reads
  when dev runs it unbundled) with nothing to say the edit hadn't taken effect.
  The DMG uses Tauri's default window layout. A custom wordmark background is
  parked in `assets/dmg-background.svg` (regen command in its header) but **not
  wired**: a dark background made the Finder icon labels unreadable.
- `Cargo.toml`: crate name is `app` / lib `app_lib` (Tauri default; left as-is to
  avoid churn).

## Release (CI)

`.github/workflows/tauri-release.yml` is **the** desktop release workflow - on
`release: created` it builds the Tauri app for macOS / Windows / Linux via the
official **`tauri-apps/tauri-action`**, which also signs the updater artifacts
and uploads a merged `latest.json` for the in-app self-updater (see **Auto-update**
below).

- **macOS**: signed + notarized via Tauri's bundler env (`APPLE_CERTIFICATE` =
  the existing `MACOS_CERTIFICATE` secret, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`,
  `APPLE_PASSWORD`, `APPLE_TEAM_ID`). Bundles `app,dmg` (the `app` target so the
  updater `.app.tar.gz` is emitted). arm64 (macos-latest).
- **Windows**: NSIS + MSI, unsigned (Authenticode). NSIS is the updater target.
- **Linux**: AppImage + .deb. AppImage is the only self-updatable target (deb is
  download-only). Needs the WebKitGTK 4.1 / GTK / appindicator / rsvg stack +
  CMake/build-essential (whisper-rs, espeak-rs) + libfuse2. The workflow
  pre-seeds tauri's AppRun cache with a world-executable copy (the bundler's
  own is written at 0770, so `AppRun.wrapped` fails for anyone but the file's owner)
  and checks the built AppImage's permissions afterwards. That check runs after
  the upload: if it fails (most likely tauri moved to a new AppRun and the seed
  went unused), fix the seed and re-run the job.
- The desktop UI build bakes `VITE_ALOUD_CLOUD_URL` (repo var `ALOUD_CLOUD_URL`)
  so the app reaches the hosted `/cloud/v1` service for accounts + credits;
  local providers work without it.
- whisper.cpp builds with `GGML_NATIVE=OFF` on Windows/Linux (the portable AVX2
  baseline); ON would tune it to the runner's AVX-512 and crash other CPUs on
  the first local transcription. macOS stays native.

**Artifact names** are tauri's standard `aloud_<version>_<arch>.{dmg,AppImage}`
/ `aloud_<version>_<arch>-setup.exe`. The website's `docs/js/download.js` matches these names - keep the two in
sync if bundle naming changes.

Cutting the release itself (`scripts/release.sh`; `tauri.conf.json` is the
version source of truth): the cheatsheet's
[Building & releasing](dev-cheatsheet.md#building--releasing).

## Auto-update (Tauri updater plugin)

The in-app **Update** button lives in the About box - the single update surface
(Settings → Updates just opens About). It's the `tauri-plugin-updater` flow,
gated to the desktop shell (`isTauri()`):
`ui/src/desktop-updater.ts` calls `check()` → if the signed `latest.json` lists a
newer version, the user clicks Update → it downloads that platform's bundle over
Rust (so no webview CSP entry is needed), verifies a **minisign** signature
against the pubkey in `tauri.conf.json`, installs, and relaunches via
`tauri-plugin-process`. In a browser the button never appears - the page just
reloads to pick up a new deploy; the browser path instead shows an
informational GitHub-releases check (`ui/src/update-check.ts`).

Platform reality: macOS swaps the `.app` (already signed/notarized), Windows runs
the NSIS installer, Linux replaces the AppImage. **`.deb` and `.msi` can't
self-update** - those users reinstall.

A build older than aloud cloud's minimum for desktop gets the same install
flow as a blocking screen at load or Begin (`ui/src/update-gate.ts`), but only
once `check()` offers a version at or above that minimum, so nobody is held on
a screen with nothing to install. A failed install there also links the
releases page, the way out for a `.deb` or `.msi`. The minimum and when a
release raises it: [ts-server.md](ts-server.md#minimum-client-version).

### Signing keys (one-time)

The updater requires a minisign keypair - the public half verifies downloads, the
private half signs them in CI.

```bash
cd ts && npm run tauri signer generate -- -w ~/.tauri/aloud.key
```

- Put the **public** key in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`.
- Add the **private** key + its password as repo secrets
  `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep the
  private key out of the repo - it's the sole thing preventing a forged update.

> **Local-build caveat:** `bundle.createUpdaterArtifacts` is `true`, so a full
> `npm run tauri:build` requires `TAURI_SIGNING_PRIVATE_KEY` (+ password) in
> the environment, or it fails at the signing step. `npm run tauri:dev` is
> unaffected (it doesn't bundle). To bundle locally without the key, export a
> throwaway key or temporarily flip `createUpdaterArtifacts` off.

### The update manifest

The endpoint `…/releases/latest/download/latest.json` resolves to GitHub's
**latest non-prerelease** release, so the updater only ever moves users to stable
builds - a user on a pre-release ahead of the latest stable reads as up to date.
`tauri-action` generates and uploads `latest.json` per release; each platform job
appends its own signed entry.
