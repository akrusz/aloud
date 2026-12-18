# Promo materials - status and handoff

Working notes for the promo video effort (started 2026-09-23). Read this
first when picking the work back up.

## Where it stands

- **Play Store video**: uploaded to YouTube, and on the site under the hero
  since 2026-10-11 (`#film` in `docs/index.html` has the id). The build is
  `play-video/build/aloud-play-video.mp4` (gitignored), 1920x1080:
  first cut 2026-10-09, re-rendered 2026-10-11 with the ember burst and the UI
  filmed afresh (the flame ember control), and again 2026-10-18 opening and
  closing on the app's default signature sounds in place of `bowl-deep-long`
  (picture and timings unchanged). Rendered again 2026-12-16 on the new
  wordmark, with the 3.0 UI filmed afresh and the end card redrawn as the
  feature graphic's sunrise, then re-cut to 70.9s with the dev's approved
  changes: new closing words (e5), the site's hero line as c1, "meditate by
  talking" as c14, and no noting beat, guidance slider or check-ins panel.
  Filmed afresh 2026-12-17 for the setup in steps and the sphere orb, which
  stands bare: its fills and the speaking ring's timing are read from
  `app-base.css` at render time. Re-cut the same day to 72.4s with the dev's
  changes: it opens close on the app's first screen, the hills, and pulls
  back as Presets is tapped; a fingertip glides from tap to tap as a preset
  is picked and begun under c16, which Ethan narrates; the opening sound
  comes in as the session opens, louder (the app's 4 dB, and 2 dB more in
  the film's mix); beat 6 is one customize shot (c17) in place of c7 and c8;
  and the last soft glows (the vignette, the phone's glow) are gone. The
  earlier renders are beside it, named by date (the 2026-12-17 ones before
  this are `-2026-12-17-first`, `-second` and `-third`, the last with c17
  narrated too). The 2026-12-16 render is the one on YouTube (`eO47Y1hbou4`) until the new one is uploaded. "Building the
  video" below has how, and what in it is the dev's to judge.
- **Play Store video script**: `play-video/script.md`, approved as written
  2026-10-08. The file is the source of truth; build from what it says, not
  from these notes.
- **Real excerpts**: the dev's own 2026-10-07 sit replaces the scripted
  exchange in beat 2, and his 2026-12-12 one closes the film in beat 8; the
  script's "Real excerpts" table has the source clips and cut points. A rough
  audio cut is in `play-video/build/audition/` (`rough-cut-v4.m4a`,
  gitignored, rebuildable from that table). Keep the raw
  clips out of the tracked `recordings/` folder unless the dev says otherwise:
  the repo is public and the sit is personal. Only the excerpts in the script
  are for use; the sit's bigger moments were left out as too big a promise.
- **Recordings**: done. `play-video/recordings/n1.wav` and `v1.wav` are his
  Voice Memos takes with the start and stop clicks trimmed off (the `aloud-*`
  originals sit beside them). Trimmed and faded only, not levelled: match
  them to the excerpts with plain gain, since loudnorm misbehaves on clips
  this short. Their room tone sits near -55 dBFS, where the excerpts are
  gated silent, so listen for hiss coming and going around them.
- **Facilitator lines are the dev's to handcraft.** Treat what the model said
  in the sit as a draft: he rewrote f1. Only his side of the exchange is
  presented as real, so no caption should call it an unedited session.
- **Bowl sounds**: done. `bowl-candidates/` has the generator
  (`synth_bowls.py`) and mp3s. `bowl.mp3` (5s mid bowl) and `rin.mp3` (2s rin)
  ship in the app's noting sounds. `bowl-deep-long` (10s) and `rin-long` (7s)
  are for the video only: too long for noting, since the next turn waits for
  the sound to end. The wavs are gitignored; regenerate with the script (needs
  a venv with numpy + scipy).
- **Opening and closing sounds**: `signature-candidates/` has the generator
  (`synth_signature.py`), the audition page and the renders in the running.
  Five pairs ship in the app as presets (its README → "Chosen"). The Play
  video opens and closes on the default pair, `bloom` (2026-10-18), read from
  the app's own files.
- **Signature sounds video** (X/YouTube, 2026-10-16): `signature-video/`, a
  2:17 cut on how the opening and closing sounds were made, built from
  `cut.mjs`. Its README has the build and what is the dev's to judge.
- **Auditions** (all in `play-video/build/audition/`, gitignored): the
  excerpt cuts, Harper takes of f0, f1 and f3 in `harper/`, and the rough cut.
  The video uses the rough cut's f1 takes, `f0-settle-take2` and
  `f3-ready-take2`, the shortest of the three f3 takes (6.0s; all three
  transcribe right and start clean, and take 1 adds a breath before "is
  pulling your attention"). The build reads the takes from there, so they
  are not in the repo.

## Building the video

Three stages, each a script in `play-video/tools/` with its command line in
its header. All output goes to `play-video/build/` (gitignored).

```bash
node assets/promo/play-video/tools/build-audio.mjs   # 1. soundtrack + timeline
npm run web:dev                                      #    (the app, for stage 2)
node assets/promo/play-video/tools/capture-ui.mjs    # 2. film the real UI
node assets/promo/play-video/tools/render-film.mjs   # 3. render + encode (~3 min)
node assets/promo/play-video/tools/render-film.mjs --preview   # or watch it in a browser
node assets/promo/play-video/tools/render-film.mjs --range 50,58   # or render only those seconds
```

1. **`build-audio.mjs`** reads `script.md`, cuts and levels every spoken line,
   lays the soundtrack (`build/audio/mix.wav`) and writes `build/timeline.json`:
   when every line, caption and bowl lands. The picture follows it, so a line
   that runs long stretches its beat and a line deleted from the script drops
   out with its time. Caption words light up on times from Whisper
   (`transcribe.py --words`), matched back onto the script's wording.
2. **`capture-ui.mjs`** films the app at phone size in headless Chrome, one PNG
   per video frame, holding every CSS animation at that frame's time
   (`tools/lib/stage.js`). The app, its layout and its motion are the live UI,
   and the setup screens are worked by real clicks (Begin is only pressed: the
   session after it is a shot of its own). The words in a session
   transcript are written in from the script, as `scripts/site-screenshots.sh`
   does for the site, and the voice labels are set to Harper. The model call is
   blocked, and the recognizer and the session's own voice are stubs: nothing
   is heard or billed, no account is needed, and Ollama isn't woken.
3. **`render-film.mjs`** renders `play-video/film/` (one page, every scene a
   function of time) frame by frame and encodes it with the soundtrack.
   `--still 12.5,40` writes single frames to look at.

Stage 2 only needs repeating when the app's UI changes, or the timings up to
the last beat that shows it (6); stage 3 refuses UI shots filmed for a
different cut.

**The dev's to judge**, since none of it has been heard by a person:

- The mix as a whole. It measures -15.5 LUFS integrated, peak -1 dBFS.
- The narration: Ethan says c16 only, at his own speed, a dB under Harper
  (-14.9 LUFS over his words in the mix, Harper -14.4 to -14.7). The dev
  heard c17 narrated too and took it back: one narrated line mid-film did
  not help.
- The first 3.6s hold only Ethan saying c16: the taps on the setup screens
  make no sound, and the opening sound comes in as the session opens.
- The closing sound sits 3 dB under Harper, as a session plays it (the
  app's own files were made 4 dB louder 2026-12-17). The opening one plays
  2 dB over the app's level here, a choice for the film's mix (`LEVEL.open`),
  not the app's. The bowl they replaced was 14 dB under at the open, 12 at
  the close. The close is
  9.4s and the end card 5s, so the end card's fade takes its last ring (the
  chord has settled by 2s).
- The sounds added past the rough cut, there so no caption plays over dead
  air: a quiet `rin-long` on the cut to c1, the app's short `rin` as each
  box is ticked under c17 and again as the timer takes, and the deep bowl
  twice under beats 7-8. Levels are `LEVEL` in `build-audio.mjs`; zero
  one to drop it.
- v1 took 9.1 dB of gain to sit with the excerpts, so its
  room tone is near -46 dBFS now.
- The f3 take.
- Nothing on screen says whose words e5 is. A caption for that would
  be new copy, so it isn't there.

## Audio recipe

How the rough cut was made, and what the build repeats.

- **Excerpts**: cut from the capture at the script's in/out points, then
  `afade=t=in:d=0.03`, a 50ms fade out, `loudnorm=I=-18:TP=-2:LRA=11`,
  resampled to 48 kHz mono. No EQ or noise reduction: the capture is already
  gated to silence between words, so it wants a quiet bed (a bowl tail, room
  tone) under it more than cleanup.
- **Harper**: `play-video/tools/render-line.mts`, one call per sentence, three
  takes; a line's sentences are concatenated as they come (each clip carries
  its own lead and tail silence) and normalized to -19 LUFS. Takes in the
  cut: `f0-settle-take2`, `f-present-s1-take2`, `f-anywhere-s2-take2`,
  `f3-ready-take2`.
- **Ethan** (the narrator): the same script at rate 1, his own speed (the 6th
  argument; Harper's lines leave it out for the session speed), three takes
  of each `narrator` line in `build/audition/ethan/`, named in the build's
  ETHAN_TAKES; levelled with plain gain to -20 LUFS, a dB under Harper. His
  voice starts 0.25s after his caption comes in. Take in the cut:
  `c16-take3`. c17 (`c17-take2`) went back to a silent caption after one
  cut; c1, c11 and c12 have takes too (`c1-take3`, `c11-take3`,
  `c12-take2`) but stay silent, as spoken they stretched their beats by
  1.0s, 0.7s and 1.4s (75.2s in all). The `-r1.1` takes show why a
  quicker rate is no way round that: the prosody tag it adds makes the MAI
  voices pause mid-line, and they came out longer.
- **Spacing**: 0.5-0.6s between a line and the reply, on top of the clips' own
  silence. The opening sound plays as the session opens (3.6s), and the
  first voice starts 2.0s after it, over its tail.
- **Mix**: stereo, voices centred. ffmpeg's own mono-to-stereo upmix takes
  3 dB off, which would leave the voices that much under the bowls, so the
  build pans them instead. The build levels Harper with plain gain to -19 LUFS
  rather than loudnorm, then lifts the whole mix 1 dB to a -1 dBFS ceiling.
- **Checking without ears**: `play-video/tools/transcribe.py` runs the desktop
  app's Whisper model locally over a cut or a take.

## Decisions so far

- **Pitch the format, not features** ("more forest, less trees"): a live,
  spoken meditation / somatic exploration that follows what you notice. It is
  not a voice chatbot, not prerecorded meditations, not a timer. Made by
  someone who bounced off the existing apps and found this format works.
- **Lead with what it helps you do.** The hook is a body-listening exchange
  ("my shoulders have been tense lately... maybe my body's trying to tell me
  something"). No "not X, not Y" opener. The contrast with other apps comes
  late and is phrased positively ("most apps play the same recording to
  everyone...").
- **Keep dead air to the first ~3s.** Holding silence is one feature among
  several, not the story.
- **No noting beat** (2026-12-16): it didn't explain itself in 3s. Felt sense is the facilitator reading its real opener
  (line f3 matches `FELT_SENSE_OPENERS` in `ts/src/facilitation/felt-sense.ts`,
  without its opening "No rush."; keep them in sync).
- **One ember burst, on his last word** (the dev's pick, 2026-10-11): the
  app's own burst (four presses of + at full embers) goes up behind "floating
  along." and is gone before the end card's type arrives. Also tried on the
  bowl under c12 and as the wordmark lands (`play-video/build/audition/burst-*.mp4`).
  Showing it happen in the app was left out: a new beat on a cut already over
  target, and a feature rather than the format.
- Copy style: no em-dashes (use " - " or commas), lowercase-leaning captions to
  match the site. New words, spoken or on screen, are cleared with the dev
  before they are rendered into a video.

## Plan for the build

1. **Play Store video**: ~60s, landscape 1920x1080. Play takes an unlisted
   YouTube URL (30s-2min, no ads, full `watch?v=` link).
2. **App Store preview**: 15-30s, portrait at device resolution. Apple wants
   footage mostly captured from the app, so this is a real-UI cut of beats 2-6.
3. **Twitter piece**: looser on brand. Ideas floated: the turn signals as
   kinetic type, a git-history time-lapse (Flask to TS, glooow to aloud., the
   first paying user), a founder clip in his own voice.

**Toolchain** for the other two cuts is the Play video's ("Building the video"
above): scenes as HTML using the app's real CSS tokens and its own wordmark
file, rendered frame by frame in the system Chrome and assembled with ffmpeg.
Kill any dev servers afterwards.

**Existing assets**: `assets/store/video-title-card.*`,
`assets/store/video-end-card.*`, `assets/store/video-thumbnail*` (the Play
video's YouTube thumbnail), `scripts/promo/build-promo-video.sh` (tops and tails
a phone recording). Use them as a starting point, not a template.

**Facilitator voice**: Harper, the app's default hosted voice (lines f0, f1,
f3). The dev picked her over Wren, the voice he sat with (2026-10-08). Render
three takes of each sentence and check the first word: her onsets are
sometimes soft. **Narrator**: Ethan, the app's other house voice, so he is
told apart from her; his onsets are soft too ("Speak" came back as "Beak" in
two takes of three, "or" lost in one), so check his the same way.
Cloud spend for promo work is pre-approved at the cents level; confirm with the
dev before anything reaching dollars. Generate TTS only after the dev finalizes
the lines, to avoid paying twice. `say` is fine for placeholders.

## Next steps

A cut is up ("Where it stands"), so this is the loop for a re-cut.

1. The dev watches `play-video/build/aloud-play-video.mp4` and marks up
   `script.md` (wording, order, `> note:` lines) or names what to change in
   the picture and the mix.
2. Rebuild from the marked-up script (above). A reworded facilitator line
   needs new Harper takes first: `tools/render-line.mts`, then `HARPER_TAKES`
   in `build-audio.mjs`.
3. Upload unlisted to YouTube and give Play the full `watch?v=` link.
   The site plays the same upload (`#film` in `docs/index.html`), and a new
   upload is a new id: change it there too, and re-cut the poster
   (`docs/assets/aloud-film-poster.webp`) if the opening frame moved.
