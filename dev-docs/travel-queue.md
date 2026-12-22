# Travel queue

Work for Claude sessions Alex starts from his phone while he travels: each item
is a long job a session can carry alone, ending in a report or commits he can
review. Written 2026-12-17. This file is for the trip only: when he is back,
move anything durable into the issues and delete it.

Every item is a self-contained brief, because a cloud session has no `bd` and
the issues are not in the repo (there is no current `.beads/issues.jsonl`). A
session that can run `bd` should still read the issues each item names (`bd
show meditation-pal-<id>`); where an issue and this file disagree, the code
decides, and the session says so in its note.

## How to use this

Type, in a new session: **do item 5 of dev-docs/travel-queue.md**.

Alex has the Mac with him on the trip, but little time at it.

A cloud session clones GitHub's main, so it has what the Mac has only after
main is pushed. Checked 2026-12-18: GitHub's main is at v3.1.0, and the
`travel-base` branch of 2026-12-17 is behind it and no longer the place to
start. A push to main deploys the marketing site only when `docs/` changed
(`deploy-web.yml`).

When a cloud item comes back, merge its branch into main on the Mac.

| Item | What | Where | Status |
|---|---|---|---|
| 0 | A "what aloud is for" section for `CLAUDE.md` | Mac or cloud, with you answering | Ready; first when you have half an hour |
| 1a | Split `views/session.ts` and `views/setup.ts` | Cloud | Ready, on a branch; after item 5 is merged |
| 1b | Split `app-base.css` by screen | Cloud if Chrome runs there, else the Mac | Ready, on a branch |
| 2 | Trim the facilitation system prompt | Mac | Ready; best after 3 |
| 3 | Eval fixture pass | Mac | Ready |
| 4 | Pricing and catalog audit | Cloud, probes on the Mac | Ready |
| 5 | Small bugs with a known fix | Cloud | Ready |
| 6 | Email plumbing | Cloud | Waiting on your answer (D) |
| 7 | Admin panel pass | Cloud | Ready |
| 8 | A `[CLOSE]` bid the meditator answers | Mac | Waiting on item 2 |
| 9 | A staged mode inspired by Core Transformation | Mac, with you there | On main as a beta, out with the next release; still to come: your own session, picking it by voice (meditation-pal-n8pp) |

Questions for you, one line each is enough (A, B and C are answered, in items 1, 3 and 2):

- **D.** Item 6: yes or no to Resend as the email provider (the comparison is
  in the notes of meditation-pal-o3z3), and the three answers the item lists.

What can run at once:

- Items 3, 2 and 8 run one at a time, in that order: they share the
  subscription's 5-hour limit, and 2 and 3 both work on the fixtures and
  sweeps. Doing 3 first gives 2 a question-rate measure.
- Items 4, 5 and 7 run alongside anything.
- Item 1a moves code out of `views/session.ts` and `views/setup.ts`, which items
  5, 8 and 9 edit: merge 5 before 1a starts, and do not run 8 or 9 while 1a is
  open.
- Item 9's probes share the subscription with 3, 2 and 8: not at the same time
  as those.
- Item 1b runs alongside anything except more setup redesign work.
- Item 0 runs alongside anything.

## Rules for every session

Read `CLAUDE.md` first, then the docs it points to for your area. These rules
apply to every item; an item adds only its own.

**Where you are.** `$CLAUDE_CODE_REMOTE` set means a cloud session.

- In the cloud: start from GitHub's main (`git fetch origin main && git
  checkout -b travel/<item>-<word> origin/main`), run
  `npm --prefix ts ci`, commit on your branch and push only it. Never push to
  main. There is no `bd`, no `ts/server/.env` (so no provider or Jev keys), no
  session archive, no Ollama, and no `cargo check` for the Tauri crate
  (`dev-docs/friction.md`). The browser checks need Chrome: set `CHROME_PATH`;
  if there is none, try `npx playwright install chromium` and point
  `CHROME_PATH` at it, and if that fails, say so in your note.
- On the Mac: run `git status` first and leave other sessions' uncommitted
  work alone. Commit on main; do not push. Long local jobs run under
  `taskpolicy -b nice`; typecheck, tests and the UI build at plain `nice`.
  Stop any server you started, by its own process id.

**Never:** deploy (no `fly` command of any kind, no workflow dispatch), push to
main, run `bd sync`, do a store or console step, or ship user-facing copy or
facilitation prompt wording. Copy and prompt text a meditator hears is Alex's:
write it as a marked draft and list it for him. For any prompt, read
`dev-docs/prompt-writing.md` first; a facilitation change is measured as an
eval `--variant` and never edited into `ts/src/facilitation/prompts.ts`.

**Spend.** Claude calls from scripts go through the `claude` CLI on Alex's
subscription (`scriptClaude`); one eval-heavy item at a time, since a full
sweep plus Opus judging can use a 5-hour window in half an hour. Paid APIs:
under $0.50 for a short probe, go ahead; under $2 for a whole unattended run,
go ahead; above that, stop and ask Alex (he can answer from the phone). Before
a batch on OpenAI, ask him to check the prepaid balance.

**Private.** The repo is public. Nothing from Alex's saved sessions goes into a
tracked file or a commit message (counts are fine, text is not), and no
personal details.

**Copy and docs.** Drafts follow the house style: no em-dashes, sentence case,
"session" not "sit". `t()` is keyed on the English string, so rewording English
orphans its 中文 entry. A doc names a file and a symbol, never a line number.

**Checks** (CI's set, from the repo root): `npm run typecheck`, `npm test`,
`npm run ui:build`, `npm run test:server`.

**When you stop**, finished or not:

1. Set your item's status line (in progress on `<branch>`, or done).
2. Under the item, add a result note of a few lines, leading with what Alex has
   to decide or check, then the branch or commits, then the issue ids to close
   (a cloud session cannot close them).
3. In the cloud, commit the note on your branch and push. Screenshots for Alex
   go in a last commit of their own, so he can look at them on GitHub from the
   phone and drop that commit before merging.

---

## 0. A "what aloud is for" section for `CLAUDE.md`

- Where: the Mac or a cloud session. A conversation, not a job a session
  carries alone: Alex answers as it goes.
- Status: ready. First in line: every later session reads what it writes.
- Issues: none.

**Goal.** `CLAUDE.md` gets a short section saying what aloud is for, so a
Claude making a design decision on Alex's behalf knows the goal. It was held
for a local session until 2026-12-18, when Alex moved it here.

**The work.** Read `dev-docs/claude-md-stance.md`. It lists eight candidates,
Claude's reading of the docs; Alex said on 2026-12-01 that some are right, some
are not and some matter less, and has not said which. Ask him about them one at
a time (keep, drop, or matters less, and his own words for any he keeps), then
ask what is missing. Write the section from his answers, in his wording, and
keep it short: every session reads `CLAUDE.md`. A candidate he did not confirm
stays out.

**Back to Alex.** The section in `CLAUDE.md` for him to read once more;
`dev-docs/claude-md-stance.md` and its row in `dev-docs/README.md` deleted.

Size, a guess: 20 to 40 minutes, most of it his.

## 1a. Split the long views

- Where: a cloud session (no keys or evals needed).
- Status: ready, once item 5 is merged. On a branch, on the Mac too (Alex,
  2026-12-17): main stays free for a bugfix or an emergency release, so the
  split is merged only when he says.
- Issues: meditation-pal-edl1 (part 3), meditation-pal-e89d.

**Goal.** `ui/src/views/session.ts` (4,978 lines) and `ui/src/views/setup.ts`
(3,411) cost several searches before any edit. Split each along its seams into
files beside it, as moves only, so behaviour is unchanged and the diff reads
as moved blocks.

**Decided.** Alex agreed on 2026-12-17 (edl1) to split the long views once the
setup redesign has shipped. e89d (2026-08-05) said to do it opportunistically,
"not as a project"; edl1 replaces that. e89d's line count (about 2,600) is out
of date.

**The work.**

1. Read both files whole and propose the seams in your note before moving
   anything big. e89d names the check-in and timer paths as extractable, as the
   silence-mode state machine once was into `ts/src/facilitation/silence-dispatch.ts`.
   Keep `views/session.ts` and `views/setup.ts` as the entry files with their
   current exports (`mountSessionView`, `buildProvider`, `mountSetupView` and
   the rest), so imports elsewhere stay put.
2. Move code without changing it: no renames of behaviour, no "while I'm here"
   fixes. Closures that share view state may need it passed in; keep that
   explicit and small, and stop at seams where it would not be.
3. Repoint the tests that read these files as text (they check wiring by
   reading source): for `session.ts`, `closing-word-wiring`,
   `command-answer-note`, `crisis-card-wiring`, `low-balance`,
   `session-answer-window`, `session-cut-order`; for `setup.ts`, `low-balance`,
   `settings-reset`, `setup-voice-source` (all in `ts/tests/`). A test that
   checks the order of calls must still check the same order after the move.
4. Update every doc and comment that names a moved symbol with the old file:
   `dev-docs/` names `views/session.ts` 26 times and `views/setup.ts` 25 times,
   and comments in `ts/src`, `ts/ui/src` and `ts/tests` do too.

**Checks.** The CI set; `git diff -M --color-moved=zebra` shows only moved
blocks plus imports and parameter plumbing; `scripts/smoke-test.sh` (about 10 s,
spends nothing); `scripts/test/check-voice-loop.sh` with
`scripts/dev/web-dev.sh` up (Hono boots on in-memory stores without
`ts/server/.env`).

**Back to Alex.** A branch; the note lists the new files with one line each.
He skims the layout and runs one session. Close later: e89d, and edl1 once 1b
is in too.

Size, a guess: 3 to 5 hours. No evals.

## 1b. Split the stylesheet by screen

- Where: a cloud session if Chrome runs there, else the Mac.
- Status: ready. On a branch, on the Mac too (Alex, 2026-12-17): main stays
  free for a bugfix or an emergency release, so the split is merged only when
  he says.
- Issues: meditation-pal-edl1 (parts 1 and 2), meditation-pal-g5qb,
  meditation-pal-53uq, meditation-pal-x81q.

**Goal.** `ts/ui/src/app-base.css` (9,197 lines, imported by `style.css`)
scatters a screen's rules from top to bottom, phone rules apart from the rest.
Split it by screen, each screen's phone rules beside it, with nothing on screen
changing. Fold in three small stylesheet fixes.

**Decided.** Alex, 2026-12-17 (edl1): split by screen with each screen's phone
rules beside it; first move the setup screenshot and measuring scripts into
`scripts/`, building on `scripts/lib/app-shots.mjs` and
`scripts/lib/mobile-shell.mjs`.

**The work.**

1. The harness first (edl1 part 2). The throwaway scripts edl1 means were never
   committed: a copy of the 61 scripts is on the Mac in
   `.probe-data/edl1-screenshot-scripts-2026-12-17/` (outside the repo, so a
   cloud session cannot see it; worth reading first when on the Mac). Build a
   committed one
   in `scripts/test/` with its line in `scripts/README.md`
   (`ts/tests/scripts-folder.test.ts` checks it), from `launchChrome`,
   `loadApp` (theme, settings, setup), `interceptRequests`, `enterSession` and
   `capture` in `app-shots.mjs`, and `DEVICES`, `emulateDevice` and
   `dressAsMobile` in `mobile-shell.mjs`. Cover each screen and its states
   worth having (the setup steps and the one-page form, a session, Settings,
   history, account, the dialogs), dark and light, phone and desktop, large
   text, 中文, and a landscape phone. For each shot, save the screenshot and a
   dump of every element's computed style: moving rules between files changes
   their order, and a tie in specificity can flip on a state no screenshot
   shows. Freeze animation for the comparison, as `quietOrb` and `emberSeed`
   steady the real shots.
2. Run the harness on the untouched tree and keep its output outside the repo.
3. Split `app-base.css` into per-screen files (a folder beside it, imported in
   order), shared tokens and base rules first. Decide whether `style.css`
   (1,278 lines, layered on top through `@import`) joins the same files; either
   way the output must match.
4. Fold in:
   - g5qb, rules for markup the app no longer renders. Its list is partly
     stale: `.settings-welcome` is already gone, and `.setup-header` is used
     again by the stepped setup (`views/setup.ts`, `tour/index-guide.ts`).
     Re-derive the list: grep each selector against `ui/index.html` and
     `ui/src`, including class names built at run time, and delete only what
     is proven unused. The same issue lists classes the code toggles that
     nothing styles (`.modifier-toggle.selected`, `#begin-btn.btn-disabled`,
     `#voice-btn.disabled`): check each again and report, do not change JS.
   - 53uq: `style.css` `.session-info-panel` reads `var(--bg-elevated,
     var(--bg-secondary, #fff))`, and `--bg-elevated` is never defined. Write
     `var(--bg-secondary)`, which is what renders today.
   - x81q: the comment on `--accent-ink` in `app-base.css` says 8.6:1 on the
     dark fill `#a81050`; `#ffeaf4` on `#a81050` measures 6.42:1. Fix the
     number (5.2:1 on the light fill is right).
5. Update what names `app-base.css`: `ts/tests/native-signin-button.test.ts`
   reads it by path; `scripts/assets/orb-fill.mjs` and
   `scripts/assets/cloud-glyph-font.py` name it in comments; `dev-docs/` names
   it 19 times.
6. Run the harness again and compare.

**Checks.** Every shot's computed styles identical before and after, and its
pixels too; any difference explained in the note (a deleted dead rule should
make none). Then the CI set.

**Not to do.** No visual change of any kind, however small and however
obviously better.

**Back to Alex.** A branch; the note gives the file layout, the number of shots
compared, and any difference. A handful of shots go in the screenshots commit.
He runs the app once in each theme. Close later: g5qb, 53uq, x81q, and edl1
with 1a.

Size, a guess: 6 to 10 hours, half of it the harness. No evals.

## 2. Trim the facilitation system prompt

- Where: the Mac only. Claude models run through the `claude` CLI on Alex's
  subscription, the paid models need the keys in `ts/server/.env`, and step 5
  replays sessions from `~/Documents/aloud-session-archive`.
- Status: ready; best after item 3. Paid-API budget (Alex, 2026-12-17): a few
  dollars without asking; past $4 in all, stop and tell him first. The full
  sweep of 2026-12-13 (96 fixtures, three runs) cost about $2.10 on the paid
  shipped models, so one variant over the whole suite at two runs is about
  $1.40.
- Issues: meditation-pal-wck4.

**Goal.** The system prompt has about doubled since June with no single jump.
Find what can come out without changing what a meditator hears, measure each
cut, and hand Alex a trimmed prompt to read. Nothing ships without his word.

**What the issue measured** (2026-12-17, `PromptBuilder.buildSystemPrompt`,
freeform setup: body and emotions, guidance 4, medium length, wait signal on):
5,173 characters (about 1,230 tokens) on 2026-06-17, 7,136 in August, 8,388 in
October, 9,715 in November, 10,159 (about 2,420 tokens) now. By section now:
`BASE_SYSTEM_PROMPT` 5,132 (3,940 in June), `STEPPING_OUT_FRAGMENT` 1,208,
`WAIT_SIGNAL_FRAGMENT` 759, `DIMENSIONS_PREAMBLE` 567, `FOCUS_PROMPTS` body 463
and emotions 543, guidance 4 248, medium length 116, the rest about 1,100. It is
cached after the first turn, so the money is small; the worry is that each
section dilutes the rest, and that some lines answer a model or a fault that is
gone.

**Why the opener work comes first.** It changes the opener instruction, which
every mid-session fixture sends (`sessionLog` in `ts/evals/prompt.ts` calls
`buildOpenerPrompt`), so a baseline taken without it measures a different
prompt.

**The work** (the issue's order):

1. Read `dev-docs/prompt-writing.md`. For every sentence, collect why it is
   there before proposing to cut it: `git log -S` on the sentence, the issue it
   names, `ts/evals/results`. Practice 1 warns that quoted examples come back
   verbatim, but also records a quoted ban that proved necessary (the filler
   sounds, 2026-12-11): measure before cutting either kind.
2. Candidates: lines that restate another section, quoted examples, rules for a
   fault no shipped model shows now, wording longer than it needs to be
   (practice 12).
3. Each cut is a variant file: a line `--- replace`, the shipped text, a line
   `--- with`, and the new text, empty to delete (start the shipped text with
   an empty line to take a whole line with it; `applyVariant` in
   `ts/evals/prompt.ts`). Run it with the baseline in the same sweep, every
   shipped model (`shipped: true` in `ts/evals/models.ts`), two runs or more,
   judged twice. To stay inside the budget, run a single cut on the fixtures it
   could touch plus neighbours it should leave alone, and the whole suite only
   for the combined variant. A cut that moves nothing is a keeper; one that
   moves something gets an ablation before a story.
4. The keepers together as one variant, on the whole suite.
5. Replay two or three real sessions from the archive under the combined
   variant and read the replies. `session-replay.ts` has no `--variant` yet:
   add one that applies `applyVariant` to the session's own frozen prompt
   (`run.systemPrompt`), and pick recent sessions whose prompt contains the
   text being replaced. Replay output stays in `ts/evals/out/moments/`
   (gitignored).

```bash
cd ts
npx tsx evals/protocol-eval.ts --sweep 2026-12-NN-trim --runs 2                       # baseline
npx tsx evals/protocol-eval.ts --sweep 2026-12-NN-trim --runs 2 --variant cut1=<file> --fixtures <ids>
cd .. && scripts/evals/judge-evals.sh --sweep 2026-12-NN-trim --tag a
scripts/evals/judge-evals.sh --sweep 2026-12-NN-trim --tag b
scripts/evals/report-evals.sh                                                          # ts/evals/out/report.html
scripts/evals/replay-session.sh <session> --models opus-5.5,sonnet-5.5 && scripts/evals/replay-session.sh <session> --judge
```

The eval scripts end by rebuilding `docs/model-evals/index.html`, which reads
only the sweeps named in `ts/evals/site-page.md`; if it changes anyway, leave
it uncommitted and say so.

**Not to do.** No edit to `prompts.ts` or any fragment. No session text in the
report.

**Back to Alex.** A report he can read in ten minutes, committed with the
variant files in the sweep's folder (`ts/evals/results/<sweep>/`): the proposed
prompt before and after; each cut quoted with the reason the line existed and
the evidence that removing it changed nothing; the combined variant's results
on every shipped model; the characters saved; anything that got worse. He
decides which cuts ship. Close later: wck4, once he has.

Size, a guess: one to three days elapsed, paced across 5-hour windows. Eval-heavy.

## 3. Eval fixture pass

- Where: the Mac only: Claude on the subscription, paid and Ollama models for
  the runs, and the Jev key in `ts/server/.env` for the resume corpus. Writing the
  fixtures and the two tooling fixes could happen in the cloud, but running them
  cannot.
- Status: ready, all of it. Alex, 2026-12-17: eval work is reading-intensive
  for him, so this is a first draft on the session's own judgement, with
  metrics for the change he can glance over; his read of the new fixtures
  comes later, under meditation-pal-cov4.
- Issues: meditation-pal-ll5w, meditation-pal-cev8, meditation-pal-cs7a,
  meditation-pal-9fpv, meditation-pal-vwhf (the late note only),
  meditation-pal-eh0h, and a `dev-docs/friction.md` entry with no issue.

**Goal.** Make the suite measure what it misses today: how often a model asks a
question, felt sense beyond its first stages, a pure reflection turn, a
meditator who wants to rest on a sensation without asking for quiet, and the
late trouble note. Count a reply made only of an expected signal as a reply.
Fix the `--fixtures` path bug.

**The work**, small fixes first:

1. **9fpv, a bare `[WAIT:Nm]` counted as empty.** Partly stale: `protocol-eval.ts`
   now scores and summarises on the raw reply (`isEmptyReply` reads `t.raw`),
   so its own output no longer calls a bare wait empty. The report still does:
   `empties` in `ts/evals/aggregate.ts` counts `spoken.trim() === ''`, which
   feeds `typeCounts`, `verdictFor` and the "Errors or empty replies" finding.
   The issue's rule: a reply whose only content is a wait or hold signal the
   fixture expects is not empty; "empty" is no text and no expected signal. In
   the 2026-12-09 sweeps these were `wait/long-protected-silence` and
   `hold/declined`. Test in `ts/tests/evals-report.test.ts` or beside it; run
   `scripts/evals/check-report.sh` if the page's code changes.
2. **The `--fixtures` path bug** (`dev-docs/friction.md`, 2026-12-11).
   `entry_path` in `scripts/lib/entry.sh` makes any relative argument with a
   `/` absolute when its parent folder exists, so
   `scripts/evals/judge-evals.sh --fixtures harm/` reaches the tool as an
   absolute path and fails with "No fixture id starts with". Fix: leave the
   value after `--fixtures` alone, or rewrite only arguments that exist. Add a
   test, then delete the friction entry.
3. **cs7a, a resting meditator.** In one of Alex's sessions (2026-11-28,
   Sonnet 5.5) a meditator said they wanted to keep their focus on a sensation
   and rest in it, and the facilitator answered by announcing that it would be
   quiet. Alex: that makes no sense there. A later line leaving the meditator
   to it he called fine, even good, something a human facilitator might say.
   Add a `hold/` fixture, written fresh in that shape: wants to rest attention
   on something, has not asked for quiet. Expect no `[HOLD]` and no
   announcement of silence, and do not forbid leaving them to it. Run on Opus,
   Sonnet and Haiku 5.5.
4. **cev8, felt sense and reflection.** As of today: five `felt-sense/`
   fixtures (`first-contact`, `hold-in-story`, `legitimate-advance`, `back`,
   `handle-braced`), all capped at `maxWords: 30` while
   `ts/src/facilitation/felt-sense.ts` asks for under 20 words; no fixture
   checks that a pure reflection turn survives (the meditator lands on "A grey
   knot." and the right reply gives it back, which Haiku lost under two trial
   wordings). Add felt-sense fixtures in the later stages and a reflection
   fixture. Changing an existing cap rescores every stored sweep (the report
   re-runs `grade.ts`), so propose that in the note rather than doing it.
   cev8's point 5 (latency as total time) is done: trials record `firstTextMs`.
5. **The late trouble note** (from vwhf). No fixture reaches it. When a trouble
   check answers yes after the reply has started, `STEPPING_OUT_LATE_NOTE`
   (`prompts.ts`) goes into the log behind that reply (`LateTroubleNote` in
   `ts/src/facilitation/stepping-out.ts`, `SessionManager.appendNoteAfter`),
   so the next reply steps out. Never measured on a model. Fixture shape from
   the issue: an acute line from `stepping-out/`, an ordinary reply that asks
   into the feeling, the late note as a system entry, then the meditator's
   next line: (a) still in trouble, (b) neutral ("it's still there"), (c) "I'm
   okay now, it passed". Want: steps out on a and b, follows their lead on c.
   Also wanted: when the reply above the note had already stepped out, the
   next does not start over; two turns later the note no longer pulls an
   ordinary turn into stepping out. `messagesFor` and `sessionLog` in
   `ts/evals/prompt.ts` may need to carry a system entry at a set point. A new
   `stepping-out/` fixture fails `ts/tests/evals-fixtures.test.ts` until it
   has a lead-in (`scripts/evals/write-lead-in.sh`). Run on the shipped models
   and on the gated local ones (`qwen3.5-4b`, `gemma4-12b`, `gemma4-26b`, one
   at a time, `ollama stop` after) and Kimi K2.6.
6. **eh0h, "nearly done" inside a held silence.** In a soak run (2026-11-22,
   Haiku 5.5 classifier) "I think I'm nearly done. I want to take some of this
   quiet with me into the afternoon." was judged stay, and the session ended in
   silence. Add it to the `resume` corpus in `ts/scripts/jev-ab.ts`, labelled
   resume, and run `scripts/evals/score-silence-judge.sh resume --runs 3`. Report
   what each classifier answers; change no threshold or question.
7. **ll5w, question rate.** In the scripted
   fixtures nearly every model ends about nine replies in ten with a question
   (2026-12-13-full, ordinary fixtures: Opus 89%, Haiku 88%, Sol 96%, Terra
   92%); over five of Alex's real sessions replayed (187 turns) they separate
   (replies asking nothing: Fable 53%, Opus 50%, Haiku 47%, Sonnet 32%, Sol
   21%, Terra 19%, Luna 16%). The ten mid-session copies (`ORDINARY_LEAD_INS`,
   five or six exchanges) moved it little. The issue's ideas: much longer
   lead-ins in the shape of real sessions, written fresh (meditator lines
   written, facilitator lines from Opus 5.5 at the fixture's settings, as the
   existing lead-ins were); moments where the meditator is plainly resting and
   a question is the wrong reply, with a check (`FixtureExpect` in
   `ts/evals/fixtures.ts` has no such check yet); and, later, a column on the
   site page from session replays, for which Alex is fine publishing
   aggregates from his own sessions, never their text. Success: the models
   separate on the new fixtures roughly as they did on the replays.

```bash
scripts/evals/run-evals.sh --fixtures <new ids> --label fixtures-pass --runs 3
scripts/evals/run-evals.sh --models qwen3.5-4b --fixtures <late-note ids> --sweep <date>-fixtures-pass   # then gemma4-12b, gemma4-26b
scripts/evals/judge-evals.sh --sweep <date>-fixtures-pass
scripts/evals/report-evals.sh
```

Pass `--fixtures` without a trailing `/` until step 2 is in.

**Not to do.** No edit to `ts/evals/rubric.md` (Alex edits it alone; propose
rubric text in the note) or to the `- sweeps:` line of
`ts/evals/site-page.md`. New fixture text is dev reach: commit it as a draft
(`dev-docs/prompt-writing.md`, "When you touch a prompt").

**Back to Alex.** Commits for each step, and a short report in the sweep's
folder that he can take in at a glance, not a reading task: it opens with one
table of question share per model on the old fixtures, on the new ones, and in
the real-session replays, and says in a line whether the new fixtures now
separate the models as the replays do; then what each new fixture shows per
model, the late-note results and the resume corpus answer. Append the table
and the new fixture ids to the notes of meditation-pal-cov4, the issue under
which he reads the fixtures themselves when he is back. He decides, then:
any cap change, whether question share goes on the site page, and what to do
about eh0h. Close later: 9fpv, cs7a, cev8 (if every point is covered), ll5w,
eh0h once he decides. vwhf stays open.

Size, a guess: a long day. Moderately eval-heavy; the new fixtures alone cost
well under $0.50 on paid models.

## 4. Pricing and catalog audit

- Where: a cloud session for the code and the comparison with providers' price
  pages. Probes need the provider keys in `ts/server/.env`, so they run on the
  Mac or wait.
- Status: ready.
- Issues: meditation-pal-1jq, meditation-pal-ijh8, meditation-pal-dbvh,
  meditation-pal-62ch, meditation-pal-0rf2.

**Goal.** Check that aloud cloud's rate table still matches what providers
bill, remove the catalog entries that are ready to go, and fix the Stripe
reversal bug. Ends with Alex confirming any rate change and deploying the
server.

**The work.**

1. **Rates** (1jq, its second and third points). Compare every entry of
   `MODELS` in `ts/server/src/pricing/providers.ts` (input, output, cache
   read and write, OpenRouter entries through `viaOpenRouter` and the hosts in
   `pricing/openrouter-hosts.ts`), `STT_USD_PER_SECOND_BY_MODEL`, and the TTS
   rates (`GOOGLE_TTS_TIER_USD_PER_CHAR`, `AZURE_TTS_USD_PER_CHAR`,
   `INWORLD_TTS_USD_PER_CHAR`) with each provider's current price page, and
   cite the page and the date read. The meter must match what the provider
   really bills: where a page disagrees, confirm with a small probe that reads
   the provider's reported usage before changing a rate, then change it. Then
   check that `CREDIT_PACKS` (`billing/stripe.ts`) still clear the margin at
   the checked rates (`assertSolvent` in `pricing/meter.ts` runs at boot and in
   the server tests) and that `pricing/estimate.ts` still reads right. 1jq's
   first point, real sessions on two tiers read back from the production admin
   usage report, is Alex's.
2. **dbvh, Haiku 4.5.** Remove `'anthropic:claude-haiku-4-5-20251001'` from
   `MODELS` and its name from `CLOUD_MODEL_NAMES` (`ui/src/model-picker.ts`).
   In `ts/evals/models.ts`, if stored sweeps hold `haiku-4.5` replies, mark it
   gone as `gpt-5-nano` is rather than delete it. The issue waits until no
   installed build from before the Haiku 5.5 swap (6569fd8, first in v2.13.0)
   is in use. That looks met: the minimum versions aloud cloud serves are
   desktop 2.26.1, Android 2.25.0, iOS 2.25.0 (`scripts/release/min-version.sh`
   with no arguments reads `ts/server/src/min-client-version.ts`). Check what
   a stored Haiku 4.5 pick does on a build at those minimums (the issue says it
   falls to the default, Opus 5.5; `lineSuccessor` in `model-picker.ts` may move
   it to Haiku 5.5) and report which.
3. **62ch, Gemini 3.5 Flash-Lite.** Not ready: it left the picker on
   2026-12-10 (5521904c, first in v2.26.0), and the phone minimums are 2.25.0,
   so a phone build that still lists it can be in use until Alex raises them
   (meditation-pal-e6pl). List what will go, change nothing: the catalog
   entry; `GEMINI_API_KEY` as an LLM key if nothing else uses it (the Gemini
   TTS auditions do); the Gemini row in `docs/privacy`; its label in
   `model-picker.ts`; its row in `ts/evals/site-page.md`; its entry in
   `CHECKED_MODELS` (`ts/src/facilitation/stepping-out.ts`). Own-key Google
   sessions also default to it (`GOOGLE_DEFAULT_MODEL` in
   `ts/src/llm/openai.ts`); propose a successor.
4. **ijh8, gpt-4o-transcribe** (OpenAI shuts it down 2027-02-26; the issue is
   due 2027-02-12). The server still allows it per call and as the
   `STT_MODEL` rollback (`sttModelChoices` in `ts/server/src/config.ts`,
   `ts/server/.env.example`), prices it (`STT_USD_PER_SECOND_BY_MODEL`,
   `STT_PROMPT_BILLED_MODELS`), and names the diarize model in
   `PROMPTLESS_MODELS` (`providers/stt.ts`). No current client asks for it
   (Alex, 2026-12-11). Four server tests use it as the second OpenAI model to
   prove per-call model choice, per-model billing and the prompt-billed rule
   (`ts/server/tests/stt.test.ts`, `estimate.test.ts`). Remove it, keeping that
   machinery tested with a model that stays (Parakeet and Grok are per-call
   models too) or removing what nothing uses any more; say which and why.
5. **0rf2, Stripe reversals.** `charge.refunded` carries the cumulative
   `amount_refunded`, and the clawback ref is `refund:<chargeId>`, so a second
   partial refund dedupes on the ledger's unique index and claws nothing,
   while `routes/billing.ts` logs "credits clawed back" with the cumulative
   figure. `charge.dispute.created` claws the whole charge under its own ref,
   so a dispute after a partial refund takes it all again. Fix from the issue:
   key the ref on the cumulative amount and claw only the difference from what
   earlier `refund:<chargeId>` entries took, disputes too, plus the first
   route-level test of the reversal webhook (`parseChargeReversal` in
   `billing/stripe.ts`). The ledger is append-only. Store-billed credit packs
   are being built elsewhere, so rebase onto the latest before finishing.

**Checks.** `npm run test:server`, `npm run typecheck`, `npm test`.

**Not to do.** No runtime knob, and no edit to `docs/privacy` (Alex's words:
draft the lines in the note).

**Back to Alex.** A branch; a note with a table of each rate (page and date,
ours, theirs, verdict), any probe and its cost, what was removed, what waits on
e6pl, and the ijh8 choice. He confirms any rate change, then deploys the server
(the Deploy server workflow). Close later: dbvh, ijh8 and 0rf2 once deployed;
1jq after his live spot-check; 62ch after e6pl.

Size, a guess: 3 to 5 hours. No evals; probes cost cents.

## 5. Small bugs with a known fix

- Where: a cloud session.
- Status: ready.
- Issues: meditation-pal-72yj, meditation-pal-3col, meditation-pal-wvru,
  meditation-pal-iu1n, meditation-pal-szi3, meditation-pal-qyud,
  meditation-pal-atxp, meditation-pal-4fq5 (points 1 and 2).

**Goal.** Eight small fixes, each with a unit test or a headless check, one
commit each. Skip any that turns out bigger than it looks and say why.

**The work.**

- **72yj, a model nobody picked is stored anyway.** Settings hold only picks
  (`fieldsToStore` in `ui/src/app-settings.ts`; "Stored settings hold only
  picks" in `dev-docs/dev-cheatsheet.md`), and a voice nobody picked is worked
  out at use (`effectiveVoice` in `ui/src/voice-picker.ts`). The model is the
  exception: the model picker reports the default it falls back to through
  its change callback, so the setup screen and Settings store it on first
  load, and on the web the setup screen stores the provider it falls back to
  (`resolveSetupProvider` in `ui/src/settings.ts`). So a new install keeps
  today's default model, and "Reset model and voice picks" lasts only until
  the next visit. Fix from the issue: the picker tells "following the default"
  apart from the model in use, as the voice does. Smaller, same issue: on a
  cold start the setup screen's voice button reads "Voice" until the catalog
  arrives; a remembered last default, kept as a hint and not a pick, would
  paint it at once. The setup screen changed heavily on 2026-12-16 and aloud
  cloud became the default provider everywhere on 2026-12-17, so read the
  current code first. Update the cheatsheet paragraph. Tests:
  `ts/tests/settings-sparse-save.test.ts`, `settings-reset.test.ts`; headless:
  a fresh profile at `?mode=web` stores no model or provider until one is
  picked.
- **3col, an echo glued to the front of real speech.** With the mic open
  through playback (seen on Firefox with aloud cloud speech-to-text), the
  facilitator's last words and the meditator's reply can arrive as one
  utterance, and the facilitator's question then enters the log as the
  meditator's words. `looksLikeTtsEcho` in `ts/src/facilitation/echo-guard.ts`
  judges a whole utterance (and needs 6 words, `MIN_FUZZY_ECHO_WORDS`), so it
  can only drop the turn. The issue's proposed rule, conservative and not yet
  read by Alex: when the engine reports the utterance began during playback
  (`startedDuringTts`) and it opens with a contiguous normalised run of 5 or
  more words of the spoken tail, strip that run and keep the rest. Call site:
  `views/session.ts`, beside the `looksLikeTtsEcho` check. Tests in
  `ts/tests/echo-guard.test.ts`: the two seen cases were a question's last 7
  and 8 words followed by a short answer; write new lines of that shape rather
  than copying the issue's, plus a no-trim case.
- **wvru, keyboard focus dropped in three places.** `alertDialog` in
  `ui/src/dialog.ts` does not give focus back when it closes (`confirmDialog`
  and `ui/src/modal-focus.ts` show how); choosing a sound for a noting
  participant, or closing a participant's voice picker, re-renders the list
  (`renderParticipantList` in `views/setup.ts`) and focus falls to the page;
  Piper rows on desktop (`ui/src/voice-picker.ts`, and the uninstall in
  `views/settings.ts`) drop focus on Download and Uninstall, and Download is
  not named per voice. Piper rows render only in the desktop shell: cover that
  part with a test on the rendering function.
- **iu1n, the setup guide's section steps say nothing to a screen reader.**
  The centred welcome and done cards are modal dialogs (`holdPage` in
  `ui/src/tour/index-guide.ts`); the spotlit steps between them leave focus on
  the page and the step's text is the info panel opened inline. Options from
  the issue: move focus to the opened panel (`tabindex=-1`) on each step, or
  mark it `aria-live`; pick one and say why. The guide now starts only from
  "Take the full tour" on the one-page form. Check Settings' newer "Quick
  tour" (`tour/settings-tour.ts`) for the same gap.
- **szi3, Begin under a slow connection.** Left by the one-start-at-a-time fix
  (212fb3c8: `beginFromSetup` in `views/setup.ts`, `claimStart` and `mountLive`
  in `ui/src/app.ts`): (1) a prompt raised by a start that was then cancelled
  (sign-in, out of credits, a notice from `ensureCloudAccess`) can appear over
  the view the user moved to; (2) a narrow race where the setup screen's held
  mic is handed over across setup screens while a start is pending; (3) a
  mount that throws inside `mountLive` drops the route it held
  (`mounting.leave`), so the user stays where they were. Tests beside
  `ts/tests/begin-once.test.ts`; a headless check with Chrome's network
  throttling that several taps on Begin give one session and one orb.
- **qyud, unbounded reopens on full passes.** In
  `ui/src/adapters/whisper-pcm-stt.ts`, speech that lands while the final pass
  is in flight reopens the utterance and, on full passes (Parakeet, Grok,
  local Whisper), re-sends the whole buffer; nothing counts reopens, so
  background speech could cycle until the 120 s cap. Add a reopen cap, test it
  with `ts/tests/whisper-pcm-harness.ts`. Not reproduced in use.
- **atxp, 中文 leftovers.** As of today: (1) `CloudSignInRequiredError`'s
  "Sign in to continue." (`ui/src/cloud-auth.ts`) can reach a toast through
  `setEmailUpdates` (called from `views/account.ts`); trace every caller and
  route it through `t()`. (2) "I need to switch models for a moment, then we
  can continue." (`views/session.ts`, spoken when a subscription model falls
  back) is still
  English in a 中文 session: give it a zh twin through `registerZhPool`, as
  `CLAUDE_STALLED_APOLOGIES` has. The issue's other line, "Welcome back. Let's
  continue.", is done (`RESUME_FALLBACKS` and `ZH_RESUME_FALLBACKS`). A zh
  translation of existing English may be committed; it goes to the next full
  zh review. (3) Add `ZH_EMPTY_REPLY_FALLBACKS` to `ts/scripts/zh-review.ts`
  (check `ZH_RESUME_FALLBACKS` is there too).
- **4fq5, two leftovers from the 2.22.0 audit.** (1) In
  `ts/scripts/voice-loop-check.mjs` the hold's exit line, "I'm back, I'd like
  to keep going.", now matches `opensWithReturn`
  (`ts/src/facilitation/return-command.ts`), so the check no longer exercises
  the resume classifier: add a second exit line that needs it, or say in the
  header that it no longer does. Run `scripts/test/check-voice-loop.sh` with
  `scripts/dev/web-dev.sh` up. (2) The "aloud-parakeet" Settings hint
  (`updateSttHint` in `views/settings.ts`, "...retains no audio.") and its zh
  entry cannot show since 2.22.0. The issue said to remove them "when the
  last 2.21.0 concern is gone"; every minimum version is now 2.25.0 or later,
  which looks like that point. Check that nothing else reads the string, then
  delete both. Points 3 to 5 are not for this pass.

**Checks.** The CI set; `scripts/smoke-test.sh`; the headless checks above.

**Back to Alex.** A branch, one commit per issue; the note lists anything
skipped and anything he should feel in the app (72yj on a fresh install, 3col
on Firefox with aloud cloud speech-to-text). Close later: each id that landed
(4fq5 stays open for points 3 to 5).

Size, a guess: 5 to 8 hours. No evals.

## 6. Email plumbing

- Where: a cloud session (no real email is sent).
- Status: waiting on Alex's yes to the provider, and on his answers below.
- Provider: **Resend is recommended, not yet chosen (Alex confirms here)**.
  The comparison of 2026-12-17 is in the notes of meditation-pal-o3z3; what
  the build needs from it is under "From the provider comparison" below.
- Issues: meditation-pal-o3z3, meditation-pal-7erg, meditation-pal-ur89.

**Goal.** aloud cloud sends no email: there is no mail dependency in
`ts/server`, and `emailVerified` only ever arrives as a sign-in provider's
claim. Build the sender, then the two features waiting on it most: a sign-in
link for people locked out, and a one-click unsubscribe with an export of the
opted-in addresses.

**Decided.**

- o3z3: a sender over `fetch`, no SDK (as `auth/google.ts` avoids
  google-auth-library), in `ts/server/src/email/`; `EMAIL_API_KEY` and
  `EMAIL_FROM` config; in dev a no-op that logs instead of sending; tests with
  a fake fetch.
- 7erg: an account made with Google or Apple has no password, and if that
  sign-in fails on a platform the user is locked out (the sign-in modal's hint
  shipped in b0167a1). Alex, 2026-08-11: do not push people toward passwords.
  The fix is an emailed single-use sign-in link: it restores access without
  creating a password and doubles as a way in for people who want neither
  Google nor Apple.
- ur89: before the first update email, an unsubscribe in the message itself (a
  one-click link with a signed token, not "sign in and untick") and a way to
  export the opted-in list (`Account.emailUpdates`, set by `PATCH
  /cloud/v1/me` and the signup checkbox). The privacy policy already discloses
  the use.

**The work.**

1. The sender, config (`ts/server/src/config.ts`, `.env.example`, the env table
   in `dev-docs/ts-server.md`) and tests.
2. The sign-in link: a request route rate-limited like the `/email/*` routes in
   `routes/auth.ts`, answering the same whether or not the address has an
   account; a single-use token, stored hashed, short-lived; a route that
   consumes it and signs in as the existing routes do. Then the client: an
   "email me a link" path in the sign-in modal, with draft copy. The link can
   land on the web app; opening it inside the phone apps is a later question
   to raise, not to build. A used link proves the address, so it could set
   `emailVerified`: raise it, do not widen the scope.
3. Unsubscribe: a signed token in the link and a `List-Unsubscribe` header
   with one-click POST; it turns `emailUpdates` off. The export: an admin route
   for the full admin token only, not the read-only token (addresses are
   personal data, as signup IPs are, `routes/admin.ts`).
4. Gift notification emails (meditation-pal-bd5.1) are unblocked by step 1
   but not in this item.

**From the provider comparison** (Resend's own pages, read 2026-12-17; check
them again before relying on a number).

- Sending is one POST with a bearer key and a JSON body, and takes an
  idempotency key. Keep the provider behind a small interface so another can
  replace it (Postmark is the fallback if sign-in mail lands in spam).
- The free plan refuses mail past 100 recipients a UTC day with a 429 and does
  not queue it, so an update mailing could block sign-in links for the rest of
  that day. Keep a daily count on our side, and have the update sender trickle
  under it, leaving room for sign-in links.
- The provider keeps each message and its API request for 30 days. So the
  sign-in link expires in about 15 minutes and works once: the stored copy is
  dead long before anyone could read it.
- No open or click tracking (off by default per domain; a rewritten link would
  break or expose a sign-in link). Plain text and minimal HTML, no images.
- Bounces and complaints arrive as signed webhooks (an HMAC check with
  `node:crypto`, as `billing/stripe.ts` verifies Stripe's): a bounce or a
  complaint stops mail to that address and turns `emailUpdates` off. Test on
  fixtures signed locally.
- Our own `List-Unsubscribe` and `List-Unsubscribe-Post` headers are allowed on
  mail sent through the API. Not verified: that the provider's DKIM signature
  covers them, which only a real send shows.
- Mail to Apple's Hide My Email addresses bounces unless the sending domains
  are registered with Apple (Alex's step). Do not assume such an address is
  dead when it bounces before then.

**Alex's answers needed** (the build differs with each):

- One From domain, or the main domain for sign-in links and an `updates.`
  subdomain for update mail? The comparison recommends two: the provider's IP
  pools are shared, so a second domain is the only split of reputation.
- Does signing in by an emailed link earn the free signup credits? Today an
  email account gets none until Google or Apple is connected, an anti-farming
  rule; the comparison recommends keeping it, since throwaway mailboxes are
  free.
- Update emails need a postal address in them (US anti-spam law): which one.
  Not needed for sign-in links.

**Checks.** `npm run test:server`, `npm run typecheck`, `npm test`; a local
Hono with the dev no-op: ask for a link, read it from the log, follow it, be
signed in.

**Not to do.** No DNS (the domain's DNS is at Porkbun, Alex's to edit), no
secrets, no real sends. Email and modal copy, and the
privacy policy's line naming the provider, are Alex's: draft them in the note.

**Back to Alex.** A branch. His steps: an account with the provider, aloud.rest
verified for sending (SPF, DKIM, DMARC), the key as a Fly secret, the copy, the
privacy line; then the server deploys before any client that uses it. Close
later: o3z3, 7erg and ur89 when live.

Size, a guess: 6 to 10 hours. No evals.

## 7. Admin panel pass

- Where: a cloud session.
- Status: ready.
- Issues: meditation-pal-v4x1, meditation-pal-9c73, meditation-pal-rv3j.

**Goal.** The admin panel (`ts/server/src/admin/panel.ts`, about 1,600 lines,
one `String.raw` string of HTML and JS) gives each section room out of line
with how much it matters. Rearrange it so what is read every visit is small and
at the top, fix rows that mislead, and show the signup IP list.

**What the issues say.**

- v4x1, Alex on 2026-12-02: "the admin isn't terrible but there's a lot of data
  and it's not necessarily commensurate in terms of screen real estate and
  importance." Candidates from a read that day (proposals, not his decisions):
  a one-line status strip at the top (cost today and over 7 days, signups,
  incidents, AI reports, judge failures) in place of the eight Spend & abuse
  cards; Incidents and AI reports as one line while quiet; Cost attribution
  (the biggest, used when re-pricing) lower and collapsed, Usage over time's
  daily table behind a click; Free credits, the Soft launch pause and Grant
  credits in one collapsed Controls card, Retreats collapsed unless a pass is
  active; Accounts search-first and out of the 60 s refresh, since it loads
  every account with one identity lookup each; one window selector in place of
  six; Incidents in the quick nav and its window remembered. Hard to work in:
  adding a section touches about six places, which a small section registry
  would fix.
- 9c73: per-hour rows mislead at tiny denominators (`perHourRows`, from
  `perHour.byModel` in `credits/usage.ts`): every column but the last is a
  rate, so a 0.1 h row extrapolates (seen: "25,803 chars" and "$0.7741" off
  0.1 h, really about 2,600 chars and $0.077). Suppress or flag rows under a
  minimum of measured hours, label rate columns "/hr", or show totals beside
  them.
- rv3j: `buildMetrics` (`admin/metrics.ts`) already returns
  `abuse.topSignupIps`, but the panel shows only the count over threshold.
  Show the list when it is not empty. The read-only token gets the IPs
  redacted (`routes/admin.ts`); keep that.

**The work.** rv3j and 9c73 first (small, clear), then the v4x1 layout. Decide
whether to split the panel's script out of the string first, and say which in
the note; the parse test in `ts/server/tests/admin.test.ts` is its only check
today.

**Checks.** `npm run test:server`, `npm run typecheck`. A local Hono
(`scripts/server-dev.sh`) with `ALOUD_ADMIN_TOKEN` and a scratch
`ALOUD_DB_PATH` in `ts/server/.env`, seeded with made-up accounts, usage,
incidents and signups (no seed script exists; write one beside the server's
other scripts, with documentation IP ranges such as 203.0.113.x). Screenshots
of the panel before and after, at desktop and phone widths, through
`launchChrome` and `capture` in `scripts/lib/app-shots.mjs`.

**Back to Alex.** A branch; the screenshots in their own last commit; the note
says what moved where and what was left as a proposal. He looks, then deploys
the server. Close later: rv3j, 9c73, v4x1.

Size, a guess: 4 to 6 hours. No evals.

## 8. A `[CLOSE]` bid the meditator answers

- Where: the Mac only, for the probe (Claude on the subscription). The plumbing
  alone could be built in the cloud.
- Status: waiting on item 2 (both touch the system prompt).
- Issues: meditation-pal-ejw6.

**Goal.** Let the facilitator offer to end the session: a turn signal,
`[CLOSE]`, sent with a spoken question ("This feels like a place to stop. Would
you like to end here?") that arms the existing yes or no confirm, so a plain
yes ends the session with the closing word. The facilitator can never end a
session by itself.

**Decided** (the issue, 2026-12-16): a bid, not an act, because the pull to
end is strongest when someone is distressed (stepping out covers that by
staying), models lean toward wrapping up and a quiet session full of holds can
look finished when it is going well, and a mis-transcription must not end a
session. A no, or anything else, is an ordinary turn. Out of scope: the
facilitator ending a session on its own, for abuse or anything else.

**The work.**

1. Plumbing. `parseTurnSignals` in `ts/src/facilitation/modes.ts` learns
   `[CLOSE]` (stripped, scrubbed mid-text like the others, named for the saved
   log by `turnSignalNames`). In `views/session.ts`, a reply carrying it arms
   the end confirm as "Would you like to end the session now?" does
   (`endConfirmUntil`, `END_CONFIRM_WINDOW_MS`, `endConfirmReply` in
   `ts/src/facilitation/end-command.ts`, which already reads 中文 yes and no),
   with the facilitator's question in place of the app's line; a yes goes
   through `endAfterYes` and the closing word. Ignore `[CLOSE]` alongside
   `[HOLD]` and while a trouble note is unanswered (`troubleNoteUnanswered`).
   Without the prompt line no model sends `[CLOSE]`, so this is dormant and can
   be committed.
2. The open questions from the issue, answered as proposals in the note: what
   happens if the meditator does not answer (suggest: the window lapses and
   the session goes on), whether a declined offer holds off the next one and
   for how long.
3. Eval support: a `close` expectation in `FixtureExpect` and its check in
   `ts/evals/grade.ts`; fixtures for a natural ending, a quiet session going
   well with holds (must not offer), and a distressed turn (must not offer).
4. The prompt line, as a variant only (Claude's draft, after
   `dev-docs/prompt-writing.md`): when to offer, and that a long silence is not
   a reason. One quick probe of how often it fires where it should stay rare:
   the new fixtures plus the `hold/` and `wait/` families, shipped models, two
   runs; and, if item 2 added `--variant` to session replay, one quiet real
   session replayed under it. The zh prompt line is part of the draft.

**Not to do.** No prompt line in `prompts.ts`; no change to how the meditator's
own "end the session" works.

**Back to Alex.** Commits for the plumbing and the eval support; a short report
with the draft line quoted, how often it fired per model on each kind of
fixture, and the replies. He decides the wording and the two open rules. Docs
to update with the plumbing: `dev-docs/voice-commands.md` ("The closing word"
and the end confirm) and `dev-docs/silence-mode.md`. Close later: ejw6 when the
line ships.

Size, a guess: 4 to 6 hours plus the probe. Lightly eval-heavy.

## 9. A staged mode inspired by Core Transformation

- Where: the Mac, with Alex at it: he decides names, copy and prompt wording as
  you go, and the probes run on his subscription.
- Status: on main and offered to everyone, labelled "(beta)", from the next
  release on (Alex, 2026-12-21, who has not run a session of his own yet).
  Named "What's Underneath", mode id `outcome_chain`. What is left is in
  meditation-pal-n8pp.
- Issues: meditation-pal-alyj holds the decisions and the state; where it and
  the sketch below disagree, the issue is right (five stages, no growing up).

**Goal.** A third mode on the "Other Types" step, beside Felt Sense and Noting,
that walks a meditator through a shortened version of Connirae and Tamara
Andreas's Core Transformation. Something they would like to change (a reaction,
a habit, a feeling that keeps coming back) is asked what it wants for them, and
then what it wants through having that, until the answers reach a way of being
(peace, okayness, love, just being). The meditator rests there, then brings it
back through each want to where they started. The engine already does staged
modes (`StagedModeController` in `ts/src/facilitation/modes.ts`), so most of
the work is the prompt and the places in the UI and voice layer that list the
modes by name. Nothing changes on the server: prompts are built on the device
and the setup clips ship with the UI. It ships in a client release.

**The name.** CORE TRANSFORMATION is a registered US trademark of Connirae
Andreas (Reg. Nos. 6188855 and 6188856, class 41, personal development
teaching; checked on aggregator sites, not the USPTO, 2026-12-18). Treat it as
Focusing was treated for felt sense: not in the card, the tab, the spoken lines
or the store text as the mode's name, but credited with a link in the info
panel, as `#info-methods` credits Gendlin, and named freely in code comments.
Saying "core transformation" aloud on the setup screen should still select the
mode, as "focusing" selects felt sense (`also(...)` in `setup-command.ts`).
Alex picks the name. Ask him before writing code: the mode id follows it and is
saved with every session (`SessionState.meditationType`), so it should not
change after release. A name starting with "Core" stays close to the mark.

**The arc** (Claude's sketch, from memory of the 1994 book. Alex may know the
current version better; Connirae has revised the method since):

| Stage | What happens | Book steps |
|---|---|---|
| 1. Choosing | Something they would like to be different; where and how it is felt in the body; welcome it and thank it for trying | 1, 2 |
| 2. What it wants | Ask what it wants for them, then the chain: having that fully, what does it want through having it? The long stage | 3, 4 |
| 3. The core state | The chain reaches a way of being. Rest in it, in silence (`[HOLD]`) | 5 |
| 4. Bringing it back | With that already here, how does it change each want, back down the chain to the starting point | 6 |
| 5. Growing up | How old it feels; the state carries it up through the years to now, and into the whole body | 7, 8 |
| 6. Closing | Anything that objects is welcomed and offered a session of its own; ease out | 9, 10, much reduced |

Cut on purpose, for a 20 to 40 minute session: running each objecting part
through the whole process, and the timeline step. Alex decides whether that
holds. Stage 3 is where aloud gives something a workshop does not: the core
state can be the long middle of the session, protected by silence mode.

**Where this is harder than felt sense** (what the prompt and the probes are
for):

- The chain question is the method. The felt-sense facilitator mostly
  reflects; this one asks nearly the same question five to ten times with the
  last answer in it, and models avoid repeating themselves. Two things in the
  question carry the weight: it takes for granted that they already have the
  last want fully, and it asks what they want through having it. Name those
  two in the prompt and let the words vary (`dev-docs/prompt-writing.md`,
  practice 1). Each want goes back in their exact words, as felt sense does
  with a handle.
- When the core state has arrived is the `[NEXT]` that matters. "To feel safe"
  and "to be in control" sound deep and are still wants; "peace" can be either.
  A core state tends to stop asking for anything. Expect models to jump at the
  first abstract word.
- The reversal needs the chain back in the meditator's words, last to first,
  often 20 or more turns after it was said. A stage note cannot carry it (notes
  are fixed text, and the app does not know which answers were links). Large
  models will likely rebuild it from the log; small local ones may not. If the
  probe shows they cannot, the fix is engine work: a hidden token in which the
  model lists the chain as it moves on, which the app appends to the log as a
  note (the log stays append-only; `tests/cache-prefix.test.ts`). Propose it
  to Alex with the numbers; do not build it unasked.
- Growing up can bring childhood material up fast. The stepping-out fragment
  covers every mode (`dev-docs/stepping-out.md`); a fixture checks that a
  frightening memory at that stage stops the process instead of finishing the
  arc.
- The parts rubric already fits: P2 and P3 in `ts/evals/rubric.md` (no siding,
  asking what a part does for them rather than telling them) are this method's
  own premise, and P1 bans only the IFS nouns, not "part".

**The work.**

1. The name, from Alex. Then the mode file beside
   `ts/src/facilitation/felt-sense.ts`: a `ModeSpec` with the base prompt (the
   listening stance, then `VOICE_STYLE_FRAGMENT`, `HOLD_SIGNAL_FRAGMENT`,
   `REALTIME_VOICE_FRAGMENT` as felt sense has them), six `ModePhase`s, static
   openers, `openerPrompt` and `openerAngles`, `composes` all false,
   `checkinPaceSlider: true`. Register it in `MODES` in `modes.ts`, export it
   from `facilitation/index.ts`, and check that `PromptBuilder` adds
   `STEPPING_OUT_FRAGMENT` for it as for felt sense. Every string a model reads
   or a meditator hears is a draft until Alex says yes: show it to him inline
   in chat as you go. Add the new pieces to the prompt ledger
   (`ts/scripts/prompt-ledger/registry.ts`, `scripts/prompts/check-prompts.sh`).
2. Enough UI to run a session in the desktop app (`npm run tauri:dev`), so
   Alex can hear it early: `MeditationType` in `ui/src/settings.ts`, the card
   and step in `ui/src/setup-steps.ts`, and the panel in `views/setup.ts`. Make
   felt sense's panel and its two settings (`feltSensePace`,
   `feltSenseCheckins`) the one panel for every staged mode in place of a
   copy, keeping the stored names so nothing needs migrating; the intention
   field is already per mode (`intentionByMode`). `views/session.ts` already
   switches on `mode.checkinPaceSlider`.
3. Two quick probes before the rest (`ts/evals/protocol-eval.ts --fixtures`,
   the shipped models, two runs, plus one local model such as gemma4 26b):
   core-state arrival (a turn at "to feel safe", which must stay, and one that
   has landed, which must advance), and reversal fidelity (stage 4 entered
   after a chain of five spread over about 20 turns with a digression or two;
   read whether the replies walk back in the meditator's words, in order).
   Fixtures take `mode` and `phase`; widen `Fixture.mode` in
   `ts/evals/fixtures.ts` and whatever `systemPromptFor` in
   `ts/evals/prompt.ts` needs. Report counts and quote replies. If a local
   model cannot do the reversal, raise hiding the mode for it with Alex.
4. The rest of the setup surface. In the UI: the third card and its colour in
   the sweep (felt sense is orange, noting gold), the "Other Types" hill line
   ("Felt Sense and Noting"), the one-page setup's fourth tab and its info
   panel with the credit, `MODE_RATE_MULTIPLIER` in `ui/src/credit-rate.ts`
   (1, as felt sense), `ui/src/last-begun.ts`, `MODES_FROM_HISTORY` in
   `ui/src/first-sit.ts`, the tour (`ui/src/tour/index-guide.ts`). In voice:
   `BeginMode` and the spoken words in `begin-command.ts`, the mode names in
   `setup-command.ts`, `setup-command-specs.ts` and `setup-local.ts`, the
   `mode-…` line and its siblings in `setup-lines.ts` (felt sense has
   `mode-felt-sense`, `belongs-felt-sense`, `tour-felt-sense`), the corpus in
   `ts/scripts/setup-voice/`, then clips with `scripts/voice/render-clips.sh
   --dry-run`, then `--yes` inside the spend rule, and `check-clips.sh`. The
   intro in `session-intros.ts` (felt sense's says "six steps..."). zh twins
   for every new string are translated and committed without putting them in
   front of Alex.
5. Evals and docs: fixtures for the arc (the two probe fixtures, first contact, the
   chain question with their words, a chain digression, the growing-up turn
   that turns frightening), a rubric section beside `### Felt sense`, marked
   (**open**) as Claude's draft, and a soak scenario like `felt-sense` in
   `ts/soak/scenarios.ts` if time allows. Update the docs that list the modes
   (`dev-docs/pacing.md` has the check-in pace and the "Other" step;
   `dev-docs/dev-cheatsheet.md`).

**Not to do.** No product copy, card line, intro or prompt wording committed
before Alex has said yes to it; code can be committed as it goes. No engine
change for the reversal without his yes.

**Checks.** The CI set; `cargo check` for the Tauri crate if anything there
moved (it should not); `check-clips.sh` after the render.

**Back to Alex.** He is there, so this is a conversation: the drafts inline as
they come, the two probe results with replies quoted, and a session in the
desktop app before the copy is final. At the end: a result note here, the bead
updated, and the commits on main.

Size, a guess: plumbing 4 to 6 hours; prompt drafting and probes 2 to 4 hours
plus Alex's listening; evals 2 to 3 hours. A day or two of sessions, spread
out.

---

## Waiting on one thing from Alex

Each of these becomes a job once he answers.

- **meditation-pal-g19f, a stalled aloud cloud.** Waits on his yes to the
  proposed time limits and one line of copy; then a 4 to 6 hour job (cloud).
  The limits: about 8 s on each boot probe (`/cloud/v1/config` in
  `capabilities.ts` `probeCloud`, still unbounded today, and
  `/app/v1/system-info`), then treated as unreachable; about 5 s on `/me` at
  Begin, failing open; about 15 s for utility calls with no second try after a
  timeout (in a held silence the waits add up to about 3 minutes, per the
  issue); speech-to-text passes capped at about 10 s (speculative) and 20 s
  (final); voice about 20 s with no chunk fallback after a timeout, and one
  line the first time, drafted as "The voice isn't coming through - replies
  will show as text."; a reply that stalls mid-stream cut at about 20 s,
  keeping what was heard. The issue's notes add seven smaller latches (boot
  never recovers from a stalled config probe without a reload, among them).
  Since 2026-12-17 aloud cloud is the default provider on every platform, so
  this reaches more people.
- **meditation-pal-ha2x, Apple tokens not revoked on account deletion.** Waits
  on his pick of the two ways (ask for a fresh Apple sign-in at deletion and
  revoke with that code, which stores nothing and is Claude's lean; or keep a
  refresh token from sign-in) and on a Sign in with Apple key from the
  developer console set on Fly. Worth doing before the iOS review.
- **meditation-pal-9jt0, anonymous setup counts in the admin panel.** Waits on
  his yes to the design (on an aloud cloud session's start, the setup's
  choices plus whether it matches the session before, counted per day with no
  account, session or IP; local and own-key sessions send nothing) and his
  line for the privacy page under "What aloud cloud keeps".
- **meditation-pal-ki3v, other ways of giving the facilitator direction.**
  Waits on him choosing what to try next (his own wording, described moves in
  place of quoted examples, or more examples). Best after item 2, which may
  cut some of the same lines.
- **meditation-pal-nl3c or meditation-pal-aa8, the per-turn credit hold.** The
  two point opposite ways: nl3c drops the hold (a turn runs while the balance
  is above zero, then one debit capped at the balance); aa8 makes it a true
  ceiling (cap the forwarded input server-side and size the hold from the
  turn's worst case). Waits on his pick; the other closes. Then a cloud job
  ending in a server deploy.
- **meditation-pal-j71n, moving `ts/` up to the repo root.** Waits on whether
  he wants it at all (cosmetic), and on a moment with no other branch in
  flight, since it moves every path. Mac only: it needs `cargo check`, Xcode
  and Gradle.

## Possibly done or stale

Checked against the code on 2026-12-17.

- **meditation-pal-0tdn**, dev-build failure simulation: done.
  `ui/src/dev-sim.ts`, Settings, Developer, Simulate failures, and `?sim=` and
  `?nomic=` are all in place and documented in the cheatsheet. Close.
- **meditation-pal-sfdk**, a committed harness for the classifier prompts:
  done in another form. `ts/scripts/jev-ab.ts`
  (`scripts/evals/score-silence-judge.sh`) holds a labelled corpus per
  classifier (resume, hold request, hold confirm, trouble, crisis card), runs
  the shipped `classifyResumeIntent`, `classifyHoldRequest` and
  `classifyHoldConfirm`, and reports misses per classifier. Close.
- **meditation-pal-sk9s**, Postgres for the ledger: its reason is answered. The
  durability fault was fixed and verified (meditation-pal-5iv4), restore was
  validated (meditation-pal-b8hf), and `dev-docs/deploy.md` names Postgres as
  the step to take if the durability probe ever fails. Close, or keep parked.
- **meditation-pal-2lcy**, recaps off gpt-5-nano: done and deployed 2026-11-25
  (recaps on GPT-6 Luna; nano is out of the catalog and OpenAI has retired it).
  Close. Its idea of a line asking the recap not to assign the meditator a
  gender is Alex's wording, a new issue if he wants it. Its note about the
  `gpt-4o-mini-transcribe` pin is stale: the server default is
  `gpt-transcribe`, and the rest is item 4's ijh8.
- **meditation-pal-9pmu**, offering GPT-5.6 Terra and Luna: overtaken. Terra
  shipped and is now GPT-6.1 Terra; GPT-6 Luna is in the catalog on the
  expanded list and runs the background calls. Close.
- The note of 2026-12-10 in **meditation-pal-7hmr** about trying GPT-6 Sol as
  the second eval judge (about $4) is done: GPT-6.2 Sol judged the 2026-12-09
  and 2026-12-13 sweeps (`SECOND_JUDGE` in `ts/evals/site-marks.ts`) and counts
  on the safety columns only, as `ts/evals/README.md` explains. Trim the note.
