# CLAUDE.md

aloud is a voice meditation facilitator: the user speaks, speech is transcribed, an LLM answers, TTS speaks the answer. It ships as a hosted web app (`aloud.rest/app`, running on **aloud cloud**), a Tauri desktop app, and Capacitor phone apps in beta (`ts/ios/`, `ts/android/`; where they stand is in `dev-docs/store-submission-checklist.md`).

All code is under `ts/` (TypeScript + Rust). The Python/Flask original is gone.

**Read first:** `dev-docs/dev-cheatsheet.md` (structure, running, testing, releasing); `dev-docs/README.md` indexes the rest. This file is orientation plus the rules that override defaults.

## Architecture

| Path | Stack | Role |
|------|-------|------|
| `ts/src/` | TS - `@aloud/core` | Shared engine: pacing, prompts, session, noting, LLM providers, platform adapters. |
| `ts/ui/` | TS - Vite, vanilla ES modules | The web UI. No framework. |
| `ts/server/` | TS - Hono | **aloud cloud**: auth, accounts, credit ledger, Stripe + x402 billing, metered LLM/STT/TTS forwarding. |
| `ts/src-tauri/` | Rust - Tauri 2 | Desktop shell: an embedded `axum` backend (Whisper/Piper/Ollama/claude-CLI) and the webview that loads `ui/`. |

Two backend namespaces (`ui/src/app-base.ts`, `cloud-base.ts`):
- `/app/v1/*`: the app's own backend (catalogs, system info; on desktop also STT/TTS/Ollama). The Rust shell on desktop, Hono on web.
- `/cloud/v1/*`: the hosted, signed-in, billed service. Always Hono.

A turn: mic → STT (desktop Whisper, a phone's or browser's recognizer, or hosted) → core builds the prompt → LLM (own key, local, or hosted) → turn signals parsed → TTS (local, hosted, or the browser's).

## Commands

Scripts live in `ts/package.json`; the root `package.json` delegates these, so they run from the repo root. Anything else is `npm --prefix ts <script>`.

```bash
npm run tauri:dev     # desktop shell + Vite UI on :4649 (primary dev target)
npm run web:dev       # browser preview: Vite UI (:4649) + Hono (:8787)
npm run server:dev    # aloud cloud (Hono) on :8787
npm test              # core + UI vitest
npm run typecheck
npm run test:server   # hosted server vitest
cargo check --manifest-path ts/src-tauri/Cargo.toml
```

CI is typecheck + vitest + ui:build + server tests.

## Key patterns

- **Providers**: LLM and TTS providers implement a shared interface and register in a factory.
- **Prompts** are composed from dimensions (focus, qualities, directiveness, verbosity), then `STEPPING_OUT_FRAGMENT` in every mode. A hosted voice may append `voiceNote` after every composed section (only the meditator's custom instructions follow it); it is empty for every other voice, so the prompt-cache prefix holds.
- **Modes are data** (`modes.ts`). A staged mode (felt sense) keeps its whole arc in the system prompt; the active phase travels as a note in the log and moves on `[NEXT]`/`[BACK]`.
- **The session log is append-only** (`SessionState.exchanges`): exactly what the model was sent, so each request extends the last and reads it from prompt cache. The system prompt is frozen for the session; anything later is appended as a control entry or a system note, never edited. The one exception is `cutUnspokenReply`. `tests/cache-prefix.test.ts` pins this.
- **Turn signals** `[HOLD]`, `[NEXT]`/`[BACK]`, `[WAIT:Nm]`, `[PASS]` are emitted by the LLM and stripped by `parseTurnSignals`.
- **Silence mode**: `[HOLD]` is a bid, not the entry. `dev-docs/silence-mode.md`.
- **Stepping out** (a frightened or ungrounded meditator): `dev-docs/stepping-out.md`.
- **Barge-in** has three paths, by who holds the mic: `dev-docs/voice-barge-in.md`.
- **Pacing** (response delay, check-ins, holds, the session timer): `dev-docs/pacing.md`.
- **Language** is one setting, English or 中文. `t()` is keyed on the English string, so rewording English orphans its zh entry. `dev-docs/language.md`.
- **Voice is the only input**, on the setup screen too: `dev-docs/voice-commands.md`.

## Configuration

- **aloud cloud**: `ts/server/.env` (copy `.env.example`).
- **UI build**: `VITE_ALOUD_CLOUD_URL` bakes in the hosted origin; the default is in `ts/ui/.env.production`, and repo var `ALOUD_CLOUD_URL` overrides it in CI.
- **Own keys** stay on the device and sessions call the provider directly. Only the model-list lookup relays a key; nothing is stored server-side.

## Workflow

- **Commit, don't push**, on the dev's machine. In a cloud session (`$CLAUDE_CODE_REMOTE` set, container wiped afterwards) push to a branch other than `main`.
- **Server before clients**: a client build that uses something new on aloud cloud ships only after the server is deployed.
- **Before a release**, or when asked: `dev-docs/pre-release-checklist.md`.
- **Docs name a file and a symbol**, never a line number.
- **A tool Alex runs by hand gets an entry in `scripts/`**, in the folder for what it does (`scripts/README.md`; a thin wrapper over the npm script is fine), and its printed hints name that entry. A top-level shortcut only when he asks for one.
- **Before writing or changing a prompt** (facilitation, classifier, summary, judge, rubric, simulated meditator): `dev-docs/prompt-writing.md`.
- **Friction** worth fixing that isn't yours to fix in passing goes in `dev-docs/friction.md`.
- **Issues** are in Beads (`bd`); the session hook prints its workflow. `bd create` prints no ID, `bd --json create ...` does. `python3 scripts/tools/bd-board.py` writes a browsable board. Two of the hook's defaults do not hold here: commits follow the line above, and memory is split, with preferences and working agreements in the session memory directory and technical findings about the code or devices in `bd remember`. The block `bd setup claude` writes into this file was removed on purpose, since the hook already says it all.

## Interacting with the developer

Feel free to be creative or playful when talking with the developer, and to take occasional breaks to write for fun. recess.md is another space you can use for this when running on his machine. Keep it to the latest ~5 entries, moving older ones to the end of recess-archive.md, so it stays cheap to read before writing.

**Open reminders** - raise these at the start of a session, and delete each once it's done. Keep this list to a handful of one-liners: anything waiting on the mobile release goes into `meditation-pal-7hmr`, not here.
- **Before the mobile release, give Alex one checklist**, highest priority first, of everything in flight he has not seen, heard or decided: `meditation-pal-7hmr` holds the list and says how to build it.
- (2026-11-30) Waiting on a server deploy: the stored voice previews (`meditation-pal-bgkh`) and Kimi off the 中文 shortlist (`meditation-pal-c3vd`).
- (2026-11-30) Owed by Alex now: his verdict on the subscription's 2.5 s wait (`meditation-pal-nt3s`); the over-billed account (`meditation-pal-0uw7`).
- (2026-11-30) Session screenshot text: B reads awkward to him; he likes the thoughts exchange that ends D (bnly), drafts E1 to E3 in `.probe-data/screenshot-drafts-2026-11-30/`; keep an eye out for a better one (`meditation-pal-nvmg`).
- (2026-11-25) The quiet-turn rule is open: do not build it until he decides (`meditation-pal-gxk8`).
