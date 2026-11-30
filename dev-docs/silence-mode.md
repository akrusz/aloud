# Silence mode (`[HOLD]`) and the utterance judge

How the facilitator goes quiet on request and how the app decides when it comes
back. The spoken commands use the same judge: [voice-commands.md](voice-commands.md).

## The signal

The LLM prefixes `[HOLD]` to a reply to ask for silence mode. It is parsed with
the other turn signals (`parseTurnSignals`, `modes.ts`) and stripped, after
`parseTurnSignals` truncates role leaks (`findRoleLeak` / `stripRoleLeak`). This
path feeds history, so a model that starts writing the meditator's turn never
reaches the transcript.

The log keeps the reply without its tokens, so the model never re-reads them;
which ones it carried go beside it on the exchange as `signals` (`['HOLD']`,
`turnSignalNames` in `modes.ts`), saved with the session and never sent to a
model. They are what the reply carried, whether or not the app acted on it.

With silence mode off in settings, `HOLD_SIGNAL_FRAGMENT` leaves the system
prompt, so the facilitator can't promise a silence the app won't deliver.

## The token is a bid

Small models emit `[HOLD]` far too eagerly, so the token only makes the
facilitator ask "shall I be quiet?", and the app judges the reply. Three
one-utterance, no-history classifiers in `resume-intent.ts` gate the silence:

| Classifier | Runs on | Notes |
|---|---|---|
| `classifyHoldConfirm` | the reply to "shall I be quiet?" | the way in |
| `classifyResumeIntent` | each buffered utterance while held | biased hard toward staying: thinking out loud is not a call back |
| `classifyHoldRequest` | utterances in the minute after a hold ends | takes "no, stay quiet" back under with a canned line (`HOLD_REENTRY_LINES`) instead of a facilitation turn |

`routeUtterance` (`silence-dispatch.ts`) owns the precedence between them.

An utterance in a hold that opens with "I'm back" (or 我回来了), after at most
a filler or a hesitation ("okay, I'm back", "um, I'm back"), and then ends or
goes straight on to a new thought resumes with no classifier
(`opensWithReturn`, `return-command.ts`). An unpunctuated recognizer runs the return and the report
together, "I'm back the warmth settled", and both classifiers can read that
as describing and stay. "Back" about a place or a wander ("I'm back in my
body", "back to the breath", "I'm back there", "I'm back again") still goes to
them, and the trouble check runs beside it either way.

The reply to the bid is listened to as the answer to a question, as the end
question's is: a plain yes or no ends the turn without the rest of the
pause, and a soft word right after the question is heard
([voice-commands.md](voice-commands.md#the-two-that-need-no-judge), Hearing
the answer).

The session timer's notices speak inside a hold, the approach one only if the
model does not `[PASS]`, and so does a spoken command's acknowledgment; each
puts the hold back afterwards (`restoreHoldAfterNotice`):
[pacing.md](pacing.md#session-timer).

## The judge (Jev)

Judge sessions put TypeSafe's Jev in front of the three classifiers (and the
trouble check that runs beside `resume` in a hold, [stepping-out.md](stepping-out.md)), via
`/cloud/v1/judge` (`utterance-judge.ts`; the route is in
[ts-server.md](ts-server.md#routes)).

- **Where it runs.** Always on aloud cloud (dev override
  `getJevClassifierMode`, `dev-mode.ts`: `on` / `shadow` / `off`, see the
  cheatsheet's Developer mode). On BYOK/local it sits only behind the
  `voiceCommandsViaCloud` opt-in plus a signed-in account, since those sessions
  otherwise never touch our server (`ui/src/voice-commands.ts`,
  `voiceCommandsAccess`). The call is free, so no balance is involved.
- **Own key (desktop).** A BYOK/local sit on the desktop app can bring its own
  TypeSafe key instead (Settings → Advanced, `ownJudgeKey` in `api-keys.ts`):
  `OwnKeyJudge` builds the same request (`jevRequest`) and sends it through the
  shell's fixed relay, `/app/v1/judge` (`src-tauri/src/server.rs`), with no
  account and nothing through our server. It wins over the opt-in. Desktop
  only: TypeSafe answers no browser origin (CORS), so the web app cannot call
  it directly.
- **Shape.** Each classifier is one or more atomic yes/no asks answered as
  probabilities in a single request. A yes on any ask, each against its own
  measured threshold (`judgeVerdict`), is a yes. `resume` asks "addressed to
  the facilitator?" and "done with the silence?" separately, and alone gets the
  hold's earlier utterances as context (`JudgeContext.earlier`), so "I guess
  I'm ready" can mean the session or the thing they were just talking about.
  The LLM classifiers stay history-free. The command check has its own kind
  of context, on its second look only: see
  [voice-commands.md](voice-commands.md#how-an-utterance-is-checked).
- **Failure.** Any judge failure falls through to the LLM classifiers.
  `RemoteJudge` (`ui/src/adapters/cloud-judge.ts`, the base of `CloudJudge`
  and `OwnKeyJudge`) backs off (30s doubling to 5m) after two failures in a
  row, so an outage is not one wasted round trip per utterance.
- **Scoring.** `scripts/evals/score-silence-judge.sh` scores Jev against the LLM
  classifiers on a labelled corpus (real TypeSafe calls, a few cents). Rerun it
  after touching a question or threshold.
