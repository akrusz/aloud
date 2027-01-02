# App store submission checklist

What is left between aloud and testers, then live listings, on Google Play and
the App Store. The how-to lives in [mobile.md](mobile.md) (native projects),
[mobile-signing.md](mobile-signing.md) (sign + upload) and
[mobile-signin-setup.md](mobile-signin-setup.md) (OAuth consoles). Bead
`meditation-pal-7rh`. Finished steps are deleted, not ticked.

## Where we are (2027-01-01)

Which version each store has live: `scripts/release/store-versions.sh`.

- **Android**: in production on Play since 2026-12-17
  (`https://play.google.com/store/apps/details?id=app.aloud.meditation`),
  selling nothing in the app. `scripts/release/android-aab.sh` bumps
  `versionCode` in `ts/android/app/build.gradle`; the repo's count runs two
  ahead of Play's (two re-releases bumped it without a build), which is
  harmless.
- **Beta bonus is on** (`ALOUD_BETA_BONUS_CLIENT_IDS` set on Fly, `bb4k`), at
  5 credits, on top of a signup grant of 15 (Alex, 2026-12-15). Android and iOS each have their own amount
  (admin panel → Free credits), so Android's can end while iOS's
  stays through TestFlight. Android's stays up until Alex has done some
  promotion in January (`b73h`).
- **iOS**: external TestFlight, joined from the link on
  `docs/mobile-beta/index.html`. A dozen or more have signed up and a few have
  run it (Alex, 2026-11-27). Sign in with Apple works; no Google sign-in.
  One iPhone user likes it a lot, and Alex is leaning toward going live soon
  even without an iPhone of his own (2027-01-01).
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

## 1. Android (in production)

**The run-up** (rewritten 2027-01-01; iOS is next. The dates are Claude's
suggestion, and the times are estimates). The morning brief
(`~/Projects/today`) takes its daily aloud step from this list, so move a
line's date when it slips and delete the line when it is done. Details of each
iOS step are in section 2.

- 1/2, iOS, about 45 minutes: in App Store Connect, the four products, the two
  notification URLs, and the app's "Apple ID" number, which then goes on Fly as
  `APPLE_APP_STORE_ID`. No deploy: the live server has the code and answers
  "apple billing not configured" (checked 2027-01-01).
- 1/2, iOS, Alex's words, about 5 minutes: approve or change Claude's drafts of
  the pack copy, the "not therapy or medical care" line, the Speech Recognition
  line and the label in place of "中文 (Beta)". Claude then builds those and the
  "macOS" voice badge.
- 1/3, iOS, about 15 minutes: a sandbox purchase on the Mac, on the 3.2.0
  TestFlight build, which has the purchase code (likely to work, untried).
- 1/3, iOS, App Store Connect, about 20 minutes: the age rating questions
  (required by 1/12), 13+, the EU and the five countries off, the Digital
  Services Act status, the Mac and Vision Pro boxes unticked.
- 1/4, iOS: decide iPhone only or iPad too (iPhone only unless an iPad has run
  a session by then), the iOS beta bonus to 0, upload a new TestFlight build, and
  ask a tester with an iPhone for the checks under "A real iPhone run".
- 1/7, iOS: submit, if the purchase and the iPhone checks held. 1/11 at the
  latest, so the age rating deadline can't get in the way.
- By 1/20, Android, Play Console, about 10 minutes: on every track, check that
  the EEA, the UK and the five countries are off (nothing logs it as done, and
  the "not a trader" answer rests on it), the target audience is 13+, and the
  health declaration reads as below.
- By 2/1: Play's declaration, "not a trader" (`meditation-pal-ssth`).

- [ ] Not holding the release: a line on the landing page that says the
      stance, and the promo video's sound ([design-push.md](design-push.md)).
- [ ] After January's promotion, end Android's beta bonus (`b73h`): admin
      panel → Free credits → Android sign-in bonus → 0. The code and the iOS
      amount go when iOS ships (section 2). Granted ☁ stay.
- [ ] **Play's trader declaration and the public address** (`meditation-pal-ssth`).
      Every Play account must declare by **2027-02-01**, wherever its apps are
      offered, or face blocked updates and removal (Manage account → Account
      details → About you, then per app under App content). It can be changed
      later. Read on Play's help pages 2026-12-09 and 2026-12-14:
      - What users see: a personal account that sells nothing, has no
        merchant profile and is not a trader shows a legal name, country and
        email. **A declared trader
        shows an address and phone number, worldwide, from 2027-03-01**, even
        selling nothing on Play. **One that monetizes shows its full
        address**, so Play Billing publishes it the day it goes live.
      - The address comes from the Google payments profile: physical, no P.O.
        box, with a proof of address that matches it exactly (an ID, a
        utility bill, a bank or card statement, issued within 90 days).
        Google's pages don't mention mailbox services or virtual offices; a
        developer's blog says both P.O. boxes and virtual offices are refused
        on personal accounts, and another solo developer says a mailbox
        service passed after a few tries. Google's help form (an automated
        answer, 2027-01-01) says a commercial address can pass if it receives
        official mail and a bank or card statement shows the legal name at
        that exact address. Get a person at Google to confirm it first.

      **Decided (Alex, 2026-12-14): the EEA and UK are off on Play, and no
      company for now.** Android sells nothing on Play, and Play
      Billing is parked. Left:
      - Check that the EEA and UK are off on every track, the open beta
        included.
      - By 2/1, declare "not a trader". By the general definition aloud is one
        (it sells ☁ on the web), but the declaration page has a rule for this
        case: "If you don't distribute apps in the European Economic Area or
        the United Kingdom, you can declare as a non-trader."
        (`support.google.com/googleplay/android-developer/answer/17594752`,
        which doesn't mention sales outside Play). Reread it that day and keep
        a copy. It holds only while those countries are off: a false answer
        can get the app removed everywhere. If Google asks, quote that line.

      **Why selling on the website keeps the address off Play** (researched
      2027-01-01). Google's rule is about Google's own checkout: "merchant
      accounts (developer accounts with apps that monetize via paid apps or
      in-app purchases) must show their full address on Google Play"
      (`answer/13634081`). An app may say in plain text where to buy: the
      payments FAQ (`answer/10281818`) gives "Need extra lives? Head to our
      website to purchase more" as an example, without a direct link. That is
      `topUpHint` today.

      What it rests on:
      - **No merchant profile on the account.** The help form says the full
        address also shows if you "have set up merchant capabilities, even if
        your specific app is currently free", and that a linked profile can't
        be unlinked. Its one way back is a new account without one, and an app
        transfer.
      - **No Play Billing while the profile holds a home address**: selling
        there makes the address public, with the EEA and UK off or not.
      - **A buy button that opens the website** needs Google's US external
        content links program (`answer/16470497`): 10% on the first $1M a year,
        an API and reporting. Enrolling sets up a "terms payment profile", and
        Google doesn't say whether that puts the address on show. Ask Play
        support in writing before enrolling.

      The other way is a company and an organization account, which shows the
      company's name, D-U-N-S number, address, email and phone to everyone, so
      the company needs an address that isn't a home. A personal
      account converts in place, one way: verify an organization website, then
      "Change account type" with a new payments profile that matches the Dun &
      Bradstreet record exactly. The D-U-N-S number is free and takes up to 30
      days. Not known: whether a registered agent's or virtual office's address
      is accepted (Google's pages don't say; blogs disagree). Ask someone who
      has done it before paying for one.

**From the Play policy read on 2026-11-27** (an audit of 2.22.0 against the
policy pages as they stood that day; it has passed review twice as it is, so
these are exposure rather than known blocks):

- [ ] **In-app AI report** (`meditation-pal-3xit`): the policy asks for
      reporting "without needing to exit the app". Built: "Report AI
      content" offers the facilitator's last three lines and a tap sends one
      to `POST /cloud/v1/ai-reports`, read in the admin panel; mail is the
      fallback. Out since 2.24.0, server and clients. Left: the device check
      below.
- [ ] **Store description**: paste the current text, with its new "not a
      medical device" line, from
      [store-descriptions.md](store-descriptions.md) into both consoles.
- [ ] **Health apps declaration**, in Play Console: confirm it says "Stress
      Management, Relaxation, Mental Acuity", not "Mental and Behavioral
      Health", and note the answer under "Privacy answers on file".
- [ ] **Device backup** (`meditation-pal-0j8r`): Android's backup now
      carries nothing of ours unless Settings → Privacy and history turns it on,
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
- [ ] **About's wordmark**: "aloud" in the About box is plain text and
      opens nothing.
- [ ] **The consent sheet (`pa59`)**: on the first Begin after the update,
      "Before you use aloud cloud" shows. "Not now": nothing starts. Begin
      again, "Agree": the session starts as usual, and the next Begin asks
      nothing. Then Settings → Privacy and history: untick it, and Begin asks again.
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
- [ ] **The backup switch (`0j8r`)**: Settings → Privacy and history shows
      "Back up to Google", off. Then the bmgr pass in
      [mobile.md](mobile.md#device-backup), off and on.
- [ ] **Length and first words**: 30 minutes; speak a few seconds after the
      facilitator stops → the transcript starts where the sentence does
      (`0l0w`, `wlp9`). Lock and unlock, headphones off and on, and the
      dimmed screen passed on a local build, 2026-12-15.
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
      sessions; nobody has walked that section on one, and Alex has no iPhone.
      Without one, a tester can do the part that matters most, on TestFlight:
      a fresh install, Sign in with Apple, a session with the phone on its
      speaker and then on headphones, lock and unlock mid-session, and buying a
      pack (TestFlight purchases are free). Also, off the charger: three
      minutes into a session without a touch the screen goes black, then
      dimmer, and a tap brings back the brightness the phone had; the same
      after opening Control Center while it is dark. The backup item below
      needs a phone that can be erased, so it can't be asked of a tester.
- [ ] **Device backup on an iPhone** (`meditation-pal-0j8r`): the iOS app now
      keeps the sign-in and own keys in the Keychain (this device only) and
      the rest in files kept out of backups unless Settings → Privacy and history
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
         admin panel's tester list (uncapped sandbox buys). No deploy and no
         key is needed: 3.2.0 has the code. The sandbox never checks the Apple ID, so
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
- [ ] **Declared Age Range**: the capability is on (Alex, 2027-01-01, in
      `App.entitlements`), so the next build carries it. Left: on that build,
      the age check answers something other than "unavailable"
      ([age-tier.md](age-tier.md)).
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
      so only a recheck if the screens or copy change: upload the `cap-*`
      screenshots again (`iphone-large`, `iphone-medium`, `ipad`, retaken
      2026-12-16 with the new wordmark and orb). The support URL is
      `docs/support/`, live once `docs/` is pushed. App previews are optional,
      15-30s of footage of the app at Apple's device sizes (2.3.4), not the
      Play YouTube video.
- [ ] **EU off at launch** (Alex, 2026-12-14, in place of declaring as a
      trader): Pricing and Availability, the 27 EU storefronts unticked; the UK
      stays on. Apple shows a trader's address, phone and email on its EU
      product pages, and its help page says an app not distributed in the EU is
      not acting as a trader on the App Store. A status must still be declared:
      account level (Account Holder or Admin), then App Information → App Store
      Regulations and Permits → Digital Services Act. To add the EU later,
      declare as a trader; a P.O. box or mailbox service works with a bill or
      receipt tying you to it plus a current ID document, and developers on
      Apple's forum report verification stuck "In Review" for weeks.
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
      Built: the sheet and Settings → Privacy and history (`cloud-consent.ts`), copy
      approved 2026-12-14; the purpose string; and the iOS app leaves out the
      Inworld voices, Grok and Kimi (`hidden-options.ts`), which shortens the
      sheet's list. TypeSafe turned zero data retention on for our org
      (2026-12-18) and the policy says so; its third-party paragraph now
      affirms equal protection, with each provider's retention and Inworld
      as the exception (`2igi`). Not read: OpenRouter's own terms, which
      cover Grok's path to xAI. Reviewer note: the sheet shows at the first
      Begin on aloud cloud.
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
      rating to 13+ by hand; Age Assurance yes, now that Declared Age Range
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
      light); Settings → Quick tour and the LLM "?" panel carry no macOS,
      Windows, Ollama, Claude subscription or "your computer" text (on an
      iPad too, whose web view reports itself as a Mac); device voices in the voice picker wear
      a "macOS" badge (`isMac()` in `voice-picker.ts`), which wants another
      label.
- [ ] Submit for App Store review (a few days). First rename the version
      record from "1.0" to the build's version.
- [ ] Once the listing is live: the update screen's iOS button opens
      TestFlight and must become the App Store URL (`STORE_LISTING` in
      `ts/ui/src/views/update-block.ts`). Then Settings' "Rate aloud" can show
      on iOS too (`renderRateSection` in `ts/ui/src/views/settings.ts`).

## 3. Both stores

- [ ] **Pricing before promoting** (`meditation-pal-ktcn`, Alex's idea of
      2026-11-29): Sonnet as the hosted default if its sessions hold up
      beside Opus, and then a small aloud cloud fee. Ask him where it
      landed before he starts promoting a store release.
- [ ] **Play video shows the setup steps**: the hills, the presets and Begin
      in its first three seconds, and Custom's vibe step at about 0:40. If the
      setup steps change, run `capture-ui.mjs` (check its selectors) and
      `render-film.mjs` again, and upload.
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
      - Also off, over the public address (Alex, 2026-12-14): the 27 EU
        countries on both stores, and on Play Iceland, Liechtenstein, Norway
        and the United Kingdom too. Switzerland stays on.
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
      today. It does not hold Android's release, which sells nothing in the
      app. The plan is Stripe Managed Payments; first, ask Stripe support
      whether prepaid credits and gift purchases are eligible, and whether
      refund and dispute webhooks still fire.
- [ ] **SB 243** (`meditation-pal-p6ml.10`): shipping as it stands (decided
      2026-12-14). The crisis card is built, and `docs/hard-sessions` says
      when it shows. Sessions with no judge (own-key or local with voice
      commands off) get no card. Left: see the card on a phone (section 1).

**Optional**: trademark the stylized "aloud" mark (`lkh`), for takedowns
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
- [ ] The setup steps, the one-page setup screen, a session, the gaze orb or noting changed? `scripts/store-screenshots.sh`.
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

**Play Data safety** (last entered in the console 2026-12-22). Every row: collected, optional (no account, no rows),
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
| App activity → Other user-generated content | No | App functionality | The rating and review typed into Play's in-app review sheet (`StoreReviewPlugin.java`). They go to Google, never to us, but the form counts what a library sends off the device, whoever receives it, and Google's page for the library lists "rating and free-text review" as collected. Not shared: the person sends it themselves, to post it. Google names no row for it; this one ("open-ended responses") is our reading (2026-12-22). |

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
