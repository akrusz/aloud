# aloud visual identity

Reference for the brand and color system locked in 2026-05-19. When in doubt, prefer this doc over what's "natural" to grep - the palette is deliberately loud, and previous warm/amber values still appear in places that were missed.

## Brand name usage

- **`aloud`**, an ordinary word with ordinary punctuation, in titles, headers, the logo's text and prose alike: "Choose how aloud connects to a language model." Until December 2026 the name carried a full stop ("aloud."); one still showing is a leftover.
- The App Store listing's name is the exception: names there are unique and a plain "aloud" is taken (`store-descriptions.md`).
- Repo: `github.com/akrusz/aloud`.
- macOS bundle id: `app.aloud.meditation`.

## Logo

The app's wordmark is a drawing, `ts/ui/src/assets/wordmark.svg`: "aloud" in five letters running yellow, amber, orange, coral and the logo pink, with a maroon outline. One file serves both themes.

- **Where**: `.nav-brand`, `.about-app-name`, `.mobile-more-glyph` and the inline `.brand-mark` span, all drawn by the one wordmark rule in `app-base.css`. Each sets its size with `--mark-h`.
- **In the markup** write `aloud`: the text is what a screen reader says.
- **Inline in body copy** (welcome cards, hints), use `<span class="brand-mark">aloud</span>` rather than a heading.

The app icon (`assets/app-icon*.svg`) is the wordmark's own "a", curve for curve, inside three bands that sink into the ground: deep magenta `#b41458`, maroon `#710d39` and a dark plum `#421024`. They are this dark so the letter stays clear at tab size. The middle is plum `#5c0d33`, filled rather than see-through, and the ground `#250e13`. Every one of its colours is on the official gradient ("The gradient", below): counting from 0 at the yellow to 100 at the ground, the "a" is at 0 (`#f5d820`, the wordmark's own yellow), the bands at 59.5, 74.5 and 89.5, and the middle at the plum. On the tile the figure is big enough that the outer band runs off the top and left, with less than a band of ground at the right and bottom, and the tail of the "a" just clears the circle of a round icon. Alex picked all of it with the icon toy (2026-12-25).

The Play feature graphic (`assets/store/feature-graphic.svg`) and the share card (`assets/share-card.svg`) are one picture, kept in step: the wordmark over a sunrise in the orb's five colours, as flat bands. The shaded orb behind the flat wordmark was tried there and dropped. While the app loads, the icon's figure pulses (`#boot-mark`).

The website uses the same drawing (`docs/assets/wordmark.svg`, a copy that `scripts/assets/generate-share-cards.sh site` makes, along with the share card; without `site` it draws the Play feature graphic too) in its header, hero and footer; the name in a sentence there is `<strong>aloud</strong>`. After a change to the wordmark, run that script and the two page card scripts beside it.

The Play video ends on the same sunrise, grown out of the orb, and its thumbnail (`assets/store/video-thumbnail.svg`) is that picture recomposed for Play's web listing, which crops and fades it. The other promo films, the video title and end cards and the installer art still carry the older mark: Knewave, pink with a yellow stroke.

## Color tokens

All at the top of `ui/src/app-base.css` - dark is the `:root` default, light is the `[data-theme="light"]` override. **Always reference via CSS variables, not hex literals.** Hardcoded hexes still exist in a few places (orb gradients, rgba alpha layers); fine, but new code uses tokens.

### Both themes share

| Token | Purpose |
|---|---|
| `--accent` | Primary brand color (pink) - the logo pink, the same value in both themes. Borders, glyphs, focus rings, large/bold accent text. **Never a fill under text**: nothing reads on it. |
| `--accent-fill` | The pink solid controls fill with, paired with `--accent-ink` for the label. Light and dark run the same two pinks, swapped. |
| `--accent-ink` | Label color on `--accent-fill` - white pulled toward the accent hue; AA on both fills. |
| `--accent-text` | `--accent` lifted (dark) or deepened (light) for accent text at body size and below. |
| `--accent-hover` | Hover/pressed pink for `--accent-fill` (each theme hovers toward the other's fill). |
| `--accent-dim` | Accent at low alpha - backgrounds for accent-tinted areas. |
| `--accent-glow` | Halo color for tour spotlights, button hover halos, focus rings. **Orange**, not yellow - yellow at low alpha against dim backgrounds blends perceptually toward green. |
| `--brand-stroke` | Yellow used for the logo's outline stroke and the tour-overlay-flat tint. |
| `--brand-glow` | Yellow soft-shadow color - defined but rarely used now that stroke replaced glow on the brand. Keep for future use. |
| `--warm` | Secondary muted gold accent. |
| `--warm-text` | `--warm` as small text (the history transcript's "You" label). Deepened in light, where the fill gold is only ~2:1 on the grounds; plain `--warm` in dark. |

### Light mode

Light is a blue sky. The ground is `--ground`, ten flat bands of blue on `body::before`, palest low in the middle and the same on every screen, so nothing moves between pages. It was warm paper until 2026-12-17. The warm colours are the art, the cards and the buttons. A translucent yellow over the blue goes green, so warm fills are opaque. The top bar is `--bg-bar`, a deeper blue than the ground; the phone's tabs and the footers are `--bg-foot`, cream, since the sky is not down there.

On a phone the wordmark floats over the page with no ground of its own until the page is scrolled and words can pass under it (`html[data-scrolled]`).

```
--bg-primary:     #c9e6f2   /* one blue of the ground, for what needs a single colour */
--bg-secondary:   #eaf6fb   /* one step RAISED from the ground (nav, base buttons), as in dark */
--bg-card:        #d3eaf4
--bg-input:       #ffffff
--bg-surface:     #ffffff
--bg-tertiary:    #b4d9e8
--text-primary:   #1c2230
--text-secondary: #37434f
--text-muted:     #4a5865
--accent:         #e71f75   /* the logo pink, shared with dark */
--accent-fill:    #c01560
--accent-ink:     #ffeaf4
--accent-text:    #a81050
--accent-hover:   #a81050
--accent-glow:    rgba(245, 165, 47, 0.45)
--brand-stroke:   #ffd820
--brand-glow:     rgba(245, 216, 32, 0.85)
--warm:           #e5a01a
--warm-text:      #7d5700
--warm-dim:       #fff3c9   /* opaque: a yellow wash over the blue goes green */
--border:         #93c0d6
```

### Dark mode

The dark-mode backgrounds are **neutral-warm browns**, not pink-tinted. We tried pink-shifted dark bgs (B≥G in the hex) - they made the pink accent elements read as cool/blue by relative contrast. The current values are restored from the pre-rebrand warm palette and the pink pops cleanly against them.

```
--bg-primary:    #110d08   /* warm dark brown */
--bg-secondary:  #1a1410
--bg-card:       #221a13
--bg-input:      #281f16
--bg-surface:    #2e2419
--bg-tertiary:   #1e1710
--text-primary:  #f5efe6   /* warm off-white */
--text-secondary:#c4b49e
--text-muted:    #b0a090
--accent:        #e71f75   /* the same logo pink as light */
--accent-fill:   #a81050
--accent-ink:    #ffeaf4
--accent-text:   #f5589a
--accent-hover:  #c01560
--accent-glow:   rgba(245, 165, 47, 0.30)   /* same orange, lower alpha */
--brand-stroke:  #e8b820   /* warmer gold */
--brand-glow:    rgba(255, 220, 80, 0.55)
--warm:          #c4a850
--border:        #302618
```

## The orb

Every orb is the same one: the app's (`.orb`, in the nav and large for gazing as `.orb-kasina`), the sun behind the hills on the setup page and the site, the site's hero, and the bead beside **aloud**'s lines on the site. All of them come from one drawing, `scripts/assets/orb-fill.mjs`, which prints the custom properties that `ts/ui/src/app-base.css` and `docs/css/style.css` hold copies of: change its numbers, run it and paste what it prints into both.

It is **flat bands round a sphere**, to go with the flat lettering. The bands are latitudes counted from the light, seen from the front, so they are ellipses that crowd toward the rim, and the magenta is the far side coming round the lower right edge. Three numbers set it: the light is 17° off centre toward the upper left (`--light`), the magenta begins 82° from the light (`--reach`), which makes it 0.094 of the radius at its widest, and the bands widen toward the light (`--widths 1.2`). Every orb has the same orientation; none is turned.

**Fewer bands when small**, so it never blurs into a gradient: nine for a big orb (`--orb-fill`: gazing, the suns, the site's hero), five at a few dozen pixels (`--orb-fill-small`: the top bar's 48px, the sun on the Settings tour's card) and three for the site's 13px bead (`--orb-fill-tiny`). The smaller ones keep every other colour or so, and the magenta begins at the same angle in all three.

**Nothing stands round it, and rings leave it.** At rest the app's orb is a bare disc. Thin magenta rings go out from it when there is something to say: the hello, the app speaking, a tap while gazing (below). A still picture of it, the site's hero or the sun on the hills, wears two of them, evenly spaced at 1.16 and 1.32 of its radius, fainter on light; the 13px bead wears one. Always the magenta, never yellow or orange, and always lines, not filled bands or a glow.

**Gazing.** The orb is a plain disc, as a kasina is, 140px across and 154px on a wide screen. The app's voice doesn't move it. A tap, or letting go after a drag, sends out one ring at the speed of the speaking ones (`.orb-gaze-ring`). It floats: a phone tilted or moved carries it up to 10px the way the embers go, and it comes back to its place (`ui/src/orb-drift.ts`; Android only until iOS motion is asked for, and not under reduced motion).

**The candle.** Settings' "Gaze at" (or the level control's picker) can swap the orb for a candle on a brass chamberstick (`mountCandle` in `ui/src/candle.ts`, the choice in `ui/src/gaze-object.ts`). Nothing but the flame lights it: the wax and brass are drawn dark (`--candle-dark`) and a flame-lit copy is masked over them, fading with distance from the flame but never to nothing (a CSS mask on the picture as a whole: WebKit puts an SVG mask on each shape of a group alone, and the brass showed through itself), and the dark is a little lighter than the night (the mask's far end stays above 45%, for the same reason): with the base lit under a third on a shape the night's own colour, it read as see-through. The wax glows amber near the flame, and a pool of light with the dish's shadow in it (`.candle-table`) gives it something to stand on. The flame is a stream of gas rising off the wick through moving air (`createFlame` in `ui/src/candle-flame.ts`), so it bends from the root up instead of tipping as one piece: it wavers in the room's own air, livelier at some times than others, a pointer or finger swept past it takes the air along and leaves a second of eddies, and it is pressed shorter by a draft and stretches up again after. The room's glow follows it only slowly, since the whole glow flickering is what distracts. It is drawn on a small canvas, 30 times a second in calm air and at most 60 when stirred (`CALM_MS`), for the battery. It leans softly toward world-up on a tilted phone (`watchUp` in `ui/src/ember-stir.ts`, evened out since its reading has the hand's jolts in it; `TILT_SHARE`, `TILT_SMOOTH_S`), and a tap breathes on it (`puff`). With a countdown running it burns down as the time goes, the flame sinking with it, to a stub, and goes out with a wisp of smoke as the time is up (`candleBurn` in `ui/src/embers.ts`); it is lit again when the session goes on past the end, after as many lines as the embers wait for, and grows back if the time is extended. The rainbow and the bands taps leave it alone.

**The campfire** (`mountCampfire` in `ui/src/campfire.ts`, its shaders in `campfire-shaders.ts`) is the third thing to gaze at, and the one meant to look real. While it is gazed at the level control feeds it, and what flies stays at its own level (`setControlLevel` in `ui/src/embers.ts`; the fire's level is kept by itself, `aloud-campfire`, 2 to begin with; a fire was one of the effects at first, and ran edge to edge, which gave "'hell' more than 'cozy campfire'", Alex, 2026-12-21): 0 is coals, 1 a twig, 2 a stick, 3 two crossed logs, and the egg's 4 two big ones, each level's wood going on top of the last (`WOOD`). A level is a small cozy fire up to 3; the egg's may be a little extra. The wood, coals and earth are marched in 3D once per level into textures, a strip a frame so a phone doesn't stop for it, and every frame lights them again by the flames' own blurred light, so the logs glow where the fire is. The flames are a small fluid simulation (air `AIR_ACROSS` cells wide, flames `FLAME_FINER` times finer): a pointer's sweep, a phone's tilt, a tap's breath (`puff`) and being dragged move them as air would. A pixel is never brighter than it is solid: WebKit clips the ones that are, which cut the flames' soft edge into steps. With a countdown it goes by the candle's `candleBurn`: lower as the time goes, the wood charring, and coals at the end. What it draws is kept down for the battery: two rounds of pressure to a pass, the wood lit again every other step (`WOOD_LIT_EVERY`), and no flame worked out where the blurred flames show none near. A device that can't keep up gets a less sharp canvas (`SHARP`); one without WebGL2 and half-float textures isn't offered it (`gazeChoices`), and if the system takes the drawing away it is lit again (`relight` in `ui/src/kasina.ts`).

**Smooth, for whoever finds it.** In the app, two quick taps on the orb while gazing at it swap its bands for the gradient unbroken in a soft magenta glow, and keep the pick for the next time. The smooth orb is the same sphere in 48 fine steps (`--orb-fill-smooth`), so its light and its magenta are where the bands have them. Only that orb: the rest of the app's stay in bands (`ts/ui/src/orb-look.ts`). It isn't mentioned in the app and isn't one of the eggs. The rainbow comes in whichever look the orb is in, and two taps change it there too. Its bands have the orb's shapes (`--orb-rainbow-bands`), and its smooth look is the same sphere with a highlight at the light and a shade at the rim mixed in (`--orb-rainbow-smooth`).

### The gradient

This is the site's and the product's official gradient, and color stays on it where it can. It runs cream, lemon, yellow, gold, orange, magenta, maroon, plum, and ends on the app icon's ground, a blackish plum:

| | | CSS stop, as it was tuned on the smooth orb | Distance, magenta = 1 |
|---|---|---|---|
| cream | `#fff4c0` | 0% | 0 |
| lemon | `#f8f288` | 18% | 0.25 |
| yellow | `#f5d820` | 38% | 0.54 |
| gold | `#ffb805` | 49% | 0.69 |
| orange | `#ed7326` | 65% | 0.92 |
| magenta | `#e71f75` | 71% | 1 |
| maroon | `#870a3e` | 83% | 1.17 |
| plum | `#5c0d33` | 91% | 1.28 |
| ground | `#250e13` | past the orb's rim | 1.46 |

Up to the magenta it is fixed: the colors, their order and their proportions. Scale it as a whole; don't push one stop into its neighbors. Changing its pace (a nonlinear walk along it) is fine where something needs it.

**Interpolate `in oklab`.** sRGB interpolation between yellow and coral runs through muddy olive and produces visible kinks at each stop. oklab takes a perceptually even path between them.

The cream is intentionally not pure white, so on dark backgrounds it doesn't read as a white blob.

**The orb probably stops at about the magenta**, its coolest color, at the lower right edge. That is an intention, not a rule: playing with the dark end on an orb is fine. An orb that wants more magenta can hold it flat past the end of the gradient.

**The dark end** was redrawn on 2026-12-25 to run straight down to the icon's ground. The plum had been `#4d0c40`, bluer than both its neighbors, so the way to the ground bent through purple; it is now the plum in the middle of the app icon's "a". The site's footer (`--plum` in `docs/css/style.css`) is the same plum. From the yellow to the ground, the magenta is exactly halfway.

**The icon toy** (`scripts/assets/icon-toy.mjs`) puts the icon's "a" and its three bands on this gradient as four handles, from the yellow to the ground, with a brightness for the bands (`bandColor` in `scripts/lib/icon-toy.template.html`), because a bright band beside the "a" makes the letter hard to read.

The rainbow easter-egg orb (`.orb-rainbow`) is deliberately a multi-color cycle, so the rules above don't apply to it. It takes its shape from the everyday orb: the same off-center point, in nine flat bands, or, where the orb is smooth, unbroken with a soft highlight and a grey rim shade toward the edge. The fill holds still and the hue rotation carries the color.

There is one orb on screen at a time, in the top bar: the idle one, or the session's breathing one. While the app speaks (`orb-voice.ts` sets `html[data-app-speaking]`), thin pink rings leave that orb one after another, quieter than the three-ripple hello that goes with the signature sound (`orb-pulse.ts`); under reduced motion, one still ring. Rings, not a glow: a glow pulled the eye (Alex's pick).

## Zine treatment (2026-08-03, `zine-restyle` branch)

The wordmark is hand-painted pop; the chrome around it leans the same way. Three moves, shared between the landing page (`docs/css/style.css`) and the app (`app-base.css`):

- **Squashed corners**: one ellipse per element, horizontal wider than vertical, identical on all four corners - hand-cut, not machine-rounded. In the app this rides the radius tokens: `--radius: 14px / 9px`, `--radius-sm: 10px / 7px`. The `h / v` value substitutes textually into `border-radius: var(--radius)` - **never wrap these tokens in `calc()`** (it can't divide an ellipse; use the other token instead).
- **Sticker shadows**: solid offset shadows (no blur) in `--brand-stroke` under filled pink controls - the old wordmark's pink on yellow, kept for controls. App: 2px on `.btn-primary`, 3px on `.btn-begin`. Site: 3px buttons, 5-8px cards. The shadow color means something: yellow (pink-on-yellow) only under what we're asking you to click (pink buttons, the aloud cloud card, the detected-platform download), orb-band colors only on the app's setup cards (the sweep, below), and neutral `--border` under everything else (screenshot frame, tip card).
- **Orb bands as mode colors**: `--accent` / `--orb-orange` / `--orb-yellow` color-code the modes everywhere they appear - exploration pink, felt sense orange, noting yellow, and What's Underneath coral, mixed halfway from orange to pink (the site's three hills, which leave it out; app mode-tab label and underline, which in light take `--orb-yellow-rail` and the `-ink` variants so the gold and orange read on cream). Dark values stay in the approved gold/burnt family.

Landing-page-only flourishes: marker underline on section titles (`.hl` - a thin stroke riding the baseline, never over the letterforms), a halftone corner on the tip card (`docs/assets/halftone.svg`, a plain background with its color baked in - not a CSS mask, which Chrome won't load for a page opened from disk: print's way of doing a gradient, parked in a corner the text doesn't reach - no soft radial glows on cards), and on the cloud card a few faded ☁ credit glyphs drifting off the bottom-right corner instead (`docs/assets/cloud-cluster.svg`, the same plain-background rule). Not everything is a card: the provider list is plain columns and the FAQ is rules, so the stickers that remain stand out. Content sits on two widths only: the section's full width for grids and the screenshot, `--measure` (680px) for single cards and the FAQ. **No tilted or settling elements in the app** - the app is where people read and act; playful geometry stays on containers and entrances, not on working surfaces.

## The sweep (setup cards)

The setup screen's cards, the Focus and Vibe cards (`.modifier-toggle`), Noting's participants (`.participant-row`) and, in the steps (`ui/src/setup-steps.ts`), the cards that go somewhere (`.step-card`), run the orb's colours from gold through orange to pink, each card at its own stop. It is decoration, the orb unrolled: it does not code the modes, as the same colours do on the tabs. The exceptions are single pieces on a one-mode tab, which take that tab's colour: Felt Sense's check-in card (orange) and Noting's turn-cue box (gold).

- **Tokens** (top of `ui/src/app-base.css`): `--sweep-gold` is `--orb-yellow` in dark and `#edb003` in light, where `--orb-yellow-rail` reads brown and `--orb-yellow` too faint. Orange is `--orb-orange`. `--sweep-pink` is `--accent` in dark; in light it is the magenta eased to lightness 0.655, chroma 0.195, because at full strength it outweighs the gold and orange on cream.
- **Stops**: `ui/src/sweep.ts` places each card, written inline as `--sweep-at` (0 gold, 0.5 orange, 1 pink) by `sweepAttrs`, and the shared rule (`.step-card, .modifier-toggle, .participant-row, .checkin-card`) mixes the card's colour, `--band`, from it `in oklab`. A run is even (`sweepAt`). On the one-page setup screen the Focus and Vibe cards are one run in reading order (`sweepRun`), gold at the first Focus card and pink at the last Vibe card, nine even steps; in the steps, where each is a step of its own, each is a run of its own. The presets are a run; the cards to the other modes take their mode's colour (felt sense orange, noting gold).
- **Strength**: one for every card, `--sweep-chroma` (0.85 of the tokens' chroma), on all of them at rest and chosen. The cards that go somewhere once rested at 0.65 and read as pastel beside the form's.
- **Wash**, the ground of a chosen card: the band's hue at a fixed lightness and chroma (`--sweep-wash-l`, `--sweep-wash-c`: 0.93 and 0.075 in light, 0.29 and 0.05 in dark). At the gold end the hue comes from the true `--orb-yellow`, so gold washes lemon-butter rather than apricot. In light the card at the pink end (`data-sweep-end`, set by `sweepAttrs`) washes softer (`--sweep-wash-c-pink`, 0.055).
- **States**: a chosen card wears full colour, the wash and a 1px lift onto a 3px sticker shadow in the band. At rest the form's cards keep a full-colour 1px outline and no ground, so the run reads before anything is ticked, and hover makes the outline a pixel heavier (a ring, nothing moves). The cards that go somewhere are never ticked: they rest on a 3px shadow, with a chevron in the band. A preset is picked, so it rests flat and wears the chosen look when it is. Pressed or picked, every card does one thing: it lifts a pixel onto its wash.
- **On a phone**, the vibe cards in the steps show their names only, with a chevron in the band; ticked, a card shows its line and the chevron turns. The line stays the box's description for a screen reader (`aria-describedby`). A noting participant is one row, its name and what it does ("AI · Adaptive"), with a chevron, until tapped open, one at a time; a new one stays closed.
- **Ticked boxes** on the form: paper fill, a border in the band, the tick in `--text-primary`. A tick on the card's colour as a fill read poorly at some stops.
- **Noting**: each participant slot has a fixed stop, the one it takes in a full circle (`sweepAt(i, MAX_PARTICIPANTS)` in `renderParticipantList`, `ui/src/views/setup.ts`): gold, orange, coral, pink. Adding or removing one never changes another's colour, and only the last slot washes softer at the pink end. A participant is always chosen, so it always wears the chosen look (full band outline, the wash, a 3px shadow), with no hover change and no lift. "Play a sound on your turn" ticks like the form's boxes, bordered in `--sweep-gold`. "+ Add participant" stays plain.
- **Felt Sense**: "Check in if I'm quiet" and its pace slider are one card (`.checkin-card`), fixed at orange (`--sweep-at: 0.5` in the CSS) and worn as a form card: full colour at rest, the chosen look and the lift when ticked. Only its label ticks it, and the slider's thumb keeps the app's magenta. Beside Voice and Session Clock it spans their label and button, so its edges line up with theirs.
- **Slider grooves**: a participant's Responsiveness slider, inside its sweep card, runs in a groove of the card's band, at a fixed lightness and chroma (`--sweep-groove-l`, `--sweep-groove-c`: 0.86 and 0.10 in light, 0.38 and 0.07 in dark). Dark sits above the wash's lightness, where a darker groove vanished. The one-page form's guidance slider and the check-in card's pace slider, which carry their stops as numbers and waits, are a plain track in the fields' paper (`--bg-input`) with their `--border` hairline, as an inset ring so the thumb's run and the stop labels don't move. Thumbs, and every other slider, are unchanged (`--border` track).
- **Without relative colour syntax** (`oklch(from ...)`), an `@supports not` block after the card rules keeps the cards whole: rest is the full band, the wash is the band mixed 18% into `--bg-note`, a participant's groove is its band mixed 40% into `--bg-input`, and light's pink is a literal of the same colour.

## The sunrise ("Other Types" and the welcome)

"Other Types" has the Play feature graphic's sun under its cards (`ui/src/setup-sunrise.ts`, `sunriseHTML`; which steps is `sunCards` in `ui/src/setup-steps.ts`): its five flat bands (the orb's yellow, gold, orange and magenta, and the maroon past them) in the graphic's proportions, and three thin magenta rings, each gap wider than the last, rising from the tab bar on a phone and the window's foot on a wide screen (`pageFloor`). It is how the orb comes to this page, which has none on a phone. The first step has its own sun (the hills, below), and every other step has Next or Begin instead (below), never both.

- **Size** (`fitSunrise`): 1.15 screens wide, to 760px, with a quarter of its dome under the horizon. In a shallower room it sinks further, its top kept 12px under the cards and its rings behind them; in under 48px it is hidden. The width never depends on the cards. It adds nothing to the page's height.
- **Motion**: it rises as the step opens, a band at a time from the maroon in, the rings following out from the dome's edge, and sinks and fades as it is left. Only `translate`, `transform` and `opacity` animate, and each band and ring is a box cut off at the horizon, not a whole circle, so no moving layer is much bigger than the screen. Under reduced motion it is simply there.
- **Speaking**: on a phone, while the app speaks (`html[data-app-speaking]`), rings leave the dome as they leave the orb; on a wide screen the top bar's orb does it. Under reduced motion, one still ring.
- **A tap on the dome** gives the orb's hello, three rings. It isn't mentioned in the app and isn't one of the eggs.
- **Light** takes the same colours with its rings fainter than the graphic's (0.37, 0.24, 0.13 against 0.5, 0.32, 0.18); dark's are a little stronger (0.6, 0.4, 0.25), its ground being darker than the graphic's plum.
- The setup mic stands on the sun on a phone, so there its lit tint is laid over the page's ground, as it looks anywhere else.

## The hills (Exploration's first step)

The first step's three choices are three paper hills in gold, orange and magenta-maroon with the sun going down behind them (`ui/src/setup-hills.ts`); the sun is the orb (`.hills-sun b`), the window's width, from the heading to the bottom bar. Each is one flat colour with no bands or outline, which leaves the bands to the sun. One tap on a hill goes.

- **Fit**: each hill keeps the room its words need, with extra under Custom's, where the next crest is highest, and the sky takes the rest (`flex` in `.setup-hills`). With large text the sky shrinks to the first crest and the page scrolls. In a sky too shallow for it the sun goes.
- **Themes**: dark's hills are deeper and a little greyer than light's, so they don't glare and the sun is the brightest thing there (`--hill-gold`, `--hill-orange`, `--hill-magenta`). Dark has stars, light has clouds: the ☁ art's white and shadow without its outline.
- **Rings**: two, evenly spaced, fainter on light. On a wide screen the sun is held to a size whose rings stop short of the heading.
- **Wide screens**: the sky goes up behind the heading and the sun stands at its right. On a phone on its side the hills keep clear of the nav column.
- **Motion**: the hills come up one after another and the sun behind them, then all is still. Speaking and a tap on the sun do what they do on the sunrise.
- **In small** (`miniHillsHTML`): the Settings tour's first card opens on a strip of them, edge to edge under its top border: the sun behind the first ridge, two more in front, stars or a cloud. Still, and nothing in it takes a tap.

## The welcome

A new install opens on the welcome (`ui/src/welcome.ts`): the wordmark, one line and "Get started" over a full-width sunrise. Once per device, only before a first session; "Show the tour and tips again" in Settings brings it back.

## How much guidance

The last Exploration step asks two questions in the same words-first way, guidance and then the intention (`guidanceAskHTML`, `intentionAskHTML` in `ui/src/setup-steps.ts`). As a thin slider labelled "Guidance" under the intention box, it was missed, or taken for part of that box.

- **The slider** is five equal sections with a stop in the middle of each, filled with the sun's flat bands, yellow to magenta, up to the one picked. The rest is the fields' paper. The thumb is a cream disc, and the numbers stay, since a stop can be said ("guidance three").
- **The ends** are what a person would ask for: "Follow me", "Guide me". A speech bubble with a sample line per stop was tried and dropped (2026-12-29).
- The browser's own range input lies over the slider unseen, its thumb a section wide, so taps, drags, keys and screen readers work as on any slider.
- A low window (under 720px) puts the two questions side by side.

Settings' one-page setup form keeps its compact slider, with check-in timing beside it.

## Next and Begin

In the setup steps they are the sun (`.setup-footer .btn-begin` in `app-base.css`): yellow, gold and orange for Next, and for Begin one band more, the wordmark's coral, round the same three. The size is the same on every step; only the coral is new.

- **Phones**: a quarter of it, out of the bottom right corner, the word level with Back and the mic. It never covers the timer or the voice: `fitCorner` in `ui/src/setup-steps.ts` holds it to the room they leave.
- **Wide screens**: the whole disc, at the end of a row right under what is being picked: Back, the timer and voice where the step has them, the sun. There is no bottom bar; the mic keeps the window's corner, with the estimate or "Begin now" beside it.

Settings' one-page setup screen keeps its bar and the plain Begin Session button.

## The website

The site (`docs/css/style.css`, every page under `docs/` but `docs/app/`) is a landscape, top to bottom: sky, the three practices as hills, the land, and the footer's hills. The sky is the app's: in light, `--bg-primary` on `html` and the app's ten blue bands on `body::before`; in dark, plain dark with stars. Light has clouds (`docs/assets/sky-cloud.svg`, the ☁ art's white and shadow without its outline) and dark has stars, each shown by the theme's dual selectors near the top of the stylesheet.

- **Hills**: every crest is an inline `<svg class="ridge">` stretched to the window (`viewBox="0 0 390 100"`, `preserveAspectRatio="none"`), filled with its band's `--fill`. There are five curves, reused: `ridgePath` in `ts/ui/src/setup-hills.ts` draws them, from its three `RIDGES` and two more (`{ a1: 20, p1: 0.6, a2: 6, p2: 3 }`, `{ a1: 22, p1: 4.4, a2: 5, p2: 0.5 }`), each closed at `V86` rather than run down past the screen. A ridge rises above its band by 0.84 of `--ridge`, so the band carrying one needs that as `margin-top`, and the band above it needs room at its foot or the crest covers its words.
- **Home** (`docs/index.html`): the hero stands in the sky (`.hero-sky`, clouds and stars behind it), the orb with its two rings. "Three ways to practice" is `.hills`: the title in a strip of sky with the sun (`.sun`, the orb, as on the app's setup page), then Exploration, Felt sense and Noting as magenta, orange and gold hills (`--hill-1` to `--hill-3`, each with its own ink). Everything after them is inside `.land`, cream in light: the download band is the deeper `--land-2`, the FAQ comes back to `--land`, and the footer is plum (`--plum`) with a maroon hill behind it (`.ridge.back`), in both themes.
- **Other pages**: the title is in a band of sky (`.page-sky`, its art in `.sky-art`: a cloud or two, stars and the sun), the page is on the land (`.legal`, or `.evals` on the model evals page, whose shell is `ts/evals/site-page.template.html`), and it ends on the footer's two hills (`.land-foot`). The title's column stops short of the sun's outer ring, so a long title wraps rather than running into it; on a phone the band grows to put the sun under the title.
- **Type**: Fredoka (`--display`, a copy of the app's font in `docs/assets/fonts/`) for headings, the hills' names and buttons; the rest in the system font.

## Type

Headings, the names on cards and hills, and primary buttons are Fredoka (`--font-display`, `ui/src/assets/fredoka.woff2`, the latin subset, OFL), whose round ends match the wordmark. Everything that is read rather than glanced at stays in the system's font, and so does 中文. The setup steps' headings take `--heading`: the wordmark's maroon on light, a warm cream on dark.

## Credit glyph (☁)

☁ is the aloud cloud credit (`credit-rate.ts`, `RATE_EMOJI`). It's drawn by our own one-glyph font, `ui/src/assets/aloud-cloud.woff2`: a cloud of white puffs with sky blue in their shadows, a scalloped strip along the underside and a crescent where each puff sits in front of the next (the only cool color in the app), and an outline in the logo's colors, magenta underneath rising through orange to amber over the top, on a gradient that leans slightly left. The colors are in the font, so it looks the same on every platform, in both themes and inside a pink button, and `color` doesn't change it. It's a bitmap color font (sbix) on purpose: a layered-only one (COLR) made WebKit keep the old text color on everything after the ☁ when the theme switched. It carries COLR layers of the same art as well, because Firefox drops the bitmaps from a web font; WebKit and Chrome draw the bitmaps when both are there. The `@font-face` in `app-base.css` loads it for U+2601 only and puts it first in `--font`, so any ☁ in page text picks it up, including a `<select>`: the `@supports (appearance: base-select)` block in `app-base.css` has the browser draw the open menu in the page, themed, where the OS menu would use the system font and its solid cloud (Firefox and Safari before 27 still get that OS menu). Write it as a bare U+2601, never the emoji form ☁️ (U+FE0F), which lets the browser hand it to the system emoji font; `tests/credit-rate.test.ts` fails on one. An element that doesn't inherit `--font` (a bare `<button>`) gets the system glyph, so set `font-family: var(--font)` on it. To change the drawing or its colors, edit `scripts/assets/cloud-glyph-font.py` and rerun it. The same run writes `ui/src/assets/aloud-cloud.svg`, the cloud as a picture: use that, not a big text ☁, wherever it's shown large on its own (the "What are ☁?" dialog), because the font's largest bitmap is 96px.

## Tour popup styling

Two tours share the cards: the setup guide on the one-page setup screen (`tour/index-guide.ts`) and Settings' look round its sections (`tour/settings-tour.ts`), which sets nothing.

The cards are paper, as the setup steps' cards are: `--bg-note`, a 1.5px pink border, `--radius-card`, a flat 3px sticker shadow in `--border`, the heading in `--heading`. No glows and no soft shadows, here or on the spotlight.

1. **Spotlighted step** (highlights a UI element): `.tour-spotlight` is positioned over the target, a 2px pink outline whose `9999px` outer box-shadow dims everything else in `--tour-dim`: 55% black in dark, a deeper blue in light, where a grey over the sky reads dirty.
2. **Centered card** (no spotlight: the settings tour's first card, the setup guide's mic, voice and done cards; all carry the `tour-welcome` class): the overlay takes `.tour-overlay-flat`, the same `--tour-dim` as a flat fill, so stepping between a centered card and a spotlit one doesn't flash. The settings tour's first card opens on the hills in small (`.tour-has-art`; "The hills", above).

A centered card is a modal dialog (`holdPage` in `tour/index-guide.ts`): the rest of `<body>` is inert while it is up, which is also what keeps Begin's bar (above the overlay in z-order) from taking a click, and focus goes to the card itself, not its first choice. Closing the guide lands focus on the active mode tab (`landFocus`).

**Touch targets** are 44px under `pointer: coarse` (the last block of `app-base.css`). A control whose size is its look keeps it and takes an invisible `::after` box; add a new small control's class to that list. Selects and `.stepper` can't carry one and grow instead, except in the noting circle's rows.

**Where a tour card sits** (`tour/tour-common.ts`, `placeCard`, used by both the setup guide and the settings tour): under the box it is about, or, when it does not fit there (most sections on a phone), docked at the foot of the screen over the box's tail, which scrolls out from under it. It only reaches the box's top on a screen too short for both. On phone layouts the Begin bar is hidden while the setup guide spotlights a section (`body.guide-spotlit`), so the docked card takes its slot instead of stacking on it. Both tours re-render on a width change only: a soft keyboard or a mobile browser's URL bar resizes the height mid-step. The setup guide opens each section's `?` panel as it spotlights it, except in the phone apps on a tour read aloud (`showSection` in `tour/index-guide.ts`), where an open panel pushed the section's controls off the screen and the line says the same; the last card points at the `?` in words that read right either way ("to show more details"). On a phone tour not read aloud, while a panel runs the section on under the docked card, a chevron sits just above the card (`addMoreBelow`, `.tour-more-below`) until the page has been scrolled a few lines (`MORE_BELOW_SEEN_PX`). The person scrolls; a tap on the chevron jumps, with no animation, to the section's controls (the panel's next sibling), set just under the nav, or on by the room above the card where nothing follows the panel. Nothing scrolls by itself.

## Embers

Ambient floating particles. Palette per theme, defined in `ui/src/embers.ts`:

- **Light mode** (`EMBER_COLORS_LIGHT`), the petals kind: a leaf shape in magenta, pink, orange and gold, about three times an ember's size up to a lower cap (`PETAL_SIZE_SHARE`), turning as it goes, with no glow (`.ember-dot.is-petal`). They blow in over one side and the top and drift down across the screen, swaying, the same size all the way (`spawnPetal`); which side is picked per session. The egg's burst is a gust of them.
- **Dark mode** (`EMBER_COLORS_DARK`), the embers kind: amber/burnt-orange tones (`#e8a840`, `#d4873a`, `#c07830`, …). Avoid pale/cream yellows like `#fff4c0` - they read as white blobs against the dark bg. (These are the pre-rebrand ambers the "things to avoid" list warns off for UI chrome; on embers against a near-black bg they still read right, so they stayed.)
- **Rainbow mode** (`EMBER_COLORS_RAINBOW`): pastel rainbow cycle, untouched (paired with the rainbow easter-egg orb). The flight changes too: see the starfield below.

Halo derived per-ember via `hexGlow()`. In light only the rainbow's embers glow, by an `!important` amber box-shadow on `.ember-dot.is-ember`.

**Kinds** (`PARTICLE_KINDS` in `ui/src/particle-kinds.ts`): petals and embers are two of twelve. Each kind belongs to the day (light theme) or the night (dark), never both, except snow, which falls at night on a dark-blue banded sky (`nightSky`; "the night looks like a void" without one) and by day on a winter sky, a flat grey-blue over the day's bands that lets plain white snow read (no outline on the dots, no blue under the crystals). Day: petals, snow, rain (under a steel-blue overcast that deepens by level), leaves, dandelion seeds, bubbles. Night: embers, fireflies, meteors, string lights, sky lanterns, aurora. `AppSettings` keeps one choice per theme (`particlesDay`, `particlesNight`), "By season" by default (`seasonalKind`: the calendar, flipped for the southern hemisphere by the timezone, with meteors at the Perseids' and Geminids' peaks, lanterns over the lunar new year's fortnight, the aurora in March and September and lights the rest of December). The chip before the level (`emberKindButtonHTML`) shows the icon of what is on (the campfire's own while it is gazed at) and opens the same choice as a pop-out (`ui/src/particle-picker.ts`), with what can be gazed at under it: a pick there starts gazing, and a pick of what is gazed at now stops (`pickGaze` in `ui/src/gaze-object.ts`). Settings opens the same control over a cleared screen, with the theme beside it and gazing included, until Done (`ui/src/visuals-stage.ts`). A kind's flight is in `ui/src/particle-flights.ts` (each returns frames in screen pixels, which `launch` turns into the same flown span and `trackEmber` path as an ember, so the stir and the ebb work on every kind; bubbles, seeds and leaves fly only a straight `line` and give their sway to the dot, one period of keyframes repeating (`swayDot`), since WebKit pays for each keyframe of a flight as it sets out, and the same sway sampled through a whole flight, a hundred keyframes or more each, chopped the frames many times a second), the rain in `ui/src/particle-rain.ts` (one canvas, so the kind flies nothing, `density` 0: many fine, faint, slow streaks far off and fewer long, clear, fast ones near, each fading to its tail, on the session's slant and along the world's down on a tilted phone; far drops land higher up the water than near ones, and some leave a flat ring that widens and fades; twice as many per level (`RAIN_STEP`; 3x was too heavy), by the screen's area; a level change comes in from above or thins as drops land; a fast sweep is a gust that bends the rain near the pointer and springs back; the burst is an 8 s downpour), the aurora in `ui/src/particle-aurora.ts` (see the aurora below) and the sky's pieces (night and winter skies, overcast, stars, meteors, lights under the top bar) in `ui/src/particle-sky.ts`. `density` scales a kind's count and `burstMs` is how long its burst takes to clear: at most `MAX_BURSTS` (2) are on screen at once, and + at the egg's level shakes past that.  **Snow** (`spawnSnow` in `ui/src/particle-flights.ts`) falls in depth: the far flakes are soft round dots, small, slow and faint, and the nearest third or so (`CRYSTAL_DEPTH`) are six-sided crystals, each tumbling about an axis of its own so it turns edge-on now and then. The nearest dots are about as big as the smallest crystals, so the two meet without a seam. Its count goes up by 2.3 a level (`step`) rather than 3, since at 3 either level 1 was a few dots or level 3 a blizzard: 15/35/80/185 at the reference width. The burst is a flurry of both, blown across on the breeze.

**Dandelion seeds** (`spawnSeed` in `ui/src/particle-flights.ts`) cross on the breeze, tuft leading, in depth: the far ones smaller, slower and fainter. A tuft is few enough filaments (`SEED_FILAMENTS`) to stay open at its size; more ran together into a white parasol. A batch sets out over a whole flight, as the lanterns' does, or the seeds go over in one clump lap after lap, and a window wider than `SEED_REF_WIDTH` speeds them up, so none runs out of flight mid-screen. The burst (`blowSeeds`) is a head blown from low on the upwind side.

**Bubbles** (`spawnBubble` in `ui/src/particle-flights.ts`) rise from below the screen, wobbling a little side to side and carried on the breeze: the far ones small (10px), slow and fainter, a few near ones large (up to 44px). Each is a thin ring in a blue deep enough to hold on the pale day sky (`.bubble-ring`; white vanished), over a faint pastel tint of its own (`BUBBLE_TINTS`), with a white highlight arc at the top left and a smaller one opposite; each squashes and stretches slightly once a sway, in the same animation (`swayDot`). A batch sets out over half a flight, as the lanterns' does, so a level's worth does not rise as one cloud. A pointer or finger that reaches one pops it, however slowly it moves: the bubble is gone at once, a ring snaps outward with a few short dashes and is gone in `POP_MS` (`popBubble`), and `fitEmbers` sends another up from below in its own time. One passed near at speed is only stirred, so it bobs away, and a pointer resting where one rises leaves it be. Where each is comes from its own timing, as for the stir: `trackEmber` takes a `touched` callback, and the pointer's way since its last move, or a tap, is checked against those alone (`feelTouch`, `reaches`), so the other kinds pay nothing; a finger reaches a little past the edge (`FINGER_SLACK`). About one in ten (`BUBBLE_SELF_POP`) pops by itself high on the screen. The burst (`blowBubbles`) is a stream of 34 blown from a wand low on the upwind side, spreading and rising away. The count goes up by 2.3 a level (`step`), 8/18/40/93 at the reference width, and the calendar never picks them.

**Depth.** Each particle has a depth `z`. Near ones (`NEAR_DEPTH`) fly in `.ember-front`, a layer that rises over the orb while gazing, so snow can fall in front of the candle; the rest stay behind it in `.ember-container`. The night sky, stars, lights and rain are in `.ember-sky` under both.

**Fireflies** (`spawnFly` in `ui/src/particle-flights.ts`): few (`density` 0.5, so 2/5/14/41 at the reference width), each near or far, the far ones smaller, dimmer and slower. One wanders on a heading that turns smoothly and steers back from the edges, and glows every few seconds: a slow swell, a moment's hold and a longer fade (`GLOW_IN_S`, `GLOW_HOLD_S`, `GLOW_OUT_S`), never a blink, long enough that level 1's two keep a light showing most of the time. It sinks a little in the dark and rises in a short swoop while lit (`SWOOP_S`), the way real ones do; the light and the flight are one timeline, so each swoop comes with its glow, and it is dark as it sets out and as it ends. The burst (`fireflyWave`) brings out ten more, unlit, and one slow wave of light runs out from the middle through all of them, each glowing once as it passes.

**Sky lanterns** (`spawnLantern` in `ui/src/particle-flights.ts`) take about 40 seconds to cross the screen, ten times the stagger, so a batch (a session's first fill, or a level up) sets out over a whole flight instead: the first within the stagger and the rest one by one after it (`slot`, which `fitEmbers` passes through `spawnEmber`), so they rise scattered rather than in a row. Every one still sets out from below the screen. A far one is dimmer as well as smaller, each dims and shrinks as it rises away, and each paper's glow flickers on its own beat.

**Meteors** (`meteor` in `ui/src/particle-sky.ts`) fly over a field of stars (`stars`): five per ember count, most faint and small, a few bright with a little glow. Most are steady, the rest in two layers that breathe slowly out of step, and about one in twenty (`STAR_TWINKLE_SHARE`, ten at most) twinkles on its own, so the sky has a handful of animated layers rather than one per star. New stars fade in together in a layer of their own, and the ones no longer wanted, picked at random, move into one that fades out (`starBatch`), so a level or a kind changing never pops them. A meteor comes out of the shower's radiant above the screen, brightening and then fading over about a second, its thin tail drawn out behind a small bright head (the tail stretches by itself, or the head would be squashed with it); about one in eight is brighter and longer. Their rate per level is `METEOR_MEAN_S`, and the burst is a shower.

**String lights** (`lightsPlan` in `ui/src/particle-sky.ts`) hang from just under the top bar (`.nav`) and build up level by level, each level adding to what is already up and never moving it: one strand in shallow swags along the top; then down both sides to about halfway, a little in from each edge and slightly wavy; then the sides nearly to the controls at the foot, with a second top strand hung deeper behind the first, its bulbs smaller and dimmer; then fine fairy lights wound round the front strand. The number of swags and the bulbs' spacing go by the width, so a phone has two swags and its sides keep to the margin. The bulbs are the brand's magenta, amber and orange with a green and a blue (`BULBS`), crisp glass with a small flat halo, and a third of them brighten and dim slowly on their own (`glintSVG`); nothing blinks. A new piece unrolls down from its pins over a second (`LIGHTS_FADE_MS`) and one no longer wanted fades out; a kind or theme changing fades the lot, and the timer's ebb dims them. Each piece sways a hair, the pieces of one side and the fairy lights with what they are wound round in step (`swayOf`); a pointer or finger swept fast through a strand sets it swinging (`feel`), a swag sideways under its pins and a side, more stiffly, about its top. The burst (`chase`) sends one soft wave of light round the run, up the left, along the top and down the right, three times.

**The aurora** (`startAurora` in `ui/src/particle-aurora.ts`) hangs curtains of light across the upper sky, over the night sky and a modest field of steady stars (`AURORA_STARS` in `ui/src/embers.ts`), which dim where it is bright. Each curtain is a long ribbon on a slow, wandering, folding curve, brightest at its yellow-green hem and fading up through green and teal to violet in fine rays, which crowd and brighten where the curtain folds; every ray leans toward one point high above the screen, as perspective has it. Level 1 is one faint low arc, 2 one clear curtain with rays, 3 two more at other depths and the first taller, and the egg's level a fourth near the top, the rays converging higher up (a corona) and a soft rose fringe under the hems. Nothing strobes or pulses: each curtain breathes on two slow sines out of step, and the rays drift on a clock of their own. A level change eases over about two seconds, the timer's ebb dims it to nothing, and switching away fades it out over two seconds before its GL context is let go. A fast sweep through a curtain's light ripples it there (`feel`): a damped spring per stretch of curtain (`BINS`), coupled to its neighbours so the ripple travels a little and dies within a second or two; a slow pointer does nothing. A phone's tilt shears the rays to keep them to the world's up. The burst is a substorm (`substorm`): a soft wave of brightening runs along the curtains over several seconds while the rays lengthen, then settles. A fragment shader draws it at a fraction of the screen's resolution, finer across than down (`RES_X`, `RES_Y`) since the rays are near-upright, dithered against banding and scaled up by CSS; without WebGL, upright strips of one gradient on a small 2D canvas (`flatPainter`).  **How many** (`emberCount` in `ui/src/embers.ts`): level 1 is `EMBER_BASE` (3) at `EMBER_REF_WIDTH` (1100, about the desktop window as it is usually sized) and each level up multiplies it by `EMBER_STEP` (3), or by a kind's own `step` where that is too steep; other widths scale it linearly, clamped to `EMBER_SCALE_MIN`..`EMBER_SCALE_MAX` (0.5-1.6), never under one ember. The control has three levels (`EMBER_TOP_LEVEL`) and the easter egg a fourth: 2/5/14/41 on a 390px phone, 3/9/27/81 at the reference, and at most 5/14/43/130 on a wide window. A resize waits `EMBER_RESIZE_SETTLE_MS`, then `fitEmbers` starts or retires only the difference, so dragging a window never restarts them. `?emberRef=<px>` in a dev build swaps the reference width to compare densities.

**Changes show in seconds.** Every count change goes through `fitEmbers`, which starts or burns out only the difference and leaves the rest flying. New embers always set out from the source (the bottom, the orb, or off screen upwind for petals), all within `EMBER_STAGGER_MS`; they never appear in mid-air. One no longer wanted burns out where it is in `EMBER_BURNOUT_MS` (`retireEmber`), the biggest first, since a higher level's embers run bigger. That is why an ember is two elements (`emberSpan`): the `.ember` span flies, and the `.ember-dot` inside it is what shows and what burns out. The kinds of `ui/src/particle-flights.ts` have one more (`particle`): their `.ember` is a box for the stir to move, and the `.ember-fly` inside it flies (see Stirring). So a level up is a puff of new sparks under the ones already up, and a level down thins the field in place. Only a change of mode (`setRainbow`) or of theme (`recolorEmbers`), which changes the flight, burns the whole field out and starts another.

**Going out with the timer** (`emberEbbShare` in `ui/src/embers.ts`): over a countdown's last two minutes (`EMBER_EBB_SEC`, or a quarter of a short one) the embers burn out one by one, the last of them a few seconds (`EMBER_LAST_OUT_SEC`) before the end, so the screen is still when the time is up. The views hand `mountEmberContainer` the session's clock and it polls. The level and its flames are untouched: only the count flying changes. They stay out after the time is up, until the meditator has said more than `EMBER_RELIGHT_LINES` (2) lines past it (`emberLineSpoken`, called by the views as they log each line): the session is going on, so they come back. They also come back when the countdown is extended, replaced or cancelled, and a press on the control or a spoken "effects on" (or the kind's name) while they are out takes them back at once. Either way they are held (`holdEbb`) for the rest of that countdown.

**Starfield** (`spawnStarEmber` in `ui/src/embers.ts`): beside the rainbow orb (`setRainbow` is handed the orb) the embers stop rising and come out of it in every direction, the rising flight turned inside out: small and unlit on the orb's face (anywhere within `STAR_START_WITHIN` of its radius, and drawn over the orb: `.ember-container.over-orb` in `app-base.css`, which also puts them over the rest of the session, and back under a session overlay or the voice picker), growing, brightening (`STAR_LIT_BY`) and gathering speed (`STAR_EASING`) until they are past the screen's edge (`exitDistance`). Same count per level, same pace, and the stir and the timer's ebb work on them as on the others. Each flies once and `fitEmbers` starts the next from wherever the orb is by then, so a dragged orb takes its field with it. The fourth flame's burst (`burstEmbers`) comes out from behind the orb, in a layer of its own under it (`burstLayer`; started fully lit on the orb's face it looked wrong), 40-100% of the way to the screen's edge, burning out as it does from the bottom. Still only transform and opacity.

**Stirring** (`ui/src/ember-stir.ts`): a moving pointer drags the embers near its path along and curls the ones to either side away from it, and a phone moves them as if they floated in a cup of water: tilted they drift to the low side, moved they lag behind. Only the change from the pose the phone is held in pushes (`createSlosh`: a one-second baseline, a short smoothing, then a dead zone), so a tilt held still stops pushing, and a phone in a still hand moves nothing at all; the resting-hand test in `tests/embers-stir.test.ts` pins that. They coast to a stop under drag and stay where they were pushed, rising on from there; `STIR_MAX_OFFSET` caps how far repeated stirs can take one from its path. No control and no copy: it is found by playing. The rise animation is untouched. The stir writes the separate CSS `translate` property per ember, which composes with the animated `transform`, from a small drag step (`stepBody`). For the kinds of `ui/src/particle-flights.ts` it writes it on the box around the flying span (`.ember.is-box`, which keeps a layer of its own), not on the span: WebKit rebuilds an element's running animation, every keyframe, each time its `translate` is written, and a firefly's wandering flight has a hundred keyframes or more, so a sweep through them dropped most frames in the desktop app's engine. Where an ember is comes from its animation's own timing (`emberCenter` over the keyframes `spawnEmber` and `burstEmbers` pass to `trackEmber`), never from layout. A pushed ember's offset comes off in the faint ends of its flight (`quiet` in `spawnEmber`: under 2% opacity, the fade-out's last stretch or the fade-in's first), so each new flight runs its own path and nothing jumps on screen; `scheduleResets` sets one timer for the soonest of them, and a timer that comes late waits for the end of the next flight instead. The frame loop runs only while an ember is moving, and its listeners are passive ones on `window` (`pointermove`, `pointerdown` for a tap on a bubble, `touchmove`, `devicemotion`), so no tap or drag on the screen is taken from anything else. Touch uses `touchmove` because a drag's pointer events are cancelled the moment the browser takes the gesture as a scroll. Motion listens only on a coarse pointer and never asks permission, so Android's WebView gets it and iOS (which needs `DeviceMotionEvent.requestPermission()`) gets nothing yet; when it does, check the sign of `accelerationIncludingGravity` there, which iOS has reported reversed. The `STIR_*` and `SLOSH_*` constants at the top of the file are the tuning surface, each with what it does to the feel. Like the rise, it ignores `prefers-reduced-motion`: the level control is the way to calm them.

The level control at the bottom of the session view (`.ember-blocks` in `app-base.css`, markup from `emberBlocksHTML`) is a row of the flying kind's icon (`icon` in `PARTICLE_KINDS`), each a touch bigger than the last: outlined in `--text-muted` when off, its `.f` parts filled with `--ember-lit` when on. Each kind has its own `--ember-lit` (`lit`, light and dark); for embers it is a mid tone of `EMBER_COLORS_DARK` (`#e0a038`) in dark, a deeper amber than the light particles (`#e08a00`) in light so it holds against cream, and one color of the rainbow palette per level in rainbow mode (deepened in light). It is the one piece of chrome that takes the ember ambers, because it is the embers' own control.

## Easter eggs

The egg in the About box's header (`showEggs` in `ui/src/about.ts`) swaps the box for a numbered hint per egg, ticking off the ones found, and hatches (🐣) once all of them are. The list is `EGGS` in `ui/src/eggs.ts`, with each egg's `canFire` check: only eggs this device can fire are listed and counted. To add one: an entry there (its hint in English, with the zh in `i18n/zh.ts`) and a `markEggFound` call where it fires. Found ones are kept in localStorage (`aloud:eggsFound`; take that key out to find them all again). The first time each is found, the hatching sound plays (`playHatch` in `ui/src/sound-player.ts`): a shell tapped twice from inside, a pop and two small notes, under a second and a little quieter than the signature sounds. The last of them has the chick peeping at the end. An egg that talks says its piece first (`markEggFound`'s `after`), and the alien's comes between the session's opening sound and the first line. `ts/scripts/render-egg-sounds.mjs` writes the files. The dev-mode taps on the version line are not an egg. One egg reaches the facilitator: an English session read by one of the Mac's novelty voices is led in character (`NOVELTY_VOICE_NOTE` in `src/facilitation/novelty-voice.ts`, through `voicePromptNote` in `ui/src/voice-picker.ts`), and the note itself says to drop the act when stepping out applies. Where there is no Zarvox, the hosted voice XR-7 (`novelty` in `server/src/providers/voice-catalog.ts`) carries the same note as its `promptNote`, sits last in the picker and is never picked by itself, so that egg can fire anywhere aloud cloud does.

Two eggs live on the setup form's sweep cards (`ui/src/sweep-eggs.ts`). "A murder of crows": a participant given the crow sound in a noting circle that is then three or more crows and nobody else (`crowJoined`). The cards hop in turn with a caw each. Adding the fourth participant sends the same hop down the circle, faster and silent, gold to pink (`sweepWave`, the `.sweep-hop` animation on the `translate` property, so a ticked card's lift holds, its shadow reaching down as it rises); that one isn't listed as an egg. "All of the above": ticking all six vibes by hand (not a voice command or a restored setup) makes a vibraphone of them (`vibesEgg`). The hop goes up the six with a soft run of notes, C to C on a pentatonic scale so that no two clash, and then every tick and untick sounds its card's bar with a hop, until the cards have been left alone for 4 seconds. It changes nothing the setup means. Under reduced motion the notes play and nothing hops.

## Inline circled `?`

For body copy that references the page's info buttons (tour hints, welcome cards), use `<span class="info-btn-glyph">?</span>`. It's a non-interactive twin of `.info-btn` - same circled-question-mark look, but smaller, with `currentColor` border so it inherits the surrounding text color. Don't use `<strong>?</strong>` (forces line wrap with awkward bolding) or the real `.info-btn` (it's a button with cursor/hover; semantically wrong inline).

## Things to avoid

Beyond the don'ts in each section above:

- **Don't use `#f5f600`** (pure yellow) - it's green-leaning. Use `#ffd820` / `#f5d020` / `#e8b820` family.
- **Don't use the old warm ambers** (`#d4873a`, `#e8a840`, `#c07830`, etc.) **for UI chrome** - they predate the rebrand and don't match it. They remain correct for dark-mode embers, where they sit against a near-black bg, and for the lit flames of the ember level control (see Embers above).
