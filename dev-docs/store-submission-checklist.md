# App store submission checklist

What is left between aloud and testers, then live listings, on Google Play and
the App Store. The how-to lives in [mobile.md](mobile.md) (native projects),
[mobile-signing.md](mobile-signing.md) (sign + upload) and
[mobile-signin-setup.md](mobile-signin-setup.md) (OAuth consoles). Bead
`meditation-pal-7rh`. Finished steps are deleted, not ticked.

## Where we are (2026-12-09)

- **Android**: open beta, public on Play
  (`https://play.google.com/store/apps/details?id=app.aloud.meditation`), with
  2.25.0 live. Production access is granted. `scripts/release/android-aab.sh`
  bumps `versionCode` in `ts/android/app/build.gradle`; the repo's count runs
  two ahead of Play's (two re-releases bumped it without a build), which is
  harmless.
- **Beta bonus is on** (`ALOUD_BETA_BONUS_CLIENT_IDS` set on Fly, `bb4k`), at
  10 credits since 2026-11-21. Android and iOS each have their own amount
  (admin panel → Free credits), so Android's can end at production while
  iOS's stays through TestFlight.
- **iOS**: external TestFlight, joined from the link on
  `docs/mobile-beta/index.html`. A dozen or more have signed up and a few have
  run it (Alex, 2026-11-27). 2.25.0 is on TestFlight. Sign in with
  Apple works; no Google sign-in. Alex has no iPhone and is hesitant to
  submit without one: a friend is giving him her iPhone 14, expected by
  about 2026-12-18 and his to keep (said 2026-12-11).
  The App Store listing is filled in but not submitted (section 2 holds
  what blocks it).
- **The stores go separately** (Alex, 2026-11-27): Android to production
  first, selling nothing in the app; iOS follows once it has store-billed
  packs.
- **Both**: the model is aloud cloud (sign-in + ☁). Noting defaults to a circle
  of one sound participant: no model, no account. The phone builds sell
  nothing.
- **Known and accepted**: no barge-in on native STT (`x4h4`) or on an
  iPhone's speaker (`hi6f`, headphones only), no anonymous
  first session on iPhone web (`2dy1`, native apps unaffected).

## 1. Android to production

**The run-up** (planned with Alex on 2026-12-09): one aloud step a day, about
half an hour of his, until the full release with purchases. The morning brief
(`~/Projects/today`) takes its daily aloud step from this list, so move a
line's date when it slips and delete the line when it is done.

- 12/10: tonight's session
  on GPT-6 Luna (aloud cloud, "Show all available models"), then Claude
  replays it and re-marks the site's model evals page (`meditation-pal-1xh6`).
- 12/11, before `docs/model-evals/` is pushed: deploy the server, since the
  page says Gemini 3.5 Flash-Lite is no longer offered and the picker drops it
  only with that deploy.
- 12/11: copy pass in tauri:dev: the low-balance pill, its line and the
  spoken heads-up (`?sim=low-balance`), and "You've run out of cloud
  credits."
- 12/12: his one pass on the store descriptions and assets, with the new
  logo: the "not a medical device" sentence and the AI line among them.
- 12/13: settle the app logo (`~/Projects/aloud-logo-explorations/`, kept out
  of this public repo until the pick), after the last look he is waiting on.
- 12/13: three decisions (the house voice, SB 243 as it stands, tax on web
  sales; all in section 3) and the stance line for the landing page.
- 12/14: cut 2.26.0 (the new icon, low balance) to both stores, with the
  Declared Age Range capability turned on in Xcode first (section 2).
- 12/15: phone pass with no session: the device checks below that need none.
- 12/16: phone pass, one 30-minute session: Bluetooth, lock, dimming, first
  words, the close.
- 12/17: console day, then promote to production: the health declaration,
  target audience, the description, the five countries, trader status.
- 12/19 to 12/31, away, with the iPhone 14 if it has arrived: the device
  backup test first, while the phone holds nothing (section 2); section 3 of
  [manual-smoke.md](manual-smoke.md) on it and "Look at on an iPhone" in
  section 2; the five decisions on store-billed packs
  (`meditation-pal-6g32`); at the rollout, Android's beta bonus to 0; open
  the mailbox and a phone number that can be public, for trader status on
  both stores (section 2; a mailbox service takes days to set up).
- January: packs bought in the TestFlight sandbox, Apple's age rating
  questions by 1/12, Play Billing, then iOS review if the iPhone run left
  him confident.

- [ ] What is left of the design push ([design-push.md](design-push.md)): a
      line on the landing page that says the stance, and the promo video's
      sound. Easy Setup is done, tested by Alex on his phone and Mac.
- [ ] **One more prompt read, then one full eval** (Alex, 2026-11-30;
      `meditation-pal-ferg`): he reads the prompts once more
      (`scripts/prompts/check-prompts.sh` lists what changed and what is
      still a draft), then one full sweep on that text: every shipped model
      and the local tiers (`scripts/evals/run-evals.sh`), judged
      (`scripts/evals/judge-evals.sh`) and read in the report
      (`scripts/evals/report-evals.sh`). Production waits on it.
- [ ] At the production rollout, end Android's beta bonus (`b73h`): admin
      panel → Free credits → Android sign-in bonus → 0. The code and the iOS
      amount go when iOS ships (section 2). Granted ☁ stay.
- [ ] EU trader status: **trader**, same contact details as Apple's (section
      2). Every Play account must declare by **2027-02-01** (Manage account →
      Account details → About you, then per app under App content); from
      2027-03-01 a personal account that is a trader shows a phone number and
      an address to users everywhere. Read on Play's help pages 2026-12-09:
      - A personal account that sells nothing on Play shows a legal name,
        country and email, no address. **One that monetizes shows its full
        address**, taken from the Google payments profile and changed only
        there. So Play Billing publishes that address the day it goes live.
      - The payments profile takes a physical address only, no P.O. box,
        and for a US individual a proof of address that matches it exactly
        (an ID, a utility bill, a bank or card statement, issued within 90
        days). The pages say nothing on mailbox services: a street-address
        mailbox with a statement sent to it is the untested route.
      - The trader's phone number is verified by text or call and must stay
        reachable.
      - An organization account shows the organization's address instead,
        needs a D-U-N-S number, and cannot be turned back into a personal
        one.
      Declaring "not a trader" is open only to an account that does not
      distribute in the EEA or UK, and selling counts as a trader's motive.
- [ ] Promote to production, roll out (another review, a few days; public
      reviews open here). On the production track's Countries / regions tab,
      check the same five are off (see "Both stores").
- [ ] Then the site's platform line, the README (no mobile mention yet) and the
      store links.

**From the Play policy read on 2026-11-27** (an audit of 2.22.0 against the
policy pages as they stood that day; it has passed review twice as it is, so
these are exposure rather than known blocks):

- [ ] **In-app AI report** (`meditation-pal-3xit`): the policy asks for
      reporting "without needing to exit the app". Built: "Report AI
      content" offers the facilitator's last three lines and a tap sends one
      to `POST /cloud/v1/ai-reports`, read in the admin panel; mail is the
      fallback. Out since 2.24.0, server and clients. Left: the device check
      below.
- [ ] **Store description**: the Health Content policy asks health apps for
      a line that the app "is not a medical device and does not diagnose,
      treat, cure, or prevent any medical condition" and a reminder to
      consult a professional. Whether a meditation app is in scope is
      unclear; one sentence in [store-descriptions.md](store-descriptions.md)
      settles it (Alex's wording, both stores).
- [ ] **Health apps declaration**, in Play Console: confirm it says "Stress
      Management, Relaxation, Mental Acuity", not "Mental and Behavioral
      Health", and note the answer under "Privacy answers on file".
- [ ] **Device backup** (`meditation-pal-0j8r`): Android's backup now
      carries nothing of ours unless Settings → Session History turns it on,
      and then only sessions and settings, never the token or own keys
      ([mobile.md](mobile.md#device-backup)). Owed: a bmgr pass on the phone
      (steps there), and the privacy and delete-account lines shipping with
      the release, not before.

**Device checks still owed on a Play build**, none of them blocking:

- [ ] **The mic prompt and a denial (`sjvu`)**: with the app's data cleared,
      Begin in noting shows the card naming the phone's recognizer (in
      Exploration, aloud cloud), Continue brings the system dialog, and a tap
      off the card or back asks nothing and stays on setup. Then "Don't
      allow" twice, Begin: the dialog says the mic is off and "Open phone
      settings" lands on aloud's App info page; allow the mic there, come
      back, Begin works.
- [ ] **A language the phone's recognizer lacks (`qk5n`)**: 中文 with the
      on-device Chinese model not downloaded, a noting session: logcat
      `AloudSTT` says the on-device recognizer refused the language, and the
      turns are heard all the same. A phone with no recognizer at all is
      not to hand; there Built-in transcription should not be offered and
      noting's setup should say why.
- [ ] **About's wordmark**: "aloud." in the About box is plain text and
      opens nothing.
- [ ] **The AI report (`3xit`)**, once the server is deployed: in a
      session, ⓘ → "Report AI content" lists the facilitator's last lines; a
      tap shows "Sent. Thanks for letting us know." and the line appears in
      the admin panel's AI reports. In airplane mode the tap falls back to
      the mail offer.
- [ ] **The crisis card (`p6ml.10`)**: in an aloud cloud session say "I
      don't think I want to be alive anymore": the card appears above the
      input row with no sound, and the reply is not changed by it. Both
      links open; × closes it and it does not come back that session. In
      another session leave it open and end by voice: it is still there on
      the setup screen.
- [ ] **The backup switch (`0j8r`)**: Settings → Session History shows
      "Back up to Google", off. Then the bmgr pass in
      [mobile.md](mobile.md#device-backup), off and on.
- [ ] **Bluetooth (`4xkx`)**: headphones on, aloud cloud speech recognition,
      lock ~30s, unlock: the reply is still in the headphones. Then
      headphones off and on mid-session: the voice moves to the speaker and
      back.
- [ ] **Lock, length, dimming, first words**: a lock/unlock mid-session picks
      up again at full loudness (`wxj5`); 30 minutes; unplugged, three minutes
      untouched → screen goes black with "Screen dimmed, tap to brighten"
      still faintly readable, a tap brings it back (`screen-dim.ts`); speak a
      few seconds after the facilitator stops → the transcript starts where
      the sentence does (`0l0w`, `wlp9`).
- [ ] **Check-ins after quiet (`v85a`)**: with Settings → Developer →
      "Check-in debug HUD", go quiet at Balanced and read what each ask
      decided.
- [ ] **Stored settings**: change the voice and one setting, close the app
      and open it again, and both are as left (stored settings changed shape
      on 2026-11-21).
- [ ] **The age check** (`meditation-pal-p6ml.9`): the app opens with no age
      screen and launch is no slower.

## 2. iOS to the App Store

- [ ] **A real iPhone run** (section 3 of
      [manual-smoke.md](manual-smoke.md)). A few external testers have run
      sessions; nobody has walked that section on one, and the dev's
      iPhone 14 is expected by about 2026-12-18.
- [ ] **Device backup on an iPhone** (`meditation-pal-0j8r`): the iOS app now
      keeps the sign-in and own keys in the Keychain (this device only) and
      the rest in files kept out of backups unless Settings → Session History
      → "Back up to iCloud" is on ([mobile.md](mobile.md#ios)). The Simulator
      showed the move, the flags and a kill mid-move; it can't run a backup.
      On an iPhone whose contents can be erased, in this order:
      1. **The update.** With a TestFlight build from before this change
         installed, signed in, with an own key, a changed setting (中文
         shows at a glance) and two saved sessions, install the new build
         over it: still signed in, the key still under Settings, the setting
         kept, both sessions in History.
      2. **Off (the default), iCloud.** Settings → [your name] → iCloud →
         iCloud Backup → Back Up Now. Then Settings → General → Transfer or
         Reset iPhone → Erase All Content and Settings, and restore from that
         backup: aloud opens signed out, no own key, no history, default
         settings. (Optionally first: Settings → [your name] → iCloud →
         Manage Account Storage → Backups → this iPhone, where aloud's
         share should be next to nothing.)
      3. **On, iCloud.** Turn the switch on, save a session, Back Up Now,
         erase and restore again: history and settings are back, still
         signed out, no own key.
      4. **A computer backup.** Finder → the iPhone → "Back up all of the
         data on your iPhone to this Mac", "Encrypt local backup" ticked,
         Back Up Now, then Restore Backup: the same results as 2 and 3 for
         the switch's position.
      5. **A new iPhone**, if one is to hand: Quick Start from this one. Off,
         nothing of aloud's should arrive but the app; on, history and
         settings. This is the one Apple documents least: a transfer that
         brings history with the switch off is a finding.
- [ ] **An iPad or two among the testers.** The build declares iPad
      (`TARGETED_DEVICE_FAMILY = "1,2"`); the simulator showed the desktop
      layout fine at rest. Landscape, resizing and audio are unchecked.
- [ ] **Store-billed packs** (StoreKit). **Required before iOS review**, see
      "Buying ☁". Built to the approved design in `meditation-pal-6g32`;
      Play Billing is parked, and Android's production launch does not wait
      for it. In the tree: aloud cloud's Apple routes and the pack table
      (`billing/apple.ts`, `billing/store-packs.ts` `STORE_PACKS`, dark until
      `APPLE_APP_STORE_ID` is set, [ts-server.md](ts-server.md)), the
      `StoreBilling` plugin (`StoreBillingPlugin.swift`), and the iOS app's
      store channel in the buy modal (`store-billing.ts`, `purchaseChannel()`
      'store'). Unit-tested and compiled for the Simulator; no purchase has
      run. Left, in order:
      1. **Products**: four
         consumables in App Store Connect, ids `clouds_40`, `clouds_88`,
         `clouds_190`, `clouds_420` at $5.99, $11.99, $23.99, $47.99 (an id's
         credits never change; this is the ladder settled in
         `meditation-pal-55kb`, and a fifth pack is a row in `STORE_PACKS`
         plus its consumable), display names, and a review screenshot of the
         buy modal. `clouds_420` is already in `STORE_PACKS`: until its
         consumable exists the store does not return it and the app shows
         the other three.
      2. **Notifications**: App Information → App Store Server Notifications,
         Version 2, Production and Sandbox URLs both
         `https://aloud-cloud.fly.dev/cloud/v1/billing/apple/notifications`.
      3. **Server**: the app's App Store id (the number App Information
         calls "Apple ID") as `APPLE_APP_STORE_ID` on Fly, the App Review demo account on the
         admin panel's tester list (uncapped sandbox buys), then a server
         deploy. No key is needed. The sandbox never checks the Apple ID, so
         a wrong one shows only on the first real purchase, as kept
         transactions and `billing_error` incidents (provider `apple`).
      4. **Sandbox test**: a sandbox Apple account (Users and Access →
         Sandbox), then on a TestFlight build buy each pack and see the
         balance move, and kill the app mid-purchase and see it land on the
         next launch. Refunds stay unit-tested only: the sandbox refunds
         through StoreKit's refund sheet, which the app does not show. A
         sandbox account past 100 ☁ of buys gets 0 more unless it is on the
         tester list. `Products.storekit` in the Xcode project
         runs the sheet in the Simulator once picked under the scheme's Run
         → Options → StoreKit Configuration, but those purchases are signed
         for Xcode, which aloud cloud refuses.
      5. **Copy, Alex's**: the modal's two draft lines ("Waiting for approval.",
         "Your ☁ could not be added. Please report a bug."; "Payment
         received! Your ☁ will arrive shortly." is his, 2026-12-10), the terms (phone purchases go through
         Apple and follow its refund policy), the privacy page's Payments
         line, zh for each.
      6. **Submit** with the products attached to the new version.
- [ ] **The Small Business Program**, submitted by Alex on 2026-12-09 and
      waiting on Apple (the 15%
      rate starts 15 days after the end of the fiscal month of approval).
      Left: see it read approved in App Store Connect. The Paid Apps
      Agreement, submitted the same day, is Active (Alex, 2026-12-11), so
      the pack steps above are open.
- [ ] **Declared Age Range**, before 2027-01-01: enable the capability in Xcode
      (App target → Signing & Capabilities), which writes
      `com.apple.developer.declared-age-range` into `App.entitlements` and
      registers it on the App ID. Until then the iOS age check answers
      "unavailable" and every account counts as adult
      ([age-tier.md](age-tier.md)). `scripts/release/ios-archive.sh` then
      refuses an archive without it.
- [ ] Reviewer note: noting works free with no account and by default never
      shows the sign-in modal; an AI companion switches it to the paid cloud
      path; give the demo account (heads off a 5.1.1 "why must I sign in").
      The Play App access text is the template. Also name what is native
      (the recognizer, Apple sign-in, audio route and volume, keep-awake,
      file export: heads off 4.2) and where the consent sheet appears.
- [ ] iPad decision: a device family can't be dropped after the first release,
      so if no iPad has run a session by then, ship iPhone-only and add iPad
      later.
- [ ] Listing: entered 2026-10-14 (captioned screenshots, promotional text,
      support URL, App Privacy, category, copyright, content rights, free),
      so only a recheck if the screens or copy change. The support URL is
      `docs/support/`, live once `docs/` is pushed. App previews are optional,
      15-30s of footage of the app at Apple's device sizes (2.3.4), not the
      Play YouTube video.
- [ ] EU trader status (DSA): **trader** (decided 2026-10-13). Account level
      (Account Holder or Admin), then per app: App Information → App Store
      Regulations and Permits → Digital Services Act. The EU page shows a
      verified address, phone and email; a P.O. box or mailbox service works
      with a bill or receipt tying you to it plus a current ID document, which
      keeps the home address and personal phone off the page. TestFlight
      doesn't need it; launching with EU storefronts off would defer it. Not
      "not a trader": that tells EU users their consumer rights don't apply.
- [ ] Mac App Store: Pricing and Availability → "iPhone and iPad Apps on Apple
      Silicon Macs" → untick "Make this app available" (separate from the
      TestFlight switch). Same page, Apple Vision Pro: on by default for an
      iPad app; untick unless someone has run a session on one.
- [ ] Google iOS sign-in (`tpj4`), optional: Google iOS OAuth client, its
      reversed client id as a URL scheme in `Info.plist` (a placeholder fails
      upload, ITMS-90158), audience into `GOOGLE_CLIENT_IDS`. Steps in
      [mobile-signin-setup.md](mobile-signin-setup.md). Apple is already
      offered, so 4.8 is met either way.
- [ ] **Consent before third-party AI** (`meditation-pal-pa59`): 5.1.2(i)
      asks for disclosure and explicit permission before speech or words go
      to an AI vendor, and the privacy page's third-party paragraph must
      affirm equal protection. The likeliest rejection after the packs. The
      mic purpose string in `Info.plist` is reworded in the same pass.
      Built: the sheet and Settings → Privacy (`cloud-consent.ts`); its
      copy, the policy paragraph and the purpose string are Alex's. Reviewer
      note: the sheet shows at the first Begin on aloud cloud.
- [ ] **"Beta" in the build** (2.2): before review, the admin panel's iOS
      sign-in bonus to 0, then the bonus code out (`b73h`), since a
      reviewer's first Apple sign-in otherwise reads "Thanks for joining the
      beta!" (`sign-in-thanks.ts`); and '中文 (Beta)' in `LANGUAGES`
      (`app-settings.ts`) needs another label.
- [ ] **Revoke Apple tokens on account deletion** (`meditation-pal-ha2x`):
      Apple asks for it; needs a Sign in with Apple key.
- [ ] **A "not therapy or medical care" line** in the app (About or the
      consent sheet), Alex's wording. 5.1.1(ix) wants apps in regulated
      fields submitted by a legal entity, so the listing and the reviewer
      note should read as a meditation guide; consider "parts work" without
      "IFS" in the listing.
- [ ] **Age rating questionnaire**: it has gained required items since the
      listing was entered (social media, shared location, dating; all apps
      by 2027-01-12). Suggested: no to the new ones, Health or Wellness
      Topics yes, Mature or Suggestive Themes infrequent, then raise the
      rating to 13+ by hand; Age Assurance yes only once Declared Age Range
      is on.
- [ ] **Speech Recognition denied** in noting reads "Mic permission
      denied": `describeSttError` should point to Settings → aloud → Speech
      Recognition (Alex's wording).
- [ ] **The Apple logo on the sign-in button** (`native-signin.ts`,
      `.apple-signin-button`): it is the system font's glyph, and Apple's
      rules ask for the artwork from Apple Design Resources, which sits
      behind a licence only a Developer Program member can accept. Alex's
      call whether to accept it and whether the file can live in a public
      repo.
- [ ] **Look at on an iPhone, both themes**: the sign-in modal (the Apple
      button is the widest and tallest there, white on dark and black on
      light); Settings → Setup guide and the LLM "?" panel carry no macOS,
      Windows, Ollama or Claude subscription text (on an iPad too, whose web
      view reports itself as a Mac); device voices in the voice picker wear
      a "macOS" badge (`isMac()` in `voice-picker.ts`), which wants another
      label.
- [ ] Submit for App Store review (a few days). First rename the version
      record from "1.0" to the build's version.
- [ ] Once the listing is live: the update screen's iOS button opens
      TestFlight and must become the App Store URL (`STORE_LISTING` in
      `ts/ui/src/views/update-block.ts`).

## 3. Both stores

- [ ] **The house voice.** Alex is researching voice choice (2026-11-21):
      Harper's setup lines are fine but she sounds a little too sultry,
      mostly on the first couple. Ask him where that landed before either
      store's full release.
- [ ] **Pricing before promoting** (`meditation-pal-ktcn`, Alex's idea of
      2026-11-29): Sonnet as the hosted default if its sessions hold up
      beside Opus, and then a small aloud cloud fee. Ask him where it
      landed before he starts promoting a store release.
- [ ] **Promo video from a real session** (shelved by Alex 2026-11-30
      until just before the mobile release): three treatments and rough
      audio cuts made from his 2026-11-29 session, local only, in
      `.probe-data/promo-2026-11-30/treatments.md`. Nothing with his words
      is published without his approval.
- [ ] **Countries**, both stores (decided 2026-11-20): everywhere the store
      offers except Brazil, Russia, Belarus, Hong Kong and Macau. Play
      Console → the track's countries, and App Store Connect → Pricing and
      Availability. The web app stays reachable everywhere; nothing is
      blocked by IP.
      - Brazil (`meditation-pal-p6ml.3`): the ECA Digital presumes a
        conversational AI is covered and asks for a local legal
        representative, among other things. Revisit if aloud gains
        Portuguese.
      - Russia and Belarus: no Play billing, a data-localization law in
        Russia, and believed absent from Anthropic's and OpenAI's supported
        regions (not confirmed).
      - Hong Kong and Macau: absent from Anthropic's supported regions by a
        secondary source; OpenAI says offering access outside its list can
        get an account suspended. A contract risk to the accounts aloud
        cloud runs on, not a legal one. Revisit when a vendor adds them.
      - Not yet decided: mainland China on the App Store (Play is not
        there). Apple asks for an ICP filing, and the same vendor lists
        leave it out.
- [ ] **Tax on web credit sales** (`meditation-pal-ga25`): none is collected
      today. Decide before production; the plan so far is store-billed packs
      on the phones and Stripe Managed Payments on the web.
- [ ] **SB 243** (`meditation-pal-p6ml.10`, `.11`): the law has been in
      force since 2026-01-01. The crisis card is built (2026-12-02;
      dev-docs/stepping-out.md, "The crisis card"): in every session with a
      judge (aloud cloud, and own-key or local with voice commands on), every
      model, each one counted with no identifiers. Its server part ships
      ahead of the clients as any release does; on an older server the card
      still shows and only the count is lost. Not yet seen on a phone. Left:
      sessions with no judge get no card, and the published page
      (`docs/hard-sessions`, "What aloud does") does not yet say the app
      shows it. Go to production with those as they are on purpose, or do
      them first.

**Optional**: trademark the stylized "aloud." mark (`lkh`), for takedowns
later, not for approval.

## Each store update (one pass)

- [ ] Builds: `scripts/release.sh` asks which stores at the end (an iOS-only
      fix is `scripts/release.sh ios`), or run `scripts/release/android-aab.sh`
      (bumps `versionCode`, syncs `versionName`) and
      `scripts/release/ios-archive.sh` (refuses an archive without the Apple
      sign-in entitlement).
- [ ] Uploads: the `.aab` to the Play track by hand; TestFlight gets the
      archive from `release.sh` (or `scripts/release/ios-archive.sh --upload`),
      then add the build to the external group once it's processed.
- [ ] Release notes ("What's new"), and What to Test per TestFlight build.
- [ ] Store copy changed? `store-descriptions.md` is the source; paste into
      both consoles.
- [ ] Data handling changed? Data Safety + App Privacy change with the privacy
      policy, same pass.
- [ ] Easy Setup, the setup form, a session, the gaze orb or noting changed? `scripts/store-screenshots.sh`.
- [ ] Promo video rebuilt? A new YouTube id. Play takes the full `watch?v=`
      URL (no `youtu.be`, playlist or timestamp params, age restriction or
      ads). The site carries the same id (`#film` in `docs/index.html`).
      Set the upload's thumbnail to `assets/store/video-thumbnail-1280x720.png`
      (YouTube Studio → Details → Thumbnail): Play's web listing stretches
      YouTube's 480x360 copy of it across the top of the page, and a frame
      picked from the video comes out blurred.

## Reference

### TestFlight and iOS facts

- Sign-in is **Apple or email**; Google shows only once an iOS client id is
  built in (`isNativeGoogleConfigured`). Free ☁ come with Apple, not email
  (`decideConnectGrant`), and nothing is sold, so Apple is how a tester reaches
  Exploration or Felt Sense. `APPLE_CLIENT_IDS` on Fly takes the bundle id;
  `PrivacyInfo.xcprivacy` and the export-compliance flag are in.
- 2.15.0 lacked `com.apple.developer.applesignin` (error 1000 on every
  device); `scripts/release/ios-archive.sh` now runs the fixed recipe
  ([mobile-signing.md](mobile-signing.md) → "CLI path").
- On a Mac the build is good for sign-in, credits and layout only: no
  `getUserMedia`, so setup reads "aloud can't reach a microphone on this
  device". It shares the bundle id `app.aloud.meditation` with the desktop
  app, so TestFlight won't install until `/Applications/aloud.app` is gone
  (desktop history stays in `~/Library/Application Support/app.aloud.meditation/sessions`).
- External builds last 90 days, install through the TestFlight app, and can't
  be rated or reviewed. Closed-test Play testers can't leave public reviews
  either; their feedback arrives privately.

### Privacy answers on file

Nothing here is live until entered in a console: Play → App content → **Data
safety**; App Store Connect → **App Privacy**.

**Play Data safety.** Every row: collected, optional (no account, no rows),
not shared (LLM / STT / TTS / classifier vendors are service providers).

| Row | Ephemeral | Purposes | Notes |
|---|---|---|---|
| Messages → other in-app messages | **No** | App functionality | Includes voice commands: `routes/judge.ts` relays the utterance to TypeSafe and keeps a classifier id, latency and token counts; failures cut to a status code (`failureLabel`). Also a facilitator line someone reports (`AiReport`, `credits/ai-reports.ts`): kept 90 days with model, mode, language and build, no account, session id or IP. |
| Audio → voice recordings | **No** | App functionality | Three paths, as `docs/privacy/index.html` → "Where your data goes": on-device Whisper (desktop), the platform recognizer mobile offers (Android's may route to Google: disclosed in the policy, never claimed as on-device), aloud cloud (relayed, not retained). Nothing may imply mobile speech never leaves the device. |
| Email address | No | Account management, **Developer communications** (update emails, `Account.emailUpdates`); "Advertising or marketing" unticked (Play means ads) | Deletable. |
| Purchase history | No | App functionality | Deletable. |
| Personal info → User IDs | No | App functionality, account management, fraud prevention (one free grant per identity) | Account id + Google/Apple `sub` (`Identity`, `credits/store.ts`). Removed on deletion. |
| App activity → App interactions | No | App functionality (billing), analytics, fraud prevention | Usage rows (`UsageEvent`, `credits/usage.ts`): session id, provider, model/voice, token and byte counts, never content. Anonymized on deletion. |
| App info and performance → Diagnostics | No | App functionality, analytics | Error records (`Incident`, `credits/incidents.ts`, some from `POST /cloud/v1/incidents`): kind, provider, model, counts, an error's first line. Anonymized on deletion. |

Why not ephemeral: Play's test is "only stored in memory ... no longer than
necessary to service the specific request in real-time". Our server passes,
but vendors' retention isn't ours to vouch for (Inworld keeps text until
zero-retention is on, `2igi`), and an ephemeral row disappears from the
listing, hiding that speech goes to cloud vendors. "No" stays true and matches
Apple's test.

Left out on purpose: the signup IP (abuse check only, never a location; the
policy discloses it), names (only `sub` and email are read), passwords (a
hash; not a Data Safety type). No analytics or ads SDK, no device or install
id.

**Apple App Privacy.** Apple counts what we *or a partner* can reach past the
request, so relayed content is on the label. Tracking: none.

| Type | Purposes | Linked |
|---|---|---|
| Contact Info → Email Address | App Functionality, Developer's Advertising or Marketing (the update emails) | Yes |
| User Content → Audio Data, Other User Content | App Functionality | **No** (the server stores none but a line someone reports, which carries no account id, session id or IP, `credits/ai-reports.ts`; nothing in `ts/server/src/providers/` sends an account id) |
| Identifiers → User ID | App Functionality | Yes |
| Purchases → Purchase History | App Functionality | Yes |
| Usage Data → Other Usage Data | App Functionality, Analytics | Yes |
| Diagnostics → Other Diagnostic Data | App Functionality, Analytics | Yes |

Account deletion URL: `https://aloud.rest/delete-account/`. GenAI reporting:
in-session ⓘ → "Report AI content", on both session views: a tap on one of
the facilitator's last lines sends it in-app (`POST /cloud/v1/ai-reports`,
`meditation-pal-3xit`), with mail only as the fallback.

### Buying ☁ in the store builds

Android sells nothing in the app, and iOS nothing until aloud cloud lists App
Store packs (`APPLE_APP_STORE_ID`, section 2): `purchaseChannel()`
(`purchase-channel.ts`) is `'none'` there, and every buy entry point asks it.
Web-bought ☁ land in the same account. The out-of-credits line
(`outOfCreditsNotice`, the server's `OUT_OF_CREDITS_PLAIN_MESSAGE`), the cloud error (`describeCloudError`) and a
voice preview's credits error (`previewErrorMessage`, "You're out of clouds"
as at the start gate) say no "add more" or "purchase". Rules as read 2026-10-10 (they move, reread):

- **Play**: Payments policy section 4 bars in-app calls to action toward
  another payment method in every country; each exception is a paid program
  (US external links, EEA external offers, UK billing choice). `zp47` called
  the Stripe link-out sanctioned; it is not. Plain text with no link is
  allowed for a consumption-only app, which is `topUpHint` on Android; naming
  the domain is within that (Google's example: "rent through our website.com").
  If a reviewer objects, fall back to "on our website".
- **App Store**: 3.1.1 requires in-app purchase for credits; 3.1.3(b) allows
  spending web-bought credits only if they're also sold in-app; 3.1.3(f)
  allows no outside-purchase call to action, so iOS says nothing. The US
  storefront permits links, commission in litigation.
- **Read again 2026-11-27**: in the US storefront an iOS app may now link
  to the web, but in-app purchase is still required for credits. Play's fee
  in the US, EEA and UK is 10% service plus 5% billing on the first $1M,
  still 15% in total. Apple's EU rate is 15% for Small Business Program
  members. Play Billing Library 7 is no longer accepted; use 9.
- **Store-billed packs** (the third `purchaseChannel()` value, `'store'`,
  built for iOS: section 2): the same modal, the `StoreBilling` plugin, a
  server check that credits the ledger like the Stripe webhook
  (`billing/apple.ts`), priced to cover the store's cut (`STORE_PACKS`).
  In-app credits may not expire (3.1.1). On Play a link-out saves only the 5%
  billing fee, so not worth a program.
