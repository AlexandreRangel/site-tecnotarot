# Dynamic deck music previews

How the live music of the four decks (Bauhaus, Gaia Goddesses, Pamela Colman Smith, Chinese) works on tecnotarot.com,
and the rules to follow when it is refreshed or a deck is added.

The site does not play a recording. It loads small samples and an orchestration file (`engine.json`) and plays the
composition live with Web Audio, following the same rules as the app. That is why it never repeats.

| File | Role |
| --- | --- |
| `js/audio.js` | Engine, playback state, buttons and FFT visualizers (`window.TecnoAudio`) |
| `js/decks-catalog.js` | Deck cards: button, FFT panel and volume for decks with `"liveMusic": true` in `data/decks.json` |
| `assets/audio/<deck>/` | `engine.json` + AAC samples of each deck |
| `scripts/build-deck-previews.mjs` | Exports a deck's web slice from the app's music pack |
| `tests/deck-music.test.mjs` | Automated tests, in a real browser |
| `tests/audio-fades.test.mjs`, `tests/fft-sparks.test.mjs` | Fades and sparks, without a browser (`tests/audio-harness.mjs`) |

## 1. Source and chapter selection

The source is the deck's published music pack in the app (`<pack>/music/engine.json` + `samples/`), at the version locked in
the app repository (`docs/deck-packs.lock.json`). Rules of composition: `docs/musica-ever-changing.md` in the app repository.

| Deck | Pack | Content version | Folder | Chapters | Samples | Size |
| --- | --- | --- | --- | --- | --- | --- |
| Bauhaus | `bauhaus` | 23 | `bauhaus-live` | 16 of 16 | 135 | 10.89 MB |
| Gaia Goddesses | `deusas-da-natureza-3d` | 28 | `gaia-live` | 8 of 16 | 93 | 9.27 MB |
| Pamela Colman Smith | `rws-pam-a` | 16 | `classic-live` | 8 of 16 | 100 | 9.47 MB |
| Chinese | `chinese` | 17 | `chinese-live` | 8 of 16 | 105 | 10.75 MB |

- Each pack has 8 musical themes in two variants (`_1`, `_2`). The web slice keeps **one chapter per theme** (`_1`), so
  every theme is present at about 9 MB per deck. Bauhaus samples are lighter, so its 16 chapters stay.
- Groups with `role: "card"` are dropped: they only sound with a card on the table.
- A sample is kept when some kept group uses its instrument and it is common to all chapters or belongs to a kept one.
- `engine.json` is reduced to the fields the web engine reads. Musical values are never edited by hand.

## 2. Sample conversion

AAC-LC, 128 kbps target, 48 kHz, original channel count, no metadata, index at the start of the file:

```
ffmpeg -v error -y -i in -vn -map_metadata -1 -c:a aac -b:a 128k -ar 48000 -movflags +faststart out.m4a
```

Loop points and gains (`loopStartSample`, `loopEndSample`, `gainDb`) come from the pack unchanged.

## 3. Lazy loading

1. **Page load: no audio request at all**, not even `engine.json`.
2. **Click:** the `AudioContext` is created and resumed synchronously inside the click (required by iOS), then `engine.json` loads.
3. **Chapter of the day** (section 4) is chosen. Only the samples that can sound in it are requested: about 47 to 57 files.
4. **First notes:** playback starts as soon as the identity (`base`) beds, pads and gestures are decoded. The rest of the day's
   samples follow in the background, six at a time, chapter samples before common ones.
5. **Next chapter:** its samples load about 45 s before the change, which only happens after 8 to 9 minutes.
6. Decoded audio is large, so only the current deck is kept in memory. Files stay in the browser's HTTP cache.

## 4. Chapter, key and starting note of the day

Same arithmetic as the app (FNV-1a 32 bits as seed, mulberry32 as generator), checked in the tests against the app's vectors:

- Ring: a shuffle of the chapters seeded with `"{deck}|{YYYY-MM-DD}|chapters"` (local date).
- Opening chapter: the earliest in the ring that has `opening` other than `false` and was not among yesterday's opening three.
- Key and starting degree: drawn with `"{deck}|{date}|opening|0"` inside `variety.opening`.

Everything after the opening is drawn at random, so two plays on the same day share chapter and key but not notes.

### Slow cycles (Bauhaus)

A deck with `cycles: true` in `DECKS` (`js/audio.js`) also follows the app's slow cycles, computed from the local date when the
session starts (`TecnoAudio.dayCycles`, same formulas as `docs/musica-ever-changing.md` in the app repository):

| Cycle | Source | What it changes |
| --- | --- | --- |
| 24 h | ring, key and starting degree of the day | order of the 16 chapters, opening |
| 48 h | tide: two days pull to opposite sides | period of the breathing (0.88 to 1.12), level of the landscape groups |
| Moon, 29.53 days | mean lunation | tempo, length of the rests (up to +10%), depth of the breathing (up to +15%) |
| Seasons | Sun's ecliptic longitude: solstices and equinoxes | tempo, balance between identity and landscape groups (up to 0.75 dB) |

They only slow down, soften or lengthen rests: never more notes, never louder. The same flag turns on the pack's `silence` block:
rests per group, number of active groups, lulls, breathing (`drift`), minimum gap between notes and `voice_cap`. The other decks do not
have the flag, so they sound as before.

## 5. Orchestration

- **Groups.** `base` groups always sound. `group` ones rotate in sections of 35 to 85 s with crossfades, respecting the
  `chapters` and `excludes` of each group. Each section also draws density, octave shift and progression start.
- **Layers.** `bed`, `eno_loops`, `chords`, `scatter`, `random_walk` and `pattern` (Euclidean rhythms).
- **Pitch.** Scale, key of the day, instrument range, `register` ceiling (high notes fold down an octave, a few pass, quieter
  and shorter) and `tuning` in cents. The nearest sample is resampled to the note.
- **Variety.** Minimum gap per family, no immediate repeat, cooldown per recording. Start holds apply to unpitched recordings only.
- **Chapters** last 8 to 9 minutes, change with a long crossfade and follow the ring of the day.

Preview adaptations, because a preview is short: identity loops enter within seconds, pitched notes skip the start holds, and
sessions open with a 6 s swell. Not carried over from the app: moving sources, the 2 h rest saved between visits (each visit opens
at the day's first chapter) and everything that depends on a card on the table. The rests and breathing plan and the slow
modulation cycles only run in decks with `cycles: true` (section 4).

## 6. Signal path and loudness

```
voice (envelope, low-pass, pan) -> group bus -> deck input
  sends: reverb (stereo impulse response from a fixed seed) and ping-pong delay -> deck input
deck input -> high-pass -> compressor -> makeup + trim -> EQ -> limiter -> soft clip -> opening swell
  -> play/pause fade -> user volume -> speakers
static preview file (reserve decks) -> play/pause fade of its own -> user volume
user volume -> channel splitter -> TWO AnalyserNodes, left and right (side branch: it only listens)
```

Master values come from `effects.master` in `engine.json`. Browser compressors add makeup gain of their own, so each
deck has a `trimDb` in `DECKS` (`js/audio.js`): Bauhaus -7.5, Gaia -9, Pamela Colman Smith -8.5, Chinese -10.

Reference: the previous Bauhaus preview measured -11.7 to -13.8 LUFS integrated at full volume. Every deck should stay
around that range (-10.5 to -14.5 LUFS depending on the chapter) with true peak below -3 dBTP. To calibrate, capture the
output at full volume for at least 45 s, on two or more dates per deck, and measure with `ffmpeg -af ebur128=peak=true`.

A session limits simultaneous notes with `max_voices`.

**Play and pause fades** (`PLAY_FADE`, at the top of `js/audio.js`). Every player has a gain of its own just for them, apart
from the opening swell and from the user volume, so the slider works as usual during a fade.

- Pause, or another player starting: a straight 2 s ramp from the current level to zero. Only then every node is stopped and
  disconnected. Until that moment the session goes on composing.
- Play: a 2 s ramp from silence, under the 6 s swell of section 5 (before, the swell alone reached -12 dB in 60 ms).
- Play during a fade-out: the pending stop is called off and the same session goes back up at once from its current level, at
  the same slope (from half way, 1 s). After the fade-out has ended, play starts a new session.
- The level is computed in JavaScript, because some browsers do not report `gain.value` during a ramp. An interrupted ramp
  follows its old line for 50 ms more before it turns, so there is no step.

## 7. Playback state

- One session plays at a time. Starting a deck fades the previous one out (section 6); one that is still loading is dropped at
  once. Sessions that fade out wait in `fading`, one per deck at most, with their own decoded samples: going back to one of
  them resumes it instead of starting a second copy.
- Buttons, labels and `aria-*` change on the click, not at the end of the fade.
- Every element with `data-music-deck="<id>"` controls and reflects the same session. The top Bauhaus button, the top FFT and
  the Bauhaus card are three views of one instance.
- `TecnoAudio.syncUi()` is the only place that writes labels, icons, `aria-pressed`, `aria-busy` and panel visibility. It runs on
  every state change, language change and catalog render.
- Only the deck that plays shows its FFT and, right below, its volume slider. After a pause they stay for the 2 s of the
  fade-out, with the bars following the sound down, unless another deck plays first. `syncUi()` toggles `is-visible` on `.sound-player` and
  `.deck-fft`; hidden sliders cannot take keyboard focus. The top player keeps its space, so the page does not move.
- There is one volume for every deck. All `.music-volume` sliders show and change it, so the two Bauhaus sliders match.
- Decks without `liveMusic` (hidden reserve tiers) may still use a static `audioPreview` file, with the same fades.
  `assets/audio/previews/bauhaus.m4a` is a spare: no page uses it. It is the `preview.m4a` of the current Bauhaus pack, lowered to
  about -17 LUFS like the other static files. Refresh it together with the pack.

## 8. FFT visualizers

- Every `canvas[data-fft-deck]` is a view. **One `AnalyserNode` per channel, one analysis pass per frame (one read
  of each), one `requestAnimationFrame` loop** feed all of them.
- Stereo: the left channel grows up from the horizontal center line and the right channel grows down. The small letters L (top) and
  R (bottom) are CSS pseudo-elements at the left of each half. They do not change sides in RTL languages.
- `fftSize` is 4096 (about 12 Hz per bin at 48 kHz), so each bar has bins of its own, down to the bass. The range is -100 to -15 dB.
- The panels are 1.5x the height of a two-line button: 109.32 px (top, from 768 px up), 99.89 px (top, below), 80.19 px (cards) and
  75.33 px (cards, up to 980 px). While the top one shows, the play button beside it grows to the same height; before that it
  keeps its own size, centered.
- Width of the top panel: below 600 px, 89 px (121 px on low-density screens); from 600 px, the room the button leaves,
  `clamp(262px, 100vw - 340px, 560px)`. The volume below it has the same width, 200 px at least. Screen widths can be
  fractional (767.3 px on some foldables), so a `max-width` query that pairs with `min-width: 768px` must say `767.98px`.
- Colors: each bar goes from orange at the center line to aquamarine (#7FFFD4) at full height, both up and down, so a short
  bar stays orange. Saturation falls linearly from 100% on the left to 80% on the right, in 12 vertical gradients per canvas,
  made once after each resize (never per frame).
- Bars are logarithmic bands from 45 Hz, spread mainly up to 4 kHz (Bauhaus) or 7 kHz (Gaia, Classic, Chinese). The last 7% of the bars cover the higher frequencies up to 16 kHz, preserving occasional high sounds. Bars use smooth automatic gain with fast attack and slower release, and are clamped inside the panel. The main display has 56 to 216 bars; deck displays have 40 to 144.
- The loop only runs with a playing deck (or one fading out, or bars still settling after it), a visible tab (`document.hidden`) and at least one
  of its canvases on screen (`IntersectionObserver`). Otherwise no frame is scheduled.
- Bars never touch the border: the space between the border and the bars, on the four sides, is at least the gap between two bars.
- Canvases use whole device pixels (`ResizeObserver`, up to 2x). No layout is read inside the loop.
- `prefers-reduced-motion`: four updates per second, no transitions, no sparks, and the fullscreen stars stand still.
- **Sparks**: small round glows (7% are 4-point stars) thrown from the tip of a bar by a note attack, bass included. None in the
  first 0.8 s of sound or in silence. They are drawn on the same canvas after the bars, on every FFT, from a fixed pool per canvas.
  All their settings are in `SPARKS`, at the top of `js/audio.js`.
  - *Room*: up to 24 alive, and 3 more for big peaks and moments in dense passages (27). Fullscreen (`SPARKS.fullscreen`): 27, and 30.
    One frequency region (12% of the width to each side of a peak) gets at most 40% of them, and the steady flow leaves the last 3
    places to regions without sparks, big peaks and moments. A spark past 70% of its life (50% for a big peak or a moment) no longer
    holds its place: when the room is over, the most faded one goes. So a full pool never stops the births.
  - *Richness*: the mean level of all the bands, without the user volume. From calm to rich music, the steady flow aims for 1.7 to 4
    births per second (never more than 2.5 to 6, plus 2 to 4 saved). Its threshold adapts to that.
  - *Moments*: when the whole spectrum jumps above its own last 0.15 s, 2 to 6 sparks are born together on the bars that rose most
    (fewer in calm music). They have a budget of their own (6, and 0.5 to 2.5 more per second), so the flow cannot use it up.
  - In fullscreen each spark draws its own fade time at birth, 100% to 130% of `fadeS`; the curve and the slower fade while the bar
    rings are the same everywhere.
- Canvases in the cards are decorative (`aria-hidden="true"`). The buttons carry the state and the localized label.
- A card's panel opens below its button, with the same width, only while that deck plays.
- **Fullscreen**: a click, tap, Enter or Space on an FFT that plays opens one overlay (`.fft-fullscreen`) whose canvas is one more view
  of the same engine, with bars of 3 CSS px and gaps of 2. Only the play/pause buttons pause. A click or tap, Escape or Back closes it
  (a history entry is pushed on open), and so does a pause or the end of its deck. The small FFTs are not drawn meanwhile. Desktop browsers also
  get `requestFullscreen()`; where it is refused, the overlay alone covers the page.
  Behind the bars, the same canvas draws stars that drift from left to right in four depth layers and twinkle (`STARS`, at the top
  of `js/audio.js`).

## 9. Copy

- Labels live in `i18n/<lang>.json`: `sound.playLive`, `sound.stopLive`, `decks.play*`, `decks.stop*`. All 32 languages change together.
- Describe the music as ever-changing, or as music that never repeats. `scripts/audit-i18n-seo.mjs` checks the vocabulary.

## 10. Refreshing or adding a deck

1. Check the pack version against the app's lock file.
2. Add the deck to `DECKS` in `scripts/build-deck-previews.mjs` if it is new, then run
   `node scripts/build-deck-previews.mjs <packs root> <deck>` (needs `ffmpeg`; only reads the packs).
3. New deck: add it to `DECKS` in `js/audio.js` (folder, labels, `trimDb`), set `"liveMusic": true` in `data/decks.json`, add the two labels in the 32 languages.
4. Calibrate `trimDb` (section 6).
5. Bump the `?v=` of the changed assets and run `node scripts/build-i18n-pages.mjs`.
6. Run `node --test tests/deck-music.test.mjs` (set `PLAYWRIGHT_PATH` and `CHROME_PATH` if they are not in the default
   locations) and `node scripts/audit-i18n-seo.mjs`.
