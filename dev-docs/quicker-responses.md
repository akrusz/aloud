# Quicker responses

The reply is asked for while the pause that ends a turn is still running, and
spoken when the turn ends. `ui/src/reply-preparer.ts`; wired in
`views/session.ts` (`prepareReply`, `respondTo`).

## How it goes

1. The recognizer gives the words so far with `endsInMs`, how long until the
   turn ends if nothing more is said (`SttEvent`).
2. `ReplyPreparer` asks for the reply `REPLY_LEAD_MS` before that, or at once
   if less is left. An unfinished sentence already gets a longer pause, so it
   is asked about later. A recognizer that hands over words as they come may
   still revise them, so there it waits `UNSETTLED_WAIT_MS` first.
3. Generation and speech synthesis run unheard (`speakGate` in
   `streaming-tts.ts`).
4. At the turn's end the reply is used only if its request (system prompt and
   every message, model, voice, speed) is exactly the one the turn would send.
   Otherwise it is dropped and the turn asks as usual. Nothing of a dropped
   reply reaches the log, the screen or the ear.

New words drop it. A breath that adds no words doesn't, but no audio is made
while it lasts. Nothing is prepared for a mute or end command, in a silence, at
a question of the app's own, or while a reply is still on its way. Any other
spoken command ("set a timer for ten minutes") is the judge's to spot, and no
reply is prepared if it already has. That is the usual case with a word-by-word
recognizer, where the judge is asked over a second before the reply. Where both
are asked at once (Whisper and aloud cloud's, less than `REPLY_LEAD_MS` from the
turn's end) the reply is prepared and dropped, about 0.1 ☁ with Opus 5.5.
Holding it for the verdict would put the gate's 150 ms or so on every short turn.

aloud cloud reads a model to its end and bills it whether or not the app is
still listening, so a dropped reply there is left to finish and counted in the
session's usage. Everywhere else it is cut off.

## Who has it

Everyone but in noting, with no setting of its own (`quickRepliesOn` in
`adapters/stt-picker.ts`). It needs the passes made during a pause, so
"Transcribe during speech pauses" turned off turns it off too, on the
recognizers that have them (Whisper and aloud cloud's).

The setup screen's ☁/hr includes it (`DROPPED_REPLIES` in `credit-rate.ts`).

Skipping it at long pauses would save next to nothing: at Spacious the reply is
asked for 2.5 s into the pause, when most who would go on have (1 dropped for
every 30 used, 0.14 ☁/hr with Opus), and the wait after the pause would go back
from 0.9 s to 2.7 s. That count leaves out pauses over 3 s, which the recorded
turns can't show.

## Speed against cost

The knob is `QUICK_PASS_LEAD_MS`, 0 as shipped: how much sooner a long turn's
last transcription goes out. The reply can't be asked for before its words are
back, so this decides how early it is.

Measured 2027-01-01 by running the real engine and `ReplyPreparer` on a fake
clock through the pauses of 275 of the dev's own turns. Model, voice and
transcription times are drawn from measured ones (Opus 5.5 2.0 s, Haiku 5.5
1.0 s, Harper 0.55 s to first audio), 40 turns an hour, Hybrid recognition.
Wait is from the end of the pause to the first word.

| `QUICK_PASS_LEAD_MS` | Opus 5.5 + Harper: wait, median / p90 | added ☁/hr | Haiku 5.5 + Harper: wait | added ☁/hr |
|---|---|---|---|---|
| no early reply | 2.7 / 3.7 s | 0 | 1.6 / 2.2 s | 0 |
| **0** | 1.2 / 2.4 s | 0.4 | 0.1 / 1.1 s | under 0.1 |
| 500 | 0.8 / 2.0 s | 0.7 | 0 / 0.8 s | 0.3 |
| 1000 | 0.5 / 2.0 s | 1.1 | 0 / 0.5 s | 0.5 |
| 1500 | 0.5 / 2.1 s | 1.3 | 0 / 0.7 s | 0.6 |

- At 0 the transcription is the same as without early replies; all of the cost
  is replies dropped, 1 for every 11 used.
- Above 0 there is a second cost, since a model whose passes send the whole turn
  (Parakeet, so Hybrid) bills for the sooner ones: 0.4 of the 1.1 ☁ at 1000.
  `credit-rate.ts` would need that leg and a larger `DROPPED_REPLIES` (0.17 at
  1000).
- Past 1000 it gets dearer and no faster: sooner passes meet more mid-turn
  pauses, and one is sometimes still out when the real ending comes.
- `REPLY_LEAD_MS` (2500): with the knob at 1000, 1500 waits 1.1 s for 0.7 ☁, no
  better than the knob at 0; 3500 is the same as 2500.
- These are one person's pauses. Someone who pauses more mid-thought pays for
  more dropped replies.

Each saved session keeps what really happened (`SessionState.replyTiming`);
`scripts/evals/compare-stt-latency.sh` ends with it, on against off.

## Checks

`tests/reply-preparer.test.ts`, `tests/whisper-pcm-quick.test.ts`, and the
"quicker:" lines of `scripts/test/check-voice-loop.sh` in the real UI.
