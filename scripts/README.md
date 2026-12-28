# scripts

Every script lives in a folder named for what it does; the top level holds shortcuts to the ones Alex runs most.

## Shortcuts

- `release.sh`: cut a release (`release/release.sh`).
- `desktop-dev.sh`: run the desktop app beside a local aloud cloud (`dev/desktop-dev.sh`).
- `server-dev.sh`: run a local aloud cloud in watch mode (`dev/server-dev.sh`).
- `android-run.sh`: build and run the app on an Android device (`dev/android-run.sh`).
- `smoke-test.sh`: check a signed-out first visit still works, about 10 s, spends nothing (`test/smoke-test.sh`).
- `site-screenshots.sh`: re-shoot the landing page's app screenshots (`assets/site-screenshots.mjs`).
- `store-screenshots.sh`: shoot the app-store screenshots (`assets/store-screenshots.mjs`).
- `stamp-prompts.sh`: restamp the prompt ledger: with no arguments, a menu of what waits and the dev drafts by group; Enter verifies each prompt shown (`prompts/stamp-prompts.sh`).

## dev/

- `admin-demo.sh`: the admin panel over made-up people, for working on it; no keys, no database, spends nothing.
- `android-run.sh`: build the web UI and run the app on an Android device.
- `desktop-dev.sh`: run the desktop app beside a local aloud cloud.
- `dev-bundle.sh`: build and open a debug desktop bundle.
- `server-dev.sh`: run a local aloud cloud in watch mode.
- `web-dev.sh`: run the web UI and a local aloud cloud for a browser.

## release/

- `android-aab.sh`: build the signed Android bundle for the Play Console.
- `ios-archive.sh`: archive the iOS app and upload it to TestFlight.
- `min-version.sh`: show or raise the oldest app version aloud cloud serves.
- `release.sh`: checks, version bump, tag, push, GitHub release, mobile builds.
- `store-versions.sh`: which version Google Play and the App Store have live, looked up now; for iOS before the App Store, the last TestFlight upload from this Mac.

## voice/

- `audition-voices.sh`: build the voice audition page; paid, except `--rebuild`.
- `check-clips.sh`: check every stored voice clip is current, with no long tail.
- `hear-clips.sh`: play the unheard voice previews and mark the good ones heard.
- `render-clips.sh`: render missing or stale voice clips; spends only with `--yes`.

## prompts/

- `check-prompts.sh`: list the prompts changed since the ledger was stamped.
- `stamp-prompts.sh`: restamp the ledger once a release; Alex runs it in a terminal, and it shows each draft prompt and asks (Enter or y verifies). No menu: the shortcut has that. `zh` shows the parked 中文 pieces instead.

## test/

- `blackhole-driver.sh`: park or unpark the BlackHole audio driver the web soak uses.
- `check-voice-loop.sh`: run a whole session by voice in the web UI, no mic.
- `smoke-test.sh`: build the web app and check a signed-out first visit: it boots onto the setup screen's first step and Next twice reaches Begin, the model and voice lists load, Begin asks for sign-in, Settings opens, and an own-key session reaches Listening. Signed-in use, billing, real model replies and speech are not covered.
- `soak-web.sh`: soak tier 2, whole sessions through the web UI out loud.
- `soak.sh`: soak tier 1, an LLM meditator through whole sessions, scored.

## evals/

- `build-evals-page.sh`: build the site's model evals page from `ts/evals/site-page.md`, its marks computed from the sweeps it names; `--preview` writes a copy to look at and leaves `docs/` alone, `--marks` shows each mark and the number behind it. Once it has written the page, `run-evals.sh`, `judge-evals.sh`, `report-evals.sh` and the release rebuild it.
- `check-report.sh`: drive the eval report page in headless Chrome: every tab, the bar, the side panel, Back and focus, the hover box, check and judge text, replies with the line they answered and their transcripts, an old link, narrow windows, and a dataset with gaps.
- `collect-stt-clips.sh`: receive a phone's speech clips over USB, for `replay-stt.sh`.
- `compare-stt-latency.sh`: how long speech recognition makes you wait in your own sessions, GPT against Hybrid, stage by stage; reads saved sessions, spends nothing.
- `judge-evals.sh`: blind-judge an eval sweep's replies.
- `replay-session.sh`: replay a real saved session's replies on other models, then blind-judge them beside the reply really spoken; output stays local.
- `replay-stt.sh`: replay saved speech clips against hosted speech-to-text models.
- `report-evals.sh`: build one HTML page from every eval sweep and soak run.
- `run-evals.sh`: measure models on the protocol fixtures; hosted models cost money, local ones are free.
- `score-command-judge.sh`: score the spoken-command judge on its corpus.
- `score-setup-judge.sh`: score the setup screen's judge on its corpus.
- `score-setup-voice.sh`: score what local Whisper hears of setup requests.
- `score-silence-judge.sh`: A/B the silence classifiers, Jev against Haiku; `card` scores the crisis card and its second look.
- `write-lead-in.sh`: write a fixture's mid-session lead-in, a line at a time (a new stepping-out fixture needs one).

## assets/

- `cloud-glyph-font.py`: build the ☁ credit glyph's font and picture.
- `evals-share-card.mjs`: render the model evals page's link-preview card from the page's own table.
- `orb-fill.mjs`: draw the orb's bands from three numbers and print the values the app's and the site's stylesheets hold.
- `page-share-card.mjs`: render the link-preview cards of the how-to, tips and voice commands pages from the pages' own words.
- `android-launch-mark.py`: the Android launch screen's drawing; `generate-app-icons.sh` runs it.
- `generate-app-icons.sh`: re-render every icon and the phones' launch screens from the SVG sources.
- `generate-icon.sh`: render the macOS `.icns` icon.
- `generate-share-cards.sh`: render the share card and store graphics from SVG; `site` renders the share card alone, as the release does.
- `icon-toy.mjs`: open a page for trying colours on the app icon: four handles on the official gradient, a brightness for the bands, and the size and place on the tile. It changes no icon.
- `site-screenshots.mjs`: re-shoot the landing page's app screenshots.
- `store-screenshots.mjs`: shoot the app-store screenshots for every device.

## promo/

- `build-promo-video.sh`: add the title and end cards to a phone recording.

## tools/

- `bd-board.py`: write the Beads backlog as a browsable HTML board.
- `build-zh-review.sh`: write the Chinese-translation review doc.
- `check-firefox-pop.py`: where the Firefox speech pop stands upstream, in a few lines.
- `reconcile-cloud-spend.mjs`: compare aloud cloud's computed spend with provider bills.

## lib/

Shared pieces the scripts source, not things to run.
