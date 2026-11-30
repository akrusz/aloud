# Voice Barge-In Behavior

Barge-in lets the user interrupt the facilitator mid-sentence by speaking over
its TTS. It is **entirely client-side** - the backend just streams TTS audio and
receives the next utterance; it's unaware a barge-in occurred. The energy/timing
heuristics below are tuned for typical conversation volume.

## Three pathways

The path is chosen by STT backend, platform and voice (`bargesInOnOwnStream`
in `ts/ui/src/barge-in.ts`, read by `ts/ui/src/views/session.ts`:
server-Whisper, except on an iPhone's speaker and, at a desktop, beside a
voice the OS speaks):

1. **Engine-driven (server-Whisper)** - `ts/ui/src/adapters/whisper-pcm-stt.ts`.
   The adapter keeps a continuous, echo-cancelled capture stream alive between
   turns and runs barge-in detection on it (wired via `setBargeInHandler` in
   `session.ts`). Because that stream is always warm, it can keep an onset
   **pre-buffer** (`PRE_BUFFER_MS`, 2000ms ring) so the first word(s) spoken over
   the facilitator survive into the captured utterance - **no re-speak needed.**

2. **Generic wrapper (Web Speech and any other non-self-detecting engine, desktop only)** - `ts/ui/src/barge-in.ts` (`wrapTtsWithBargeIn` / `BargeInListener`). During each
   `speak()` it opens a *parallel* echo-cancelled mic stream and watches RMS
   energy. It does **not** capture the triggering audio; once TTS is cancelled the
   normal listen loop wakes (busy → false as the `speak()` promise resolves) and
   captures the user's next words. In practice users pause ~300ms after
   interrupting, which the listen loop more than makes up. Not beside a
   `speechSynthesis` voice the OS speaks (Ava; `voiceEchoCancelled`,
   `BrowserTtsEngine.spokenByOs`): echo cancellation has no reference for it
   and the detector cut every sentence after its first word. Such a voice
   can't be interrupted. One the browser fetches and plays itself (Chrome's
   Google voices) keeps the detector.

On both detecting paths a barge-in cancels the sentence in flight and aborts
`activeTtsAbort`, so the reply's later sentences never play. The reply keeps
generating (its signals and usage still land), but the log and the bubble end
up with only what was heard: the sentences whose audio started, the one cut
mid-word included (`heard()` in `streaming-tts.ts`, `watchReply` in
`session.ts`, `SessionManager.cutUnspokenReply`). A hosted voice that takes
a whole reply per request (`CloudVoice.wholeReply`: Harper, Ethan) plays the
reply as one clip, so a cancel stops the whole of it, and what was heard is
counted by chunk inside the clip: the request carries each chunk's offset
(`TtsOptions.marks`), the server says where each begins in the audio
(`X-Mark-Times`, [ts-server.md](ts-server.md#hosted-voices--auditioning-new-ones)),
and `CloudTtsEngine` reports through `onMark`, synchronously inside
`cancel()`, the ones the element's position had reached. A chunk counts from
0.15s ahead of its first sound, about where its own clip would have started
to play. Without times from the server it falls back to the chunks' shares of
the text over the clip's length, which put a cut on the wrong side of a chunk
start several times as often. Every caller cancels before it reads
`heard()`, so the count is in by then (`tests/session-cut-order.test.ts`).
Only an engine that reports marks (`TtsEngine.reportsMarks`) gets a whole
reply; a clip it stops without a hush (a voice switch, a preview taking the
element) counts only the chunks reached, and the rest are said one at a time.
The same cut runs when a
newer turn or a command takes the floor mid-reply, before its own words are
logged. A reply none of which was heard leaves no entry, and a `[HOLD]` bid on
a cut reply is dropped, since its question comes last. So a false trigger
costs the rest of that reply. A turn superseded while still generating is not
recorded at all, as before.

A session's closing word is never cut by speech: from a yes to the end
question until the session has ended (`closingByVoice` in `session.ts`) the
engine's barge-in handler ignores what it hears and the generic wrapper opens
no detector (`standDown`). A tap on End does cut it
([voice-commands.md](voice-commands.md#the-closing-word)).

The model's reasoning is cut the same way with no barge-in (core
`reasoning.ts`, `streamCompletionWithChunkedTts`). Nothing inside an open
reasoning block is spoken. A chunk that reads as reasoning (`isReasoningAloud`)
silences the rest of the reply and stops what is playing, and the reply is
handled as a blank one (`TurnSignals.reasoning`: aloud cloud asks again, then
says an `EMPTY_REPLY_FALLBACKS` line; elsewhere the empty-reply error). A
closing reasoning tag with no opening one (`speakableSoFar`) stops whatever
was said before it and leaves `heard()` with only what follows, which is what
the log keeps; the sentences ahead of such a tag can have been heard by the
time it arrives, unless they read as reasoning.

3. **None (phones)** - `session.ts` skips the wrapper entirely on the Capacitor
   plugin and on any single-owner-mic platform (`isSingleOwnerMicPlatform`). A
   phone's loudspeaker defeats echo cancellation, so the parallel stream hears
   the facilitator and cancels its own TTS (only the first sentence of a reply
   plays), and the extra capture starves the one recognizer the platform allows.
   First seen in Android's WebView (meditation-pal-x4h4), then in mobile Chrome
   on the web build (meditation-pal-oxmt) - it's the speaker, not the wrapper.
   Capture already pauses while busy on both, so nothing is lost but the
   interruption. A check-in or timer notice starts on its own, outside `busy`,
   so `tts.speak` closes any recognizer off the engine-driven path
   (`continuousCapture`) before the line plays (`[echo-guard]` in the diag
   log) and the listen loop waits out `ttsSpeakingDepth`: left open, a phone's
   recognizer took those lines from the speaker as the meditator's turn. Those
   platforms also hold the mic shut for `MIC_RESUME_COOLDOWN_MS` (700ms,
   `session.ts`) after playback ends before reopening it, so the speaker's
   decay isn't transcribed as the user; desktop skips the wait, which would
   cost the start of a real barge-in.

   **An iPhone on its speaker** takes this path on aloud cloud too
   (meditation-pal-hi6f): its echo canceller let the facilitator's voice
   through at a level between the gates below, so every reply after the
   greeting barged in on itself and its first words became the meditator's
   turn. With headphones the iOS app keeps engine-driven barge-in: the native
   `AudioRoutePlugin` reports the output route and its changes
   (`ui/src/audio-route.ts`), and the session switches mode when headphones
   come or go. iPhone Safari can't see the route, so it never barges in.

   **A voice the OS speaks** (Ava, Zoe: `voiceEchoCancelled` is false) takes
   this path on desktop too, on a recognizer with its own stream: the session
   reads it when it builds the voice and again on a voice change. No echo
   canceller has a reference for that voice, so on hosted Parakeet in Chrome
   the stream barged in on Zoe a word or two into every line, and its onset
   buffer sent those words as the meditator's turn, too few for the
   transcript echo guard below: she answered herself over and over
   (2026-11-18). Now the mic is closed while she speaks, and the next turn
   opens `PLAYBACK_TAIL_MS` after her line ends (`micReopensAfterMs` in
   `session.ts`), on Web Speech too. She can't be interrupted. A phone keeps
   its own rule whatever the voice: its echo canceller may well hear the
   OS's voice, and nothing there has been measured with one. A noting
   circle (`views/noting-session.ts`, its own listen loop, no barge-in) has
   the same hole without the barge-in: its Whisper engine keeps its stream
   between turns and opens a note with the two seconds it heard before, and
   with no sound on the meditator's turn that turn opens 300ms after a
   participant's line. After a line in such a voice it waits out the same
   tail and drops what the onset buffer heard of the line
   (`waitOutUncancelledVoice`), on every platform.

   On that path the engine's stream still hears the reply, so before each
   turn the listen loop keeps only the onset audio heard `PLAYBACK_TAIL_MS`
   (250ms in `barge-in.ts`, a guess) after playback ended (`keepOnsetTail`): a
   word said during the cooldown still reaches the turn (meditation-pal-qaqb). Two diag lines
   measure what the guesses stand in for, sent from a phone with dev mode on
   ("Report a bug" carries the audio `diag` lines): `[vad] tts window` per
   reply (the echo level, which decides whether iPhones can barge in again)
   and `[vad] after playback` (mic level per frame for the second after a
   reply, which sets the tail).

## The opening and closing sounds

A session's opening and closing sounds (`ts/ui/src/signature-sound.ts`) play
through the speakers with the mic open, and on macOS the mic's echo-cancelled
capture is voice processing, which rebuilds the audio output when it starts
and again a couple of seconds after it stops. Three rules keep the two apart
(heard and fixed on the desktop app, MacBook speakers, 2026-10-12):

- **Opening starts after the mic is up**, on every platform. `playOpening`
  takes the engine's `prime()` and starts the sound once the mic is up plus
  `MIC_SETTLE_MS`. Started first, it dropped out for a fraction of a second as
  the mic arrived. Android used to play it first and open the mic after, since
  call mode mutes media for 2s as it starts; the mic then opened under the
  greeting instead and cut its first two seconds (measured 2026-11-19,
  [audio-output.md](audio-output.md#the-mic-around-a-sessions-sounds)). There
  a mic that switched call mode on now holds the sound `CALL_MODE_SETTLE_MS`.
  A mic opened beside one of ours already open (the setup screen's, held by
  Begin; the last session's, held through its close, meditation-pal-x4n9)
  switches nothing. The session never primes the mic itself, and the greeting
  waits for both.
- **The listen loop and barge-in ignore the opening.** Both wait out
  `openingSounding` in `session.ts`. The echo canceller is cold at session
  start, so the sound reaches the mic near full strength, and the default pair
  is tonal enough that the recognizer hears vowels: it started turns and hushed
  the greeting.
- **The capture stream is held until the close finishes.** `playClosing`
  takes the engine and stops it with `keepMicUntil` (`SttStopOptions`):
  listening stops at once, the capture stream is held until the closing sound
  is over (a cut opening, until it has faded). Released at End, the output was
  rebuilt mid-sound. Nothing opens under it either: the setup screen's
  listener waits for the close to be over and takes the mic over from there
  (`waitForClose`; on Android one opened under the close dropped its level,
  [audio-output.md](audio-output.md#the-mic-around-a-sessions-sounds)).

Begin opens no probe stream once a mic has opened on the page (`micForBegin`
in `mic-check.ts`, see [voice-commands.md](voice-commands.md#mic-pre-flight)),
and a listening setup screen's capture is held until the session's own hears
(`holdCaptureForSession`), so the mic neither closes nor reopens around the
opening.

Until `ensureCaptureGraph` became single-flight (2026-10-12) every session
start leaked a capture stream, which kept voice processing running between
sessions and hid all three. If session-start echo (meditation-pal-8h1x) looks
worse than it used to, that is a place to look: the canceller now starts cold
every session, except one begun from a listening setup screen, whose capture is
still open as the session's opens.

## Mute and the voice picker

The same release rule holds mid-session. Muting, or opening the voice picker,
stops listening at once but keeps the capture stream while a line plays or a
reply is under way (`facilitatorQuiet` in `session.ts`, passed as
`keepMicUntil`). A reply's sentences are separate `speak()` calls (one or
two, for a whole-reply voice), and only `busy` spans the gaps between them. Let go mid-sentence, the line skipped
about 3s later (desktop app, 2026-11-18). With nothing playing, the mute lets
go at once and the OS mic indicator goes off. An unmute while the stream is
kept takes it back (`micKept` in `whisper-pcm-stt.ts`). The voice picker keeps
it for as long as it is open, so a preview has no hole in it, and hands it
back to the listen loop on closing (`MODAL_MIC_HANDBACK_MS`).

A capture opened afresh on macOS sends digital silence for over a second while
voice processing sets up, and a word said then is lost ("Actually, can you"
came back "She, can you"). So an unmute that opens the mic on a Whisper engine
shows `Opening the mic…` until the first frame with sound in it
(`whenHearing`, `SILENT_FRAME_RMS`), for at most `MIC_OPENING_STATUS_MAX_MS`.
`whenLive` settles earlier, on the first of those silent frames. The mic button
is grey and unslashed, with rings drawn inward, for exactly as long as that line
stands (`setStatus`'s `micOpening`, `.btn-voice.opening`), the same look the
setup screen's mic has while it can't hear (`voice-commands.md`).

## Detection

A frame counts as a barge-in attempt when its **mic RMS energy exceeds the
barge-in threshold**, and a trigger fires only when that holds for
`BARGE_IN_REQUIRED_CHUNKS` (3) **consecutive** frames (~280ms); a single
below-threshold frame resets the counter. The threshold is intentionally higher
than normal speech detection (~0.015) so the facilitator's own TTS, bleeding
into the mic, doesn't trip a false barge-in.

On the engine-driven path two things sit on top of that energy test
(`whisper-pcm-stt.ts`, `isSpeechLike`):

- **Silero's verdict.** The frame must also fall while `silero.speaking` - a
  cough, a thump, or a knocked mic is loud without being speech, and shouldn't
  hush the facilitator. Energy alone is the **degraded fallback**: if the model
  fails to load, `isSpeechLike` is `true` by definition and detection is exactly
  the pre-Silero behavior. Note this never weakens *echo* rejection, because
  echo is speech to Silero - echo stays the energy gate's job.
- **A dynamic echo gate.** While TTS is audible the effective threshold rises to
  `max(BARGE_IN_THRESHOLD, min(echoFloor × ECHO_GATE_MARGIN, ECHO_GATE_MAX))`,
  where `echoFloor` is an EMA of this device's measured echo level. Between
  turns the gate is 0, so a silent gap keeps the sensitive thresholds.
- **A warm-up gate on the first voice.** The canceller meets the facilitator's
  voice cold: over the first words a new capture stream plays under (the
  greeting's; the opening sound doesn't train it), bursts leaked at 0.07-0.08
  RMS on MacBook speakers and landed as garbled turns (meditation-pal-7ah4).
  So for the first `ECHO_WARMUP_MS` (3s) of audible voice the gate is at
  least `ECHO_WARMUP_GATE` (0.1), armed per stream and opened by
  `noteVoicePlayback()` from `ttsPlaybackStarted`. Only time the voice is
  audible counts: from `noteVoiceAudible()`, which the session's `tts.speak`
  calls from the engine's `onStart` (at `speak()` itself for an engine
  without `TtsEngine.reportsStart`), to `notePlaybackEnded()`. So neither a
  clip's synthesis nor the gaps between sentences spend it, and a short first
  sentence leaves the rest to the next. The end of the playback window
  (`setTtsActive(false)`) also ends it. It is kept short because speech over
  a line measures 0.10-0.17 on desktop: held to the end of the window, it ran
  through a greeting and the next reply on 2026-11-21 and neither was hushed
  (meditation-pal-u21t).
- **A lower bar over the tail of a question.** The session holds the gate up
  for `TTS_ACTIVE_HANGOVER_MS` (1s) past each line, and a turn can only open
  there at the barge-in bar. After a yes/no question the app asked
  (`expectAnswer`, [voice-commands.md](voice-commands.md#the-two-that-need-no-judge))
  that tail's bar is `ANSWER_ECHO_MARGIN` (3) times the loudest the question
  was at the mic, never under `ANSWER_BAR_FLOOR` (0.01) and never over the bar
  it replaces. A sound's tail is no louder than the sound, so nothing over
  that is the question's echo. On an Android phone's speaker the end question
  peaked at 0.0007 at the mic and the soft "yes" after it at 0.033, one frame
  over the 0.03 bar, and no turn opened (Silero's verdict trails the audio by
  a frame or so, so one loud frame rarely carries it; meditation-pal-cs6y).
  The bar holds in full while any line plays
  (`noteVoicePlayback` to `notePlaybackEnded`, from `ttsPlaybackEnded`), and
  barge-in keeps its own.

The generic wrapper (`barge-in.ts`) has neither: it is the plain
energy-over-threshold test described above.

The Silero model (run by `ts/ui/src/adapters/silero-vad.ts`; which export, why,
and how to upgrade it) is documented in
[`ts/ui/src/assets/README.md`](../ts/ui/src/assets/README.md).

### Echo cancellation (first line of defense)

Both detecting pathways open their mic stream with `echoCancellation: true`. Echo
cancellation matters most here: the browser subtracts speaker output from the
mic feed, so the facilitator's own TTS is far less likely to cross the barge-in
threshold. The elevated threshold is the *second* line of defense, for
environments where AEC is imperfect - notably some WebViews and speaker-heavy
setups. If false barge-ins recur, suspect AEC not being honored on that
platform.

### Transcript echo guard (last line of defense)

What the acoustic gates miss still must not take a turn, wake a silence hold, or
answer a hold-confirm question, so `session.ts` funnels every finished utterance
through `looksLikeTtsEcho` (`ts/src/facilitation/echo-guard.ts`) when it finished
during playback or within `ECHO_TEXT_WINDOW_MS` (4s) of it. Two matchers against
the text just spoken: an exact contiguous run of 4+ normalized words, and a
fuzzy pass for 6+ words that recovers 80% of the utterance as an in-order
subsequence of a tight window of the spoken text - recognizers mangle leaked
speaker audio, so exact runs miss most real phone echo
(meditation-pal-oxmt). Short utterances and paraphrases are never dropped:
meditators do legitimately repeat the facilitator back.

The live preview bubble takes less convincing (`previewLooksLikeTtsEcho`): a
partial that is so far only a run of the spoken words is hidden at any length,
since a partial starts at a word or two and would otherwise show the
facilitator's words as the meditator's until the rest arrived. Hiding a
preview costs a real speaker nothing; their turn is still judged strictly.

Otherwise a preview, once up, stays until the turn's own bubble takes its
place or the turn is dropped (no words, the facilitator's echo, the mic muted;
`createTurnPreview` in `turn-preview.ts`). A later pass that comes back
wordless leaves it as it is. It used to come down the moment the final
transcript arrived, but the turn's bubble goes up only once the turn is
dispatched, and a short turn waits on the command judge first
([voice-commands.md](voice-commands.md#how-an-utterance-is-checked)), so the
words left the screen for a moment and came back (hosted Parakeet on Android,
2026-11-19).

## What happens on trigger

1. The detector calls `tts.cancel()`, which stops the underlying playback
   (the shared `<audio>` element for hosted and desktop local voices,
   `speechSynthesis` for browser TTS) and makes the in-flight `speak()`
   promise resolve.
2. The generic listener stops itself (one fire per `speak()`); the engine-driven
   adapter flips its continuous stream from idle to capturing.
3. The listen loop resumes and captures the user's utterance - seeded from the
   onset pre-buffer on the engine-driven path, or from the user's next words on
   the generic path.

The greeting is a turn like any reply (`speakOpener` in `session.ts` takes its
own `turnGen` and AbortControllers): a barge-in hushes the whole greeting, not
one sentence, an utterance supersedes it with no static fallback, and only the
live turn releases `busy`, so the reply that took over still hears barge-ins
(meditation-pal-x060).

The generic wrapper ties the listener's lifecycle to the `speak()` promise
(`try/finally`), so there's no separate "TTS is playing" flag to get stuck on,
and no watchdog/cooldown machinery is needed.

## Thresholds

| Constant | Value | Where | Purpose |
|---|---|---|---|
| `BARGE_IN_THRESHOLD` | 0.04 | `barge-in.ts` | Speech-over-TTS detection (generic wrapper) |
| `BARGE_IN_REQUIRED_CHUNKS` | 3 | `barge-in.ts` | ~280ms sustained required |
| `FRAME_SIZE` | 4096 | `barge-in.ts` | ScriptProcessor analysis frame |
| `BARGE_IN_THRESHOLD` | 0.03 | `whisper-pcm-stt.ts` | Detection floor on the continuous idle stream |
| `ECHO_GATE_MARGIN` | 2.0 | `whisper-pcm-stt.ts` | Multiplier on the measured echo floor while TTS is audible |
| `ECHO_GATE_MAX` | 0.035 | `whisper-pcm-stt.ts` | Cap on that gate, kept below real-speech level |
| `ECHO_WARMUP_GATE` | 0.1 | `whisper-pcm-stt.ts` | Gate floor over the first voice a new capture stream hears |
| `ECHO_WARMUP_MS` | 3000 | `whisper-pcm-stt.ts` | How long that floor lasts, counted while the voice is audible |
| `overLineBar` | 0.02 | `voice-start.ts` `LOBBY_STT` | In place of `BARGE_IN_THRESHOLD` for words said over a setup tour line ([voice-commands.md](voice-commands.md#the-tour-spoken)) |
| `ANSWER_ECHO_MARGIN` | 3 | `whisper-pcm-stt.ts` | Over an asked question's tail, the bar as a multiple of the question's own echo peak |
| `ANSWER_BAR_FLOOR` | 0.01 | `whisper-pcm-stt.ts` | The lowest that bar goes |
| `PRE_BUFFER_MS` | 2000 | `whisper-pcm-stt.ts` | Onset retained so a barge-in's first word survives |
| `LEAD_KEEP_MS` | 500 | `whisper-pcm-stt.ts` | How much of that onset survives the pre-POST quiet trim (`submitPayload`), so the retained ramp isn't billed as room tone. Raise if a first word ever clips |

Detector unit tests: `ts/tests/barge-in.test.ts`.
