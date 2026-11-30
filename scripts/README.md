# scripts

The top level is what Alex runs by hand, each from any directory.

- `android-aab.sh`: build the signed Android bundle for the Play Console.
- `android-run.sh`: build the web UI and run the app on an Android device.
- `audition-voices.sh`: build the voice audition page; paid, except `--rebuild`.
- `build-zh-review.sh`: write the Chinese-translation review doc.
- `check-clips.sh`: check every stored voice clip is current, with no long tail.
- `check-prompts.sh`: list the prompts changed since the ledger was stamped.
- `check-voice-loop.sh`: run a whole session by voice in the web UI, no mic.
- `collect-stt-clips.sh`: receive a phone's speech clips over USB.
- `desktop-dev.sh`: run the desktop app beside a local aloud cloud.
- `hear-clips.sh`: play the unheard voice previews and mark the good ones heard.
- `ios-archive.sh`: archive the iOS app and upload it to TestFlight.
- `judge-evals.sh`: blind-judge an eval sweep's replies.
- `min-version.sh`: show or raise the oldest app version aloud cloud serves.
- `release.sh`: checks, version bump, tag, push, GitHub release, mobile builds.
- `render-clips.sh`: render missing or stale voice clips; spends only with `--yes`.
- `replay-stt.sh`: replay saved speech clips against hosted speech-to-text models.
- `report-evals.sh`: build one HTML page from every eval sweep and soak run.
- `score-command-judge.sh`: score the spoken-command judge on its corpus.
- `score-setup-judge.sh`: score the setup screen's judge on its corpus.
- `score-setup-voice.sh`: score what local Whisper hears of setup requests.
- `score-silence-judge.sh`: A/B the silence classifiers, Jev against Haiku.
- `server-dev.sh`: run a local aloud cloud in watch mode.
- `site-screenshots.mjs`: re-shoot the landing page's app screenshots.
- `smoke-test.sh`: run the smoke suite against a local build.
- `soak-web.sh`: soak tier 2, whole sessions through the web UI out loud.
- `soak.sh`: soak tier 1, an LLM meditator through whole sessions, scored.
- `stamp-prompts.sh`: restamp the prompt ledger with what Alex read and wrote.
- `store-screenshots.mjs`: shoot the app-store screenshots for every device.
- `web-dev.sh`: run the web UI and a local aloud cloud for a browser.

## assets/

- `cloud-glyph-font.py`: build the ☁ credit glyph's font and picture.
- `generate-app-icons.sh`: re-render every icon raster from the SVG sources.
- `generate-icon.sh`: render the macOS `.icns` icon.
- `generate-share-cards.sh`: render the share card and store graphics from SVG.

## promo/

- `build-promo-video.sh`: add the title and end cards to a phone recording.

## tools/

- `bd-board.py`: write the Beads backlog as a browsable HTML board.
- `blackhole-driver.sh`: park or unpark the BlackHole audio driver.
- `dev-bundle.sh`: build and open a debug desktop bundle.
- `reconcile-cloud-spend.mjs`: compare aloud cloud's computed spend with provider bills.

## lib/

Shared pieces the scripts source, not things to run.
