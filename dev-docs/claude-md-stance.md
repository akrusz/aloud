# A "what aloud is for" section for CLAUDE.md (to work through with Alex)

A working note from a cloud session on 2026-12-01. Half an hour with Alex
answering, in any session.

**How.** Ask him about the candidates below one at a time (keep, drop, or
matters less, and his own words for any he keeps), then ask what is missing.
Write the section from his answers, in his wording, and keep it short: every
session reads `CLAUDE.md`. A candidate he did not confirm stays out. Then he
reads the section once more, and this file and its row in `README.md` go. His
morning brief (`~/Projects/today/notes.md`) reminds him daily until this file
is gone.

Alex wants CLAUDE.md to carry the philosophy and core ideas of aloud, so a
Claude making a design decision on his behalf understands the goal. Today it is
a map plus rules; the stance is written for the facilitator
(`BASE_SYSTEM_PROMPT` in `ts/src/facilitation/prompts.ts`), for the judge
(`ts/evals/rubric.md`) and for people (the top of `README.md`), and nowhere for
the Claude that builds the app. The rules that cannot be derived from a goal
(the append-only log, `t()` keyed on English, commit-don't-push) stay.

**Not decided.** The list below is Claude's reading of the docs. Alex's verdict
on it (2026-12-01): some are right, some are not, some matter less. He has not
said which; ask him, one at a time, and the section is his wording.

1. Speaking experience aloud is the practice; the app exists to make that
   possible with eyes closed. (`README.md`; the top of `voice-commands.md`)
2. Follow the meditator and reduce effort; the app, like the facilitator, does
   less as a session deepens. (`BASE_SYSTEM_PROMPT`)
3. Plain over soft. A guess that this covers the app's own copy as well as the
   facilitator's voice. (`VOICE_STYLE_FRAGMENT`)
4. The session is never slowed or interrupted for the app's sake.
   (`stepping-out.md`, "Latency"; `pacing.md`, notices wait for a turn boundary)
5. What a meditator says is theirs: sessions on the client, content never
   logged, the local path first-class. (`ts/server/README.md`)
6. Honest about cost and limits without metering the meditation.
   (`design-push.md`, idea 4; `appControlsFragment`)
7. Built, seen by Alex, and heard on a device are three different states; his
   ear is the ground truth. (`prompt-writing.md`, "Whose words"; `rubric.md`)
8. Loud at the edges, quiet in the middle. (`design-push.md`, "Keep: the hot
   pink")

Several of the sources read as earlier Claudes summarizing Alex, so a line
being in a doc is not evidence that he holds it.
