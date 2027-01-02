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
while it lasts. Nothing is prepared for a command, in a silence, at a
question of the app's own, or while a reply is still on its way.

aloud cloud reads a model to its end and bills it whether or not the app is
still listening, so a dropped reply there is left to finish and counted in the
session's usage. Everywhere else it is cut off.

## Who has it

`ui/src/quick-replies.ts`. On wherever nothing is paid for by use (Ollama or
the Claude subscription, with a device voice and device speech recognition).
Anywhere else it is the "Quicker responses" switch in Settings, off by default.
The ☁/hr beside the switch, and its part of the setup screen's estimate, is
`quickRepliesCreditsPerHour` (`credit-rate.ts`).

It needs the passes made during a pause, so turning off "Transcribe during
speech pauses" turns it off too on the recognizers that have them.

## Speed against cost

The knob is `QUICK_PASS_LEAD_MS`: how much sooner a long turn's last
transcription goes out. The reply can't be asked for before its words are back,
so this decides how early it is.

Measured 2027-01-01 by running the real engine and `ReplyPreparer` on a fake
clock through the pauses of 275 of the dev's own turns. Model, voice and
transcription times are drawn from measured ones (Opus 5.5 2.0 s, Haiku 5.5
1.0 s, Harper 0.55 s to first audio), 40 turns an hour, Hybrid recognition.
Wait is from the end of the pause to the first word.

| `QUICK_PASS_LEAD_MS` | Opus 5.5 + Harper: wait, median / p90 | added ☁/hr | Haiku 5.5 + Harper: wait | added ☁/hr |
|---|---|---|---|---|
| off | 2.7 / 3.7 s | 0 | 1.6 / 2.2 s | 0 |
| 0 | 1.2 / 2.4 s | 0.4 | 0.1 / 1.1 s | under 0.1 |
| 500 | 0.8 / 2.0 s | 0.7 | 0 / 0.8 s | 0.3 |
| **1000** | 0.5 / 2.0 s | 1.1 | 0 / 0.5 s | 0.5 |
| 1500 | 0.5 / 2.1 s | 1.3 | 0 / 0.7 s | 0.6 |

- Past 1000 it gets dearer and no faster: sooner passes meet more mid-turn
  pauses, and one is sometimes still out when the real ending comes.
- `REPLY_LEAD_MS` (2500): at 1500 the wait is 1.1 s for 0.7 ☁, no better than a
  pass lead of 0 gives for 0.4; 3500 is the same as 2500.
- Of the 1.1 ☁, 0.7 is replies dropped (1 for every 6 used) and 0.4 is
  transcription. Dropped audio is next to nothing: the reply is rarely voiced
  before the meditator goes on.
- GPT recognition sends only new audio each pass, so its transcription adds
  nothing (`wholePassCreditsPerHour`).
- These are one person's pauses. Someone who pauses more mid-thought pays for
  more dropped replies.

Each saved session keeps what really happened (`SessionState.replyTiming`);
`scripts/evals/compare-stt-latency.sh` ends with it, switched on against off.

## Checks

`tests/reply-preparer.test.ts`, `tests/whisper-pcm-quick.test.ts`, and the
"quicker:" lines of `scripts/test/check-voice-loop.sh` in the real UI.
