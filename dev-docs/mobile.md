# Mobile build guide (Capacitor - iOS & Android)

How to build and run the aloud mobile app. The shell is **Capacitor** (not
Tauri mobile - decision in bead `meditation-pal-zp47` / `-nn1`): it wraps the
same `ts/ui` web app in the OS system WebView (WKWebView / Android System
WebView) and adds native plugins for the things a browser can't do. Desktop
stays on Tauri; only the mobile shell + a few platform adapters differ.

Signing + store release (TestFlight / Play internal testing) is a separate
walkthrough: [mobile-signing.md](mobile-signing.md).

`ts/ios/` and `ts/android/` are **committed** - they carry hand-edited native
config (permission strings, URL schemes, capabilities, icons) that `cap add`
would wipe. A fresh clone builds without regenerating them. The "required native
config" section below is the record of those edits, for reference or a rebuild.

## What runs where

- **UI**: `ts/ui` built to `ts/ui/dist` (`webDir` in `capacitor.config.ts`),
  loaded from `capacitor://localhost` (iOS) / `https://localhost` (Android).
- **App mode**: a production Capacitor build resolves to **web mode**
  automatically (`app-mode.ts` → not Tauri, not `import.meta.env.DEV` → `web`).
  So Ollama / claude-proxy are hidden and **aloud cloud** is the default
  provider, exactly like the hosted website.
- **Backends**: there is no on-device backend. `/app/v1` (catalogs, system-info)
  and `/cloud/v1` (auth, credits, metered LLM/STT/TTS) both resolve **off-origin
  to aloud cloud**, via `VITE_ALOUD_CLOUD_URL` baked into the build (see First
  build).

### Native adapters (swap on `isCapacitor()`)

Everything mobile-specific is gated on `isCapacitor()` (`ui/src/is-desktop.ts`)
and is a no-op on web/desktop, so these changes never touch the other builds:

| Concern | Native (Capacitor) | Web / desktop | File |
|---|---|---|---|
| Storage | Android: `CapacitorKv` (@capacitor/preferences, SharedPreferences). iOS: the app's own `DeviceStore` plugin (`DeviceStorePlugin.swift`): the Keychain for the sign-in and own keys, files for the rest. Either backup carries sessions and settings only when turned on ([Device backup](#device-backup)) | `LocalStorageKv` | `adapters/kv.ts`, `adapters/capacitor-kv.ts`, `adapters/ios-kv.ts` |
| STT | `CapacitorSttEngine` (SFSpeechRecognizer / Android SpeechRecognizer): noting's default; the facilitated modes default to aloud cloud and list it last (`sttSettingKey`, [mobile-device-validation.md](mobile-device-validation.md)). An Android phone with no recognition service is offered none, so noting falls to aloud cloud and its setup says why (`probeNativeStt`, at boot) | web-speech / server-whisper / aloud cloud | `adapters/stt-picker.ts`, `adapters/capacitor-stt.ts` |
| The mic permission | Android: before the first system prompt, a card says where speech goes for the session's recognizer, and dismissing it asks nothing (`discloseMicUse`, from `ensureMicPermission`'s `beforeAsk`). Where the session needs aloud cloud and the phone hasn't agreed to it, the card is aloud cloud's consent sheet instead (`askCloudConsent`, `cloud-consent.ts`), which every platform otherwise shows at Begin (`ensureCloudAccess`). Both apps: a denied mic says to allow it in the phone's settings, with "Open phone settings" (the app's own `AppSettings` plugin, `AppSettingsPlugin.java` / `.swift`: Android's App info page, iOS's page in Settings), since Android never asks again after a second refusal | the browser's own prompt; a denied mic says to allow it for the site | `mic-disclosure.ts`, `mic-permission.ts`, `mic-check.ts` (`micDeniedRoute`), `open-app-settings.ts` |
| Keep-awake | `@capacitor-community/keep-awake` | web Wake Lock API | `wakelock.ts` |
| Screen dim | on battery, black after 3 minutes without a touch (never during kasina gazing) with a dim "Screen dimmed, tap to brighten" left up, drifting once a minute against OLED burn-in, plus the brightness down (`ScreenDimPlugin.java` / `.swift`, local to each app; the iOS one also reads the battery, which WebKit keeps from the page, and puts the phone's own brightness back whenever the app stops being in front) | the black cover alone, on touch devices whose browser reports the battery | `screen-dim.ts` |
| Barge-in on aloud cloud | iOS: the app's own `AudioRoute` plugin (`AudioRoutePlugin.swift`) reports headphones and route changes; on the speaker the mic closes while the facilitator speaks ([voice-barge-in.md](voice-barge-in.md)). Android barges in on the speaker too | iPhone Safari can't see the route, so it never barges in | `audio-route.ts` |
| Saving a file (History → Export sessions) | the app's own `FileExport` plugin: Android's system save picker (`FileExportPlugin.java`), iOS's share sheet (`FileExportPlugin.swift`). The WebViews drop a blob-link download without a word | a blob-link download (desktop reveals the sessions folder instead) | `file-export.ts` |
| Volume off or very low | the app's own `OutputVolume` plugin (`OutputVolumePlugin.swift` / `.java`): a session says so in a banner above the status line. Nothing is read until the session's mic is open and a second more, so Android has settled the stream the session plays on, media or call (read sooner, a media volume at zero said "off" for a session on the call stream); "off" is looked for from then through the first minute and stays until it is turned up; "very low" (speaker only, one step from the bottom) is that first reading alone, a hint that goes after ten seconds; iOS can't read the ring/silent switch. Never a gate on Begin | nothing: a page can't read the system volume, and the desktop shell doesn't yet | `output-volume.ts` |
| External links | `@capacitor/browser` (in-app SFSafariViewController / Custom Tab); a `mailto:` goes to the webview instead, which the plugin can't open | Tauri opener / full-page redirect | `external-links.ts` |
| System bar icons | follow `data-theme` (Capacitor's core `SystemBars`), since the app draws edge-to-edge and the theme can differ from the device's | nothing | `system-bars.ts` |
| Buying ☁ | Android sells nothing in the app (`purchaseChannel()` is `'none'`) and may name aloud.rest/account in plain text, never as a link (`topUpHint`). iOS sells App Store packs through the buy modal once aloud cloud lists them (`'store'`: the app's own `StoreBilling` plugin, `StoreBillingPlugin.swift`, runs StoreKit 2 and `store-billing.ts` relays each transaction for credit; no gifts, no custom amount), and until then sells nothing and says nothing. Neither store build shows the About box's donate block (`dropDonations` in `about.ts`), and its "aloud" wordmark is plain text, not a link to aloud.rest, whose page takes tips and sells ☁ (`unlinkWordmark`) | our own checkout (Stripe, USDC); Ko-fi, Venmo and the crypto address in the About box | `purchase-channel.ts`, `store-billing.ts` |
| Back button (Android) | closes the overlay on top and nothing else for that press (`dismissTopOverlay` in `overlay-stack.ts`): every modal that registers through `onBackdropClick`, so a modal kept in the page calls it as it opens, plus the session info panel, the More sheet, the tours, the end-session confirm, the dimmed screen and a new install's welcome (`welcome.ts`); and while the setup steps show Back, a press is one step back (`syncBackPress` in `setup-steps.ts`). With none open, in-app history (mid-session that is the end-session confirm), and from the root view the app goes to the background. A screen that must stay up (age, update) never registers | the browser's own back | `android-back.ts`, `overlay-stack.ts` |
| Sign-in | native Google/Apple via `@capgo/capacitor-social-login` (+ email) | web GIS / Apple JS, or desktop loopback PKCE | `sign-in-modal.ts`, `native-signin.ts` |
| Copy about other platforms | left out, since a store reviewer can reach it: the TTS engine menu and its hints (desktop only, `renderTtsEngineControls`), the Claude subscription and Ollama in the LLM "?" panel, which describes only the kinds of provider the menu lists (`llmInfoPanelBody`; pinned by `tests/phone-desktop-passages.test.ts`), and the Settings tour's line about AI on your computer, said only where the provider menu lists Ollama (`modelCardText`) | all of it | `views/settings.ts`, `tour/settings-tour.ts` |
| Review prompt | a good session is 5 minutes or more with at least 4 lines said by the meditator, no stepping out or crisis card, and not ended by the idle auto-quit; one of 9 minutes or more with at least 7 lines counts as two. At the end of one, once there have been 4 since the last ask (points kept on the phone, apart from history), the app's own `StoreReview` plugin asks the store for its rating prompt, after 5 seconds with the screen untouched and at most once every 123 days: Play's in-app review sheet (`StoreReviewPlugin.java`), StoreKit's `requestReview` (`StoreReviewPlugin.swift`). A touch, or leaving, puts it off to the next good session. The store's quota decides whether it shows and never says. To see it on Android: a build from the internal test track (quota off there); internal app sharing shows it with submit disabled, a dev install shows nothing. On iOS: a build run from Xcode always shows it (submitting does nothing), TestFlight never does. On Android, Settings also ends with "Rate aloud", which opens the Play listing; iOS gets it once the App Store listing is live (`STORE_LISTING`) | nothing | `store-review.ts`, `renderRateSection` in `views/settings.ts` |
| Store age signal | the app's own `AgeSignals` plugin (`AgeSignalsPlugin.java` / `.swift`): Play Age Signals / Apple's Declared Age Range, read at boot; under 13, or a parent's approval pending or declined, is a blocking screen ([age-tier.md](age-tier.md)) | nothing is asked: always adult | `age-tier.ts` |

The plugins local to the app (iOS's `AudioRoute`,
`DeviceStore` and `StoreBilling`, both apps' `ScreenDim`, `FileExport`, `OutputVolume`, `AppSettings`,
`AgeSignals` and `StoreReview`)
aren't found through npm, so each is registered by hand: Android in
`MainActivity.onCreate`, before `super.onCreate`; iOS in
`MainViewController.capacitorDidLoad`. That subclass
works only because `Main.storyboard` names it as the view controller; a
storyboard put back to `CAPBridgeViewController` drops the plugin, and the JS
call fails as unimplemented.

#### The speech plugin is patched - don't lose the patch

`@capacitor-community/speech-recognition` is patched in `ts/patches/`, applied by
`postinstall` via patch-package (the Android build compiles plugin source
straight from `node_modules`, so the patch is required at build time).
Stock v7 leaves `onReadyForSpeech` empty and, in partial-results mode, rejects an
already-resolved call on `onError` - so JS saw neither "recognizer is live" nor
any error (NO_MATCH, SPEECH_TIMEOUT, BUSY). The patch emits `listeningState:
'ready'` and `listeningState: 'error'` (with the numeric `errorCode`, since
stock maps the API 31+ codes such as SERVER_DISCONNECTED to "Didn't
understand", which reads as silence); `CapacitorSttEngine` keys its startup
watchdog and silence handling on them. Note the stock `'started'` event is
`onBeginningOfSpeech` - user speech, not launch. Since 2026-11-14 the patch
also adds a `biasPhrases` start option, the setup screen's vocabulary:
`contextualStrings` on iOS (so it patches the iOS source too) and
`EXTRA_BIASING_STRINGS` on Android 13+. Neither has run on a phone
([voice-commands.md](voice-commands.md#the-mic)).

The Android session model (`meditation-pal-lbl5`, 2026-09-06) is the bigger
patch. Stock destroyed and recreated the `SpeechRecognizer` on every `start()`
(a fresh service bind per segment, 1-3s deaf, ERROR_CLIENT when the bind raced
the old teardown). Patched: one recognizer for the life of the plugin, created
with `createOnDeviceSpeechRecognizer` where available; nothing in the loop
cancels or destroys it, and a `start()` issued while a session is live is queued
until that session closes. The close is reported as a `partialResults` event
with `final: true` (usually with no matches - in dictation mode the last partial
was the transcript), so the adapter folds the segment and relaunches in ~50ms.
The `silenceLengthMs` start option sets Android's
`EXTRA_SPEECH_INPUT_*_SILENCE_LENGTH_MILLIS` extras; on the OnePlus 13 that
governs the no-speech timeout (and roughly the session length), not the
in-utterance endpointer, so the adapter sends a long
`NATIVE_ENDPOINT_SILENCE_MS` and its own end-of-turn timer owns the turn. The
recognition service also plays an earcon on the notification stream at every
session start and end (heard by its own endpointer - a restart loop with a
beep every few seconds); the plugin mutes that stream while a session is open.
When the on-device recognizer refuses the language (error 12, not supported,
or 13, not downloaded: a 中文 session on a phone with only the English model),
the plugin builds the default recognizer instead for the rest of the process,
and the adapter relaunches once (`ERR_LANGUAGE_UNAVAILABLE` in
`capacitor-stt.ts`); a refusal after that surfaces in plain words
(`describeSttError`), noting included (`isRecognizerUnusable`). Not yet seen on
a phone (`meditation-pal-qk5n`).
Two rules from the 2026-09-07 pass (`meditation-pal-7nl2`, `cddo`):
`stopListening()` does not close a dictation session either - it runs on for
seconds, still transcribing the speaker during the reply - so the plugin drops
partials after a JS `stop()` and a `stop()` voids any queued start; and the
recognizer holds a short utterance's text until its own end-of-speech while
signalling the next one's `started` up to 2.5s before any text, so the adapter
re-arms its pause window from `started` and from post-`stopped` text, not from
live partials alone.

To change the patch: edit under `node_modules`, then
`npx patch-package @capacitor-community/speech-recognition --exclude 'android/build'`
(the exclude keeps gradle's build artifacts out of the diff). Because
postinstall runs it, `patch-package` is a **regular dependency**, not a dev one:
the server image installs with `--omit=dev` and died on a missing binary until
that moved (`ce07963`).

Cloud-mic sits have their own Android quirk, outside the plugin: the WebView's
echo-cancelled capture holds the app in communication mode while it is open
(leaving it about 1 s after the last capture stops, measured 2026-11-19) and
plays TTS on the voice-call stream (the rocker reads Call - known,
`meditation-pal-0ecr`). Each switch mutes or moves the sound playing, so a
session's capture opens before its first sound and closes after its last
([audio-output.md](audio-output.md#the-mic-around-a-sessions-sounds)). The audio service drops the WebView's route request
while the app is backgrounded, so after a lock/unlock playback fell back to the
earpiece; `MainActivity` re-requests a route on resume, on mode change and when
a device comes or goes (`meditation-pal-wxj5`). It asks in the WebView's own
order, wired then Bluetooth then speaker (`AudioRoutePolicy`): its request and
the WebView's are separate clients of one uid and the newer wins, so asking for
the speaker with headphones connected took the session off them
(`meditation-pal-4xkx`). With Bluetooth headphones a cloud-mic sit runs on the
call link (headset mic, call-quality voice); communication mode cannot play to
A2DP. Diagnose routing with `dumpsys media.audio_flinger`
(track rows carry stream type and usage per pid; `CFG_EVENT_CREATE_AUDIO_PATCH`
names the device) and the communication-route log in `dumpsys audio`.

## Prerequisites

- **Node** (repo's version) + the deps: `cd ts && npm install`.
- **iOS**: macOS, Xcode, and **CocoaPods** (`sudo gem install cocoapods` or
  `brew install cocoapods`). An Apple Developer account for signing / TestFlight.
- **Android**: Android Studio (or the SDK command-line tools) and a **JDK 21** - Capacitor 8's Gradle modules target Java 21, so JDK 17 fails with
  `invalid source release: 21`. Android Studio's bundled JBR is JDK 21; point
  Gradle at it (`JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"`)
  or `brew install --cask temurin@21`. Set `ANDROID_HOME` (default
  `~/Library/Android/sdk`). A Play Console account for internal testing.
- **Decline Android Studio's upgrade prompts** (AGP / Gradle "Upgrade
  Assistant"): Capacitor generates the project against a pinned AGP major,
  and its plugins under `node_modules` build against it too - accepting the
  bump (e.g. AGP 9) breaks the build immediately. Those upgrades arrive via
  Capacitor releases (`npx cap migrate`). If accepted by accident, revert
  `android/build.gradle`, `android/gradle.properties`, and
  `android/gradle/wrapper/gradle-wrapper.properties`.

## First build

The `cap:*` npm scripts build the UI and sync in one step. They take
`VITE_ALOUD_CLOUD_URL` from the committed `ui/.env.production` (an env var
overrides it) and refuse to run if neither sets it, since a build without it has
no backend:

```bash
cd ts
npm run cap:android:run  # ui:build + cap sync android + Gradle build +
                         # install/launch on the connected device (adb).
                         # No Android Studio needed - the main way to run.
npm run cap:sync       # ui:build + cap sync (both platforms)
npm run cap:ios        # ui:build + cap sync ios + open Xcode
npm run cap:android    # ui:build + cap sync android + open Android Studio
```

`cap:android:run` auto-picks the only connected device/emulator; with several,
it prompts (or pass `-- --target <adb-serial>`). It installs the debug APK -
release/Play builds still go through the signed `.aab` path
([mobile-signing.md](mobile-signing.md)). Android
Studio is only needed for native debugging; the webview console is available
directly with `adb logcat -s Capacitor/Console Capacitor`.

**Reading a test pass afterwards.** The raw console stream is never kept: it
logs Preferences reads, tokens among them. With dev mode on in the app, keep
only the audio and timing lines, which carry lengths and never words:

```bash
adb logcat -T 1 -v time -s Capacitor/Console:I \
  | grep --line-buffered -E "\[(vad|stt-[a-z]+|echo-guard|turn|signature|setup-clip|age-check)\]" \
  >> .probe-data/phone-$(date +%F)/diag-live.log
```

`scripts/evals/collect-stt-clips.sh` saves the speech clips the app sends (its
"save my speech clips" switch) under `.probe-data/phone-captures/`; they are
the developer's speech and stay on his machine. `adb shell dumpsys audio`,
taken within a couple of minutes of a run, has the call-mode changes ("phone
state") and each player's starts and stops ("playback activity"); its
timestamps are not local time on every phone.

After any UI change re-run `cap:android:run` (or `cap:sync`; `npx cap copy`
suffices for web-asset-only changes). Rebuilding from inside Android Studio
does NOT rebuild `ui/dist` - it repackages the last-synced bundle. For fast
iteration use live-reload: uncomment the `server` block in
`capacitor.config.ts` (point `url` at your LAN Vite dev server) or run
`npx cap run ios --livereload --external`.

**What the iOS Simulator can't test** (found 2026-10-17). It is good for
layout, text fields, sign-in by email and the page flow, with Safari → Develop
→ Simulator for the console. But:
- **No speech recognition at all.** WKWebView's `getUserMedia` there is
  WebKit's mock device ("Mock audio device 1" in the simulator's log), so
  aloud cloud STT gets no speech. Built-in transcription fails with "Failed to
  initialize recognizer": the simulator has no on-device speech model
  (`localspeechrecognition` errors loading it). For the cloud-mic turn flow,
  use desktop Chrome with DevTools' iPhone emulation, which takes the iPhone
  path with a real mic.
- **No mic permission prompt.** With the mock device WebKit skips the OS
  prompt, so a fresh-install permission flow needs a phone.
- **No echo test.** Even the real-mic path runs through the Mac's speakers
  and macOS's echo canceller, which behaves nothing like an iPhone speaker
  (meditation-pal-hi6f).
- **Apple sign-in fails with error 1000** unless the simulator is signed in to
  an Apple ID (Settings app inside the simulator).

Building from Xcode also rewrites `project.pbxproj` (sorts entries) and strips
the comments out of `Info.plist`: discard that churn before committing, but
keep any entry you meant to add (a new Swift file's, say).

> If you ever *do* regenerate iOS, it MUST use CocoaPods, not the Capacitor-8
> default (SPM): `@capacitor-community/speech-recognition@7.0.1` has no
> `Package.swift`, so an SPM build silently drops it and native STT breaks.
> `npx cap add ios --packagemanager CocoaPods`.

## Required native config (the committed native edits)

### iOS - `ios/App/App/Info.plist`

The mic + speech-recognition permission strings. Without these iOS **crashes**
the moment the plugin asks for the mic, rather than showing a prompt:

```xml
<key>NSMicrophoneUsageDescription</key>
<string>aloud uses the microphone to hear what you say.</string>
<key>NSSpeechRecognitionUsageDescription</key>
<string>aloud turns your speech into text so the facilitator can reply.</string>
```

(These are visible user-facing copy - keep them honest and warm, and mind the
brand copy rules: no em-dashes, no "AI" tells.)

The scene manifest (`UIApplicationSceneManifest`, one scene whose
`UISceneStoryboardFile` is `Main`, delegate `SceneDelegate`) in place of
`UIMainStoryboardFile`. Built with the iOS 27 SDK, an app without one is killed
at launch. `SceneDelegate.swift` forwards to Capacitor's `SceneDelegateProxy`,
so URL opens reach the plugins; `AppDelegate` no longer holds the window.

### Android - `android/app/src/main/AndroidManifest.xml`

```xml
<uses-permission android:name="android.permission.RECORD_AUDIO" />
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
```

`INTERNET` is present by default; `RECORD_AUDIO` must be added. The
speech-recognition plugin requests it at runtime (first mic use).
`MODIFY_AUDIO_SETTINGS` is required for the cloud/Whisper STT path: Capacitor's
WebChromeClient grants a WebView `getUserMedia` audio request only if EVERY
permission it asks for is granted, and for `AUDIO_CAPTURE` it requests both
`RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS`. Undeclared, the latter returns denied
and the whole mic grant fails with `NotAllowedError` (bead `t25n`).

The `<application>` element names a backup agent, `.DeviceBackupAgent` with
`android:fullBackupOnly="true"` (next section).

### Device backup

Off by default in both apps, and every existing install counts as off: a
backup or a transfer to a new phone carries nothing of ours. On
(`AppSettings.deviceBackup`, Settings → Privacy and history, "Back up to Google"
or "Back up to iCloud", read natively and missing meaning off), it carries the
settings, the model picker's shortlist state, the tips already seen and the
sessions. Never the token, own keys, the age tier (`ageTier`,
`storeVerifyNoticeShown`: the store's answer for this phone's account),
`session:active`, the first-session follow-up card or the WebView's own
storage. The two lists are one:
`tests/device-backup.test.ts` holds `CARRIED` in `ios-kv.ts` to the Java one.

#### Android

Left alone, Android copies every app file to the person's Google backup and
to a new phone in a device-to-device transfer. The Preferences file holds the
cloud token (`server:token`), own API keys (`apikey:*`) and every saved
session, and the privacy page says these stay on the device. So
`DeviceBackupAgent.java` replaces that copy, for the cloud and a transfer
alike (`meditation-pal-0j8r`):

- **Off**, the default and every existing install: the backup holds one empty
  file. Sent rather than nothing, since a transport declines a zero-byte
  backup and keeps the one it already holds (`checkFullBackupSize` in AOSP's
  `BackupTransport`), which for a phone updated from a build before the agent
  is every file the app had.
- **On** (the agent reads the setting straight from the stored settings): an
  allowlist, `CARRIED` plus the sessions `session:index` lists, as gzipped
  JSON, and no other file.
- **Restore** takes only the agent's file and reads past every other one, so
  a backup from before the agent restores nothing. What is already on the
  phone wins; the session index becomes the union of both.
- A change reaches Google's copy at the next backup (at least 24 hours apart,
  phone idle, on Wi-Fi: about nightly), which replaces the last one. An
  uninstalled app isn't backed up again, so its last backup stays until
  Google expires it or the person deletes it in their Google account.

`tests/device-backup.test.ts` pins the agent's key names to the TS source;
`DeviceBackupAgentTest.java` covers the allowlist and the merge
(`./gradlew :app:testDebugUnitTest`). On a phone, with the app in the
background, Google's own steps ("Test backup and restore" in Android's docs)
do the rest; a debug build is enough:

```bash
PKG=app.aloud.meditation
# Cloud backup, on the local transport
adb shell bmgr enable true
adb shell bmgr transport com.android.localtransport/.LocalTransport
adb shell settings put secure backup_local_transport_parameters 'is_encrypted=true'
adb shell bmgr backupnow $PKG        # "Package app.aloud.meditation with result: Success"
# Reinstall from the phone's own APKs: the install restores
mkdir -p /tmp/aloud-apk && i=0
for p in $(adb shell pm path $PKG | sed 's/^package://'); do i=$((i+1)); adb pull "$p" /tmp/aloud-apk/$i.apk; done
adb shell pm uninstall --user 0 $PKG
adb install-multiple -t --user 0 /tmp/aloud-apk/*.apk
# Put Google's transport back afterwards
adb shell bmgr transport com.google.android.gms/.backup.BackupTransportService
```

Off, the reinstalled app opens signed out, with no history and default
settings; on, history and settings are back and it is still signed out, with
no own keys. For a device transfer, the same with
`com.google.android.gms/.backup.migrate.service.D2dTransport` after
`adb shell settings put secure backup_enable_d2d_test_mode 1` and
`adb shell bmgr init` on it (Android's `test_d2d.sh`). `adb logcat -s
DeviceBackup PFTBT BackupManagerService` shows what ran.

#### iOS

Preferences is UserDefaults on iOS, one plist in `Library/Preferences` that
iCloud Backup, a computer backup and a new-iPhone transfer all carry whole,
with no way to leave a key out. So the iOS app stores through its own
`DeviceStore` plugin (`DeviceStorePlugin.swift`, `adapters/ios-kv.ts`), which
puts each key in one of three places (`areaFor`):

- **secret**, the token and `apikey:*`: Keychain generic passwords, service
  `app.aloud.meditation.store`, accessibility
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (after first unlock, the
  class the app's files have by default, so a request finishing just after the
  screen locks still has its token). Apple: such items "do not
  migrate to a new device" and are "not present" after restoring a backup of
  another device; a backup holds them wrapped with the phone's hardware UID
  key, "rendering it useless if it's restored to a different device" (Apple
  Platform Security, "Keychain data protection").
- **backup**, `CARRIED` and the `session:*` entries: one file per key in
  `Library/Application Support/aloud-backup`, `isExcludedFromBackup` while the
  switch is off.
- **device**, everything else, a key added later included: files in
  `Library/Application Support/aloud-device`, always excluded.

`Library/WebKit`, where WKWebView keeps localStorage and IndexedDB
(`WebsiteData/Default/<origin hash>/…/LocalStorage/localstorage.sqlite3`),
carried no flag and went into every backup; it is excluded too, created by the
plugin if WebKit hasn't yet so the page's first write is already covered.

The flags sit on the directories, never the files: an atomic write replaces
the file, and Apple warns that common file operations reset the flag, so a
per-file flag would quietly fall off. The directories are siblings, since an
excluded directory takes everything under it. `DeviceStore.open` sets them
again at every launch, and `setBackedUp` flips the backup directory when
`ios-kv.ts` sees `app:settings` written (and once as it opens). A new backup
directory starts excluded; a restored one keeps the flag it came back with
until the restored settings say otherwise.

Keychain items outlive the app: an uninstall leaves them (seen on the
Simulator), and a backup restored to the same iPhone brings back even a
this-device-only item. So when `open` finds no `aloud-device` directory (a
fresh install, or any restore, since that directory never goes into a
backup), it deletes every item of the service first. Signed out after an
uninstall or a restore, on or off, as on Android.

**The move.** Builds before `DeviceStore` kept everything in UserDefaults,
and TestFlight installs still do. `migrateFromPreferences` runs before the
store's first answer, one key at a time: copy to its area, read it back,
then remove the UserDefaults entry. A value already in its area wins
(only a write since the copy can have put it there), so a kill at any point
leaves each key either still in UserDefaults or moved, and the next launch
finishes. A key whose copy fails stays in UserDefaults and is read from
there until written or deleted (`left` in `IosKv`). 300 sessions add about
half a second to the first launch of a debug build.

**What is not proven.** Apple calls `isExcludedFromBackup` "guidance", "not a
mechanism to guarantee those items never appear in a backup or on a restored
device", and documents nothing about it for a device-to-device transfer
(Quick Start). iCloud Backup and computer backups are what it is for. The
Keychain half holds by Apple's own guarantee; the files rest on the flag. If
a transfer ever turned out to ignore it, sealing the files with a
this-device-only Keychain key would close that.

**On the Simulator** (no backup runs there): the flags as iOS reads them,
with a few lines of Swift built for the simulator SDK and run inside it,
since macOS answers the same question about the same path differently:

```bash
cat > /tmp/flags.swift <<'SWIFT'
import Foundation
for p in CommandLine.arguments.dropFirst() {
    let v = try? URL(fileURLWithPath: p).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup
    print(v.map { "\($0)" } ?? "unreadable", p)
}
SWIFT
xcrun -sdk iphonesimulator swiftc -target arm64-apple-ios17.0-simulator /tmp/flags.swift -o /tmp/flags
C=$(xcrun simctl get_app_container booted app.aloud.meditation data)
xcrun simctl spawn booted /tmp/flags "$C/Library/Application Support/aloud-backup" \
  "$C/Library/Application Support/aloud-device" "$C/Library/WebKit"
```

On disk the flag is the xattr `com.apple.metadata:com_apple_backup_excludeItem`
(`xattr -l`). The Keychain is
`~/Library/Developer/CoreSimulator/Devices/<udid>/data/Library/Keychains/keychain-2-debug.db`,
whose `genp.acct` and `svce` hold the SHA-1 of the account and service and
`pdmn` the class (`cku` is AfterFirstUnlockThisDeviceOnly). A pre-change
install's UserDefaults can be seeded with `xcrun simctl spawn booted defaults
import "$C/Library/Preferences/app.aloud.meditation" seed.plist` while the app
is stopped. A fake token is read back after the move and then cleared by the
app when aloud cloud rejects it, which is the app, not the store. What only an
iPhone can show is in
[store-submission-checklist.md](store-submission-checklist.md) section 2.

### Native sign-in (Google + Apple)

Wired in `native-signin.ts` via `@capgo/capacitor-social-login`; each provider
hands an ID token to the same `googleSignIn` / `appleSignIn` server calls the web
app uses. The consoles, the `Info.plist` URL scheme, build-time client ids and
server audiences are in [mobile-signin-setup.md](mobile-signin-setup.md). App
Store Guideline 4.8: if iOS offers Google it must offer Apple too.

App Review checks a custom Sign in with Apple button against Apple's Human
Interface Guidelines, so the Apple button wears the web's `.apple-signin-button`
(the Apple logo from the system font; white on the dark theme, black on the
light) at the modal's full width and Apple's 44px with the title 43% of the
height (`.signin-apple-native-btn` in `app-base.css`, pinned by
`tests/native-signin-button.test.ts`): Apple wants it no smaller than any other
sign-in button. The logo is a font glyph, not Apple's downloadable artwork,
which comes under a license of its own (see
[mobile-signin-setup.md](mobile-signin-setup.md#the-apple-button)).

### App icons

Generated, not hand-made: `scripts/assets/generate-app-icons.sh` renders the
iOS icon (from the opaque `assets/app-icon-ios.svg`, since iOS rejects alpha)
and the Android launcher set (from `assets/app-icon-android-fg.svg`, over
`ic_launcher_background`). See the script header.

### Launch screens

The icon's figure, 140 points wide, in the middle of the page's own background,
where the page's own loading mark (`#boot-mark`) takes over and pulses. Each app
holds the launch screen until that is painted (`holdLaunchScreen` in
`MainViewController.swift`, `liftLaunchScreen` in `MainActivity.java`). The script above draws the figure
(`LaunchMark` in the iOS assets, `drawable/launch_mark.xml` on Android). The
background is `LaunchBackground` on iOS and `launch_background` in
`values/launch.xml` and `values-night/launch.xml` on Android: the two
`--bg-primary` values in `app-base.css`, and all of them change together. The
webview wears it too, until the page paints. It follows the phone's theme, not
a theme picked in the app's Settings, which nothing can read that early.

The simulator draws a black launch screen for an unsigned build, so do not
build with `CODE_SIGNING_ALLOWED=NO` to look at one.

## Payments (beta)

Zero IAP code for the beta, and nothing is sold in the app: `purchaseChannel()`
(`ui/src/purchase-channel.ts`) is `'none'` on Capacitor, every buy entry point
asks it, and the buy-credits modal refuses to open as a backstop. Credits are
bought on **aloud.rest via Stripe** and are account-bound, so they appear in
the app through the existing ledger/auth. Neither store allows an in-app button
or link to that checkout; Android names `aloud.rest/account` as plain text
(`topUpHint`), iOS says nothing. The store rules and the path to store-billed
packs (Play Billing / StoreKit) are in
[store-submission-checklist.md](store-submission-checklist.md) → "Buying ☁ in
the store builds"; see also `zp47`, `czr`, `a2j`.

## Still device-dependent (not done, needs real hardware)

The TS layer is complete and tested, but these can only be validated on a
device/simulator and are tracked separately:

- **iOS audio session** - `playAndRecord` + concurrent mic during TTS playback
  (barge-in), 30-min playback with the screen off, survives backgrounding. This
  is the crux from `meditation-pal-nn1`. WKWebView's `getUserMedia` should work
  once `NSMicrophoneUsageDescription` is set, but the session category behavior
  under TTS playback is the open risk. Found on a tester's iPhone (2026-10-17,
  `hi6f`): on the speaker the echo canceller lets the facilitator through, so
  barge-in is headphones-only there ([voice-barge-in.md](voice-barge-in.md)).
  Screen-off playback and backgrounding are still unchecked.
- **Native STT/TTS quality per device** - which device/OS categories the free
  on-device recognizer + voices are good enough to default to, vs falling back
  to cloud (STT already defaults to cloud outside noting, since 2026-10-15). Full manual-validation matrix (buckets, test cases, default-by-
  category-and-cost logic) in
  [mobile-device-validation.md](mobile-device-validation.md). Beads `0ao`
  (STT), `g0ox` (TTS). If native cuts off, the cloud fallbacks
  (aloud cloud STT / cloud voices) already work on mobile.
- **Keep-awake** actually holding the screen on across a full session.
- **Native sign-in on iOS** - works on Android; iOS still needs the Google iOS
  client + URL scheme ([mobile-signin-setup.md](mobile-signin-setup.md)) and a
  device to verify. `meditation-pal-tpj4`.

## Related beads

`zp47` (beta plan) · `3k5` (wrapper) · `7rh` (store submission) · `nn1` (shell
decision) · `0ao` (STT validation) · `dbd` (LLM tiers) · `7ej` (capability
comms) · `czr` (cross-platform credits) · `tpj4` (native sign-in).
