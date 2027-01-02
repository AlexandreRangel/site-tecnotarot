// Live deck music: one Web Audio engine for the four decks + FFT visualizers.
// Rules and architecture: docs/dynamic-music-previews.md
//
//   deck session (samples -> group buses -> deck master chain -> opening swell -> play/pause fade) -> user volume -> output
//   user volume -> channel splitter -> TWO AnalyserNodes, left and right (they only listen)
//
// Only one session plays at a time; one that was paused or replaced stays alive while it fades out (PLAY_FADE).
// All FFT canvases are drawn from a single analysis pass per frame (one read per channel), in a single
// requestAnimationFrame loop that only runs while there is something to see.
window.TecnoAudio = (() => {
  // trimDb: Web Audio's compressor/limiter differ from the app's offline-measured chain, so each deck's
  // makeup gain is trimmed to give the same loudness as the Bauhaus preview (measured, see the docs).
  // cycles: the deck follows the day, 48 h, Moon and season cycles and the pack's plan of rests and breathing.
  // kneeHz: up to here the FFT bars are spread evenly on a log scale; measured on the deck's own music (docs section 8).
  const DECKS = {
    bauhaus: { base: "/assets/audio/bauhaus-live/", trimDb: -7.5, kneeHz: 4000, cycles: true, labels: ["sound.playLive", "sound.stopLive"] },
    gaia: { base: "/assets/audio/gaia-live/", trimDb: -9, kneeHz: 7000, labels: ["decks.playGaia", "decks.stopGaia"] },
    classic: { base: "/assets/audio/classic-live/", trimDb: -8.5, kneeHz: 7000, labels: ["decks.playClassic", "decks.stopClassic"] },
    chinese: { base: "/assets/audio/chinese-live/", trimDb: -10, kneeHz: 7000, labels: ["decks.playChinese", "decks.stopChinese"] }
  };
  // ---- FFT sparks: the ONE place to tweak them (Alexandre, 31/12/2026). Used by every FFT: top, deck cards, fullscreen.
  // A spark is a small round glow (now and then a 4-point star) thrown from the tip of a bar by a note attack.
  // No attack, no spark: the rate below only decides how strong an attack has to be.
  // Three ways to be born: the steady flow (Rate), one very strong peak (Big peaks) and the whole music jumping (Moments).
  // Lengths and speeds are CSS px on a small FFT (scaleRefPx tall); taller canvases multiply them all by one scale.
  const SPARKS = {
    max: 24, // sparks alive at the same time on each FFT
    burst: 3, // extra ones, for big peaks and moments only, while many of them come close together (see "Big peaks")
    tones: ["#FFD86B", "#7FFFD4", "#7FE8FF", "#85FFB0"], // yellow, aqua, blue, green
    starChance: 0.07, // each new spark: chance to be the star below instead of the round dot
    shape: "M6 0C6.6 4.1 7.9 5.4 12 6C7.9 6.6 6.6 7.9 6 12C5.4 7.9 4.1 6.6 0 6C4.1 5.4 5.4 4.1 6 0Z", // 12 x 12 box

    // Richness: how full the spectrum is, whatever the user volume. It decides how lively the sparks are: every pair
    // [calm, rich] below goes from the first value to the second with it.
    richDb: [14, 32], // mean level of all the bands, in dB above the floor of the analyser: calm up to the first, rich from the second
    richRiseS: 0.2, // how fast it follows music that gets fuller...
    richFallS: 1.5, // ...and emptier

    // Rate: a steady flow while the music sounds, for common and big peaks together. The threshold moves by itself:
    // it goes up with each birth and slowly down between them, so it settles where the music gives `perSecond`.
    perSecond: [1.7, 4], // births per second it aims for (24 sparks that live 4 to 6 s: more than about 5 only fills the pool)
    maxPerSecond: [2.5, 6], // hard limit: each birth costs one token, and this many come back per second...
    tokens: [2, 4], // ...up to this many saved: the largest burst after a quiet stretch
    warmupS: 0.8, // sound heard before the first birth, to learn the level of each band (at the start everything jumps)

    // Birth
    thresholdDb: [3, 16], // limits of that threshold: how far a band must jump above its own recent level
    thresholdStartDb: 8, // where it starts
    thresholdFall: 2.5, // dB per second it goes down without births: higher = reacts sooner, less even
    minLevel: 0.15, // the bar must also be at least this tall (0..1), so faint noise never sparks
    trebleBias: 1, // chance of a birth = rareChance at the left (bass), up to 1 at the right: higher = more to the right
    rareChance: 0.45, // chance of a strong peak at the far left (bass)
    cooldownS: 0.14, // shortest time between two births (or groups of simultaneous births, see `together`)
    recentRiseS: 0.15, // how fast the "recent level" catches up with a louder sound...
    recentFallS: 0.6, // ...and how slowly it forgets it (slower = a trembling note does not spark again)
    attackWidth: 0.015, // part of the width that counts as the same attack around the bar that sparked

    // Spread over the frequencies. A region is the neighbourhood of a peak (one "mountain" of the spectrum): it may hold
    // several sparks, but never most of them, and some room is always kept for peaks in regions that have none.
    regionWidth: 0.12, // reach of a region to each side of the peak, as a part of the width
    regionShare: 0.4, // most sparks in one region, as a part of the room: 9 of 24 (10 of 27 while the burst is open; fullscreen: 10 of 27, 12 of 30)
    reserve: 3, // the last free places: only for regions without any spark, big peaks and moments
    // A spark that has lived this part of its life does not hold its place any more: when the room is over, the most faded
    // one goes. [for a common spark, for a big peak or a moment]: 0.7 has 19% of its light left, 0.5 has 38%.
    holdAge: [0.7, 0.5],
    together: 2, // sparks that one frame (a chord) may throw in the steady flow, each from a different peak

    // Big peaks: a very strong attack goes first. No chance, no cooldown, no reserve, only the tokens of the rate.
    // [far left (bass), far right (treble)]
    bigDb: [18, 18], // jump above the band's recent level
    bigLevel: [0.6, 0.55], // height the bar is heading to (0..1)
    bigWidth: 0.03, // part of the width that counts as the same big peak, on both channels
    bigHoldS: 0.25, // for this long after its spark, a big peak that keeps growing or ringing is still the same one
    denseS: 2, // memory of the dense passage detector...
    densePeaks: 5, // ...and how many big peaks and sparks of moments inside it open the `burst` room

    // Moments: the whole music jumps at once (a chord, a hit, an entry). Several sparks together, on the bars that rose
    // most. No threshold, no cooldown, no chance, no reserve, and a budget of its own, which the steady flow cannot use up.
    // What a moment spends does count for the flow, which rests after it.
    // The jump is the mean rise of all the bands above their own level of the last `momentBaseS`.
    momentBaseS: 0.15, // short, so in a dense passage each new jump counts, not only the first
    momentDb: 0.9, // smallest jump that is a moment...
    momentRatio: 1.7, // ...and it must also be this many times the usual movement of the music
    usualS: 1.5, // memory of that usual movement
    momentSparks: [2, 6], // sparks of the smallest moment, and of one `momentFull` times as strong
    momentFull: 2.5,
    momentCalm: 0.3, // part of them in calm music (always 1 at least); all of them in rich music
    momentEnd: 0.6, // a moment ends when the jump falls to this part of its top: the next one may come...
    momentMaxS: 0.25, // ...or after this long
    momentTokens: 6, // budget: sparks saved for moments, at most...
    momentPerSecond: [0.5, 2.5], // ...and how many come back per second. It keeps one long entry from filling the whole pool
    momentWidth: 0.05, // part of the width between two sparks of one moment, at least

    // Look
    sizePx: [4.5, 7], // smallest and largest spark...
    sizeScale: 0.5, // ...times this, for both shapes
    shrink: 0.25, // part of the size lost by the end of its life
    alpha: 1, // opacity at birth

    // Movement
    speedPerDb: 1.7, // push away from the tip, px per second for each dB of the attack
    maxAttackDb: 36, // stronger attacks do not push harder than this
    drag: 1.6, // deceleration: higher = stops sooner (total path = speed / drag)
    sideways: 0.35, // sideways part of the push, at most, to either side
    driftPx: 5, // own slow sway, px per second
    driftHz: 0.35, // sways per second

    // End
    fadeS: 4, // time to disappear
    fadeCurve: 1.4, // 1 = even fade; higher = fades more at the beginning
    ringingSlowdown: 0.35, // the fade is up to this much slower while its bar still rings (0 = never)

    // Scale of sizes and speeds: (canvas height / scaleRefPx) ^ scalePower, inside scaleRange
    scaleRefPx: 90,
    scalePower: 0.45,
    scaleRange: [0.9, 3.6],

    // Fullscreen only (MYS-162, 02/01/2027): these replace the values above; everything else is shared with the small FFTs
    fullscreen: {
      max: 27, // instead of 24
      burst: 3, // EXTRA ones, as above: 30 in all
      fadeExtra: 0.3 // each spark draws its own fade time at birth: fadeS x (1 + random 0..fadeExtra). 0 = all the same
    }
  };

  // ---- Stars behind the bars, fullscreen only: the ONE place to tweak them (Alexandre, 31/12/2026).
  // They drift from left to right, the near ones faster, and come back on the left. Reduced motion: they stand still.
  const STARS = {
    perMegaPx: 63.9, // stars per million CSS px: 20% more than the static dots before them (46 per 960 x 900 px)
    max: 900, // size of the fixed pool: enough for a 5120 x 2700 screen
    tones: ["#FFC14D", "#FFEBA0", "#C79EFF", "#F4E8C8"], // gold, light gold, violet, cream (the same as before)
    // From far to near. share: part of the stars; radiusPx and speedPx (per second): CSS px; alpha: brightest moment
    layers: [
      { share: 0.36, radiusPx: [0.45, 0.6], alpha: [0.35, 0.5], speedPx: 2 },
      { share: 0.3, radiusPx: [0.6, 0.8], alpha: [0.45, 0.62], speedPx: 4 },
      { share: 0.21, radiusPx: [0.85, 1.05], alpha: [0.55, 0.72], speedPx: 7.5 },
      { share: 0.13, radiusPx: [1.15, 1.35], alpha: [0.65, 0.82], speedPx: 13 }
    ],
    twinkle: 0.5, // part of the brightness lost at the dimmest moment
    twinkleS: [3.5, 9] // shortest and longest time of one twinkle
  };

  // ---- FFT resolution and fullscreen density: the ONE place to tweak them (Alexandre, 31/12/2026).
  // Fullscreen picks the first tier this device can hold. The dense one (barPx, gapPx) counts real screen pixels, so
  // the number of bars follows the screen: 2400 px / 5 = 479 bars. The last tier is for every other device.
  // 3 + 2 is the maximum density: thinner bars run together into one solid mass.
  // 4096 everywhere (85 ms window): lowest latency. On a plain log scale, 479 bars at 2400 px and 48 kHz have
  //   272 (Bauhaus) / 252 (other decks) bars narrower than one FFT bin; at 8192, 212 / 195.
  //   Giving the bass fewer bars (mainScale) separates them at 4096 too, so 8192 is not needed.
  const FFT_DENSITY = {
    fftSize: 4096, // every FFT: ~12 Hz per bin, 85 ms window
    tiers: [
      { name: "B", barPx: 3, gapPx: 2, fftSize: 4096 },
      { name: "C", pitchCssPx: 5 } // 3 CSS px bar + 2 CSS px gap, normal fftSize
    ],
    // Dense tier, powerful devices: a sharp screen, and enough cores or memory (browsers may not report the memory)
    minPixelRatio: 2.5,
    minCores: 8,
    minMemoryGb: 6,
    // Dense tier too: middle phones, such as iPhones (6 cores, no memory reported by Safari)
    middle: { minPixelRatio: 2, minCores: 6, minMemoryGb: 4 },
    maxBars: 1100, // a tier that would need more bars than this on a huge screen is skipped

    // Safeguard: after opening or turning, the frames are timed once; too many late ones step down from B
    // to C. Once, never back up; the page remembers it until it is reloaded.
    settleS: 0.7, // ignored first: the screen is still changing
    probeS: 1, // time measured
    lateMs: 24, // a frame is late when it comes this long after the one before...
    latePace: 1.5, // ...and also this many times slower than the page's own pace before opening (battery savers run at 30 fps)
    workMs: 10, // or when our own work in it takes this long
    lateShare: 0.3 // part of late frames that steps down
  };

  // ---- Fullscreen on phones that are held sideways while the system keeps the page upright (rotation lock):
  // the tilt sensor turns the canvas instead. Nothing here runs when the browser turns the page by itself.
  const FFT_TURN = {
    holdMs: 400, // the new position must last this long
    sidewaysDeg: 30, // turns when the phone is this close to exactly sideways...
    uprightDeg: 30, // ...and back when this close to upright; in between, nothing changes
    minTilt: 0.5, // 0 = lying flat, 1 = standing: below this there is no clear "up", so nothing changes
    turnMs: 280, // length of the turn (instant with reduced motion)
    easing: "cubic-bezier(0.3, 0, 0.2, 1)"
  };
  const NOTE_PC = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };

  // ---- Play and pause fades of everything that sounds: the ONE place to tweak them (MYS-162, 02/01/2027).
  // Play during a fade-out goes back up at once, from the level of that moment: from half way it takes half of `inS`.
  const PLAY_FADE = {
    outS: 2, // pause, or another player starts: down to silence, and only then the music really stops
    inS: 2, // play: from silence to full
    leadS: 0.05 // a ramp that is interrupted goes on for this long, so the turn has no step even if the audio thread is ahead
  };
  const MELODIC = new Set(["eno_loops", "random_walk", "chords", "scatter"]);

  // Shared output
  let ctx = null;
  let userVolumeGain = null;
  let volume = 0.5;
  let analysers = null; // [left, right]
  let splitter = null; // feeds them

  // Current session and the samples kept in memory (one deck at a time; a deck that fades out keeps its own until the end)
  let session = null;
  const fading = new Map(); // deckId -> session paused or replaced less than PLAY_FADE.outS ago, still sounding
  let tail = null; // the last of them: its FFT stays until it is silent or another deck plays
  let sampleCache = { deckId: null, buffers: new Map(), pending: new Map() };
  const manifests = new Map();
  const reverbIRs = new Map();

  // Static preview files (decks without live music): the one that plays, and the ones still fading out (src -> preview)
  let preview = null;
  const fadingPreviews = new Map();

  const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  // ---------------------------------------------------------------- helpers

  const dbToGain = (db) => Math.pow(10, (db || 0) / 20);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const mod = (a, n) => ((a % n) + n) % n;
  const between = (range, u = Math.random()) => range[0] + (range[1] - range[0]) * u;
  const oneOf = (list) => list[Math.floor(Math.random() * list.length)];

  function forceStereo(node) {
    try {
      node.channelCount = 2;
      node.channelCountMode = "explicit";
      node.channelInterpretation = "speakers";
    } catch {}
    return node;
  }

  // Same hash and generator as the app (FNV-1a 32 bits + mulberry32)
  function fnv1a32(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
    return h >>> 0;
  }

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------------------------------------------------------------- plan of the day (same rules as the app)

  function dateKey(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function chapterRing(deck, key, ids) {
    const out = [...ids];
    const rng = mulberry32(fnv1a32(`${deck}|${key}|chapters`));
    for (let i = 0; i < out.length; i++) {
      const j = i + Math.floor(rng() * (out.length - i));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // Today's ring, turned to the first chapter that may open and was not among yesterday's first three.
  function dailyChapters(deck, list, date = new Date()) {
    const ids = list.map((c) => c.id);
    if (!ids.length) return [];
    const opens = new Set(list.filter((c) => c.opening !== false).map((c) => c.id));
    const yesterday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1);
    const today = chapterRing(deck, dateKey(date), ids);
    const recent = chapterRing(deck, dateKey(yesterday), ids).slice(0, 3);
    let first = today.findIndex((id) => opens.has(id) && !recent.includes(id));
    if (first < 0) first = Math.max(0, today.findIndex((id) => opens.has(id)));
    return [...today.slice(first), ...today.slice(0, first)];
  }

  // Key and starting degree of the day, inside the options each deck allows.
  function dailyOpening(engine, date = new Date()) {
    const cfg = (engine.variety && engine.variety.opening) || {};
    const key = dateKey(date);
    const transpose = cfg.transpose || [0];
    const [lo, hi] = cfg.start_degree || [-2, 2];
    const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
    const rng = mulberry32(fnv1a32(`${engine.deck}|${key}|opening|0`));
    const uKey = rng();
    const uDegree = rng();
    const [a, b] = day % 2 === 0 ? [Math.ceil((lo + hi) / 2), hi] : [lo, Math.floor((lo + hi) / 2)];
    return { transpose: transpose[Math.floor(uKey * transpose.length)], startDegree: a + Math.floor(uDegree * (b - a + 1)) };
  }

  // Slow cycles of a local date, with the app's formulas and limits (MusicEverChanging): a 48 h tide, the mean
  // lunation and the Sun's ecliptic longitude (solstices and equinoxes). They only slow down, soften or lengthen
  // rests, so the music never gets busier or louder than written.
  const NO_CYCLES = { tempoMult: 1, restMult: 1, driftDepthMult: 1, driftPeriodMult: 1, baseGainDb: 0, groupGainDb: 0 };
  const LUNATION_DAYS = 29.530588853;
  const NEW_MOON_DAY = 10962 + (18 * 60 + 14) / 1440; // 2000-01-06 18:14 UTC, in days since 1970-01-01
  const J2000_DAY = 10957;

  function dayCycles(deck, date = new Date()) {
    const r6 = (x) => Math.floor(x * 1e6 + 0.5) / 1e6;
    const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
    const pull = fnv1a32(`${deck}|${Math.floor(day / 2)}|slow48`) / 4294967296;
    const tide = (mod(day, 2) === 0 ? 1 : -1) * (0.5 + 0.5 * pull);
    const moonPhase = mod((day + 0.5 - NEW_MOON_DAY) / LUNATION_DAYS, 1); // 0 new, 0.5 full
    const moonLight = (1 - Math.cos(2 * Math.PI * moonPhase)) / 2;
    const n = day - J2000_DAY;
    const g = ((357.528 + 0.9856003 * n) * Math.PI) / 180;
    // 0 March equinox, 90 June solstice, 180 September equinox, 270 December solstice
    const sunLongitude = mod(280.46 + 0.9856474 * n + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g), 360);
    const sunHeight = Math.sin((sunLongitude * Math.PI) / 180);
    return {
      date: dateKey(date), tide: r6(tide), moonPhase: r6(moonPhase), moonLight: r6(moonLight),
      sunLongitude: r6(sunLongitude), sunHeight: r6(sunHeight),
      tempoMult: r6(1 - 0.012 * (1 - moonLight) - (0.008 * (1 - sunHeight)) / 2),
      restMult: r6(1 + 0.1 * (1 - moonLight)),
      driftDepthMult: r6(1 + 0.15 * moonLight),
      driftPeriodMult: r6(1 + 0.12 * tide),
      baseGainDb: r6((-0.75 * (1 + sunHeight)) / 2),
      groupGainDb: r6((-0.75 * (1 - sunHeight)) / 2 - (0.5 * (1 - tide)) / 2)
    };
  }

  // ---------------------------------------------------------------- shared output

  function createAnalysers(fftSize) {
    return [0, 1].map((channel) => {
      const analyser = ctx.createAnalyser();
      analyser.fftSize = fftSize;
      analyser.smoothingTimeConstant = 0.45;
      analyser.minDecibels = -100;
      analyser.maxDecibels = -15;
      splitter.connect(analyser, channel);
      return analyser;
    });
  }

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      // Larger output buffers: music needs no low latency, and a busy phone is then less likely to stutter
      try { ctx = new AC({ latencyHint: "playback" }); } catch { ctx = new AC(); }
      ctx.addEventListener("statechange", wakeVisualizers);

      userVolumeGain = forceStereo(ctx.createGain());
      userVolumeGain.gain.value = volume;

      userVolumeGain.connect(ctx.destination);

      // Two AnalyserNodes, one per channel: post-master, post-volume, shared by every FFT.
      // They are a side branch that only listens: nothing in it reaches the output.
      splitter = ctx.createChannelSplitter(2);
      userVolumeGain.connect(splitter);
      analysers = createAnalysers(FFT_DENSITY.fftSize);
    }
    return ctx.state === "suspended" ? ctx.resume() : Promise.resolve();
  }

  // One volume for every deck: all the sliders show and change this same value
  function setVolume(value) {
    volume = value;
    if (userVolumeGain) userVolumeGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.05);
    syncVolumeSliders();
  }

  function syncVolumeSliders() {
    document.querySelectorAll(".music-volume").forEach((slider) => {
      if (Number(slider.value) !== volume) slider.value = String(volume);
    });
  }

  // ---------------------------------------------------------------- play and pause fades (parameters: PLAY_FADE)
  // A fader is a gain of its own, after everything else of its player and before the user volume, so it never meets
  // the opening swell nor the slider. Its level is computed here: some browsers do not report gain.value during a ramp.

  function createFader() {
    const node = forceStereo(ctx.createGain());
    node.gain.value = 0;
    return { node, points: [[0, 0]], timer: 0 }; // points: [time, level] of the ramp in course
  }

  function faderLevel({ points }, at) {
    let [t0, level] = points[0];
    for (const [t, v] of points.slice(1)) {
      if (at < t) return level + ((v - level) * Math.max(0, at - t0)) / (t - t0);
      t0 = t;
      level = v;
    }
    return level;
  }

  // Straight line from the level of this moment to `to`. `perStep`: `seconds` are for a whole 0..1, less for a part of it.
  function rampFader(fader, to, seconds, perStep) {
    const { gain } = fader.node;
    const now = ctx.currentTime;
    const turn = now + PLAY_FADE.leadS;
    const from = faderLevel(fader, turn);
    const end = perStep ? turn + Math.max(0.01, seconds * Math.abs(to - from)) : now + seconds;
    const points = [[now, faderLevel(fader, now)], [turn, from], [end, to]];
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(points[0][1], now);
    for (const [t, v] of points.slice(1)) gain.linearRampToValueAtTime(v, t);
    fader.points = points;
  }

  function fadeIn(fader) {
    clearTimeout(fader.timer); // a pause still on its way is called off
    rampFader(fader, 1, PLAY_FADE.inS, true);
  }

  // `done` runs once, in silence. Play again before that (fadeIn) and it never does.
  function fadeOut(fader, done) {
    clearTimeout(fader.timer);
    rampFader(fader, 0, PLAY_FADE.outS, false);
    const [end] = fader.points[fader.points.length - 1];
    fader.timer = setTimeout(() => {
      // The audio clock may run late (output just resumed): wait for it, once
      const left = ctx.state === "running" ? end - ctx.currentTime : 0;
      if (left > 0) fader.timer = setTimeout(done, left * 1000 + 40);
      else done();
    }, PLAY_FADE.outS * 1000 + 40);
  }

  // ---------------------------------------------------------------- deck master chain, reverb and delay

  function softClipCurve(ceiling) {
    const n = 2048;
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = ceiling * Math.tanh(x / ceiling);
    }
    return curve;
  }

  // Two strictly decorrelated exponential-decay channels, energy-normalized, with gentle HF damping
  function stereoReverbIR(t60, predelayMs) {
    const key = `${t60}|${predelayMs}`;
    if (reverbIRs.has(key)) return reverbIRs.get(key);
    const sr = ctx.sampleRate;
    const dur = clamp(t60, 2, 9.5);
    const pre = Math.floor((predelayMs / 1000) * sr);
    const total = Math.floor(dur * sr) + pre;
    const buf = ctx.createBuffer(2, total, sr);
    const decay = Math.log(1000) / dur; // -60 dB at t = t60
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      const rng = mulberry32(ch === 0 ? 0x51a7b3c1 : 0x8f2d9e47);
      let lp = 0;
      let energy = 0;
      for (let i = pre; i < total; i++) {
        const t = (i - pre) / sr;
        // Box-Muller Gaussian noise for smooth hall density
        const g = Math.sqrt(-2 * Math.log(Math.max(1e-6, rng()))) * Math.cos(2 * Math.PI * rng());
        lp += (0.35 + 0.45 * Math.exp(-t * 0.4)) * (g - lp);
        const s = lp * Math.exp(-decay * t);
        out[i] = s;
        energy += s * s;
      }
      const norm = energy > 0 ? 1 / Math.sqrt(energy) : 1;
      for (let i = pre; i < total; i++) out[i] *= norm;
    }
    reverbIRs.set(key, buf);
    return buf;
  }

  function filter(type, hz, q) {
    const f = forceStereo(ctx.createBiquadFilter());
    f.type = type;
    f.frequency.value = hz;
    if (q) f.Q.value = q;
    return f;
  }

  function chain(...nodes) {
    for (let i = 1; i < nodes.length; i++) nodes[i - 1].connect(nodes[i]);
    return nodes[nodes.length - 1];
  }

  function buildDeckGraph(engine, trimDb) {
    const fx = engine.effects || {};
    const rev = fx.reverb || {};
    const dly = fx.delay || {};
    const mst = fx.master || {};
    const beatS = 60 / (engine.tempo_bpm || 64);

    const input = forceStereo(ctx.createGain());

    const comp = forceStereo(ctx.createDynamicsCompressor());
    const c = mst.compressor || {};
    comp.threshold.value = c.threshold_dbfs ?? -25;
    comp.knee.value = c.knee_db ?? 6;
    comp.ratio.value = c.ratio ?? 2;
    comp.attack.value = (c.attack_ms ?? 30) / 1000;
    comp.release.value = (c.release_ms ?? 350) / 1000;

    // Layers sit around -35 dB; the pack's makeup brings them to -14 LUFS
    const makeup = forceStereo(ctx.createGain());
    makeup.gain.value = dbToGain((mst.makeup_db ?? 0) + trimDb);

    const eq = (mst.eq || []).map((band) => {
      const type = band.type === "low_shelf" ? "lowshelf" : band.type === "high_shelf" ? "highshelf" : "peaking";
      const f = filter(type, band.freq_hz || 1000, band.q);
      f.gain.value = band.gain_db || 0;
      return f;
    });

    const ceiling = (mst.limiter && mst.limiter.ceiling_dbfs) ?? -2.5;
    const limiter = forceStereo(ctx.createDynamicsCompressor());
    limiter.threshold.value = ceiling;
    limiter.knee.value = 3;
    limiter.ratio.value = 20;
    limiter.attack.value = ((mst.limiter && mst.limiter.attack_ms) ?? 1) / 1000;
    limiter.release.value = ((mst.limiter && mst.limiter.release_ms) ?? 200) / 1000;

    const clip = forceStereo(ctx.createWaveShaper());
    clip.curve = softClipCurve(dbToGain(ceiling));
    clip.oversample = "2x";

    const swell = forceStereo(ctx.createGain());
    const fader = createFader();

    chain(input, filter("highpass", mst.highpass_hz || 70, 0.707), comp, makeup, ...eq, limiter, clip, swell, fader.node, userVolumeGain);

    // Reverb: 4th-order high-pass send -> stereo hall IR -> low-pass return
    const reverbSend = forceStereo(ctx.createGain());
    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = stereoReverbIR(rev.t60_s || 7, rev.predelay_ms ?? 18);
    const reverbReturn = forceStereo(ctx.createGain());
    reverbReturn.gain.value = dbToGain(rev.return_db ?? -1);
    const revHp = rev.send_highpass_hz || 220;
    chain(reverbSend, filter("highpass", revHp, 0.707), filter("highpass", revHp, 0.707), convolver,
      filter("lowpass", rev.return_lowpass_hz || 6500, 0.707), reverbReturn, input);

    // True L/R ping-pong delay: left tap -> right tap -> left tap
    const delaySend = forceStereo(ctx.createGain());
    const dlyHp = dly.highpass_hz || 220;
    const time = clamp((dly.time_beats || 0.3477) * beatS, 0.05, 1.9);
    const feedback = clamp(dly.feedback ?? 0.55, 0, 0.88);
    const tap = () => {
      const d = ctx.createDelay(2);
      d.delayTime.value = time;
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = dly.lowpass_hz || 2800;
      const fb = ctx.createGain();
      fb.gain.value = feedback;
      chain(d, lp, fb);
      return { d, lp, fb };
    };
    const left = tap();
    const right = tap();
    const merger = ctx.createChannelMerger(2);
    const delayReturn = forceStereo(ctx.createGain());
    delayReturn.gain.value = 0.85;
    chain(delaySend, filter("highpass", dlyHp, 0.707), filter("highpass", dlyHp, 0.707), left.d);
    left.fb.connect(right.d);
    right.fb.connect(left.d);
    left.lp.connect(merger, 0, 0);
    right.lp.connect(merger, 0, 1);
    chain(merger, delayReturn, input);

    return {
      input, reverbSend, delaySend, swell, fader,
      dispose() {
        fader.node.disconnect();
        right.fb.disconnect(); // opens the feedback loop so the graph can be collected
        left.fb.disconnect();
      }
    };
  }

  // ---------------------------------------------------------------- samples (lazy: nothing before the first click)

  function loadManifest(deckId) {
    if (!manifests.has(deckId)) {
      const p = fetch(DECKS[deckId].base + "engine.json").then((r) => {
        if (!r.ok) throw new Error(`engine.json: ${r.status}`);
        return r.json();
      });
      p.catch(() => manifests.delete(deckId)); // a failed download can be retried with another click
      manifests.set(deckId, p);
    }
    return manifests.get(deckId);
  }

  function useSampleCache(deckId) {
    // Decoded PCM is heavy: only the current deck stays in memory (the browser's HTTP cache keeps the files)
    if (sampleCache.deckId !== deckId) sampleCache = { deckId, buffers: new Map(), pending: new Map() };
    return sampleCache;
  }

  function loadSample(cache, file) {
    if (cache.buffers.has(file)) return Promise.resolve();
    if (!cache.pending.has(file)) {
      const p = fetch(DECKS[cache.deckId].base + file)
        .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(String(res.status)))))
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => { cache.buffers.set(file, buf); })
        .catch(() => {})
        .finally(() => cache.pending.delete(file));
      cache.pending.set(file, p);
    }
    return cache.pending.get(file);
  }

  async function loadSamples(s, files, concurrency = 6) {
    const queue = [...new Set(files)].filter((f) => !s.cache.buffers.has(f));
    await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length && !s.stopped) await loadSample(s.cache, queue.shift());
    }));
  }

  // ---------------------------------------------------------------- deck session (one play → one stop)

  const groupPlaysIn = (g, chapterId) => !g.chapters || g.chapters.includes(chapterId);

  // Samples that can sound in a chapter: identity ones plus the chapter's own, of the groups the chapter allows
  function samplesForChapter(engine, chapterId) {
    const insts = new Set(engine.groups.filter((g) => groupPlaysIn(g, chapterId)).flatMap((g) => g.layers.flatMap((l) => l.instruments || [])));
    return engine.samples.filter((s) => insts.has(s.instrument) && (!s.chapters || s.chapters.includes(chapterId)));
  }

  // What must be decoded before the first note: the identity beds, pads and gestures. Everything else follows in
  // the background (chapter samples first: the pack holds them for the first seconds anyway).
  function splitForStart(engine, daySamples) {
    const first = new Set();
    for (const g of engine.groups) {
      if (g.role !== "base") continue;
      for (const l of g.layers) {
        if (l.type === "scatter") continue;
        const own = daySamples.filter((s) => !s.chapters && l.instruments.includes(s.instrument));
        for (const s of l.type === "bed" && own.length ? [oneOf(own)] : own) first.add(s.file);
      }
    }
    const rest = daySamples.filter((s) => !first.has(s.file));
    return {
      first: [...first],
      rest: [...rest.filter((s) => s.chapters), ...rest.filter((s) => !s.chapters)].map((s) => s.file)
    };
  }

  function createSession(deckId) {
    return {
      deckId, engine: null, graph: null, buses: new Map(), gates: new Map(), cache: useSampleCache(deckId),
      loading: true, playing: false, stopped: false,
      timers: new Set(), nodes: new Set(), voices: 0,
      chapters: [], chapterPos: 0, chapterId: null, dayFiles: new Set(),
      active: new Set(), density: 0.75, octaveShift: 0, rotation: 0, sectionTimer: null,
      transpose: 0, startDegree: 0, cycles: NO_CYCLES, rests: null,
      holds: new Map(), familyLast: new Map(), familySample: new Map(), recordings: new Map()
    };
  }

  function later(s, fn, ms) {
    const id = setTimeout(() => {
      s.timers.delete(id);
      if (s.playing) fn();
    }, Math.max(20, ms));
    s.timers.add(id);
    return id;
  }

  function samplePool(s, inst) {
    return s.engine.samples.filter((x) =>
      x.instrument === inst && (!x.chapters || x.chapters.includes(s.chapterId)) && s.cache.buffers.has(x.file));
  }

  function nearestSample(pool, midi) {
    let best = null;
    for (const x of pool) if (!best || Math.abs(x.root - midi) < Math.abs(best.root - midi)) best = x;
    return best;
  }

  // Start holds and family gaps (pack `variety`): true when the instrument may sound now.
  // A preview is short, so pitched notes skip the start holds: there is melody from the first seconds.
  function varietyAllows(s, inst, pitched) {
    const now = performance.now();
    if (!pitched && now < (s.holds.get(inst) || 0)) return false;
    const fam = familyOf(s, inst);
    if (fam && now - (s.familyLast.get(fam.id) ?? -Infinity) < (fam.min_gap_s || 0) * 1000) return false;
    return true;
  }

  function familyOf(s, inst) {
    const families = (s.engine.variety && s.engine.variety.families) || [];
    return families.find((f) => f.instruments.includes(inst));
  }

  // Unpitched recordings: no immediate repeat and a cooldown per recording
  function pickVariant(s, inst, pool) {
    const fam = familyOf(s, inst);
    if (!fam) return oneOf(pool);
    const now = performance.now();
    let options = pool;
    if (fam.sample_cooldown_s) {
      options = options.filter((x) => now - (s.recordings.get(x.id) ?? -Infinity) >= fam.sample_cooldown_s * 1000);
    }
    if (fam.no_repeat && options.length > 1) options = options.filter((x) => x.id !== s.familySample.get(fam.id));
    return options.length ? oneOf(options) : null;
  }

  function noteVariety(s, inst, sample) {
    const fam = familyOf(s, inst);
    if (!fam) return;
    const now = performance.now();
    s.familyLast.set(fam.id, now);
    s.familySample.set(fam.id, sample.id);
    s.recordings.set(sample.id, now);
  }

  function degreeToMidi(s, layer, degree, octave) {
    const scale = s.engine.scales[s.engine.key.mode];
    const turns = Math.floor(degree / scale.length);
    const shift = MELODIC.has(layer.type) ? s.octaveShift : 0;
    const root = mod((NOTE_PC[s.engine.key.root] ?? 0) + s.transpose, 12);
    return 12 * (octave + shift + 1 + turns) + root + scale[mod(degree, scale.length)];
  }

  function tuningCents(s, midi) {
    const t = s.engine.tuning;
    return t && t.cents && t.cents.length ? t.cents[mod(midi - t.tonic_pc, 12)] || 0 : 0;
  }

  function track(s, src, nodes) {
    s.voices++;
    s.nodes.add(src);
    src.onended = () => {
      s.voices--;
      s.nodes.delete(src);
      for (const n of nodes) n.disconnect();
    };
  }

  // Voice tail shared by notes and beds: low-pass, pan, group bus, and pre-pan, post-envelope effect sends
  function connectVoice(s, group, layer, env, pan, monoTail) {
    const nodes = [env];
    let out = env;
    if (layer.lowpass_hz && layer.lowpass_hz < 18000) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = layer.lowpass_hz;
      lp.Q.value = 0.707;
      env.connect(lp);
      out = lp;
      nodes.push(lp);
    }
    if (pan == null) {
      out.connect(s.buses.get(group.id)); // mono source on both channels
    } else {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      chain(out, panner, s.buses.get(group.id));
      nodes.push(panner);
    }
    const rev = s.engine.effects && s.engine.effects.reverb;
    const sends = [
      [Math.max(layer.reverb_send || 0, monoTail ? (rev && rev.mono_tail_send) || 0 : 0), s.graph.reverbSend],
      [layer.delay_send || 0, s.graph.delaySend]
    ];
    for (const [amount, bus] of sends) {
      if (amount <= 0.001) continue;
      const send = ctx.createGain();
      send.gain.value = Math.min(1, amount);
      chain(out, send, bus);
      nodes.push(send);
    }
    return nodes;
  }

  // Level of a group under the slow cycles: identity against landscape groups, only ever down
  const cycleDb = (s, group) => (group.role === "base" ? s.cycles.baseGainDb : s.cycles.groupGainDb);

  // ---------------------------------------------------------------- rests and breathing (pack `silence`)

  // Live version of the app's silence plan: each group plays, rests and breathes on its own; at most `active`
  // landscape groups at once; short lulls keep only the identity; never quiet for longer than `max_quiet_s`.
  function startRests(s) {
    const cfg = s.engine.silence;
    const drift = cfg.drift;
    const nextRest = (c, from) => {
      if (!c.rest_prob) return [Infinity, Infinity];
      let at = from;
      do at += between(c.play_s); while (Math.random() >= c.rest_prob);
      return [at, at + between(c.rest_s) * s.cycles.restMult];
    };
    s.rests = new Map(s.engine.groups.map((g) => {
      const c = (cfg.groups && cfg.groups[g.id]) || (cfg.roles && cfg.roles[g.role]) || {};
      return [g.id, {
        cfg: c, role: g.role, bus: s.gates.get(g.id), rest: nextRest(c, 0), woken: false, on: false, open: null, gate: 1, lastNote: -Infinity,
        fadeIn: c.fade_in_s ?? cfg.fade_in_s ?? 3, fadeOut: c.fade_out_s ?? cfg.fade_out_s ?? 6,
        depth: drift ? drift.depth_db * s.cycles.driftDepthMult : 0,
        period: drift ? between(drift.period_s) * s.cycles.driftPeriodMult : 1, phase: Math.random()
      }];
    }));
    const lullFrom = (t) => { const at = t + between(cfg.lull.gap_s); return [at, at + between(cfg.lull.len_s)]; };
    let lull = cfg.lull ? lullFrom(0) : null;
    const activePhase = Math.random();
    const start = ctx.currentTime;
    let last = 0;
    let quiet = 0;
    const tick = () => {
      const t = ctx.currentTime - start;
      const dt = t - last;
      last = t;
      if (lull && t >= lull[1]) lull = lullFrom(t);
      const inLull = Boolean(lull && t >= lull[0]);
      const wake = !inLull && cfg.max_quiet_s != null && quiet >= cfg.max_quiet_s;
      const candidates = [];
      for (const [id, g] of s.rests) {
        while (t >= g.rest[1]) {
          g.rest = nextRest(g.cfg, g.rest[1]);
          g.woken = false;
        }
        const member = s.active.has(id);
        const resting = t >= g.rest[0];
        if (resting && wake && member && g.role !== "base") g.woken = true;
        g.want = member && (!resting || g.woken) && !(inLull && !(cfg.lull.keep_roles || ["base"]).includes(g.role));
        if (g.want && g.role !== "base") candidates.push(g);
      }
      if (cfg.active) {
        const { min, max, period_s: period } = cfg.active;
        const wave = 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period + activePhase));
        const cap = Math.min(max, min + Math.floor(wave * (max - min + 1)));
        candidates.sort((a, b) => Number(b.on) - Number(a.on)).slice(cap).forEach((g) => { g.want = false; });
      }
      quiet = candidates.some((g) => g.want) ? 0 : quiet + dt;
      for (const g of s.rests.values()) {
        const target = g.want ? 1 : 0;
        g.open = g.open == null ? target : g.open + clamp(target - g.open, -dt / g.fadeOut, dt / g.fadeIn);
        g.on = g.want;
        g.gate = (1 - Math.cos(Math.PI * g.open)) / 2;
        const breath = (-g.depth * (1 - Math.cos(2 * Math.PI * (t / g.period + g.phase)))) / 2;
        g.bus.gain.setTargetAtTime(g.gate * dbToGain(breath), ctx.currentTime, 0.15);
      }
      later(s, tick, 250);
    };
    tick();
  }

  // A resting group composes nothing, notes of a group keep a minimum distance, and few notes overlap
  function restsAllow(s, group, layer) {
    if (!s.rests) return true;
    const cfg = s.engine.silence;
    const g = s.rests.get(group.id);
    if (g.gate < (cfg.gate_floor ?? 0.05)) return false;
    if (cfg.voice_cap && s.voices >= cfg.voice_cap) return false;
    if (layer.type === "chords") return true;
    return ctx.currentTime - g.lastNote >= (g.cfg.min_gap_s || 0);
  }

  // One note (dur in seconds) or one-shot recording (dur null)
  function playVoice(s, group, layer, inst, { midi = null, detune = 0, velocity, dur = null, pan = 0, extraDb = 0, delay = 0 }) {
    if (!s.playing || !s.active.has(group.id) || s.voices >= (s.engine.max_voices || 24)) return;
    const pool = samplePool(s, inst);
    if (!pool.length || !varietyAllows(s, inst, midi != null) || !restsAllow(s, group, layer)) return;

    const ins = s.engine.instruments[inst] || {};
    let sample;
    let rate = 1;
    if (midi != null) {
      let m = midi;
      if (ins.range) {
        while (m < ins.range[0]) m += 12;
        while (m > ins.range[1]) m -= 12;
      }
      const reg = s.engine.register;
      if (reg && m >= reg.ceiling_midi) {
        if (Math.random() < reg.rare_prob && m <= reg.rare_max_midi) {
          extraDb += reg.rare_db;
          if (dur != null) dur = Math.min(dur, reg.rare_max_dur_s);
        } else {
          while (m >= reg.ceiling_midi) m -= 12;
        }
      }
      sample = nearestSample(pool, m);
      rate = Math.pow(2, (m - sample.root + tuningCents(s, m) / 100) / 12);
    } else {
      sample = pickVariant(s, inst, pool);
      rate = Math.pow(2, detune / 12);
    }
    if (!sample) return;
    noteVariety(s, inst, sample);
    if (s.rests && layer.type !== "chords") s.rests.get(group.id).lastNote = ctx.currentTime;

    const buf = s.cache.buffers.get(sample.file);
    const db = (layer.gain_db || 0) + (ins.gain_db || 0) + (sample.gainDb || 0) + cycleDb(s, group) + extraDb;
    const level = clamp(velocity * dbToGain(db), 0.0001, 1.5);
    const limit = s.engine.pan_limit ?? 0.8;
    const at = ctx.currentTime + delay;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const loops = dur != null && ins.sustainLoop && sample.loopEndSample > sample.loopStartSample;
    if (loops) {
      src.loop = true;
      src.loopStart = sample.loopStartSample / sample.sampleRate;
      src.loopEnd = sample.loopEndSample / sample.sampleRate;
    }
    const natural = buf.duration / rate;
    const hold = dur == null ? natural : dur;
    const release = dur == null ? 0 : Math.max(0.06, ins.release_s ?? 1);
    const end = loops ? hold + release : Math.min(natural, hold + release);
    const attack = Math.min(Math.max(0.005, layer.attack_s ?? ins.attack_s ?? 0.005), Math.min(hold, end) * 0.5);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0, at);
    env.gain.linearRampToValueAtTime(level, at + attack);
    if (hold < end) {
      env.gain.setValueAtTime(level, at + hold);
      env.gain.linearRampToValueAtTime(0, at + end);
    }

    src.connect(env);
    track(s, src, [src, ...connectVoice(s, group, layer, env, ins.lowsCentered ? 0 : clamp(pan, -limit, limit), true)]);
    src.start(at);
    src.stop(at + end + 0.05);
  }

  const FADE_CURVE = Float32Array.from({ length: 33 }, (_, i) => Math.sin((i / 32) * Math.PI / 2));

  // Endless bed: three decorrelated chains (both channels, left, right) of overlapping equal-power segments
  function startBed(s, group, layer) {
    const width = layer.width ?? 0.5;
    const inst = layer.instruments[0];
    const ins = s.engine.instruments[inst] || {};
    const routes = [[null, Math.sqrt(1 - width / 2)], [-1, Math.sqrt(width / 2)], [1, Math.sqrt(width / 2)]];
    for (const [pan, share] of routes) {
      let nextAt = 0;
      const tick = () => {
        const pool = s.active.has(group.id) ? samplePool(s, inst) : [];
        if (!pool.length) {
          nextAt = 0;
          later(s, tick, 1000);
          return;
        }
        const sample = oneOf(pool);
        const buf = s.cache.buffers.get(sample.file);
        const offset = (Math.random() * buf.duration) / 3;
        const length = buf.duration - offset;
        const xf = Math.min(layer.crossfade_s ?? 3, length / 4);
        const at = Math.max(ctx.currentTime + 0.02, nextAt);
        const level = share * dbToGain((layer.gain_db || 0) + (ins.gain_db || 0) + (sample.gainDb || 0) + cycleDb(s, group));
        const env = ctx.createGain();
        const up = FADE_CURVE.map((v) => v * level);
        env.gain.setValueAtTime(0, ctx.currentTime);
        // The opening envelope already fades the session in, so the very first segment does not fade again
        env.gain.setValueCurveAtTime(up, at, nextAt ? xf : Math.min(xf, 0.6));
        env.gain.setValueCurveAtTime(up.slice().reverse(), at + length - xf, xf);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(env);
        track(s, src, [src, ...connectVoice(s, group, layer, env, pan, false)]);
        s.voices--; // beds are continuous and few: they do not compete with notes for the voice limit
        const ended = src.onended;
        src.onended = () => { s.voices++; ended(); };
        src.start(at, offset);
        nextAt = at + length - xf;
        later(s, tick, (nextAt - ctx.currentTime - 0.5) * 1000);
      };
      tick();
    }
  }

  // Slow pan movement of a layer (evaluated at note onset)
  function layerPan(layer) {
    const ap = layer.autopan;
    const move = ap && ap.depth && ap.period_s ? ap.depth * Math.sin(2 * Math.PI * (ctx.currentTime / ap.period_s + (ap.phase || 0))) : 0;
    return (layer.pan || 0) + move;
  }

  const spread = (amount) => (Math.random() * 2 - 1) * amount;

  function startLayer(s, group, layer) {
    const beatS = 60 / s.engine.tempo_bpm / s.cycles.tempoMult;
    const insts = layer.instruments || [];
    if (!insts.length) return;
    const velocity = () => between(layer.velocity || [0.5, 0.9]);
    const restProb = () => clamp(1 - (1 - (layer.rest_prob ?? 0.5)) * s.density, 0, 1);
    const [k, n, rot] = [...(layer.euclid || []), 0, 0, 0];
    const euclidHit = (i) => n > 0 && (mod(i + rot, n) * k) % n < k;

    if (layer.type === "bed") {
      startBed(s, group, layer);
    } else if (layer.type === "eno_loops") {
      for (const v of layer.voices || []) {
        const period = (v.period_s * 1000) / s.cycles.tempoMult;
        const tick = () => {
          if (Math.random() < clamp((layer.play_prob ?? 1) * s.density, 0, 1)) {
            playVoice(s, group, layer, insts[0], {
              midi: degreeToMidi(s, layer, v.degree, layer.octave ?? 4), velocity: velocity(), dur: layer.dur_s ?? 4,
              pan: layerPan(layer) + spread(layer.pan_jitter ?? 0.1)
            });
          }
          later(s, tick, period);
        };
        // Identity loops enter within seconds, so a preview has notes right away; the others anywhere in their period
        later(s, tick, group.role === "base" ? 1400 * layer.voices.indexOf(v) + Math.random() * 2500 : Math.random() * period);
      }
    } else if (layer.type === "chords") {
      const chordS = (layer.bars_per_chord ?? 4) * s.engine.beats_per_bar * beatS;
      const prog = layer.progression || [];
      const voicing = layer.voicing || [0, 2, 4];
      if (!prog.length) return;
      let i = 0;
      const tick = () => {
        const degree = layer.random_order ? oneOf(prog) : prog[(i + Math.floor(s.rotation * prog.length)) % prog.length];
        i++;
        voicing.forEach((step, j) => {
          if (Math.random() >= clamp((layer.note_prob ?? 1) * s.density, 0, 1)) return;
          const side = voicing.length > 1 ? (layer.voice_pan_spread || 0) * (-1 + (2 * j) / (voicing.length - 1)) : 0;
          playVoice(s, group, layer, insts[0], {
            midi: degreeToMidi(s, layer, degree + step, layer.octave ?? 3), velocity: velocity(), dur: chordS * (layer.sustain ?? 1),
            pan: layerPan(layer) + side, delay: j * (layer.strum_s || 0) + Math.random() * (layer.humanize_s || 0)
          });
        });
        later(s, tick, chordS * 1000);
      };
      later(s, tick, 300 + Math.random() * 1500);
    } else if (layer.type === "scatter") {
      const wait = () => {
        const perMin = Math.max(0.01, (layer.per_min || 0) * s.density);
        return clamp(-Math.log(1 - Math.random()) * (60000 / perMin), 400, 240000);
      };
      const tick = () => {
        const inst = oneOf(insts);
        const pitched = (s.engine.instruments[inst] || {}).pitched !== false;
        const [lo, hi] = layer.degree_range || [0, 7];
        const voice = { velocity: velocity(), pan: layerPan(layer) + spread(layer.pan_range ?? 0.55) };
        if (layer.scale_random && pitched) {
          voice.midi = degreeToMidi(s, layer, lo + Math.floor(Math.random() * (hi - lo + 1)), layer.octave ?? 4);
        } else {
          const gauss = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
          voice.detune = clamp((layer.detune_semitones_sd || 0) * gauss, -6, 6);
        }
        playVoice(s, group, layer, inst, voice);
        later(s, tick, wait());
      };
      later(s, tick, wait());
    } else if (layer.type === "random_walk") {
      const stepS = Math.max(0.1, (layer.step_beats || 1) * beatS);
      const [lo, hi] = layer.range || [-3, 9];
      const weights = layer.step_weights || [[-1, 3], [0, 1], [1, 3]];
      const total = weights.reduce((a, w) => a + w[1], 0);
      let degree = clamp((layer.start_degree || 0) + s.startDegree, lo, hi);
      let i = 0;
      const tick = () => {
        if (euclidHit(i++)) {
          let r = Math.random() * total;
          const step = weights.find((w) => (r -= w[1]) < 0) || weights[weights.length - 1];
          degree += step[0];
          if (degree < lo) degree = 2 * lo - degree;
          if (degree > hi) degree = 2 * hi - degree;
          degree = clamp(degree, lo, hi);
          if (Math.random() >= restProb()) {
            playVoice(s, group, layer, insts[0], {
              midi: degreeToMidi(s, layer, degree, layer.octave ?? 5), velocity: velocity(), dur: (layer.dur_beats ?? 2) * beatS,
              pan: layerPan(layer) + spread(layer.pan_spread || 0), delay: Math.random() * (layer.humanize_s || 0)
            });
          }
        }
        later(s, tick, stepS * 1000);
      };
      later(s, tick, 900 + Math.random() * 1500);
    } else if (layer.type === "pattern") {
      const stepS = Math.max(0.1, (layer.step_beats || 0.5) * beatS);
      const stepsPerBar = Math.max(1, Math.round((s.engine.beats_per_bar * beatS) / stepS));
      let i = 0;
      const tick = () => {
        if (euclidHit(i) && Math.random() >= restProb()) {
          playVoice(s, group, layer, oneOf(insts), {
            velocity: velocity(), pan: layerPan(layer) + spread(layer.pan_spread || 0), extraDb: i % stepsPerBar === 0 ? layer.accent_db || 0 : 0
          });
        }
        i++;
        later(s, tick, stepS * 1000);
      };
      later(s, tick, 1600 + Math.random() * 1600);
    }
  }

  // Draws the groups of a section: identity groups always sound; the others rotate, respecting `excludes`
  // and the chapters each group belongs to.
  function nextSection(s, crossfadeS) {
    const cfg = s.engine.sections;
    const base = s.engine.groups.filter((g) => g.role === "base");
    const pool = s.engine.groups.filter((g) => g.role === "group" && groupPlaysIn(g, s.chapterId));
    const count = cfg.min_groups + Math.floor(Math.random() * (cfg.max_groups - cfg.min_groups + 1));
    const chosen = [];
    for (const g of pool.map((g) => [Math.random(), g]).sort((a, b) => a[0] - b[0]).map((x) => x[1]).slice(0, count)) {
      if (chosen.some((c) => (c.excludes || []).includes(g.id) || (g.excludes || []).includes(c.id))) continue;
      chosen.push(g);
    }
    s.active = new Set([...base, ...chosen].map((g) => g.id));

    const variation = cfg.variation || {};
    s.density = between(variation.density || [0.5, 0.9]);
    if (crossfadeS == null) s.density = Math.min(1, s.density); // a session never opens busier than written
    s.octaveShift = oneOf(variation.octave_shift || [0]);
    s.rotation = variation.progression_rotate ? Math.random() : 0;

    const now = ctx.currentTime;
    const xf = crossfadeS ?? 3.5;
    for (const [id, bus] of s.buses) {
      bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(bus.gain.value, now);
      bus.gain.linearRampToValueAtTime(s.active.has(id) ? 1 : 0, now + xf);
    }
    clearTimeout(s.sectionTimer);
    s.sectionTimer = later(s, () => nextSection(s, between(cfg.crossfade_s)), between(cfg.length_s) * 1000);
  }

  // A chapter lasts 8 to 9 minutes; the samples of the next one load ~45 s before the change
  function scheduleChapter(s) {
    if (s.chapters.length < 2) return;
    const cfg = s.engine.chapters;
    const lengthMs = between(cfg.length_s) * 1000;
    const next = (s.chapterPos + 1) % s.chapters.length;
    later(s, () => {
      const files = samplesForChapter(s.engine, s.chapters[next]).map((x) => x.file);
      loadSamples(s, files, 4);
    }, lengthMs - 45000);
    later(s, () => {
      s.chapterPos = next;
      s.chapterId = s.chapters[next];
      nextSection(s, between(cfg.crossfade_s));
      scheduleChapter(s);
    }, lengthMs);
  }

  async function startDeck(deckId) {
    if (!DECKS[deckId]) return;
    const back = fading.get(deckId);
    stopAll();
    muteHeroVideo();
    if (back) return resumeDeck(back);

    const s = createSession(deckId);
    session = s;
    syncUi();

    try {
      // Created and resumed inside the click, before any await (required by iOS/Safari)
      const resumed = ensureContext();
      s.engine = await loadManifest(deckId);
      await resumed;
      if (s.stopped) return;

      const { engine } = s;
      s.chapters = dailyChapters(engine.deck, engine.chapters.list);
      s.chapterId = s.chapters[0];
      Object.assign(s, dailyOpening(engine));
      if (DECKS[deckId].cycles) s.cycles = dayCycles(engine.deck);

      const day = samplesForChapter(engine, s.chapterId);
      s.dayFiles = new Set(day.map((x) => x.file));
      const { first, rest } = splitForStart(engine, day);
      await loadSamples(s, first);
      if (s.stopped) return;
      if (!first.some((f) => s.cache.buffers.has(f))) throw new Error("no samples");

      s.graph = buildDeckGraph(engine, DECKS[deckId].trimDb);
      for (const g of engine.groups) {
        const bus = forceStereo(ctx.createGain());
        bus.gain.value = g.role === "base" ? 1 : 0;
        s.buses.set(g.id, bus);
        if (DECKS[deckId].cycles && engine.silence) {
          const gate = forceStereo(ctx.createGain());
          s.gates.set(g.id, gate);
          chain(bus, gate, s.graph.input);
        } else bus.connect(s.graph.input);
      }

      s.loading = false;
      s.playing = true;
      const nowMs = performance.now();
      for (const h of (engine.variety && engine.variety.start_holds) || []) {
        const until = nowMs + between(h.hold_s) * 1000;
        for (const inst of h.instruments) s.holds.set(inst, Math.max(s.holds.get(inst) || 0, until));
      }

      // Soft opening: the fade-in from silence, over a swell of 6 s from -12 dB
      const now = ctx.currentTime;
      const { gain } = s.graph.swell;
      gain.setValueAtTime(dbToGain(-12), now);
      gain.exponentialRampToValueAtTime(1, now + 6);
      fadeIn(s.graph.fader);

      nextSection(s, null);
      if (s.gates.size) startRests(s);
      for (const g of engine.groups) for (const l of g.layers) startLayer(s, g, l);
      scheduleChapter(s);
      syncUi();

      if (typeof gtag === "function") gtag("event", "audio_play", { deck: deckId, chapter: s.chapterId });

      loadSamples(s, rest); // the rest of today's samples decode while the music opens
    } catch {
      if (session === s) stopDeck();
    }
  }

  // Play again while the deck was fading out: the same session goes on, from the level of this moment
  function resumeDeck(s) {
    fading.delete(s.deckId);
    if (tail === s) tail = null;
    session = s;
    sampleCache = s.cache;
    ensureContext();
    fadeIn(s.graph.fader);
    syncUi();
  }

  // The buttons change at once. The session keeps composing while it fades, and ends in silence.
  function stopDeck() {
    const s = session;
    if (!s) return;
    session = null;
    if (s.playing) {
      fading.set(s.deckId, s);
      tail = s;
      fadeOut(s.graph.fader, () => endSession(s));
    } else endSession(s); // still loading: nothing sounds yet
    syncUi();
  }

  function endSession(s) {
    s.stopped = true;
    s.playing = false;
    s.loading = false;
    s.timers.forEach(clearTimeout);
    s.timers.clear();
    for (const node of s.nodes) try { node.stop(); } catch {}
    if (s.graph) s.graph.dispose();
    fading.delete(s.deckId);
    if (tail !== s) return;
    tail = null;
    syncUi();
  }

  // The deck that is heard: the one that plays or, until another one does, the last one still fading out
  const heard = () => (session && session.playing ? session : tail);

  function toggleDeck(deckId) {
    if (session && session.deckId === deckId) stopDeck();
    else startDeck(deckId);
  }

  function stopAll() {
    stopDeck();
    stopPreview();
  }

  // ---------------------------------------------------------------- buttons

  const t = (key) => (window.TecnoI18n ? window.TecnoI18n.t(key) : key);

  const ICONS = {
    play: '<path d="M8 5.8v12.4c0 .65.7 1.05 1.26.72l10.1-6.2a.85.85 0 0 0 0-1.44l-10.1-6.2A.84.84 0 0 0 8 5.8Z" fill="currentColor" fill-opacity="0.16"/>',
    pause: '<rect x="6.5" y="5.5" width="3.5" height="13" rx="1.2" fill="currentColor" fill-opacity="0.16"/><rect x="14" y="5.5" width="3.5" height="13" rx="1.2" fill="currentColor" fill-opacity="0.16"/>',
    loading: '<path d="M20 12a8 8 0 1 1-8-8" />'
  };

  // Every element with data-music-deck reflects (and controls) the same deck session
  function syncUi() {
    document.querySelectorAll("[data-music-deck]").forEach((btn) => {
      const deckId = btn.getAttribute("data-music-deck");
      const mine = session && session.deckId === deckId ? session : null;
      const playing = Boolean(mine && mine.playing);
      const loading = Boolean(mine && mine.loading);
      const key = DECKS[deckId].labels[playing ? 1 : 0];
      btn.setAttribute("aria-pressed", String(playing));
      btn.setAttribute("aria-busy", String(loading));
      btn.classList.toggle("is-playing", playing);
      btn.classList.toggle("is-loading", loading);

      const icon = btn.querySelector(".gen-play-icon");
      const text = btn.querySelector(".gen-play-text");
      if (icon && text) {
        const name = playing ? "pause" : loading ? "loading" : "play";
        text.setAttribute("data-i18n", key);
        if (text.textContent !== t(key)) text.textContent = t(key);
        if (icon.getAttribute("data-icon") !== name) {
          icon.setAttribute("data-icon", name);
          icon.innerHTML = ICONS[name];
        }
        btn.dispatchEvent(new Event("tecnotarot:musiclabel"));
      } else {
        // The top FFT: while it plays, a click opens the fullscreen visualizer instead of pausing
        const label = playing ? "a11y.fftFullscreenOpen" : key;
        btn.setAttribute("data-i18n-aria", label);
        btn.setAttribute("aria-label", t(label));
        btn.setAttribute("title", t(label));
      }
    });
    // FFT + volume (top player and deck cards): only visible while their deck plays, or is heard fading out
    const focused = document.activeElement;
    const sounding = heard();
    document.querySelectorAll(".sound-player, .deck-fft").forEach((panel) => {
      const on = Boolean(sounding && sounding.deckId === panel.getAttribute("data-fft-deck"));
      panel.classList.toggle("is-visible", on);
    });
    // The FFT of a card is a button too (hidden, so out of the Tab order, unless its deck plays)
    document.querySelectorAll(".deck-fft-panel").forEach((panel) => {
      panel.setAttribute("role", "button");
      panel.setAttribute("tabindex", "0");
      panel.setAttribute("data-i18n-aria", "a11y.fftFullscreenOpen");
      panel.setAttribute("aria-label", t("a11y.fftFullscreenOpen"));
    });
    syncFullscreen();
    // When the top FFT is about to hide itself, keyboard focus goes to the play button beside it
    if (focused && focused.id === "gen-music-viz-btn" && focused.getAttribute("aria-pressed") !== "true") {
      document.getElementById("gen-play-btn").focus({ preventScroll: true });
    }
    syncVolumeSliders();
    syncPreviewUi();
    registerCanvases();
    wakeVisualizers();
  }

  // ---------------------------------------------------------------- static preview files (reserve decks)

  function setPreviewBtnState(btn, active) {
    const label = t(active ? "decks.previewPause" : "decks.previewPlay");
    btn.classList.toggle("playing", active);
    btn.setAttribute("aria-pressed", String(active));
    btn.querySelector(".deck-audio-icon").textContent = active ? "❚❚" : "▶";
    btn.querySelector(".deck-audio-label").textContent = label;
    btn.setAttribute("aria-label", `${label}: ${btn.getAttribute("data-deck-name")}`);
  }

  // Rebinds the active preview to its button after the deck catalog is re-rendered (language change)
  function syncPreviewUi() {
    if (!preview) return;
    preview.btn = [...document.querySelectorAll(".deck-audio-btn")].find((b) => b.getAttribute("data-audio") === preview.src) || preview.btn;
    setPreviewBtnState(preview.btn, true);
  }

  // One file through its own fader into the user volume. Each has its own <audio>, so two can cross.
  function createPreview(src) {
    const audio = new Audio();
    const p = { src, btn: null, audio, source: ctx.createMediaElementSource(audio), fader: createFader(), started: false, ended: false };
    chain(p.source, p.fader.node, userVolumeGain);
    audio.addEventListener("playing", () => {
      if (p.started) return; // it only waited for more data
      p.started = true;
      if (preview === p) fadeIn(p.fader); // from the first sound, however long the file took to arrive
    });
    audio.addEventListener("ended", () => endPreview(p));
    audio.src = src;
    return p;
  }

  function endPreview(p) {
    if (p.ended) return;
    p.ended = true;
    clearTimeout(p.fader.timer);
    fadingPreviews.delete(p.src);
    p.audio.pause();
    p.audio.removeAttribute("src");
    p.audio.load(); // drops the download too
    p.source.disconnect();
    p.fader.node.disconnect();
    if (preview !== p) return;
    preview = null;
    setPreviewBtnState(p.btn, false);
  }

  function stopPreview() {
    const p = preview;
    if (!p) return;
    preview = null;
    setPreviewBtnState(p.btn, false);
    if (!p.started) return endPreview(p); // still loading: nothing sounds yet
    fadingPreviews.set(p.src, p);
    fadeOut(p.fader, () => endPreview(p));
  }

  function togglePreview(src, btn) {
    const same = preview && preview.src === src;
    stopAll();
    if (!src || same) return;
    muteHeroVideo();
    ensureContext(); // inside the click, as for the decks
    const back = fadingPreviews.get(src);
    const p = back || createPreview(src);
    fadingPreviews.delete(src);
    preview = p;
    p.btn = btn;
    setPreviewBtnState(btn, true);
    if (back) return fadeIn(p.fader);
    p.audio.play().catch(() => endPreview(p));
    if (typeof gtag === "function") gtag("event", "audio_play", { deck: btn.getAttribute("data-deck-id"), engine: "preview" });
  }

  function muteHeroVideo() {
    const vid = document.getElementById("hero-logo-video");
    const muteBtn = document.getElementById("hero-sound-btn");
    if (vid && !vid.muted) {
      vid.muted = true;
      if (muteBtn) muteBtn.textContent = `🔇 ${t("hero.videoSoundOff")}`;
    }
  }

  // ---------------------------------------------------------------- FFT visualizers
  // views: every canvas[data-fft-deck]. One analysis pass per frame feeds all the visible ones; canvases with the
  // same number of bars share the same band values (the wide top Bauhaus FFT may hold more bars than its card).
  // Stereo: the left channel grows up from the horizontal center line, the right channel grows down.
  // Nothing in the loop reads layout or allocates: geometry is computed on resize, the buffers are reused.

  // Display scaling. Levels are in analyser bytes: 0..255 = -100..-15 dB, 3 bytes per dB (docs section 8).
  const DB = 3;
  const TILT = 4 * DB; // music loses energy towards the highs: +4 dB per octave above TILT_FROM_HZ
  const TILT_FROM_HZ = 180;
  const TILT_MAX = 28 * DB;
  const WINDOW = 40 * DB; // MYS-139 31/12 02:25: 36 dB left gaps; 42 dB before 02:16 // range from a resting bar to the recent peak
  const HEADROOM = 3 * DB; // the recent peak stops short of the frame, so a new accent can still rise
  const REF_MIN = 48 * DB; // the gain stops rising at -52 dB: silence and faint tails are not blown up
  const REF_FALL = 4 * DB; // per second
  const BAND_GAIN = 0.35; // part of the gain that follows each band's own recent peak
  const CURVE = 1.6; // MYS-139 31/12 02:25: 1.75 left too many silent gaps (was 1.55 before 02:16)
  const SPAN = 0.89; // MYS-139 31/12 02:30 (Alexandre): only 5% more than the 0.85 of 02:16 (0.97 at 02:25 was too full)
  const ATTACK_S = 0.025;
  const RELEASE_S = 0.2;
  const MIN_FRAME_MS = 1000 / 60 - 4; // at most 60 draws per second, also on 120 to 165 Hz phones
  const TOP_HZ = 16000; // nothing above it lights up; the last bars cover kneeHz..TOP_HZ, wider than the rest
  const TAIL_BARS = 0.07;
  // Colors. Every bar goes from yellow at the center line to aquamarine at full height (31/12 02:13, Alexandre: no orange), up and down, so a short bar
  // stays orange. [distance from the center line (0..1 of the full height), hue, lightness]
  const BAR_STOPS = [[0.08, 57, 62], [0.4, 100, 68], [0.75, 160, 75]]; // clear lemon yellow (no orange cast, 31/12 02:28) to aquamarine #7FFFD4
  const SATURATION_FALL = 0.2; // full saturation on the left (bass), this much less on the right (highs)
  const COLOR_GROUPS = 12; // gradients from left to right, one fill each: about 2% of saturation per step
  const STATE_ALPHA = { playing: 0.96, loading: 0.76, idle: 0.66 };

  const views = [];
  const spectra = new Map(); // view.key (number of bars, plus the FFT size when dense) -> spectrum (see createSpectrum)
  let baseSource = null; // the shared analysers with their buffers (see createSource)
  let freqData = null; // [left, right] of the source read in this frame
  let frameId = 0;
  let lastFrameMs = 0;
  let frameNo = 0;
  let vizDeck = null; // deck whose sound (or fading tail) is being drawn

  const viewOf = (canvas) => {
    for (let i = 0; i < views.length; i++) if (views[i].canvas === canvas) return views[i];
    return null;
  };

  const viewIO = "IntersectionObserver" in window
    ? new IntersectionObserver((entries) => {
      for (const e of entries) {
        const view = viewOf(e.target);
        if (view) view.onScreen = e.isIntersecting;
      }
      wakeVisualizers();
    }, { rootMargin: "40px" })
    : null;

  // Exact device-pixel size where supported, so 1px bars are not resampled. Layout is only read here, never per frame.
  const viewRO = window.ResizeObserver
    ? new ResizeObserver((entries) => {
      for (const e of entries) {
        const view = viewOf(e.target);
        if (!view) continue;
        view.exact = e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0];
        measureView(view);
      }
    })
    : null;

  function measureView(view) {
    const { exact } = view;
    const w = view.canvas.clientWidth;
    const h = view.canvas.clientHeight;
    if (!w || !h) return;
    const tier = view.full ? pickTier(w) : null;
    const dense = tier && tier.barPx ? tier : null; // real screen pixels, without the cap of 2
    const dpr = dense ? window.devicePixelRatio : Math.min(window.devicePixelRatio || 1, 2);
    const width = exact && Math.abs(exact.inlineSize - w * dpr) <= (dense ? dpr : 1) ? exact.inlineSize : Math.round(w * dpr);
    const height = Math.round(h * dpr);
    // As many bars as fit sharply: at least 2 CSS px for each bar and its gap, and 1 device px for each of the two
    // (2 px bars on the top FFT, which has room for them). It never goes below 56 (phones), the cards never below 40.
    const fits = (n) => w >= n * 2 && width >= (view.top ? n * 3 : n * 2 + 1);
    const key = view.key;
    const shape = `${width}x${height}`;
    if (view.full) {
      const pitch = dense ? dense.barPx + dense.gapPx : Math.round(tier.pitchCssPx * dpr);
      view.bars = Math.max(1, Math.floor((width - 2 * Math.round(1.25 * dpr) + 1) / pitch));
    }
    else view.bars = view.top ? [216, 180, 144, 120, 108, 96, 72, 64].find(fits) || 56 : [144, 120, 108, 96, 72, 56, 48].find(fits) || 40;
    if (view.canvas.width !== width || view.canvas.height !== height) {
      view.canvas.width = width;
      view.canvas.height = height;
      clearSparks(view); // their positions belong to the old size
    }
    view.c2d.imageSmoothingQuality = "medium"; // sparks are scaled-down sprites; a resize resets it
    view.sparkScale = dpr * clamp(Math.pow(h / SPARKS.scaleRefPx, SPARKS.scalePower), SPARKS.scaleRange[0], SPARKS.scaleRange[1]);
    const host = view.canvas.parentElement;
    const css = getComputedStyle(host);
    const radius = Math.max(0, (parseFloat(css.borderTopLeftRadius) || 0) - (parseFloat(css.borderTopWidth) || 0));
    view.geo = barGeometry(view.bars, width, height, dpr, radius * dpr, dense);
    view.bars = view.geo.bars; // the pitch may fit a few more bars than the preset
    view.key = dense ? `dense:${view.bars}` : view.bars; // dense views have their own frequency scale
    view.gradients = {};
    if (view.full) {
      view.tier = tier;
      if (view.key !== key) {
        clearSparks(view); // they follow bars that no longer exist
        dropSpectrum(key); // resizing a window must not pile up spectra
      }
      if (view.key !== key || view.shape !== shape) startProbe(view);
      view.shape = shape;
      view.line = centerLine(view, dpr);
      view.dpr = dpr;
    }
    drawView(view);
  }

  // ---- fullscreen density (parameters: FFT_DENSITY, at the top of this file)

  let tierFloor = 0; // first tier still allowed: raised by the safeguard
  let pace = 1000 / 60; // usual ms between two animation frames, outside fullscreen

  // The first tier that fits a canvas `w` CSS px wide on this device
  function pickTier(w) {
    const { tiers, minPixelRatio, minCores, minMemoryGb, middle, maxBars } = FFT_DENSITY;
    const last = tiers.length - 1;
    const ratio = window.devicePixelRatio || 1;
    const powerful = ratio >= minPixelRatio && (navigator.hardwareConcurrency >= minCores || navigator.deviceMemory >= minMemoryGb);
    const memory = navigator.deviceMemory;
    const medium = ratio >= middle.minPixelRatio && navigator.hardwareConcurrency >= middle.minCores && (!memory || memory >= middle.minMemoryGb);
    if (!powerful && !medium) return tiers[last];
    let i = tierFloor;
    while (i < last && (w * ratio) / (tiers[i].barPx + tiers[i].gapPx) > maxBars) i++;
    return tiers[i];
  }

  function dropSpectrum(key) {
    if (!views.some((v) => v.key === key)) spectra.delete(key);
  }

  function startProbe(view) {
    if (view.tier.barPx && !view.steppedDown) view.probe = { ms: 0, frames: 0, late: 0 };
    else view.probe = null;
  }

  // Safeguard: `gap` ms since the previous animation frame, `work` ms spent in this one
  function probeFrame(view, gap, work) {
    const { probe } = view;
    if (gap > 250) return; // the page was hidden or blocked by something else
    probe.ms += gap;
    if (probe.ms < FFT_DENSITY.settleS * 1000) return;
    probe.frames++;
    if (gap > Math.max(FFT_DENSITY.lateMs, pace * FFT_DENSITY.latePace) || work > FFT_DENSITY.workMs) probe.late++;
    if (probe.ms < (FFT_DENSITY.settleS + FFT_DENSITY.probeS) * 1000) return;
    view.probe = null;
    if (probe.late < probe.frames * FFT_DENSITY.lateShare) return;
    view.steppedDown = true;
    tierFloor = FFT_DENSITY.tiers.indexOf(view.tier) + 1;
    measureView(view);
  }

  // The same soft yellow line as .fft-center-line, painted on the fullscreen canvas behind the bars
  function centerLine({ c2d, geo }, dpr) {
    const half = 1.25 * dpr;
    const fill = c2d.createLinearGradient(0, geo.mid - half, 0, geo.mid + half);
    for (const [at, alpha] of [[0, 0], [0.3, 0.33], [0.7, 0.33], [1, 0]]) fill.addColorStop(at, `rgba(255, 241, 61, ${alpha})`);
    return { fill, y: geo.mid - half, height: 2 * half };
  }

  // Positions and height limits of the bars, in device pixels. The bars span the whole width. They stay `margin` (at
  // least 1 CSS px, and at least one gap) off the border, also along the rounded corners.
  function barGeometry(bars, cw, ch, dpr, corner, dense) {
    // 31/12 08:42 (Alexandre): every gap exactly the same. Whole device pixels only: one integer pitch (bar + gap)
    // for all the bars; what is left over is split between the two ends instead of between the bars.
    const minInset = Math.max(1, Math.round(1.25 * dpr));
    const pitch = dense ? dense.barPx + dense.gapPx : Math.max(2, Math.floor((cw - 2 * minInset + 1) / bars));
    const barW = dense ? dense.barPx : Math.max(1, Math.min(Math.round(3 * dpr), pitch - 1, Math.round(pitch * 0.6)));
    // then as many bars as that pitch fits, so the ends keep less than one pitch of extra room
    bars = Math.max(bars, Math.floor((cw - 2 * minInset + pitch - barW) / pitch));
    const total = bars * pitch - (pitch - barW); // from the first bar's left edge to the last bar's right edge
    const inset = Math.max(minInset, Math.floor((cw - total) / 2));
    const step = pitch;
    const mid = ch >> 1; // center line: left channel above it, right channel below it
    const margin = Math.max(inset, Math.round(1.5 * dpr));
    const minH = Math.max(1, Math.round(1.25 * dpr));
    const x = new Int32Array(bars);
    const up = new Float32Array(bars);
    const down = new Float32Array(bars);
    for (let i = 0; i < bars; i++) {
      x[i] = inset + i * step; // integer: identical gaps
      const dx = Math.max(corner - x[i], corner - (cw - x[i] - barW), 0);
      const cut = dx ? Math.ceil(corner - Math.sqrt(Math.max(0, corner * corner - dx * dx))) : 0;
      // `margin` from the straight border, or from the curve of a rounded corner
      const edge = Math.max(margin, cut + margin);
      up[i] = Math.max(minH, mid - edge);
      down[i] = Math.max(minH, ch - mid - edge);
    }
    // reach: the full height of a bar, where the gradient ends in aquamarine
    return { bars, x, up, down, barW, mid, minH, reach: Math.max(minH, mid - margin), round: barW >= 5 ? barW / 2 : 0 }; // rounding thin bars only softens them
  }

  function registerCanvases() {
    for (let i = views.length - 1; i >= 0; i--) {
      if (views[i].full || views[i].canvas.isConnected) continue;
      if (viewIO) viewIO.unobserve(views[i].canvas);
      if (viewRO) viewRO.unobserve(views[i].canvas);
      views.splice(i, 1);
    }
    document.querySelectorAll("canvas[data-fft-deck]").forEach((canvas) => {
      if (viewOf(canvas)) return;
      const view = {
        canvas, c2d: canvas.getContext("2d"), deckId: canvas.getAttribute("data-fft-deck"),
        top: !canvas.closest(".deck-fft"), onScreen: !viewIO, bars: 56, geo: null, gradients: {},
        sparks: createSparks(false), sparkScale: 1
      };
      views.push(view);
      // Center line is a CSS overlay, not canvas pixels, so bar measurements still see the gaps.
      const host = canvas.parentElement;
      if (host && !host.querySelector(":scope > .fft-center-line")) {
        const line = document.createElement("span");
        line.className = "fft-center-line";
        line.setAttribute("aria-hidden", "true");
        host.appendChild(line);
      }
      if (viewIO) viewIO.observe(canvas);
      if (viewRO) {
        try { viewRO.observe(canvas, { box: "device-pixel-content-box" }); } catch { viewRO.observe(canvas); }
      }
      measureView(view);
    });
  }

  // Where the bars of a dense view end, in Hz, for the `main` bars from minHz up to the knee. A log scale alone puts
  // many bars on one bass bin, and they move as one block. So the bars are one bin wide, evenly spaced, up to `turn`,
  // and only from there on a log scale: the bass gets fewer bars, each with its own bin.
  function mainScale(main, minHz, knee, binHz) {
    const barsFor = (turn) => (turn - minHz + turn * Math.log(knee / turn)) / binHz;
    if (barsFor(knee) <= main) return (n) => minHz + ((knee - minHz) * n) / main; // more bars than bins: all even
    if (barsFor(minHz) >= main) return (n) => minHz * Math.pow(knee / minHz, n / main); // log bars are wide enough
    let low = minHz;
    let high = knee;
    for (let i = 0; i < 40; i++) {
      const middle = (low + high) / 2;
      if (barsFor(middle) < main) low = middle;
      else high = middle;
    }
    const turn = high;
    const even = (turn - minHz) / binHz; // bars below `turn`
    return (n) => (n <= even ? minHz + n * binHz : turn * Math.pow(knee / turn, (n - even) / (main - even)));
  }

  // Splits 45 Hz..TOP_HZ into logarithmic bands: bar i covers the FFT bins from edges[i] up to edges[i + 1]. The
  // range up to the deck's kneeHz has almost all the bars; the rare highs above it share the last few.
  // Band edges only move forward, so no FFT bin is shared between two bars. A dense view keeps exact edges instead,
  // on a curve that gives every bar at least one bin (see mainScale). Only a screen with more bars than bins still has
  // bars that fall between two bins: those are a blend of both (`mix`: weight of the second one).
  function createSpectrum(bars, deckId, dense, limits) {
    const { nodes } = baseSource;
    const bins = nodes[0].frequencyBinCount;
    const binHz = ctx.sampleRate / (bins * 2);
    const minHz = 45;
    const knee = DECKS[deckId].kneeHz;
    // MYS-139 31/12 02:32 (Alexandre): give back half of the room the highs lost. Before 8f55ace8 the bars spread
    // evenly on a log scale over 45 Hz..12 kHz, so knee..12 kHz had ln(12000/knee)/ln(12000/45) of the bars
    // (Bauhaus 19.7%, others 9.7%); since then it had TAIL_BARS (7%). Now: the middle of the two.
    const before = Math.log(12000 / knee) / Math.log(12000 / minHz);
    const tail = (before + TAIL_BARS) / 2 + 0.05; // 31/12 08:32 (Alexandre): +5% of the width for the highs: Bauhaus ~18.3%, Gaia, Classic and Chinese ~13.3%
    const main = bars - Math.max(3, Math.round(bars * tail));
    const from = new Int32Array(bars); // bar i: the loudest of the bins from[i] up to to[i], or a blend when there is none
    const to = new Int32Array(bars);
    const mix = new Float32Array(bars);
    const tilt = new Float32Array(bars);
    const scale = dense ? mainScale(main, minHz, knee, binHz) : (n) => minHz * Math.pow(knee / minHz, n / main);
    let edge = dense ? minHz / binHz : Math.max(1, Math.round(minHz / binHz));
    for (let i = 0; i < bars; i++) {
      const hz = i < main ? scale(i + 1) : knee * Math.pow(TOP_HZ / knee, (i + 1 - main) / (bars - main));
      const next = dense ? hz / binHz : Math.min(bins, Math.max(edge + 1, Math.round(hz / binHz)));
      const middle = Math.sqrt(edge * next);
      from[i] = Math.ceil(edge);
      to[i] = Math.min(bins, Math.ceil(next));
      if (to[i] <= from[i]) {
        from[i] = to[i] = Math.min(bins - 2, Math.floor(middle));
        mix[i] = middle - from[i];
      }
      edge = next;
      const centre = middle * binHz;
      tilt[i] = Math.max(0, Math.min(TILT_MAX, Math.log2(centre / TILT_FROM_HZ) * TILT));
    }
    const pair = () => [new Float32Array(bars), new Float32Array(bars)];
    const attack = () => ({ bar: -1, channel: 0, db: 0, height: 0 });
    return { bars, from, to, mix, tilt, level: pair(), peak: pair(), aim: pair(), smooth: pair(), ref: REF_MIN, stamp: 0, moving: false,
      recent: pair(), cooldown: 0, score: pair(), taken: new Uint8Array(bars), crowd: new Uint8Array(bars),
      attackCount: 0, attacks: Array.from({ length: SPARKS.together }, attack),
      tokens: 0, threshold: SPARKS.thresholdStartDb, warmup: SPARKS.warmupS, sounding: false,
      before: pair(), held: new Float32Array(bars), density: 0, bigCount: 0,
      big: Array.from({ length: limits.max + limits.burst }, attack),
      rich: 0, quick: pair(), rise: pair(), usual: 0, momentTop: 0, momentAge: 0, momentGiven: 0, momentCount: 0, momentTokens: SPARKS.momentTokens,
      moment: Array.from({ length: SPARKS.momentSparks[1] }, attack) };
  }

  // The single analysis pass of the frame: one read per channel. Bars move only with real audio.
  function createSource(nodes) {
    return { nodes, freq: nodes.map((node) => new Uint8Array(node.frequencyBinCount)), time: new Float32Array(nodes[0].fftSize) };
  }

  function readAnalysers() {
    if (!baseSource) baseSource = createSource(analysers);
    const { nodes, freq, time } = baseSource;
    freqData = freq;
    const sounding = heard() && ctx.state === "running"; // during a fade-out the bars follow the sound down
    for (let channel = 0; channel < 2; channel++) {
      const data = freqData[channel];
      if (!sounding) {
        data.fill(0);
        continue;
      }
      nodes[channel].getByteFrequencyData(data);
      // The analyser can retain smoothed data after its channel goes silent: ignore that stale spectrum
      nodes[channel].getFloatTimeDomainData(time);
      let i = 0;
      while (i < time.length && time[i] < 0.000001 && time[i] > -0.000001) i++;
      if (i === time.length) data.fill(0);
    }
  }

  // Moves the bars `dt` seconds towards the current sound. Automatic gain: the recent loudest band sits near the
  // top, falling slowly in quieter passages; a curve keeps the middle levels moving.
  function updateSpectrum(sp, dt, eased) {
    const { bars, from, to, mix, tilt } = sp;
    let max = 0;
    for (let channel = 0; channel < 2; channel++) {
      const data = freqData[channel];
      const level = sp.level[channel];
      for (let i = 0; i < bars; i++) {
        let top = 0;
        for (let b = from[i]; b < to[i]; b++) if (data[b] > top) top = data[b];
        if (from[i] === to[i]) top = data[from[i]] + (data[from[i] + 1] - data[from[i]]) * mix[i];
        const x = top ? top + tilt[i] * Math.min(1, top / (8 * DB)) : 0;
        level[i] = x;
        if (x > max) max = x;
      }
    }
    const target = Math.max(REF_MIN, max);
    sp.ref = target > sp.ref ? sp.ref + (target - sp.ref) * (1 - Math.exp(-dt / 0.05)) : Math.max(target, sp.ref - REF_FALL * dt);
    const up = eased ? 1 - Math.exp(-dt / ATTACK_S) : 0.5;
    const down = eased ? 1 - Math.exp(-dt / RELEASE_S) : 0.5;
    sp.moving = false;
    for (let channel = 0; channel < 2; channel++) {
      const level = sp.level[channel];
      const peak = sp.peak[channel];
      const aims = sp.aim[channel];
      const smooth = sp.smooth[channel];
      for (let i = 0; i < bars; i++) {
        const x = level[i];
        peak[i] = Math.max(x, peak[i] - REF_FALL * dt);
        const ref = sp.ref - BAND_GAIN * Math.max(0, sp.ref - peak[i]);
        const floor = Math.max(3 * DB, ref - WINDOW);
        const aim = x > floor ? Math.pow(Math.min(1, (x - floor) / (ref + HEADROOM - floor)), CURVE) : 0;
        aims[i] = aim;
        const next = smooth[i] + (aim - smooth[i]) * (aim > smooth[i] ? up : down);
        smooth[i] = aim === 0 && next < 0.01 ? 0 : next;
        if (smooth[i] > 0) sp.moving = true;
      }
    }
  }

  // ---- sparks (parameters: SPARKS, at the top of this file)

  // max and burst of one kind of view
  const sparkLimits = (full) => (full ? SPARKS.fullscreen : SPARKS);

  // Fixed pool: sparks are reused, never created while drawing
  function createSparks(full) {
    const { max, burst } = sparkLimits(full);
    return Array.from({ length: max + burst }, () => ({
      alive: false, sprite: null, x: 0, y: 0, vx: 0, vy: 0, size: 0, age: 0, fadeS: 0, time: 0, phase: 0, bar: 0, channel: 0, level: 1
    }));
  }

  function clearSparks(view) {
    for (let i = 0; i < view.sparks.length; i++) view.sparks[i].alive = false;
  }

  // Pre-rendered dots and stars, one of each per tone, made at the first birth
  let sparkSprites = null;
  function makeSparkSprites() {
    const star = new Path2D(SPARKS.shape);
    const sprites = (paint) => SPARKS.tones.map((tone) => {
      const sprite = document.createElement("canvas");
      sprite.width = sprite.height = 64;
      const c2d = sprite.getContext("2d");
      c2d.scale(64 / 12, 64 / 12);
      paint(c2d, tone);
      return sprite;
    });
    return {
      dots: sprites((c2d, tone) => { // a solid middle that melts into a soft edge
        const glow = c2d.createRadialGradient(6, 6, 0, 6, 6, 6);
        glow.addColorStop(0, tone);
        glow.addColorStop(0.45, tone);
        glow.addColorStop(0.7, `${tone}66`);
        glow.addColorStop(1, `${tone}00`);
        c2d.fillStyle = glow;
        c2d.fillRect(0, 0, 12, 12);
      }),
      stars: sprites((c2d, tone) => {
        c2d.fillStyle = tone;
        c2d.fill(star);
      })
    };
  }

  // Value of a [calm, rich] pair for the music of this moment
  const lively = ([calm, rich], sp) => calm + (rich - calm) * sp.rich;

  // Sparks that may be alive now: big peaks and moments have extra room in dense passages
  function sparkRoom(view, sp, big) {
    const { max, burst } = sparkLimits(view.full);
    return max + (big && sp.density >= SPARKS.densePeaks ? burst : 0);
  }

  // No new spark for a region that has `crowd` of the `alive` ones: it has its share, or only the reserve is left
  const isRegionFull = (crowd, alive, room, reserve) =>
    alive >= room || crowd >= Math.floor(room * SPARKS.regionShare) || (crowd > 0 && alive >= room - reserve);

  // Marks the bars that cannot throw a common spark now, on any of the canvases being drawn from this spectrum
  function takeSparkRegions(sp, key) {
    const { bars, taken, crowd } = sp;
    const width = bars * SPARKS.regionWidth;
    taken.fill(0);
    for (let v = 0; v < views.length; v++) {
      const view = views[v];
      if (view.key !== key || !isDrawn(view)) continue;
      const room = sparkRoom(view, sp, false);
      let alive = 0;
      crowd.fill(0);
      for (let n = 0; n < view.sparks.length; n++) {
        const spark = view.sparks[n];
        if (!spark.alive || spark.age >= SPARKS.holdAge[0]) continue;
        alive++;
        for (let i = Math.max(0, Math.floor(spark.bar - width) + 1); i < Math.min(bars, spark.bar + width); i++) crowd[i]++;
      }
      for (let i = 0; i < bars; i++) if (isRegionFull(crowd[i], alive, room, SPARKS.reserve)) taken[i] = 1;
    }
  }

  // How rich the music is now, and how much all of it jumps above the last moments. Starts, follows and ends the
  // "moments" (see SPARKS). One that is still growing gives the rest of its sparks in the next frames.
  function followMusic(sp, dt, fresh) {
    const { bars } = sp;
    const gain = 20 * DB * Math.log10(Math.max(0.01, volume) / 0.5); // the analysers listen after the user volume (0.5 at the start)
    const follow = 1 - Math.exp(-dt / SPARKS.momentBaseS);
    let sum = 0;
    let jumps = 0;
    for (let channel = 0; channel < 2; channel++) {
      const level = sp.level[channel];
      const quick = sp.quick[channel];
      const rise = sp.rise[channel];
      const aim = sp.aim[channel];
      for (let i = 0; i < bars; i++) {
        if (level[i] > 0) sum += Math.max(0, level[i] - gain);
        const jump = level[i] - quick[i];
        quick[i] += fresh ? jump : jump * follow;
        rise[i] = !fresh && jump > 0 && aim[i] >= SPARKS.minLevel ? jump : 0;
        jumps += rise[i];
      }
    }
    const [calm, full] = SPARKS.richDb;
    const rich = clamp((sum / (2 * bars * DB) - calm) / (full - calm), 0, 1);
    sp.rich += (rich - sp.rich) * (1 - Math.exp(-dt / (rich > sp.rich ? SPARKS.richRiseS : SPARKS.richFallS)));

    sp.momentCount = 0;
    sp.momentTokens = Math.min(SPARKS.momentTokens, sp.momentTokens + lively(SPARKS.momentPerSecond, sp) * dt);
    const jump = jumps / (2 * bars * DB);
    const enough = Math.max(SPARKS.momentDb, SPARKS.momentRatio * sp.usual);
    sp.usual += (Math.min(jump, enough) - sp.usual) * (1 - Math.exp(-dt / SPARKS.usualS)); // a big moment barely raises it
    if (fresh) sp.momentTop = 0;
    if (sp.momentTop) {
      sp.momentAge += dt;
      if (jump < sp.momentTop * SPARKS.momentEnd || sp.momentAge > SPARKS.momentMaxS) sp.momentTop = 0;
    } else if (jump >= enough) {
      sp.momentAge = 0;
      sp.momentGiven = 0;
      sp.momentTop = jump;
    }
    if (!sp.momentTop || fresh || sp.warmup > 0) return;
    sp.momentTop = Math.max(sp.momentTop, jump);
    const strength = clamp((jump / enough - 1) / (SPARKS.momentFull - 1), 0, 1);
    const [few, many] = SPARKS.momentSparks;
    const wanted = Math.max(1, Math.round((few + (many - few) * strength) * lively([SPARKS.momentCalm, 1], sp)));
    while (sp.momentGiven < wanted && sp.momentTokens >= 1 && addMomentSpark(sp)) sp.momentGiven++;
  }

  // The bar that rose most, away from the sparks this moment already has. False when there is none left.
  function addMomentSpark(sp) {
    const { bars, held } = sp;
    let best = 0;
    let bar = -1;
    let channel = 0;
    for (let c = 0; c < 2; c++) {
      const level = sp.level[c];
      const rise = sp.rise[c];
      for (let i = 0; i < bars; i++) {
        if (rise[i] < SPARKS.thresholdDb[0] * DB || held[i] > 0) continue;
        if ((i > 0 && level[i - 1] > level[i]) || (i < bars - 1 && level[i + 1] > level[i])) continue;
        const score = rise[i] * birthOdds(i / Math.max(1, bars - 1));
        if (score <= best) continue;
        best = score;
        bar = i;
        channel = c;
      }
    }
    if (bar < 0) return false;
    holdBars(sp, bar, SPARKS.momentWidth);
    sp.density += 1;
    sp.momentTokens -= 1;
    sp.tokens = Math.max(0, sp.tokens - 1);
    const spark = sp.moment[sp.momentCount++];
    spark.bar = bar;
    spark.channel = channel;
    spark.db = sp.rise[channel][bar] / DB;
    spark.height = sp.aim[channel][bar];
    return true;
  }

  // Looks for the attacks of this frame: local peaks that jumped well above the recent level of their band.
  // Big peaks first. Others: the strongest ones, only in regions with room, after the cooldown and with some luck.
  // Both only while there are tokens. `fresh`: the first frame after a pause only learns the levels.
  function detectAttacks(sp, dt, fresh) {
    const { bars, held, taken } = sp;
    sp.attackCount = 0;
    sp.bigCount = 0;
    sp.cooldown = Math.max(0, sp.cooldown - dt);
    sp.density *= Math.exp(-dt / SPARKS.denseS);
    // Silence and the warm-up earn no tokens and do not lower the threshold
    if (fresh) sp.warmup = SPARKS.warmupS;
    else if (sp.sounding && sp.warmup > 0) sp.warmup -= dt;
    else if (sp.sounding) {
      sp.tokens = Math.min(Math.max(sp.tokens, lively(SPARKS.tokens, sp)), sp.tokens + lively(SPARKS.maxPerSecond, sp) * dt);
      sp.threshold = Math.max(SPARKS.thresholdDb[0], sp.threshold - SPARKS.thresholdFall * dt);
    }
    const ready = !fresh && sp.warmup <= 0 && sp.tokens >= 1;
    const { threshold } = sp;
    let sounding = false;
    const rise = 1 - Math.exp(-dt / SPARKS.recentRiseS);
    const fall = 1 - Math.exp(-dt / SPARKS.recentFallS);
    let found = false;
    for (let i = 0; i < bars; i++) held[i] = Math.max(0, held[i] - dt);
    for (let channel = 0; channel < 2; channel++) {
      const level = sp.level[channel];
      const recent = sp.recent[channel];
      const before = sp.before[channel];
      const smooth = sp.smooth[channel];
      const aim = sp.aim[channel];
      const score = sp.score[channel];
      for (let i = 0; i < bars; i++) {
        score[i] = 0;
        if (smooth[i] >= SPARKS.minLevel) sounding = true;
        const jump = level[i] - recent[i];
        const bigJump = level[i] - before[i];
        recent[i] += fresh ? jump : jump * (jump > 0 ? rise : fall);
        before[i] += fresh ? bigJump : bigJump * (bigJump > 0 ? rise : fall);
        if (held[i] > 0) { // still the big peak that already has its spark
          recent[i] = Math.max(recent[i], level[i]);
          before[i] = Math.max(before[i], level[i]);
          continue;
        }
        if (!ready || bigJump < threshold * DB) continue; // never less than `jump`
        if ((i > 0 && level[i - 1] > level[i]) || (i < bars - 1 && level[i + 1] > level[i])) continue;
        const across = i / Math.max(1, bars - 1);
        if (bigJump / DB >= between(SPARKS.bigDb, across) && aim[i] >= between(SPARKS.bigLevel, across)) {
          addBigPeak(sp, i, channel, bigJump / DB, aim[i]);
          continue;
        }
        const db = jump / DB;
        if (taken[i] || sp.cooldown > 0 || db < threshold || smooth[i] < SPARKS.minLevel) continue;
        score[i] = db * birthOdds(across);
        found = true;
      }
    }
    sp.sounding = sounding;
    if (sp.bigCount) { // the big ones speak for this frame
      keepStrongest(sp, Math.min(SPARKS.together, Math.floor(sp.tokens)));
      sp.density += sp.bigCount;
      for (let n = 0; n < sp.bigCount; n++) countBirth(sp, sp.big[n].bar);
      return;
    }
    for (let n = 0; found && n < SPARKS.together && sp.tokens >= 1; n++) found = tryAttack(sp);
  }

  // Only the `most` strongest big peaks of this frame stay, in the first places of the list
  function keepStrongest(sp, most) {
    const { big } = sp;
    const count = Math.min(most, sp.bigCount);
    for (let n = 0; n < count; n++) {
      let best = n;
      for (let i = n + 1; i < sp.bigCount; i++) if (big[i].db > big[best].db) best = i;
      const strongest = big[best];
      big[best] = big[n];
      big[n] = strongest;
    }
    sp.bigCount = count;
  }

  // Pays for a birth. While its bars are held, the same attack may keep growing without a second spark.
  function countBirth(sp, bar) {
    sp.tokens -= 1;
    sp.threshold = Math.min(SPARKS.thresholdDb[1], sp.threshold + SPARKS.thresholdFall / lively(SPARKS.perSecond, sp));
    sp.cooldown = SPARKS.cooldownS;
    holdBars(sp, bar, SPARKS.bigWidth);
  }

  function holdBars(sp, bar, width) {
    const reach = Math.ceil(sp.bars * width);
    for (let i = Math.max(0, bar - reach); i <= Math.min(sp.bars - 1, bar + reach); i++) sp.held[i] = SPARKS.bigHoldS;
  }

  // Chance of a birth, from the far left (0) to the far right (1)
  const birthOdds = (across) => SPARKS.rareChance + (1 - SPARKS.rareChance) * Math.pow(across, SPARKS.trebleBias);

  // The strongest common attack left in a region with room tries its luck. False when there is none.
  function tryAttack(sp) {
    const { bars, taken } = sp;
    let best = 0;
    let bar = -1;
    let channel = 0;
    for (let c = 0; c < 2; c++) {
      const score = sp.score[c];
      for (let i = 0; i < bars; i++) {
        if (score[i] <= best || taken[i]) continue;
        best = score[i];
        bar = i;
        channel = c;
      }
    }
    if (bar < 0) return false;
    // Used up on both channels, whether it sparks or not: the same attack does not get a second try. `before` is left
    // alone, because the attack may still be growing into a big peak.
    const reach = Math.ceil(bars * SPARKS.attackWidth);
    for (let i = Math.max(0, bar - reach); i <= Math.min(bars - 1, bar + reach); i++) {
      taken[i] = 1; // the next try of this frame goes to another peak
      for (let c = 0; c < 2; c++) sp.recent[c][i] = Math.max(sp.recent[c][i], sp.level[c][i]);
    }
    const odds = birthOdds(bar / Math.max(1, bars - 1));
    if (Math.random() >= odds) return true;
    countBirth(sp, bar);
    const attack = sp.attacks[sp.attackCount++];
    attack.bar = bar;
    attack.channel = channel;
    attack.db = best / odds;
    attack.height = sp.smooth[channel][bar];
    return true;
  }

  // Neighbouring bars, and the same bars of the other channel, are one big peak: the strongest of them stands for it
  function addBigPeak(sp, bar, channel, db, height) {
    const reach = Math.ceil(sp.bars * SPARKS.bigWidth);
    let n = 0;
    while (n < sp.bigCount && Math.abs(sp.big[n].bar - bar) > reach) n++;
    if (n === sp.big.length) return;
    const peak = sp.big[n];
    if (n < sp.bigCount && peak.db >= db) return;
    if (n === sp.bigCount) sp.bigCount++;
    peak.bar = bar;
    peak.channel = channel;
    peak.db = db;
    peak.height = height;
  }

  // A place in the pool, or null when its region is full. Sparks that have faded enough (holdAge) do not count as full;
  // when the room is over, the most faded of all gives its place.
  function sparkPlace(view, sp, bar, big) {
    const width = sp.bars * SPARKS.regionWidth;
    const holdAge = SPARKS.holdAge[big ? 1 : 0];
    const room = sparkRoom(view, sp, big);
    let alive = 0;
    let holding = 0;
    let crowd = 0;
    let free = null;
    let faded = null;
    for (let i = 0; i < view.sparks.length; i++) {
      const spark = view.sparks[i];
      if (!spark.alive) {
        free = spark;
        continue;
      }
      alive++;
      if (!faded || spark.age > faded.age) faded = spark;
      if (spark.age >= holdAge) continue;
      holding++;
      if (Math.abs(spark.bar - bar) < width) crowd++;
    }
    if (isRegionFull(crowd, holding, room, big ? 0 : SPARKS.reserve)) return null;
    return alive < room ? free : faded;
  }

  function bearSpark(view, sp, attack, big) {
    const { bar, channel, db } = attack;
    const spark = sparkPlace(view, sp, bar, big);
    if (!spark) return;
    if (!sparkSprites) sparkSprites = makeSparkSprites();
    const { x, up, down, barW, mid } = view.geo;
    const scale = view.sparkScale;
    const out = channel === 0 ? -1 : 1; // left channel: up, right channel: down
    const height = Math.min(1, attack.height) * SPAN * (channel === 0 ? up[bar] : down[bar]);
    spark.alive = true;
    spark.sprite = oneOf(Math.random() < SPARKS.starChance ? sparkSprites.stars : sparkSprites.dots);
    spark.size = between(SPARKS.sizePx) * SPARKS.sizeScale * scale;
    spark.x = x[bar] + barW / 2;
    spark.y = mid + out * height;
    // Never pushed past the edge of the canvas: with little room above a tall bar it just travels less
    const room = Math.max(0, (channel === 0 ? mid : view.canvas.height - mid) - height - spark.size / 2);
    const speed = Math.min(db, SPARKS.maxAttackDb) * SPARKS.speedPerDb * scale;
    spark.vy = out * Math.min(speed, room * SPARKS.drag);
    spark.vx = speed * SPARKS.sideways * (Math.random() * 2 - 1);
    spark.age = 0;
    spark.fadeS = SPARKS.fadeS * (view.full ? 1 + Math.random() * SPARKS.fullscreen.fadeExtra : 1);
    spark.time = 0;
    spark.phase = Math.random() * 2 * Math.PI;
    spark.bar = bar;
    spark.channel = channel;
    spark.level = attack.height;
  }

  // Moves and fades the sparks of one canvas, then adds the ones of this frame's attacks
  function stepSparks(view, sp, dt) {
    const keep = Math.exp(-SPARKS.drag * dt);
    const path = (1 - keep) / SPARKS.drag; // exact distance under drag, at any frame rate
    for (let i = 0; i < view.sparks.length; i++) {
      const spark = view.sparks[i];
      if (!spark.alive) continue;
      const ringing = Math.min(1, sp.smooth[spark.channel][spark.bar] / spark.level);
      spark.age += (dt / spark.fadeS) * (1 - SPARKS.ringingSlowdown * ringing);
      if (spark.age >= 1) {
        spark.alive = false;
        continue;
      }
      spark.time += dt;
      const sway = Math.sin(spark.phase + 2 * Math.PI * SPARKS.driftHz * spark.time) * SPARKS.driftPx * view.sparkScale;
      spark.x += spark.vx * path + sway * dt;
      spark.y += spark.vy * path;
      spark.vx *= keep;
      spark.vy *= keep;
    }
    for (let n = 0; n < sp.momentCount; n++) bearSpark(view, sp, sp.moment[n], true);
    for (let n = 0; n < sp.bigCount; n++) bearSpark(view, sp, sp.big[n], true);
    for (let n = 0; n < sp.attackCount; n++) bearSpark(view, sp, sp.attacks[n], false);
  }

  function drawSparks({ c2d, sparks }) {
    for (let i = 0; i < sparks.length; i++) {
      const spark = sparks[i];
      if (!spark.alive) continue;
      const size = spark.size * (1 - SPARKS.shrink * spark.age);
      c2d.globalAlpha = SPARKS.alpha * Math.pow(1 - spark.age, SPARKS.fadeCurve);
      c2d.drawImage(spark.sprite, spark.x - size / 2, spark.y - size / 2, size, size);
    }
    c2d.globalAlpha = 1;
  }

  // ---- stars behind the bars of the fullscreen view (parameters: STARS, at the top of this file)

  // Fixed pool, made the first time the visualizer opens and kept: every opening goes on where the last one stopped.
  // x and y are parts of the width and height, so a resize or a turn keeps the sky.
  let stars = null;
  function createStars() {
    const { max, layers, twinkleS } = STARS;
    const list = () => new Float32Array(max);
    const sky = { x: list(), y: list(), radius: list(), alpha: list(), speed: list(), phase: list(), rate: list(), time: 0 };
    for (let i = 0; i < max; i++) {
      // Golden ratio steps: whatever the number of stars in use, each layer gets its share
      let at = (i * 0.618034) % 1;
      let n = 0;
      while (n < layers.length - 1 && at >= layers[n].share) at -= layers[n++].share;
      const layer = layers[n];
      sky.x[i] = Math.random();
      sky.y[i] = Math.random();
      sky.radius[i] = between(layer.radiusPx);
      sky.alpha[i] = between(layer.alpha);
      sky.speed[i] = layer.speedPx;
      sky.phase[i] = Math.random() * 2 * Math.PI;
      sky.rate[i] = (2 * Math.PI) / between(twinkleS);
    }
    return sky;
  }

  const starCount = ({ canvas, dpr }) => Math.min(STARS.max, Math.round((canvas.width * canvas.height * STARS.perMegaPx) / (dpr * dpr * 1e6)));

  function stepStars(view, dt) {
    const { x, speed } = stars;
    const step = (dt * view.dpr) / view.canvas.width;
    stars.time += dt;
    for (let i = starCount(view) - 1; i >= 0; i--) {
      x[i] += speed[i] * step;
      if (x[i] >= 1) x[i] -= 1;
    }
  }

  function drawStars(view) {
    const { c2d, canvas, dpr } = view;
    const { x, y, radius, alpha, phase, rate, time } = stars;
    const { tones, twinkle } = STARS;
    const count = starCount(view);
    for (let tone = 0; tone < tones.length; tone++) {
      c2d.fillStyle = tones[tone];
      for (let i = tone; i < count; i += tones.length) {
        const r = radius[i] * dpr;
        c2d.globalAlpha = alpha[i] * (1 - twinkle * (0.5 + 0.5 * Math.sin(phase[i] + rate[i] * time)));
        c2d.beginPath();
        // One radius of room at both ends, so a star slides out and in instead of blinking
        c2d.arc(x[i] * (canvas.width + 2 * r) - r, y[i] * canvas.height, r, 0, 2 * Math.PI);
        c2d.fill();
      }
    }
    c2d.globalAlpha = 1;
  }

  // The vertical gradients of one canvas, one per group of columns. Made on first use after a resize, then reused.
  function viewGradients(view, state) {
    if (!view.gradients[state]) {
      const { mid, reach } = view.geo;
      const alpha = STATE_ALPHA[state];
      view.gradients[state] = Array.from({ length: COLOR_GROUPS }, (_, group) => {
        const saturation = Math.round(1000 * (1 - SATURATION_FALL * group / (COLOR_GROUPS - 1))) / 10;
        const g = view.c2d.createLinearGradient(0, mid - reach * SPAN, 0, mid + reach * SPAN);
        for (const [far, hue, light] of BAR_STOPS) {
          const color = `hsla(${hue}, ${saturation}%, ${light}%, ${alpha})`;
          g.addColorStop(0.5 - far / 2, color);
          g.addColorStop(0.5 + far / 2, color);
        }
        return g;
      });
    }
    return view.gradients[state];
  }

  function drawView(view) {
    const { c2d, canvas, geo } = view;
    if (!geo) return;
    const mine = session && session.deckId === view.deckId ? session : tail && tail.deckId === view.deckId ? tail : null;
    const live = view.deckId === vizDeck ? spectra.get(view.key) : null;
    const { x, up, down, barW, mid, minH, round } = geo;
    const fills = viewGradients(view, mine && mine.playing ? "playing" : mine ? "loading" : "idle");

    c2d.clearRect(0, 0, canvas.width, canvas.height);
    if (view.full) drawStars(view);
    if (view.line) {
      c2d.fillStyle = view.line.fill;
      c2d.fillRect(0, view.line.y, canvas.width, view.line.height);
    }
    for (let group = 0, i = 0; group < COLOR_GROUPS; group++) {
      const end = Math.round((group + 1) * x.length / COLOR_GROUPS);
      c2d.fillStyle = fills[group];
      c2d.beginPath();
      for (; i < end; i++) {
        // Always between the resting height and the limit of that bar, so nothing can leave the frame
        // 31/12 08:33 (Alexandre): a band with no sound draws nothing (no resting dot); the CSS center line stays.
        const a = live ? Math.round(Math.max(0, Math.min(1, live.smooth[0][i])) * SPAN * up[i]) : 0;
        const b = live ? Math.round(Math.max(0, Math.min(1, live.smooth[1][i])) * SPAN * down[i]) : 0;
        if (a + b < 1) continue;
        if (round && c2d.roundRect) c2d.roundRect(x[i], mid - a, barW, a + b, round);
        else c2d.rect(x[i], mid - a, barW, a + b);
      }
      c2d.fill();
    }
    if (live) drawSparks(view);
  }

  // While the fullscreen visualizer is open, it is the only canvas drawn
  const isDrawn = (v) => (fullscreen ? v === fullscreen.view : v.onScreen) && v.deckId === vizDeck;

  function canAnimate() {
    return Boolean(analysers && vizDeck && !document.hidden && views.some(isDrawn));
  }

  function wakeVisualizers() {
    if (session && session.playing && vizDeck !== session.deckId) {
      vizDeck = session.deckId;
      spectra.clear();
    }
    if (!canAnimate()) {
      if (frameId) cancelAnimationFrame(frameId);
      frameId = 0;
    } else if (!frameId) frameId = requestAnimationFrame(frame);
    // Static states (idle, loading) are drawn once, outside the loop
    for (const v of views) if (v.deckId !== vizDeck) drawView(v);
  }

  let lastTickMs = 0; // previous animation frame, drawn or not

  function frame(ms) {
    frameId = 0;
    if (!canAnimate()) return;
    const gap = ms - lastTickMs;
    const startedAt = performance.now();
    lastTickMs = ms;
    if (!fullscreen && gap > 0 && gap < 100) pace += (gap - pace) * 0.05;
    const playing = Boolean(heard());
    const calm = Boolean(reduceMotion && reduceMotion.matches);
    // Reduced motion: four quiet updates per second instead of a full-rate animation
    if (ms - lastFrameMs >= (calm && playing ? 250 : MIN_FRAME_MS)) {
      const paused = ms - lastFrameMs > 500; // the loop was stopped: old levels say nothing about new attacks
      const dt = Math.min(0.25, (ms - lastFrameMs) / 1000);
      lastFrameMs = ms;
      frameNo++;
      readAnalysers();
      let moving = false;
      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        if (!isDrawn(view)) continue;
        let sp = spectra.get(view.key);
        if (!sp) spectra.set(view.key, (sp = createSpectrum(view.bars, vizDeck, Boolean(view.full && view.tier.barPx), sparkLimits(view.full))));
        if (sp.stamp !== frameNo) {
          const fresh = paused || sp.stamp !== frameNo - 1;
          sp.stamp = frameNo;
          updateSpectrum(sp, dt, !calm);
          if (!calm) {
            takeSparkRegions(sp, view.key);
            followMusic(sp, dt, fresh);
            detectAttacks(sp, dt, fresh);
          }
        }
        if (calm) clearSparks(view); // reduced motion: no sparks at all
        else {
          stepSparks(view, sp, dt);
          if (view.full) stepStars(view, dt);
        }
        moving = moving || sp.moving;
        drawView(view);
      }
      if (!playing && !moving) { // the bars have settled after a stop: nothing left to animate
        vizDeck = null;
        for (const view of views) {
          clearSparks(view);
          drawView(view);
        }
        return;
      }
    }
    if (fullscreen && fullscreen.view.probe && playing && !calm) probeFrame(fullscreen.view, gap, performance.now() - startedAt);
    if (playing ? ctx.state === "running" : true) frameId = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- fullscreen visualizer
  // One overlay with one canvas, which is just another view of the FFT engine above. It opens from the FFT of the
  // deck that plays and closes with a click or tap, Escape or the browser's Back. The music never notices.
  // The overlay fills the visible page. The browser's own fullscreen is not used on purpose: it shows a message on how
  // to leave it, which a page cannot hide (Alexandre, 31/12/2026).

  let overlay = null; // made on first use, in the page only while open
  let fullscreen = null; // { view, deckId, top, scrollX, scrollY, width, openedAt, turn, portrait } while open
  let leavingHistory = false; // our own history.back() is still on its way

  function openFullscreen(deckId, top) {
    if (fullscreen || leavingHistory || !(session && session.playing && session.deckId === deckId)) return;
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.className = "fft-fullscreen";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.tabIndex = -1;
      const canvas = document.createElement("canvas");
      canvas.setAttribute("aria-hidden", "true");
      overlay.appendChild(canvas);
      overlay.addEventListener("click", () => {
        // The second click of a double click on the small FFT must not close what the first one opened
        if (fullscreen && performance.now() - fullscreen.openedAt > 350) closeFullscreen();
      });
    }
    if (!stars) stars = createStars();
    const canvas = overlay.firstChild;
    const view = {
      canvas, c2d: canvas.getContext("2d"), deckId, full: true, onScreen: true, bars: 0, geo: null, gradients: {},
      sparks: createSparks(true), sparkScale: 1, tier: null, probe: null, steppedDown: false, dpr: 1
    };
    const root = document.documentElement;
    fullscreen = {
      view, deckId, top, scrollX: window.scrollX, scrollY: window.scrollY, width: window.innerWidth, openedAt: performance.now(),
      turn: { angle: 0, next: 0, timer: 0, motion: null }, portrait: false
    };
    // Same room for the page while its scrollbar is gone, so nothing reflows behind the overlay
    root.style.paddingRight = `${Math.max(0, window.innerWidth - root.clientWidth)}px`;
    root.classList.add("fft-fullscreen-open");
    overlay.setAttribute("aria-label", t("a11y.fftFullscreen"));
    document.body.appendChild(overlay);
    overlay.focus({ preventScroll: true });

    for (const small of views) clearSparks(small); // they stop being drawn: nothing should hang in mid-air on return
    views.push(view);
    if (viewRO) {
      try { viewRO.observe(canvas, { box: "device-pixel-content-box" }); } catch { viewRO.observe(canvas); }
    }
    measureFullscreen();

    window.addEventListener("keydown", onFullscreenKey, true);
    window.addEventListener("resize", measureFullscreen);
    window.addEventListener("orientationchange", measureFullscreen);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", measureFullscreen);

    // Back closes the visualizer instead of leaving the page
    history.pushState({ ...history.state, fftFullscreen: true }, "");
    startTilt(); // iOS only asks for the sensor straight from the tap
    wakeVisualizers();
  }

  const hasMouse = () => Boolean(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);

  function onFullscreenKey(event) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeFullscreen();
    } else if (event.key === "Tab") event.preventDefault(); // nothing else to focus inside the dialog
  }

  function measureFullscreen() {
    if (!fullscreen) return;
    placeCanvas();
    measureView(fullscreen.view);
  }

  // ---- turning the canvas (parameters: FFT_TURN, at the top of this file)

  // Centered on the screen, turned by `angle`. The same steps in every call, so the browser can animate between two.
  const turned = (box, w, h, angle, scale) =>
    `translate(${box.width / 2}px, ${box.height / 2}px) rotate(${angle}deg) scale(${scale}) translate(${-w / 2}px, ${-h / 2}px)`;

  // Lays the canvas out for the current screen and turn. Only the transform turns it: its own width stays the long
  // side, which is what measureView reads (clientWidth and ResizeObserver ignore transforms).
  function placeCanvas(before = null) {
    const { view, turn } = fullscreen;
    const box = overlay.getBoundingClientRect();
    fullscreen.portrait = box.height > box.width;
    if (!fullscreen.portrait) { // the browser has turned the page: never turn twice
      clearTimeout(turn.timer);
      turn.angle = turn.next = 0;
    }
    if (turn.motion) turn.motion.cancel();
    turn.motion = null;
    const { style } = view.canvas;
    const w = turn.angle ? box.height : box.width;
    const h = turn.angle ? box.width : box.height;
    const end = turned(box, w, h, turn.angle, 1);
    style.width = turn.angle ? `${w}px` : "";
    style.height = turn.angle ? `${h}px` : "";
    style.transformOrigin = turn.angle ? "0 0" : "";
    style.transform = turn.angle ? end : "";
    if (before === null || before === turn.angle || !view.canvas.animate || (reduceMotion && reduceMotion.matches)) return;
    const start = turned(box, w, h, before, Math.min(w, h) / Math.max(w, h)); // small enough to fit while across
    turn.motion = view.canvas.animate(
      [{ transform: start, transformOrigin: "0 0" }, { transform: end, transformOrigin: "0 0" }],
      { duration: FFT_TURN.turnMs, easing: FFT_TURN.easing }
    );
  }

  // Which way is up, from the tilt sensor. Its angles mean the same on Android and iOS, unlike the acceleration,
  // whose sign is reversed on iOS.
  function onTilt({ beta, gamma }) {
    if (!fullscreen || beta === null || gamma === null || beta === undefined || gamma === undefined) return;
    const b = (beta * Math.PI) / 180;
    const g = (gamma * Math.PI) / 180;
    const right = -Math.cos(b) * Math.sin(g); // how much the right side of the device points up...
    const top = Math.sin(b); // ...and its top side
    fullscreen.turn.oriented = true;
    applyTilt(right, top);
  }

  // Gravity, only while the tilt sensor gives nothing
  function onMotion({ accelerationIncludingGravity: a }) {
    if (!fullscreen || fullscreen.turn.oriented || !a || a.x == null || a.y == null) return;
    const size = Math.hypot(a.x, a.y, a.z || 0);
    if (size < 3) return; // free fall, or no reading yet
    const apple = /iP(hone|ad|od)/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const sign = apple ? -1 : 1; // iOS reports the opposite direction
    applyTilt(sign * a.x / size, sign * a.y / size);
  }

  function applyTilt(right, top) {
    const { turn } = fullscreen;
    let next = turn.angle;
    if (!fullscreen.portrait) next = 0;
    else if (Math.hypot(right, top) >= FFT_TURN.minTilt) {
      const { orientation } = window.screen;
      const page = orientation ? orientation.angle : window.orientation || 0; // what the browser has already turned
      const angle = mod((Math.atan2(right, top) * 180) / Math.PI - page + 180, 360) - 180;
      if (Math.abs(angle) <= FFT_TURN.uprightDeg) next = 0;
      else if (Math.abs(Math.abs(angle) - 90) <= FFT_TURN.sidewaysDeg) next = angle > 0 ? 90 : -90;
    }
    if (next === turn.next) return;
    turn.next = next;
    clearTimeout(turn.timer);
    if (next !== turn.angle) turn.timer = setTimeout(turnCanvas, FFT_TURN.holdMs);
  }

  function turnCanvas() {
    if (!fullscreen) return;
    const { turn, view } = fullscreen;
    const before = turn.angle;
    turn.angle = turn.next;
    placeCanvas(before);
    measureView(view);
  }

  // Listens to the tilt sensor while the visualizer is open. Refused or missing: there is just no turning.
  function startTilt() {
    const Tilt = window.DeviceOrientationEvent;
    if (!Tilt || hasMouse()) return;
    const opened = fullscreen;
    const listen = () => {
      if (fullscreen !== opened) return;
      window.addEventListener("deviceorientation", onTilt);
      window.addEventListener("devicemotion", onMotion);
    };
    if (typeof Tilt.requestPermission !== "function") return listen();
    try {
      Tilt.requestPermission().then((answer) => { if (answer === "granted") listen(); }).catch(() => {});
    } catch {}
  }

  function stopTilt({ view, turn }) {
    window.removeEventListener("deviceorientation", onTilt);
    window.removeEventListener("devicemotion", onMotion);
    clearTimeout(turn.timer);
    if (turn.motion) turn.motion.cancel();
    view.canvas.removeAttribute("style"); // the same canvas opens again next time
  }

  function onPopState() {
    if (leavingHistory) leavingHistory = false;
    else closeFullscreen(true);
  }

  function closeFullscreen(fromHistory = false) {
    if (!fullscreen) return;
    const { view, deckId, top, scrollX, scrollY, width } = fullscreen;
    stopTilt(fullscreen);
    fullscreen = null;
    window.removeEventListener("keydown", onFullscreenKey, true);
    window.removeEventListener("resize", measureFullscreen);
    window.removeEventListener("orientationchange", measureFullscreen);
    if (window.visualViewport) window.visualViewport.removeEventListener("resize", measureFullscreen);

    if (viewRO) viewRO.unobserve(view.canvas);
    views.splice(views.indexOf(view), 1);
    dropSpectrum(view.key);
    overlay.remove();
    view.canvas.width = view.canvas.height = 0; // gives the big bitmap back

    const root = document.documentElement;
    root.classList.remove("fft-fullscreen-open");
    root.style.paddingRight = "";
    // Same place as before, unless the screen was turned or resized meanwhile
    if (window.innerWidth === width && (window.scrollX !== scrollX || window.scrollY !== scrollY)) {
      window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
    }

    // Back to the FFT that opened it, or to its play button if the deck has stopped. The catalog may have been
    // rendered again, so the element is looked up now.
    const playing = Boolean(session && session.playing && session.deckId === deckId);
    const target = top
      ? document.getElementById(playing ? "gen-music-viz-btn" : "gen-play-btn")
      : document.querySelector(playing ? `.deck-fft[data-fft-deck="${deckId}"] .deck-fft-panel` : `.music-btn[data-music-deck="${deckId}"]`);
    if (target) target.focus({ preventScroll: true });

    if (!fromHistory) {
      leavingHistory = true;
      history.back();
      setTimeout(() => { leavingHistory = false; }, 1000); // in case the browser never reports it
    }
    wakeVisualizers();
  }

  // Called on every state or language change: the visualizer only lives while its deck plays
  function syncFullscreen() {
    if (!fullscreen) return;
    if (session && session.playing && session.deckId === fullscreen.deckId) overlay.setAttribute("aria-label", t("a11y.fftFullscreen"));
    else closeFullscreen();
  }

  // The FFT panel of a deck card under an event, if there is one
  const cardFft = (event) => event.target.closest && event.target.closest(".deck-fft-panel");
  const openFromCard = (panel) => openFullscreen(panel.closest(".deck-fft").getAttribute("data-fft-deck"), false);

  // ---------------------------------------------------------------- init

  function init() {
    document.querySelectorAll("#sound [data-music-deck]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const deckId = btn.getAttribute("data-music-deck");
        const isFft = btn.id === "gen-music-viz-btn";
        if (isFft && session && session.playing && session.deckId === deckId) openFullscreen(deckId, true);
        else toggleDeck(deckId);
      });
    });
    // Delegated, like the volume below
    document.addEventListener("click", (event) => {
      const panel = cardFft(event);
      if (panel) openFromCard(panel);
    });
    document.addEventListener("keydown", (event) => {
      const panel = (event.key === "Enter" || event.key === " ") && cardFft(event);
      if (!panel) return;
      event.preventDefault(); // Space must not scroll the page
      if (!event.repeat) openFromCard(panel);
    });
    window.addEventListener("popstate", onPopState);
    // Delegated: the catalog is rendered again on language changes
    document.addEventListener("input", (event) => {
      if (event.target.matches(".music-volume")) setVolume(Number(event.target.value));
    });
    // If the hero video is ever unmuted, it becomes the only audio source
    const heroVideo = document.getElementById("hero-logo-video");
    if (heroVideo) heroVideo.addEventListener("volumechange", () => { if (!heroVideo.muted) stopAll(); });
    document.addEventListener("visibilitychange", wakeVisualizers);
    window.addEventListener("tecnotarot:langchange", syncUi);
    syncUi();
  }

  function getState() {
    return {
      deck: session ? session.deckId : null,
      playing: Boolean(session && session.playing),
      loading: Boolean(session && session.loading),
      chapterId: session ? session.chapterId : null,
      chapters: session ? [...session.chapters] : [],
      cycles: session && session.cycles !== NO_CYCLES ? { ...session.cycles } : null,
      loadedSamples: sampleCache.buffers.size,
      totalDaySamples: session ? session.dayFiles.size : 0,
      activeGroups: session ? [...session.active] : [],
      activeVoices: session ? session.voices : 0,
      audioState: ctx ? ctx.state : "uninitialized",
      visualizerRunning: Boolean(frameId),
      visualizerFullscreen: Boolean(fullscreen),
      previewPlaying: Boolean(preview) && !preview.audio.paused
    };
  }

  return { init, toggleDeck, stopAll, togglePreview, syncUi, getState, dailyChapters, dailyOpening, dayCycles };
})();
