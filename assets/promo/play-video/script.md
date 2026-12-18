# Play Store video - script

Edit anything here: wording, order, timing, which beats exist at all. The
video is built from this file, so what you leave here is what gets made.

How it reads:
- Each spoken or captioned line has an **id** in brackets, like `[e1]`.
  Keep the ids stable so recordings stay matched to lines.
- **you** = your voice. Record it as `recordings/<id>.wav` (or .m4a/.mp3),
  one file per line. Leave a half second of room tone at each end;
  I'll trim. The `e` lines are not recorded: they are your real words, cut
  from a sit (see "Real excerpts" at the bottom).
- **aloud** = the facilitator, voiced by the app's own hosted TTS, in Harper.
- **caption** = on-screen text only, nobody speaks it.
- **narrator** = a caption that is also spoken, by Ethan, the app's other
  house voice, at his own speed, so he reads as a narrator and not as the
  facilitator. He says the opening line only: c17 was narrated for one cut
  and went back, as one narrated line mid-film did not help, and c1, c11 and
  c12 each stretched their beats by 0.7s or more. Change one to `narrator` to
  hear it: its takes are rendered, and the beat stretches to fit.
- Times are targets. The edit follows the audio, so if a line runs
  long, that beat stretches.
- `> note:` lines are for me. Add your own the same way ("snappier here",
  "use the dark theme", "cut this beat").

Target: ~60s, landscape 1920x1080. As written it runs about 72s. Beat 5 (noting)
was dropped 2026-12-16; the numbers after it stay as they were.

---

## 1. the opening: a preset, and begin (0-3s)

narrator [c16]: pick a preset and start in seconds

> note: the phone opens close on the app's first screen as a returning person
> sees it, the hills under the sun filling the frame, and pulls back to its
> usual size as Presets is tapped. A fingertip rises from the lower right and
> glides from tap to tap: Presets, "Playful and pleasant", Begin, with c16
> beside them; the session that opens is the hook's. The app's opening sound plays as it opens, not before.

## 2. the hook: caring for yourself (3-25s)

aloud [f0]: Taking a moment to settle in... what do you notice?
you   [e1]: There is a sense of caring for myself by allowing me to be here.
aloud [f1]: Just being fully present is an act of care. Do you feel it anywhere in the body?
caption [c1]: Speak what you're noticing, and it asks questions to help you explore.

> note: real app UI on a phone, big captions of the exchange. Cut away
> straight after f1's question; c1 lands over the cut. e1 is your real
> words from the sit. c1 is the site's hero line (`docs/index.html`). f0 is one of the app's own openers (COMMON_OPENERS
> in `ts/src/facilitation/prompts.ts`; keep them in sync). f1 is written
> for the video.

> note: e1 is from later in a session, so it sounds a little odd as the first
> thing said. It stays for now; a real opening line from a future session of
> yours could replace it.

## 3. what else it helps with (25-33s)

caption [c2]: untangle a feeling
caption [c3]: work with your parts
caption [c4]: settle into deep meditation

> note: quick cards, one after another. Wording is a guess at the big
> wins; swap in whatever you hear from users.

## 4. felt sense (33-40s)

caption [c5]: felt sense
aloud   [f3]: When you're ready, just notice what in your body or mind is pulling your attention.

> note: f3 is a real opener from FELT_SENSE_OPENERS, without its opening
> "No rush." Shown on the felt sense screen with the orb speaking.

## 6. yours to tune (40-47s)

caption [c17]: or customize your meditation
you     [v1]: set a timer for ten minutes.

> note: c17 answers c16. One shot of Custom's vibe step, two boxes ticked
> (Compassionate and Spacious, not the preset's Playful and Feeling good),
> a rin as each lands. v1 said as if eyes closed; the timer appears on
> screen when it lands.

## 7. how it's different (47-51s)

caption [c11]: most apps play the same recording to everyone.
caption [c12]: aloud is a live conversation, every time.

> note: from the site's FAQ.

## 8. what it's like

you [e5]: It's like the words kind of happen. Like the words just happening and I'm sitting here and enjoying that. And there's a little smile happening. I'm just here floating along.

> note: over the orb, the last thing said in the video. The same words are on
> the how-to page. Replaced e3 and e4 ("This is so good...", "...debug my
> meditation app...") 2026-12-16, as a bit much for strangers.

## 9. end card

caption [c13]: aloud.
caption [c14]: meditate by talking
caption [c15]: aloud.rest

> note: c14 is the Play feature graphic's line.

---

## Real excerpts

Your side of two sits (2026-10-07 and 2026-12-12), from the "Save my speech
clips" captures in `<app-data>/stt-clips/`; the source clip is named by its
folder there (`aloud-stt-clips-` left off) and file. That audio is 16 kHz mono with every pause over 0.7s already squeezed to 0.4s. Cut points
are seconds into the source clip; a line with several rows is those pieces
joined, with a short pause between.

| id | source clip | in | out |
|----|-------------|----|-----|
| e1 | 2026-10-08-06-07-45/0084-t028-spec | 0 | end |
| e5 | 2026-12-13-01-44-28/0055-t027-spec | 9.95 | 17.40 |
| e5 | 2026-12-13-01-44-28/0055-t027-spec | 17.80 | 20.56 |
| e5 | 2026-12-13-01-44-28/0055-t027-spec | 24.65 | 27.90 |

The capture holds no facilitator audio. Facilitator lines are voiced fresh,
one request per sentence at the session rate, as the app does it.
