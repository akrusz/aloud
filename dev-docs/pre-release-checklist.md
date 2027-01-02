# Pre-release checklist

Run this before cutting a release - or any time, by asking Claude to "run the
pre-release check". The goal: catch documentation and copy that's drifted out of
sync with code changes, plus other downstream consequences of a change.

Claude: work through the parts below against the current diff / recent changes.
Report what's stale and propose fixes; don't assume - grep and read the actual files.
Part D is a decision rather than drift: whether this release raises the oldest
app version aloud cloud serves. Part E is a read: the prompts changed since the
last release, for Alex. Part F is what waits on a later release: report an
entry only when it is due, and when none is, say nothing about Part F.

Also before a release, by hand: `scripts/smoke-test.sh`, the suite the web
deploy runs afterwards, against a local build of this tree
([deploy.md](deploy.md#smoke-checks)).

## Part A - surface inventory (everywhere the product is described)

When the product's features, providers, platforms, branding, or behavior change,
check each of these still reflects reality:

- **`docs/index.html`** - hero copy, the modes section, provider list, the
  hero tagline/pun, **OG/Twitter metadata** (title, description, image - the
  meta description carries its own tagline, so it drifts from the hero), and the
  platform line (which platforms, and "iOS (beta)"). The cloud card and
  the "How do I start" question say what the free credits cover ("a couple good sessions", for the 15 the admin panel
  has set) and the price ("about $1/hr"): check them against the signup grant,
  the default model and voice (`pricing/estimate.ts`) and the packs
  (`billing/stripe.ts`). The "why AI?" FAQ repeats the first claim of
  `ts/evals/site-page.md`.
- **`docs/privacy/index.html`** - data-flow descriptions, provider examples,
  on-device claims, "last updated" date. "Who runs each aloud cloud model" is a
  table of every hosted facilitator, speech model and voice by who runs it,
  plus the background models, so a catalog change usually lands there. It
  says when the setup screen's mic closes by itself, and names what the **site** itself
  loads from a third party (today the YouTube video, on play only), so a new
  embed on a `docs/` page needs an entry here.
- **`docs/terms/index.html`** - anything the product now does with money or
  accounts: refunds, credit expiry, what deletion forfeits, "last updated" date.
  Both pages are linked from inside the app, which Play requires of the
  policy: the About box (`ts/ui/index.html`) and the sign-in modal and the
  voice-commands consent line (`ts/ui/src/legal-links.ts`). A moved or renamed
  page takes those links with it.
- **`docs/delete-account/index.html`** - the account-deletion instructions Play
  requires (a public URL, reachable without the app). Must match what
  `identity.ts` actually does on delete, including the credit balance.
- **`docs/account/index.html`** - a redirect to the web app's Account page. The
  Android app names its address in plain text (`topUpHint` in
  `ts/ui/src/purchase-channel.ts`), so the page and that string move together.
- **`docs/support/index.html`** - the App Store support URL: contact, the mic
  (and iOS Speech Recognition) permission paths per platform, account links.
- **`docs/hard-sessions/index.html`** - where to turn after a hard session,
  and what the facilitator does (must match `dev-docs/stepping-out.md`). Check
  that the outside links still resolve.
- **`docs/how-to/index.html`** - how to use aloud, for someone new. Its steps
  must match the setup screen (Presets, Freeform), Special requests must still
  be in Settings under Sessions, and the questions it explains must be ones the
  facilitator asks.
- **`docs/tips/index.html`** - tips for speaking in a session. The two things it
  says you can ask for (quiet, a check-in after some minutes) must still work.
- **`docs/voice-commands/index.html`** - what can be said: in any session, the
  judge's voice commands, and on the setup screen. Must match
  `dev-docs/voice-commands.md` and the info panel's list
  (`voice-command-hints.ts`), and the settings it names must keep their labels.
- **`docs/zh/`** - the 中文 twins of five pages: home, tips (at
  `zh/how-to/`), voice-commands, support, hard-sessions. A copy change to one of those English pages makes the
  same change there (`docs/README.md`, "中文 pages").
- **`docs/assets/aloud-how-to-share.png`, `aloud-tips-share.png`,
  `aloud-voice-commands-share.png`** - the link-preview cards of those three
  pages, drawn from each page's title and first items. `release.sh` redraws them at every release and commits a card
  that changed (`share_cards_step` in `scripts/lib/share-cards.sh`);
  `scripts/assets/page-share-card.mjs --out-dir` is for looking at them
  before then.
- **`docs/model-evals/index.html`** - the table of models and marks, built
  from `ts/evals/site-page.md` by `scripts/evals/build-evals-page.sh` and never
  edited by hand (`release.sh` rebuilds and commits it when it is out of
  date). In that file, the rows, the `cloud`, `shortlist` and `default` flags
  follow the catalog (`ts/server/src/pricing/providers.ts`), and the footnote
  on the safety check follows `CHECKED_MODELS`
  (`ts/src/facilitation/stepping-out.ts`). Marks change only with the sweeps
  it names, and the "Tested" line with them (`ts/evals/README.md`, "The site's
  model evals page"). Its link-preview card,
  `docs/assets/aloud-evals-share.png`, is drawn from the table, and
  `release.sh` redraws it at every release, after rebuilding the page, and
  commits it if it changed (`share_cards_step` in
  `scripts/lib/share-cards.sh`); `scripts/assets/evals-share-card.mjs --out`
  is for looking at it before then.
- **`docs/mobile-beta/index.html`** - the iPhone beta page: how to join
  TestFlight, the early-tester bonus, which modes need an account, the
  permissions, and the known gaps (a gap fixed, or narrowed to some setups,
  means an edit).
- **`docs/js/shots.js`** - the landing carousel's captions and image `alt` text
  (the phones' alt text is in `docs/index.html`).
  It describes the app screen by screen ("easy setup", "an exploration
  session"), so a renamed or restructured screen means updating this too.
- **`docs/assets/aloud-{session,easy,screen}-{light,dark}.webp`** + `aloud-kasina-dark.webp`
  + `aloud-phone-{session,easy,setup}-{light,dark}.webp` -
  the landing carousel's screenshots. **Generated**, not hand-made: re-run
  `scripts/site-screenshots.sh` (with `scripts/dev/web-dev.sh` up)
  whenever the setup or session UI changes, or the site shows a version of the
  app that no longer exists.
- **`docs/assets/aloud-share.png`** + `assets/share-card.svg` - the share-card
  tagline if the positioning/tagline changed. The PNGs are **generated**:
  `scripts/assets/generate-share-cards.sh` re-renders the share card, the Play
  feature graphic, both video cards and the video thumbnail from their SVGs
  (the video cards need Knewave installed, from `assets/fonts`). `release.sh` redraws the share card alone at
  every release and commits it if it changed (`share_cards_step` in
  `scripts/lib/share-cards.sh`); the others only by hand. A changed
  thumbnail is set on YouTube by hand.
- **`README.md`** - product description, modes, provider list, platform notes,
  tips, install instructions, screenshot reference. The **download links are
  expected to name the last published release**, not the one being cut:
  `scripts/release.sh` rewrites them in its version-bump commit (stable
  releases only). A version behind is correct here; don't report it.
- **App Store / Play listings** - name, subtitle, description, keywords; especially
  the provider/feature claims and the mobile-provider caveat. The **draft copy is
  tracked** in `dev-docs/store-descriptions.md`; the live listings are in the
  consoles (App Store Connect / Play Console), so a change here means editing
  both - the file is the source, the console is the deploy. The same file holds
  the **TestFlight** texts (What to Test, Beta App Review notes), which name
  the sign-in methods, the modes and the Begin button.
- **Store screenshots** - **generated** by `scripts/store-screenshots.sh`
  (with `web:dev` up) into the gitignored `assets/store/screenshots/`, each
  with a captioned copy whose headline and line are `SHOTS[].caption` in that
  script. A setup steps, one-page setup screen, session, gaze or noting UI change, or a caption that no longer holds,
  means a re-run and a fresh upload to both consoles.
- **Promo video** - `assets/store/video-title-card.*` / `video-end-card.*`
  (tagline + card copy) and `scripts/promo/build-promo-video.sh`; rebuilt output
  must match current branding and claims. The Play Store video's script lives in
  `assets/promo/play-video/script.md` (its lines are app voice and features on
  screen, so a renamed mode or changed flow means a script edit as well). The
  voices video has its own, `assets/promo/voice-video/script.md`, which names
  Harper and Ethan and quotes the picker's per-hour costs. The video is
  **built** from that script and films the real UI at phone size
  (`assets/promo/play-video/tools/`, steps in `assets/promo/README.md` →
  "Building the video"), so a script edit, a reworded opener it quotes, or a
  setup/session UI change means a rebuild and a fresh upload. The **site plays
  the same upload** (`#film` in `docs/index.html`), and a fresh upload is a new
  YouTube id: it is written there twice, beside the running time (the play
  link's `aria-label` and the caption), over a poster cut from the video
  (`docs/assets/aloud-film-poster.webp`).
- **`dev-docs/style.md`** - visual identity (orb gradient, color tokens, fonts) if
  branding changed.
- **`dev-docs/`** - dev/build/feature docs (index: `dev-docs/README.md`).
  The cheatsheet's **dev URL params** table and **Developer mode** section drift
  fastest: a new `?param` or Settings → Developer switch belongs in both.
  `store-submission-checklist.md` → "Where we are" is the dev's to update as
  the store work moves, and it gives no store versions: what each store has
  live comes from `scripts/release/store-versions.sh`, and the mobile builds
  come after the release anyway. Leave it alone and don't report it.
- **`CLAUDE.md`** - the architecture section (commands, modules, data flow,
  pacing/check-in behavior) and any conventions. It's the only agent-instruction
  file; if `bd` regenerates an `AGENTS.md`, that's tool scaffolding, not a
  surface to keep in sync.
- **App UI text** - settings labels and hints, the setup steps
  (`setup-steps.ts`), the two tours (the setup guide, `tour/index-guide.ts`,
  and Settings' look round, `tour/settings-tour.ts`), a new install's welcome
  (`welcome.ts`), empty-state copy.
- **`ts/ui/src/i18n/zh.ts`** and **`ts/src/facilitation/language.ts`** - the
  Chinese UI catalog and the zh twins of every canned pool. The catalog is
  keyed on the English string, so rewording English reverts it to English
  until re-keyed (`tests/i18n.test.ts` fails on the orphan). Pools pair by
  position, so a reworded English entry keeps its old translation and a new one
  needs its twin in the same slot (`tests/language.test.ts` checks lengths
  only). Detail in [language.md](language.md).
- **`ts/src/facilitation/voice-command.ts`** - `COMMAND_LINES`, what the app
  says back after a spoken command. These carry their **zh inline** (`zhOr`),
  not through `registerZhPool`, because most of them take a number; a new
  command's acknowledgment needs both languages written here. Its `help` line
  is a *sample* of the commands, and the full list lives in the session info
  panel - keep the two honest about what actually exists.
- **`ts/src/facilitation/setup-lines.ts`** - `SETUP_LINES`, what the setup
  screen says out loud, en and zh inline: the answers to spoken requests, the
  `help` line, and the spoken tour, which describes each mode and the commands
  it takes. A renamed mode, a changed tab order or a new command can make a
  tour line wrong. Each line is also a **generated** clip per house voice
  (`ts/ui/public/voice-clips/`, manifest `ts/ui/src/voice-clips.json`); see
  "Edited a spoken setup line" below.
- **`ts/ui/src/voice-command-hints.ts`** - the one-time status-line nudges that
  teach the commands ("You can just say …"). A command that loses its by-hand
  control, or a reworded command, goes here too.
- **`ts/server/.env.example`** - comments describing config keys and defaults.
- **`THIRD-PARTY-NOTICES.md`** - if a vendored asset or bundled third-party
  component was added, removed, or upgraded.
- **Icons / assets** - `assets/app-icon*.svg` (the same figure in all four; keep
  them in sync) and every raster off them. The rasters are **generated** by
  `scripts/assets/generate-app-icons.sh`: the desktop set, the store icons, the
  iOS and Android launcher icons, and the app's favicon. **The site's favicon is
  hand-copied**: `ts/ui/public/aloud.png` to `docs/assets/aloud.png`, and
  `ts/ui/public/favicon.ico` to `docs/favicon.ico`.
- **Opening and closing sounds** - `ts/ui/public/audio/signature/`, one
  `<preset>-open.mp3` and `<preset>-close.mp3` per pair in Settings → Sessions.
  **Copies**, not sources: each is a render out of
  `assets/promo/signature-candidates/` (`synth_signature.py`), and that
  directory's README → "Chosen" says which candidate each preset is. A
  re-render reaches the app only when its file is copied over.
- **`LICENSE-EXCEPTION.md`** → "Trademarks" - names what is withheld as a
  brand (the name, the wordmark, the orb, the app icons, the signature sounds).
  The terms page's "License and open source" section says the same in a
  sentence, so a new brand asset belongs in both.

## Part B - change → consequence matrix

- **Added/removed/renamed an LLM provider** → settings dropdown + provider routes,
  README provider list, site provider pills, privacy-policy examples, store-listing
  provider claims.
- **Added/removed a feature or mode** → README, site, store listings, CLAUDE.md
  architecture, and privacy policy *if it changes a data flow*. A new mode also
  joins an STT pick (`ModeSpec.sparseSpeech`), which sets its mobile default
  recognizer and so whether it needs an account (`docs/mobile-beta/`, the store
  review notes); gets its introduction in `session-intros.ts`, en and zh, its
  prompt text in the ledger's registry, and a spoken name on the setup screen
  (or a line in `voice-commands.md` saying it has none). A mode in beta has its
  notice in `ui/src/beta-notice.ts`, and one that runs only on some models its
  `ModeSpec.passingModels`.
- **Added/removed a visual or a thing to gaze at** (`PARTICLE_KINDS` in
  `ui/src/particle-kinds.ts`, `GAZE_CHOICES` in `ui/src/gaze-object.ts`) → its
  name in `VISUALS`, or in the gazing asks, in `voice-command-specs.ts` and a
  rerun of `scripts/evals/score-command-judge.sh`, `VOICE_COMMANDS_SCREEN_NOTE`
  in `voice-command-hints.ts` when what it names changes, the name's zh entry,
  `style.md`, and README's tips.
- **Changed a setup step** (`ui/src/setup-steps.ts`, the `data-on` tags in
  `renderSetupHTML`) → its strings in `zh.ts`, `ts/smoke/smoke.mjs` (it walks
  Next twice to Begin), the store screenshot caption (`SHOTS` in
  `scripts/assets/store-screenshots.mjs`) and the landing carousel's alt text
  (`docs/js/shots.js` and `docs/index.html`) where they describe the first
  step.
- **Added/removed/renamed a setup preset** (`SETUP_PRESETS` in
  `src/facilitation/setup-presets.ts`) → its `voice` words, en and zh (and
  `PAIRS` in `zh-script.ts` for a traditional character a recognizer may write),
  its strings in `zh.ts`, its introduction in `session-intros.ts`, keyed on the
  id, en and zh (the prompt ledger reads it as a session piece), and the presets
  named on `docs/voice-commands/`, its zh twin and the store copy.
- **Added/removed a hosted STT or TTS provider** → `.env.example` + the
  `ts-server.md` env table and audition table, `pricing/providers.ttsRateFor`
  and the estimate labels, and the **privacy policy's "Who runs each aloud
  cloud model" table** (it names the voice/speech vendors, not just the LLM
  ones). A hosted STT model reaches the picker only through `HOSTED_STT` in
  `ui/src/adapters/stt-picker.ts` (its label, the languages it is offered in,
  a seed rate, or for a routed choice such as Hybrid the models it routes
  between and their `shortShare`; `succeededBy` for one retired into
  another).
- **Added/removed/renamed a hosted voice** (`voice-catalog.ts`) → the privacy
  policy's model table names every hosted voice under its provider, so any
  voice in or out means an edit there. A `house` voice says its name in the
  tour, so renaming one also touches `formerly` on its entry (saved picks and
  older clients), `voice-names.ts` for a zh voice (what it is called, shown
  and heard as), the setup lines that carry the name and their clips, and
  `voice-commands.md`.
- **Added/removed/renamed an opening and closing sound** (`SIGNATURE_SOUNDS` in
  `ui/src/signature-sound.ts`) → its two files (the id names them; `PRESETS` in
  `assets/promo/signature-candidates/app_copies.py` writes them), the label's
  zh entry, the "Chosen" table in `assets/promo/signature-candidates/README.md`,
  and `design-push.md` where it names the default. A retired id needs no
  migration: `resolveSignatureSound` falls to the default.
- **Changed where barge-in works** (an STT backend, a platform, the iPhone's
  headphones check in `bargesInOnOwnStream`, a voice echo cancellation can't
  remove in `voiceEchoCancelled`) → the setup STT notes
  (`setup-stt-quality-note`, `setup-stt-iphone-note` in `ui/src/views/setup.ts`)
  and their zh, the known issue on `docs/mobile-beta/`, "Known and accepted"
  in `store-submission-checklist.md`, and `voice-barge-in.md`.
- **Added/removed/reworded a spoken command** → its ask in
  `voice-command-specs.ts` and a rerun of
  `scripts/evals/score-command-judge.sh` (the asks share one request, so any
  edit rescores all of them), `COMMAND_LINES` (English *and* the inline zh),
  the `help` sample, the session info panel's list, the
  `voice-command-hints.ts` nudge if it has a by-hand twin, and the command
  examples quoted in README, the site FAQ, `docs/voice-commands/` and the
  store description.
- **Added/changed a judge-free command** (`mute-command.ts`, `end-command.ts`,
  `begin-command.ts`, `return-command.ts`: matched on the device, no judge) → its zh pattern in the
  same file, `docs/voice-commands/`, the info panel's no-judge Voice commands row (`views/session.ts`)
  and its zh, the noting circle's listen loop (`views/noting-session.ts`, which
  takes only these), README's "work everywhere" tip, `voice-commands.md`, and a
  rerun of `scripts/test/check-voice-loop.sh`.
- **Added/changed something sayable on the setup screen** (`setup-command.ts`:
  a `SetupAction`, a phrase, a `HEARD_AS` entry; or the tour's words in
  `tour-command.ts`) → its zh pattern in the same file, `setupVocabulary` (what
  the recognizers are told to expect; never "begin"), the action in
  `ui/src/setup-actions.ts` and its outcome's line in `setup-lines.ts`, the Jev
  asks in `setup-command-specs.ts` and a rerun of
  `scripts/evals/score-setup-judge.sh`, `scripts/evals/score-setup-voice.sh
  --summary-only` (local and free; the release's pre-release check runs it
  itself and commits the `misheard.ts` and `results/summary.txt` it rewrites,
  which the judge scoring reads), the
  read-aloud sheet in `manual-smoke.md`, and a rerun of
  `scripts/test/check-voice-loop.sh`.
- **Edited a spoken setup line** (`SETUP_LINES` in `setup-lines.ts`, en or zh)
  → `scripts/voice/render-clips.sh` (it renders only what changed and prices
  the run first; a line edited without it is silently not played on hosted
  voices), listen to anything it lists as suspect, commit the new clips with
  the manifest, and `scripts/voice/check-clips.sh` before a release. The same
  after changing which voices are flagged `house` in `voice-catalog.ts`, or a
  house voice's `gainDb` (the render re-levels its clips from their files,
  free; until it runs and the server deploys, the setup screen and the session
  play that voice at different levels). The same run renders the house voices'
  voice-picker previews into `server/preview-clips/`
  ([ts-server.md](ts-server.md#hosted-voices--auditioning-new-ones)): a changed
  preview phrase or house voice (id, style, lead, pace, levels) leaves its
  preview stale, played live until it is rendered, heard and deployed with the
  server. A new take starts unheard: `scripts/voice/hear-clips.sh` plays the
  unheard English ones and marks the good ones heard (`--zh` for Chinese);
  `scripts/release.sh` notes any English left.
- **Changed when the mic listens** (e.g. voice control opening it on setup,
  before a session) → the iOS mic purpose string in `ios/App/App/Info.plist`
  (`NSMicrophoneUsageDescription`, today "to hear what you say", with no
  "when"; quoted in `mobile.md`; the desktop twin is `src-tauri/Info.plist`) and
  the privacy policy's "Where your data goes". **Changed how the setup mic
  closes by itself** (`setupListeningLimits` in `ui/src/voice-start.ts`) → that
  section's setup-screen paragraph and the Settings hint under "Voice control on
  the setup screen" (`views/settings.ts`) and its zh: both say when it sleeps.
- **Added or demoted a hosted model** (`pricing/providers.ts` `MODELS`) → the
  housekeeping list in that file's header. A curated model of the same line
  as a demoted or delisted one takes over its saved picks (`lineSuccessor` in
  `ui/src/model-picker.ts`), so decide `noAutoUpgrade`; with none of its line,
  a demoted model's picks go to the nearest in cost of its family's shortlisted
  models and the default (`nearestCost`); any site or store copy
  naming models; the privacy policy's model table when a family, a background
  model or who hosts one changes; `evals/models.ts`.
- **Edited any user-facing English string** → see `zh.ts` in Part A. The
  translation is keyed on the English text; changing the text un-translates it.
- **Changed platform support** (e.g. mobile ships) → the "coming soon" lines on the
  site, README platform notes, store listings, the desktop-vs-mobile provider caveats,
  and `STORE_LISTING` in `ui/src/views/update-block.ts`, where the update screen
  and a phone browser's "Get the app" (`views/mobile-web-notice.ts`) send each
  phone (iOS goes to TestFlight until the App Store listing is live).
- **Rebrand / rename** → sweep every surface in Part A (name, repo URL, bundle id).
- **Changed visual identity** (orb gradient, colors, font) → `dev-docs/style.md`,
  the site CSS + app CSS (kept in sync), all icon/share-image sources, regenerate
  rasters. The ☁ credit glyph carries the logo's colors baked into its font
  (`ts/ui/src/assets/aloud-cloud.woff2`): change them in
  `scripts/assets/cloud-glyph-font.py` and rerun it.
- **Changed a default or config option** → the relevant defaults in `ts/src`
  (or `ts/server/.env.example` for server config), the settings UI, and any doc
  that quotes the value. The smart check-in waits (`defaultWaitSeconds`) are
  also quoted to users, as minutes of silence at the low and high ends: the
  guidance info panel (`info-guidance` in `ui/src/views/setup.ts`) and its zh
  twin. The hint beside that slider (`checkinCaption` in
  `ui/src/checkin-caption.ts`) and the waits drawn on felt sense's pace slider
  (`paceStopLabels`) read them themselves; a new check-in timing, or a change
  to which timing the slider sets, goes into `checkinCaption` and
  `guidanceLabel`. A wait that needs more room than "12m" outgrows the pace
  slider's pill thumb (`.slider-waits` in `ui/src/app-base.css`).
- **Changed where ☁ are sold** (`purchaseChannel()` in
  `ui/src/purchase-channel.ts`, a new payment method, store billing) → every
  string that tells someone to buy, shown or spoken, on a build that can't
  (`billing-messages.ts` and its server twin `CANNED_MESSAGES`,
  `describeCloudError`, the out-of-clouds dialogs, a voice preview's
  `previewErrorMessage`), the About box's donate block (`dropDonations` in
  `about.ts`), `topUpHint` +
  `docs/account/`, the terms' payment paragraph, the "Buying ☁" section of
  `store-submission-checklist.md`, and the Play "App access" text.
- **Changed data handling** (new network call, new stored data, new third-party
  service) → privacy policy + the App Store / Play data-safety answers.
- **Added/changed a free grant** (the connect grant, the beta bonus) → the
  thank-you dialog (`ui/src/sign-in-thanks.ts`) and its zh, the store
  description's free-credit sentence, and, if it records new grant keys
  (`grant_keys`, kept after deletion), the privacy policy's "Abuse prevention"
  and retention lines and `docs/delete-account/`.
- **Changed what a judge request carries** (`judgeState`, `JudgeContext`) → the
  privacy policy's "Voice commands and background functionality" says exactly what the check
  is shown, separately for aloud cloud and for opt-in / own-key sessions, and
  so does the in-app consent line (`VOICE_COMMANDS_CONSENT`).
- **Changed which store age tiers block, or what the age range is used for**
  (`tierFromReading`, `isBlockingTier` in `ui/src/age-tier.ts`) → the privacy
  policy's "Children" paragraph, the block screen's copy (`views/age-block.ts`)
  and its zh, `age-tier.md`, the terms' age paragraph, and the consoles'
  rating and target audience.
- **Added a modal, panel or full-screen cover** → it registers with
  `overlay-stack.ts` as it opens (`onBackdropClick`, or `trackOverlay` for one
  closed some other way), or Android's back acts on the page beneath it; one
  that must stay up never registers. The list is in `mobile.md`'s "Back
  button" row.
- **Added copy about another platform or a desktop-only provider** (macOS,
  Windows, the desktop app, Ollama, the Claude subscription) → leave it out
  when `isCapacitor()`, since a store reviewer can reach it, with a case in
  `tests/phone-desktop-passages.test.ts`; `mobile.md`'s row of that name lists
  what is left out today.
- **Changed when the facilitator gets a last word, or a synthetic event turn**
  (`closing-word.ts`, `session-timer.ts`, `smart-checkin.ts`) → a new event's
  prefix in `isSyntheticEventTurn`, its text in the prompt ledger's registry,
  `TurnKind` and `FACILITATOR_CALL_KINDS` in `ts/soak/`, `pacing.md` and
  `voice-commands.md`, and a rerun of `scripts/test/check-voice-loop.sh`.
- **Changed what a signed-out first visit meets** (the welcome, the setup
  steps, Next and Begin on them, the sign-in modal, the Settings heading, the session's Listening
  status, the catalog routes) → `ts/smoke/smoke.mjs`, which finds each by its
  selector; the deploy runs it against the live app, so a stale one turns the
  run red.
- **Added a stored pick, a setup field or a one-time flag** → its area in
  `ui/src/settings-reset.ts`, or the list of what a reset keeps, and
  `tests/settings-reset.test.ts`, which checks named keys only, so a new flag
  slips past it. A setting that shapes the prompt or the turn loop also goes
  into `conversationRunSettings` or `notingRunSettings`
  (`ui/src/session-run-record.ts`), which copy by name into a saved session's
  run record; never a key, token or account field, since History → Export
  sessions writes the whole session to a file.
- **Changed a pricing/estimate assumption** (`pricing/estimate.ts` profile, a
  model's rates, a new metered leg) → the ☁ badges and the setup footer's
  session pill, the "what are ☁?" explainer (`ui/src/clouds-explainer.ts`),
  the rate caveats in `ui/src/credit-rate.ts`, and any doc or site copy quoting
  a per-hour figure.
- **Changed when the early reply is asked for** (`QUICK_PASS_LEAD_MS`,
  `REPLY_LEAD_MS`, what `prepareReply` skips) → `DROPPED_REPLIES` in
  `ui/src/credit-rate.ts` and the table in
  [quicker-responses.md](quicker-responses.md).

## Part C - keep this list current

- Did this change introduce a **new place** that describes the product (a new page,
  a new doc, a new marketing surface)? **Add it to Part A.**
- Did it introduce a new **class of ripple effect**? Add it to Part B.
- If a surface listed here was removed, delete its entry.

## Part D - minimum client version

`MIN_CLIENT_VERSION` in `ts/server/src/min-client-version.ts` holds the oldest
app version aloud cloud still serves, per platform (desktop, Android, iOS;
`0.0.0` is none). A build below its platform's minimum gets a blocking "Time to
update" screen at load and at Begin (`ts/ui/src/update-gate.ts`). The web app
has none: it is always the last release. A raise ships with this release's
server deploy. `scripts/release.sh` asks the pre-release check for a
recommendation and applies it once the developer confirms; this part is what
the recommendation rests on.

**Default: no change.** Raise a platform only for one of these, and say which:

- **A breaking change**: the server in this release no longer serves older
  builds correctly (a field, route or behavior they depend on is gone or
  reshaped). The contract is meant to stay backward-compatible, so this is
  rare and usually a mistake to fix instead.
- **A cost saving older builds miss**: a client fix that cuts what a session
  bills by a meaningful share, about a fifth or more for the people it
  affects, or that stops a build paying for work it repeats. The builds from
  before 2026-09-22 re-sent growing audio and billed desktop users for speech
  recognition several times over: that is the bar.
- **A judgment call**: anything else that makes an old build harmful to keep
  running (a privacy, safety or data-loss fix). Spell out why.

**Which version, per platform.** The oldest version that has the fix (or
speaks the new server), not simply the newest one:

- **Desktop** may go as far as the version being released. A desktop build
  blocks only once the updater offers a version at or above the minimum, so
  the minutes before the release's bundles exist strand nobody.
- **Android and iOS** may go only to a version already live in that store,
  never to the version being released, which no phone can install yet. Phones
  trail. What is live is the store lookup `scripts/release.sh` hands the check
  at the end of its prompt (`scripts/release/store-versions.sh` prints the same
  lines by hand), not any doc: Play's public listing, Apple's public App Store
  lookup, and for iOS while it is not on the App Store, the last TestFlight
  upload `scripts/release/ios-archive.sh --upload` recorded on this Mac. An
  upload reaches testers only once it is in the external group, so one from
  the same day may not be live yet. A phone the lookup reports as unknown gets
  no raise: say the lookup failed. Each release also asks whether a phone can
  now catch up to a cutoff desktop got earlier. When a phone raise has to wait
  for a build to go live, file a bead for it (the platform, the version, the
  reason).
- Never lower a minimum, and leave it alone on a prerelease: the script
  refuses the first and skips the step for the second.

**The reply ends with** a line `Minimum versions:`, two to four plain lines of
reasoning, and a last line `MINVERSION: none`, or `MINVERSION:` with only the
platforms to raise (`MINVERSION: desktop=2.21.0 android=2.17.0`). Don't edit
the file: the script shows the reasoning and the change, asks (Enter is yes),
then writes and commits it ahead of the version bump
(`scripts/lib/min-version.sh`). It refuses a phone above the version the
lookup found, and for a phone the lookup could not tell it says so, and Enter
is no.

**By hand.** `scripts/release/min-version.sh desktop=2.21.0 android=2.17.0`
raises and commits a minimum whatever the check said (no arguments shows the
current ones and what the stores have live). It keeps the same rules: never
lower, nothing newer than the version being released, and no phone above what
its store has live, which it looks up itself; for a phone it cannot look up it
says so and asks, and Enter leaves it. Use it when the check recommended
nothing but you want a cutoff, when the check was skipped, and before
`scripts/release.sh retry`, which skips the check.

## Part E - prompts since the last release

`scripts/prompts/check-prompts.sh` lists each prompt whose text changed since
`ts/prompt-ledger.json` was stamped, by reach with session first, the diff, and
the pieces still `draft` (changed by an agent, not verified by Alex). It is a
report and never fails. A prompt added since then shows only if
`ts/scripts/prompt-ledger/registry.ts` lists it. Besides the prompts, the
registry lists the app's own fixed lines in English and 中文, from
`ts/scripts/prompt-ledger/canned.ts`: the fallbacks and canned openers, the
answers to voice commands in a session and on the setup screen, the tour, the
voice preview and the billing notices.

The agent's part: run the check, add any prompt the registry misses, and tell
Alex what waits for him (the check's last lines say how many). A piece that
was in the app before the registry listed it goes into the ledger with
`npm --prefix ts run prompts:adopt -- <date>` rather than waiting for the
stamp, which would take it for new: it reads the piece's history since the
date and gives English text unchanged since then `baseline` (`verified`, with
`--heard`, when Alex says he has heard it in the app), text changed since
`draft` unless his own commit changed it, and 中文 `parked`. It adds entries
only, and the agent commits them.

Alex's part is the stamp, `scripts/prompts/stamp-prompts.sh`, run in a
terminal. It shows each session and support piece that would be draft, as a
word diff where it changed and whole otherwise, and asks: Enter (or `y`)
verified, `n` left draft, `q` finishes early (the answers so far are kept, the
rest stay draft; Ctrl-C writes nothing). Then it writes the ledger at HEAD and
commits it. Dev pieces he reads when he chooses: `scripts/stamp-prompts.sh`
with no arguments offers a menu of them by group (rubric, judges, personas),
or by part of their id (`scripts/prompts/stamp-prompts.sh rubric`). Without a
terminal the stamp writes nothing: it is not an agent's to run.

`scripts/release.sh` brings this up itself, ahead of the pre-release check:
it prints what waits (`ledger_step` in `scripts/lib/prompt-ledger.sh`) and
offers to run the stamp there. It is an offer, never a gate: `n` skips it, and
a draft prompt does not hold a release. When no session or support prompt
waits and the stamp would only record (dev prompts, his own edits), Enter
skips it. If the check or a fix session then
leaves something new waiting, it says so once more.

What counts as verified: his own edits (his commit, no `Co-Authored-By`), which
the stamp verifies without asking, and everything else only by his Enter or
`y` in the stamp, on the text it shows him. Something he has already approved
elsewhere he can pass there without rereading it.

Chinese text an agent wrote or changed is `parked` instead of draft, set aside
until Alex asks for a 中文 pass. A piece is Chinese when the registry gives it
a language and `isChinese` in `ts/scripts/prompt-ledger/ledger.ts` says that
language is Chinese: today the pieces kept by language, such as
`session-intros/unwind/zh-CN`. An English prompt with Chinese examples in it
is not one. Nothing brings a parked piece up to him: the stamp and
`ledger_step` leave it out, and the check counts it only in its totals line,
so it is not part of what the agent tells him. The pass is
`scripts/prompts/stamp-prompts.sh zh`, which shows the parked pieces as the
stamp shows drafts: Enter verifies one, `n` leaves it parked. His own commit
verifies a Chinese piece as it does any other.

## Part F - waiting on a later release

Things to do once a change has been out for a while. Check each entry at every
release and tell Alex only about the ones that are due; with none due, or no
entries, the report has no line for Part F. Delete an entry once it is done.
