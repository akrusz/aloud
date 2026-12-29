# Pacing: check-ins and the session timer

`PacingController` (`ts/src/facilitation/pacing.ts`) times the turn from three
timestamps (last speech, last response, hold start): respond once the response
delay has passed, check in after a silence interval, stay quiet in a hold.
This doc covers what a check-in says, when it fires, and the meditation timer
that uses the same path. Silence holds themselves: [silence-mode.md](silence-mode.md).
The requests the app sends while a sit is quiet to keep the prompt cache warm,
which nobody hears: [ts-server.md](ts-server.md#prompt-cache-keep-alive).

## Check-ins

Every check-in is written by the model; there is no stock phrase and no
fallback pool (`smart-checkin.ts`). The LLM gets the session plus a bracketed
silence-event turn (`buildSmartCheckinEvent`) and offers one short line in
context. How much the line may steer follows the guidance slider
(`CheckinSuggestion`): presence only at Following; from Somewhat following
through Somewhat directing the model's call, presence or a suggestion (the way
in for someone who doesn't know what to do; check-ins are minutes apart, so
it isn't overbearing); at Directing a suggestion or observation is expected.

A reply that cannot be spoken says nothing: empty, the model's reasoning, too
long even cut to its first sentence (`SMART_CHECKIN_MAX_CHARS`), a failed
request, or a bare `[PASS]` where none was offered. Nothing is logged, the
wait restarts (`PacingController.onCheckinDeferred`), and the next due
check-in asks again. Each one counts toward the streak cap below.

The one setting is **timing** (`checkinTiming`): Off, a fixed interval, or
"smart". Settings offers it as one menu with intervals from 1 to 30 minutes
(`checkinOptionsHTML`); a stored interval between those stops is listed as it
is. Every event asks for a line outright. On a fixed interval it offers no
`[PASS]` (`offerPass`): someone who picked one expects to hear something each
time. On smart timing it does, for a meditator who asked for silence or for
space, and the
LLM prefixes `[WAIT:Nm]`
(parsed with the other turn signals) to set how long the next silence stays
protected, clamped and held by `PacingController.setCheckinInterval`. The
default wait is biased by the guidance slider (`waitBiasFragment` /
`defaultWaitSeconds`: 12m / 6m / 3m / 90s / 45s across guidance levels 1 to 5),
so high guidance means short waits. The default only seeds
the model's `[WAIT]`s: the model scales its own off it and usually sets a
longer one when it passes.

Settings' one-page setup form says so at the slider (`guidanceLabel` and `checkinCaption` in
`ui/src/checkin-caption.ts`, painted by `paintGuidance` in
`ui/src/views/setup.ts`): on smart timing it is labelled "Guidance &
Check-Ins" and a hint in a small card beside it gives the stop's default
wait ("Checks in after ~3 min"); otherwise it is "Guidance Level" with no
hint, since the slider does not time check-ins there. The guidance group takes half its row, the
slider a third of the row and the hint the rest, out of flow so it adds no
height (`.guidance-body` in `ui/src/app-base.css`); a window too narrow for
that puts the hint under the slider. In the steps the slider asks only how much
guidance, and leaves check-ins out (`guidanceAskHTML` in
`ui/src/setup-steps.ts`; style.md, "How much guidance").

Two guards (`views/session.ts`):

- After `SMART_CHECKIN_MAX_PASSES` (2) consecutive `[PASS]`es, the next due
  check-ins are asked with no pass offered (`offerPass`, the same event as
  fixed timing) until one is spoken.
- The streak cap (`SMART_CHECKIN_MAX_STREAK`, 4 check-ins asked in one quiet
  stretch, spoken or not) is the walk-away backstop on smart timing. A fixed
  interval goes on until auto-quit, since someone who picked one expects to
  hear something each time.

One check-in comes whatever the setting: while a trouble note is the log's
last entry, a reply falls due after `TROUBLE_REPLY_AFTER_SEC` (30s) of quiet,
or `TROUBLE_REPLY_SOON_SEC` (5s) when nothing was said after the meditator's
words, check-ins off included (`troubleReplyOwedAfterSec`, `shouldRespond`'s
`owedAfterSec`; the check-in poll runs in every session for it). It asks for
an ordinary reply, not a check-in line, and a timer notice waits for it:
[stepping-out.md](stepping-out.md), rule 5. Bringing it forward stops at the
streak cap on every setting (`troubleReplyOwed` in `views/session.ts`);
nothing about the ordinary interval changes.

A pass leaves no trace in the conversation, so the event turn is all the model
knows about the stretch, and it has to be true. A pass restarts the wait but not
the silence clock (`PacingController.onCheckinDeferred`), so the next event
reports the whole quiet; and its "checked in N times already with no reply"
counts spoken check-ins only. Counting a pass there turned a spoken line into a
pass with a long `[WAIT]` every time (measured on the default model,
`meditation-pal-v85a`).

The event also says when the model passed at the last one (`passedSecAgo`).

Speaking is the default at every check-in: the ask has no "if", and the pass
sentence says what the pass is for ("If the quiet they asked for is not over
yet").
The earlier wording offered a choice ("If a brief word would support their
practice... If staying quiet serves them better") and kept the silence-they-
asked-for bar for a second pass only, in a sentence of its own. On a real
session at guidance 3 where the meditator had trailed off after a question,
that gave a first pass from GPT-6 Luna, GPT-6 Sol and Sonnet every time and
from Opus 3 times in 5, and a second from Luna every time: 9 and a half
minutes before the first line. With this wording all four spoke at the first
check-in in every run, at guidance 1, 2 and 3, and all four passed when the
meditator had said they wanted to sit quietly for a few minutes (10 runs a
cell on the OpenAI models, 5 on Claude over the subscription, 2026-12-10).

The pass sentence is about time on purpose. It first read "If they asked for
silence or for space", and a meditator who says "give me four minutes, then
check in with me" has asked for both: at that check-in GPT-6.1 Terra passed 4
times in 10, and checked at five minutes after ten were asked for it spoke 5
times in 5. With the time-based sentence it was right in all 15. Opus, Sonnet
and Haiku answered the same under either sentence; Haiku still passes when the
request is vague about its length and speaks into ten minutes asked for, under
both (5 to 10 runs a cell on the API, 2026-12-12; `meditation-pal-qkuy`). Run
such a comparison on the key: over the subscription the three Claudes gave
different answers, and Opus wrote its reasoning in front of the pass, which
`parseSmartCheckinReply` now drops.

The pass stays because the wait set at reply time only goes so far. Told "I'm
going to just follow my breath for ten minutes", all four set `[WAIT:10m]`;
told "Let me stay with this one for a while", they set 4 to 6 minutes at
guidance 3 and guidance 2's default, then 5 minutes (Luna no wait at all in 4 of
10). At the check-in after that turn GPT-6 Sol passed every time and Opus 3
times in 5, reading it as a wish for space, and Luna spoke every time
(2026-12-11, same run sizes).

`?debug=checkin` shows all of this live (see the cheatsheet's dev URL params).

### Modes that own their check-ins

A `checkinPaceSlider` mode (felt sense, What's Underneath) has its own toggle
and pace slider in the setup panel (`SessionSetup.feltSenseCheckins`, default
on; the two modes share both settings). `views/session.ts`
derives timing from those (`smart` / `none`), ignoring the app-level
`checkinTiming`. The pace
(`SessionSetup.feltSensePace`, 1 to 5 like the guidance level) also stands in
for directiveness in those modes, since the guidance slider is hidden. Its
slider's stops are drawn as their waits, 12m to 45s, in place of numbers and
end labels (`paceStopLabels` in `ui/src/checkin-caption.ts`, `.slider-waits`
in `ui/src/app-base.css`), and its value text says the wait.

## Session timer

`session-timer.ts`, with the UI clock in `ui/src/session-clock.ts`. The
countdown is UI; what makes it a *meditation* timer is that the facilitator
speaks it naturally.

Two synthetic `[Timer: …]` event turns go through the check-in path (event
turn → one short reply), except that an unusable reply or a failed request
speaks a canned line of their own (`TIMER_APPROACH_FALLBACKS`,
`TIMER_COMPLETION_FALLBACKS`, and `TIMER_CLOSE_FALLBACKS` when the timer ends
the session):

- **Approach notice.** Its lead (`timerApproachLeadSec`) scales with the sit
  and with the running average turn length (at least 1.3 turns, at most a
  third of the sit), so it is not still waiting for a turn to end when the
  completion notice overtakes it (`SessionClock.timerDue` drops an approach
  not yet said when the time is up). The model may `[PASS]` here. With
  `endSessionOnTimer` off it says the time is close and that they can keep
  going; on, it turns toward a close (`buildTimerApproachEvent`).
- **Completion notice.** Never `[PASS]`.

Both fire **inside `[HOLD]`**: the timer's poll is deliberately not gated on
silence mode (`timerPoll` in `views/session.ts`), and either notice puts the
hold back afterwards (`restoreHoldAfterNotice`), since silence mode must not be
able to suppress the timer. In a hold the approach notice can still `[PASS]`;
the completion notice always speaks. A low-balance heads-up still owed is said
right after a spoken notice, before the hold goes back (`sayCreditsLowAfter`,
[ts-server.md](ts-server.md#low-balance-warnings)).

Both wait for a turn boundary rather than barging in, and for the reply a
trouble note still waits for (above). Pacing only sees finished
turns, so a check-in or notice also holds while the recognizer reports the
meditator mid-turn (`SttEngine.userSpeechActive`: live speech on the PCM
engines, local Whisper and aloud cloud; unsubmitted text on Web Speech and the
native recognizer, plus an Android `started` alone for
`STARTED_WITHOUT_TEXT_MS`). A notice takes an LLM call
to compose, so `SessionClock.armGeneration` lets the view drop one whose timer
was cancelled or extended meanwhile, and `requeue` hands back one the meditator
talked over, so it is said at the next turn boundary instead of lost.

A spoken event enters the session log as an `'event'` control entry
(`SessionManager.addControlMessage`); `spokenExchanges` keeps it out of
transcripts (`isSyntheticEventTurn` still catches ones saved before `kind`). A
`[PASS]`ed event is never logged.
`parseSmartCheckinReply` / `runSmartCheckin` take a `maxChars` so a closing word
can run longer than a check-in.

A session ended by voice gets a closing word of its own after the yes, and
check-ins and the timer stay quiet until it has closed
([voice-commands.md](voice-commands.md#the-closing-word)).

Settings: `sessionClockMode`, `sessionTimerMin`, `showSessionClock`,
`endSessionOnTimer`. Hiding the readout never disarms the timer, and
`endSessionOnTimer` (default off) ends the sit only *after* the closing word
has been spoken.

The embers follow the countdown too, going out over its last two minutes:
[style.md](style.md#embers), `emberEbbShare`.

## The setup steps and a first session

The setup screen is one form, shown in steps (`ui/src/setup-steps.ts`) unless
Settings asks for the one-page setup screen (`AppSettings.fullSetup`). The first
step (`start`), "Exploration", is three hills (`ui/src/setup-hills.ts`), each a
name over its line; a tap or the name said aloud goes. "Presets" opens the presets
(`presets`, from `SETUP_PRESETS` in `src/facilitation/setup-presets.ts`), one
to pick, over the timer, the voice and Begin, which shows once one is picked.
The pick is kept (`SessionSetup.selectedPreset`) and selected again the next
time. It never changes the person's own choices: while `presetInUse` is on,
`withPreset` (`ui/src/presets.ts`) puts the preset's focuses, vibes and
guidance, and no intention, on the copy the session begins on, and any step of
Custom Exploration turns it off. "Custom" takes Exploration's three
steps: what to pay attention to (its focus cards), a vibe, then the rest
(intention, guidance, the timer rocker and the voice chip). "Other Types" opens a step with a card each for felt sense, noting and What's Underneath (`types`),
which are a step each. A step of cards belongs to no mode, so going to it
changes nothing, but for a kept preset, which is in use again; going to any other selects its mode (`stepMode`), and each
mode keeps its own fields. The steps open on the first, except after a History "Continue", which holds its mode and opens
on that mode's last step (`hold`, `openingStep`). Someone who has begun a
session before (`isFirstRun` in `tour/index-guide.ts`) gets "Begin now" on the
first step and Exploration's first two (`stepFooter`); on the first it begins
the setup as it stands and is named for it (a play mark and "Unwind", `liveName`). A fresh install's first look sets a 10 minute timer
(`FIRST_LENGTH_MINUTES`) so Begin alone works. The tour starts only from "Take
the full tour" on the one-page setup screen. Someone who has begun sessions, none of them since
the steps came (no `last-begun`, which every Begin has written since, from
either screen), is told once on the steps that the one-page screen is in
Settings under Advanced; "Open Settings" goes there with Advanced unfolded
(`stepsNoticeDue` in `ui/src/setup-steps-notice.ts`).

The AI provider and model are chosen in Settings alone: `loadSetup` copies
them from the app settings whatever an older setup stored, and a save drops
the copy (`MIRRORED_FIELDS` in `ui/src/settings.ts`). The setup screen reads
the model the way Settings' picker settles it (`resolveModel` in
`ui/src/model-picker.ts`), for the estimate and a model named aloud, which
changes the Settings default. The default provider is aloud cloud on every
platform; a desktop install from 3.0 or before that was running on the old
default, Ollama, keeps it (`keepEarlierProvider` in `ui/src/app-settings.ts`).
A provider that can't run (no API key, Ollama stopped or missing) blocks Begin with
a notice that says why and links to Settings (`paintProviderNotice`).
A mode that runs only on some models (`ModeSpec.passingModels`, read by
`modeRunsOn` in `src/facilitation/modes.ts`; What's Underneath so far) blocks
Begin on any other, with a notice on its panel offering the models that run it
on every provider the person can use now (`usableProviders` in
`ui/src/provider-markers.ts`, the rule that holds Begin), this setup's own
first, or a link to Settings where none has one (`ui/src/mode-model-gate.ts`,
`paintModelGate`). A pick there changes the Settings default, and one on
another provider changes the default provider with it (`pickModel`). A resume on such a
model is held on the setup screen like History's Continue, and a Begin that beat
the screen's read of the model is turned back in `goSession` (`ui/src/app.ts`).

A first session is the first one begun from the steps, in any mode but noting
(`firstSitFromSteps` in `ui/src/first-sit.ts`; a noting circle has
no facilitator to talk to and never is one). It runs on the setup as shown,
guidance and timer included, and bends two of the rules above for that session
only:

- It opens with a fixed introduction to how the session works
  (`FIRST_SESSION_INTRO` in `src/facilitation/prompts.ts`, both languages in
  one place), spoken in the session's own voice through its usual TTS, then
  the mode's ordinary opener. The opener is asked for while the introduction
  plays and heard after it (`speakOpener` in `ui/src/views/session.ts`, via
  `speakLine` and `speakGate` in `ui/src/streaming-tts.ts`). Its instruction
  quotes the introduction (`buildOpenerPrompt`'s `intro`), and the log keeps
  the introduction at the head of the facilitator's first message, cut to what
  was heard like any reply, so the transcript shows what was said, in order,
  and every later request still extends the first. The two are one turn: a
  barge-in, "Read responses aloud" off, a failing voice and the clocks treat
  them as they treat the opener alone.
- The default smart wait is `FIRST_SIT_CHECKIN_WAIT_SEC`, not the guidance
  level's or the check-in pace's (`PromptConfig.checkinWaitSec`;
  `PromptBuilder.checkinWaitSeconds` feeds both the bias fragment and the
  pacing seed).

Apart from that, the first session of felt sense, of What's Underneath and of
each preset but Freeform, from either setup screen, opens with what that kind of
session is about (`SESSION_INTROS` in `src/facilitation/session-intros.ts`).
Which kind is `sessionIntroFor` on the setup as the session begins: the mode,
else the preset it matches (`matchSetupPreset`). It rides the same way as the
first-session introduction, before it when both are due (`openingIntro`), and
is recorded on this device once it starts to be heard, or shown with the voice
off (`introToPlay` and `markIntroHeard` in `ui/src/first-sit.ts`). Saved
sessions of either mode count as having heard its own (`MODES_FROM_HISTORY`),
read once per device. Noting has none: its static
opener says what noting is every time. Never on a resume;
the tips reset plays them all again.

The steps' rocker, labelled "Timer", sets only the timer and its minutes, as
a length said aloud does (`setTimer` and `clearTimer` on `SetupForm`): off is
the elapsed clock. Whether the clock shows and whether the session ends at the
timer are the one-page setup screen's Session clock dialog's.

## Noting

A noting circle has no check-ins. Its pace is how long each participant waits
before noting (`participantTurn` in `ui/src/views/noting-session.ts`): its own
seconds on Fixed timing, or on Adaptive the mean of the meditator's last five
turns, each timed from "Your turn" to the transcript (`userCadences`,
`adaptiveDelay`). The first round has only the meditator's first turn to go
on, and that one carries their settling in after the opener, so it waits
`FIRST_ROUND_HEAD_START_MS` (3s) less, never under `MIN_ADAPTIVE_DELAY_MS`
(1s, the shortest Fixed timing).
