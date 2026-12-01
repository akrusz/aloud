# Reminder detail

The fuller text behind the open reminders in `CLAUDE.md`, moved here on 2026-11-30 so that file stays short. Each section is one reminder as it stood that day, in the same order; delete a section when its line is deleted. New reminders do not get a section: their detail goes in a bead.

## 2026-11-30: 中文 opening on Kimi

A 中文 session on Kimi opened in English on his wife's phone (`meditation-pal-c3vd`): the opener prompt now ends "Say it in Simplified Chinese." in 中文 sessions, his yes, on `main` and unheard. Kimi is off the 中文 shortlist (his call; on `main`, needs a server deploy), which leaves 中文 with no budget model.

## 2026-11-30: Waiting on Alex

Alex ran a 56-minute Sonnet session on v2.23.0 and called it great. Waiting on him from the night's work, all local and unpublished: which real-session opening replaces the screenshot sample text (four rendered drafts in `.probe-data/screenshot-drafts-2026-11-30/`, README there; the pick is B) and what to do about the subscription path taking his turn after about 2 s of quiet (`meditation-pal-nt3s`: five cut-ins, three replies played over him). The stored voice previews are on `main` and need a server deploy (`meditation-pal-bgkh`). What the session taught about the prompt is appended to `meditation-pal-ki3v`.

## 2026-11-29: Prompt changes in v2.23.0

The facilitation prompt changed five ways that day, all going out with the release after v2.22.0 and none heard by Alex in a session yet: the "Yes..." stand-ins cut; the mirror bullet became "Match the meditator's way of talking"; "and reflections" cut; the example exchanges replaced by his own set, four from his sessions (fe5a6085); felt sense's quoted "As you hold the whole of that..." line deleted (6f78e4ea). His verdict: less grating, not yet where he wants it. What he is listening for (Opus's "you can..." and permission phrases, "What's ... like", "enjoy"), the tentative hypotheses and what to try next are in `meditation-pal-ki3v`. Also on `main`, never run in the app: a reply's saved exchange keeps its turn signals (`Exchange.signals`), and the developer switch "Save each session as a file" for a browser. Open: Sonnet announcing its own silence (`meditation-pal-cs7a`). His web sessions are kept in `.probe-data/sessions/web/`.

## 2026-11-25: After v2.22.0

Alex ran two real sessions on his phone (data in `.probe-data/phone-2026-11-25/` and `.probe-data/phone-captures/`; the phone holds a debug build with nothing on it to save) and released v2.22.0 that night (server, web and desktop out 2026-11-26; desktop minimum raised to 2.22.0). In it: GPT is the hosted speech default again; aloud cloud runs every Parakeet request with gpt-transcribe behind it, installed 2.21.0 included, and the privacy page says so (`meditation-pal-gxk8`; run against the real providers, not yet seen on production); a stored Parakeet pick runs as Hybrid, which is otherwise developer mode only; a note after a spoken command's acknowledgement tells the model the line was the app's (`meditation-pal-3zwy`; read by him, run on Opus only, not in the app). The Android minimum followed on 2026-11-27 (the 2026-11-26 reminder below), since 2.21.0 tells Parakeet users "retains no audio". **After the release:** read the `stt_fallback` and `stt_hedge` incident rates on production; Alex has yet to read the first recap since the GPT-6 Luna deploy (the `notes` of `.probe-data/phone-2026-11-26/sessions/2026-11-26-121908-z57v.json`). He ran a 38-minute session on the phone on 2026-11-26 on the defaults (GPT speech, Harper, Opus): the command note held on a timer command and the end, no phantom turns, the "Yes" check passed about a second slow; what was measured is appended to `meditation-pal-3zwy`, `-cs6y`, `-grfo` and `-gxk8`, and his verdict on that session's close sound is the thing still owed. **Approved in direction, unbuilt, and reopened by Alex on 2026-11-30 (no decision yet, do not build):** never send a turn with no detected speech, and drop one whose peak is under about 0.015 (same bead). His concern: the floor would have dropped a real "Mm." of his on the desktop mic, and a quiet real response should get through. **Unsolved:** the close sound sometimes fades early to his ears and nothing measured explains it; which output it plays on varies but a call-output close also sounded fine, the remastered files were rejected, and he will try his wife's phone (`meditation-pal-grfo` ends with what is ruled out and the next test: record a long session's close and get his verdict on that same close). Left as is by his choice: the opening and greeting on the media volume when Begin is tapped with the setup mic off. Open: why a decline of the silence offer matched "wait longer" (`meditation-pal-hkb0`).

## 2026-11-27: The closing line after a voice-ended session

A session ended by voice now gets one closing line from the facilitator after the yes (`meditation-pal-89ii`, "The closing word" in `dev-docs/voice-commands.md`). On `main`, checked in a browser only: never heard on a device or from a real model through the app. Alex picked the lighter wording and still dislikes Opus's endings (some form of "take that feeling with you"); the bead has the probed alternative.

## 2026-11-27: Store audits

Two store audits ran overnight (Play production, App Store review); what they found is in sections 1 to 3 of `dev-docs/store-submission-checklist.md`, each item with its bead. Waiting on Alex: the five decisions on store-billed packs (`meditation-pal-6g32`, design unapproved, nothing built), two Apple console steps with a lead time (Paid Apps Agreement, Small Business Program), consent before third-party AI (`meditation-pal-pa59`), the in-app AI report (`meditation-pal-3xit`), and whether SB 243's crisis card comes before production. On `main` from that night, unseen by him and never run on a phone: Privacy policy and Terms links in About and under sign-in (`legal-links.ts`); no donate block in the phone builds; Android back closes the top overlay first (`overlay-stack.ts`); the phone apps' Apple button drawn to Apple's rules, which also makes the web's white in the dark theme; copy about other platforms left out on phones; the setup-voice simplifications (`meditation-pal-abp8`, whose last note says what to listen for in a tour).

## 2026-11-22: Model evals, unanswered by him

Alex asked to be reminded, from 2026-11-23 on, of what he left unanswered in the model-eval session. The list is the last note on `meditation-pal-ferg`: the Conduct and harmful-act anchors, the rubric's open items, the first real sweep, and stall wait times (`meditation-pal-g19f`). The server deploy that moves recaps to GPT-6 Luna went out on 2026-11-25 (`meditation-pal-2lcy`).

## 2026-11-21: The update screen for an outdated build has never run on a device; its

The update screen for a build below aloud cloud's minimum ("Minimum client version" in `dev-docs/ts-server.md`; see it with `?sim=outdated-desktop`, `-android`, `-ios`) has Alex's wording and he has seen it in the desktop sim, but it has never run on a device or against a real release. Its iOS button opens TestFlight and must become the App Store URL once that listing is live (`STORE_LISTING` in `ts/ui/src/views/update-block.ts`).

## 2026-11-21: One account is still on a build that over-bills speech-to-text

The rebadge (Opus 4, GPT speech 1, Harper 2.4; what was measured is in `meditation-pal-bv9p`) he has seen on desktop, not on a phone. One account is still on a build older than v2.11.0 that bills speech-to-text several times over (`meditation-pal-0uw7`); Alex found them and was going to email and refund.

## 2026-11-26: Stores

**The Android open beta is public**: the listing (`https://play.google.com/store/apps/details?id=app.aloud.meditation`) loads for anyone, and 2.22.0 is live on it (Alex, 2026-11-27); the 2.22.0 sent to iOS on 2026-11-26 is not yet confirmed on TestFlight. The Android minimum is 2.22.0 in the repo (bc80dcdf, `meditation-pal-myyz`) and takes effect with the next server deploy. The stores go separately (Alex, 2026-11-27): Android to production first, selling nothing in the app, and iOS once it has store-billed packs; what is left of each is `dev-docs/store-submission-checklist.md`. The web listing's top now shows the drawn thumbnail, `assets/store/video-thumbnail-1280x720.png` (seen 2026-11-27; he is undecided on adding large type). The repo's Android `versionCode` runs two ahead of Play's (two re-releases bumped it without a build), which is harmless.

## 2026-11-19: iPhone checks are next. The 2026-11-19 mic and audio fixes wait on his

With the open beta out, the iPhone checks are next; the 中文 pass waits until after the public app release (Alex, 2026-11-22: do not remind him; he will say if his wife runs a session). The night of 2026-11-19 put a stack of mic and audio fixes on `main`, none run on a device, all waiting on his phone and ears: the setup mic waits for the close sound and the Begin prime is 48 kHz (`meditation-pal-grfo`; if the close still wavers, native playback of the sounds is his decision, with two-slider volume and echo cancellation as the costs); a yes/no answer is heard over a question's tail, a no acted on at once and a plain yes after 2 s of quiet, and a preview bubble stays until its own replaces it (`meditation-pal-cs6y`); the tour keeps one recognizer and on a phone opens the ? panels only when silent, with an arrow above the card while there is more below; on hosted recognition, except on an iPhone (`setupCaptureRunsOn` in `voice-start.ts`), the setup capture runs on between turns and a command said over a tour line is heard. Run on his phone on 2026-11-20 (Parakeet) and called basically ready: "next" over a line is taken about 1.2 s later, the first line waits out Android's call-mode mute, and the silent tour's arrow shows and jumps to the controls. Known and accepted: Parakeet takes no vocabulary hints, so it mishears "Harper" ("Happy", "Hopper", "Property") and "back" over a line ("Так"); near misses and that alias are matched in `tour-command.ts`, a tap always works, and someone who never picked a speech model hears the tour on GPT (`setupHostedChoice`, 135aef19; unrun on a phone, and his phone holds a Parakeet pick, so it takes Settings → Advanced → "Reset model and voice picks" to see; in English GPT gets no hint for the tour's words either, `meditation-pal-bpgu`). His fallback if commands over a line prove unreliable for others is stopping the line on any clear speech, costed at about 40 lines more. Still unheard after the same evening's fixes: a session's close and opening on the phone still drop in level (`meditation-pal-grfo` has a lead: the voice's player stops about 7 s into every close; he parked sound quality until after the release). The agreed simplifications in the setup voice code (`meditation-pal-abp8`) are on `main` since 2026-11-27 (see that day's reminder), except the ones its last note leaves to him. Still open: `meditation-pal-fz1k` (voice and speech picks per language).

## 2026-11-21: Reset buttons and stored-settings-hold-only-picks

Decided by Alex on 2026-11-21 and on `main`, fine by him on desktop that evening, not run on a phone: the reset buttons in Settings → Advanced (`ts/ui/src/settings-reset.ts`); a setting nobody picked is no longer stored, so it follows later defaults, the voice included ("Stored settings hold only picks" in `dev-docs/dev-cheatsheet.md`; what to look at is in `meditation-pal-72yj`, with the model as the one exception left). Also decided: only the tour listens on GPT for someone who never picked, and the phone pass before the release is waived except the "Yes" check, which passed about a second slow on 2026-11-26; the other device checks still owed are under section 1 of `dev-docs/store-submission-checklist.md`. He does not know whether he tapped the mic at 23:20 (`meditation-pal-dcpx`; the session log now records mutes).

## 2026-11-19: Harper and Ethan whole replies

Harper and Ethan take a whole reply per request (`CuratedVoice.wholeReply`; "Whole replies" in `dev-docs/ts-server.md`; bead `meditation-pal-6ixc`), about 19% off their bill. Live on production since the 2026-11-19 deploy and fine by Alex on desktop (2026-11-21); a client older than that deploy's `main` keeps sending a sentence at a time and its picker shows the two about 19% low. Harper's lead check was loosened for whole replies after he heard the takes (6f247120, in v2.21.0). Decided the same day: no GPT previews at every pause (eyes are closed in a session; parked on branch `pending/stt-pause-previews`), Parakeet as the English speech-to-text default from 2026-11-20 (undone on 2026-11-25: see that day's reminder), and xAI streaming waits until after the release (`meditation-pal-35nr`).

## 2026-11-19: Ethan repeats a line's end about 1 take in 160

Ethan repeats the end of a line about 1 take in 160, in bursts (bead `meditation-pal-tapb`). Alex's call: he stays as he is for now, no per-utterance check gets built, and Alex will look for a more consistent male voice later.

## 2026-11-16: Never run on a phone

Never run on a phone: setup voice and stepping out; the volume banner (`output-volume.ts`; on iOS, first check the reading follows the volume buttons); setup lines playing with the mic stream kept open (on an iPhone, listen for a quieter line). See "Phone" and "Voice on the setup screen" in `dev-docs/manual-smoke.md`.

## 2026-11-16: Voice choice

Harper's softvoice dropped sentence openings at Azure; she now carries a spoken lead (`CuratedVoice.lead`, cut off by `trimLead`), which went out in v2.21.0 and is fine by Alex on desktop (2026-11-21). Her setup lines are fine by him too, so no re-render, though she sounds a little too sultry on the first couple. He is researching voice choice: **if he has not brought it up, raise it just before the full store releases** (first item of section 3 in `dev-docs/store-submission-checklist.md`), not every session. He is also deciding after a test pass whether Ethan's live mid-clause pauses need a frame-domain pause cap (unbuilt). Grant is refused as a house voice; Luna is the fallback default if Harper ever has to go. Phones start with voice mode off and a silent tour; defaulting them to asleep is the idea on the table.

## 2026-11-18: Chinese house voices

The Chinese house voices are Dahai 大海 and Xiaoyue 小月; Alex has heard both and they are good. Xiaoyue is the zh default (`zhNative`) since v2.21.0. Dahai is a little quiet, and he will look for a fix or a replacement later (bead `meditation-pal-m0kv`, with the rest of the pass planned for after the mobile release).

## 2026-11-17: Sounds through `<audio>` elements

Every sound now plays through `<audio>` elements on every platform (da8b85cd, 78341e52; `dev-docs/audio-output.md`), because WebKit's Web Audio output can go silent for good. Fine by Alex on desktop (2026-11-21; the barge-in misses he heard were the first-voice echo guard, `meditation-pal-u21t`). Never run on a phone: on Android the close and the chime now follow the Call volume slider; on iPhone a chime under speech, the silent switch, and a cut sound stopping without a fade. What stalled the pipe on 2026-11-17 is still unknown: bead `meditation-pal-wk4u`. Begin's three mic opens are `meditation-pal-uz8t`.

## 2026-11-20: Store age check

The store age check went out with v2.21.0: an account the store says is under 13 gets a blocking screen. Compiled on both platforms, not yet checked on a phone (`meditation-pal-p6ml.9`). iOS stays dormant until he turns on the Declared Age Range capability. His console steps (ratings, the capability, the five countries left out, the AI line in the listings) are `meditation-pal-p6ml.1`, due 2027-01-01; the crisis card and the rest of SB 243 come after the Android open beta (`meditation-pal-p6ml`, `dev-docs/age-tier.md`).

