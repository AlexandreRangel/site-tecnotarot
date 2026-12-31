// Live deck music: one Web Audio engine for the four decks + FFT visualizers.
// Rules and architecture: docs/dynamic-music-previews.md
//
//   deck session (samples -> group buses -> deck master chain -> fade) -> user volume -> output
//   user volume -> channel splitter -> TWO AnalyserNodes, left and right (they only listen)
//
// Only one session sounds at a time. All FFT canvases are drawn from a single analysis pass per frame (one read per
// channel), in a single requestAnimationFrame loop that only runs while there is something to see.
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
  const NOTE_PC = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
  const STOP_FADE_S = 0.45;
  const MELODIC = new Set(["eno_loops", "random_walk", "chords", "scatter"]);

  // Shared output
  let ctx = null;
  let userVolumeGain = null;
  let volume = 0.5;
  let analysers = null; // [left, right]

  // Current session and the samples kept in memory (one deck at a time)
  let session = null;
  let sampleCache = { deckId: null, buffers: new Map(), pending: new Map() };
  const manifests = new Map();
  const reverbIRs = new Map();

  // Static preview files (decks without live music; single instance so only 1 audio plays at a time)
  const previewAudio = new Audio();
  previewAudio.preload = "none";
  let activePreviewBtn = null;
  let activePreviewSrc = null;
  let previewSessionId = 0;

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

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      // Larger output buffers: music needs no low latency, and a busy phone is then less likely to stutter
      try { ctx = new AC({ latencyHint: "playback" }); } catch { ctx = new AC(); }
      ctx.addEventListener("statechange", wakeVisualizers);

      userVolumeGain = forceStereo(ctx.createGain());
      userVolumeGain.gain.value = volume;

      userVolumeGain.connect(ctx.destination);

      // The only two AnalyserNodes of the page, one per channel: post-master, post-volume, shared by every FFT.
      // They are a side branch that only listens: nothing in it reaches the output.
      const splitter = ctx.createChannelSplitter(2);
      userVolumeGain.connect(splitter);
      analysers = [0, 1].map((channel) => {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096; // ~12 Hz per bin, so the bass bars show real detail
        analyser.smoothingTimeConstant = 0.45;
        analyser.minDecibels = -100;
        analyser.maxDecibels = -15;
        splitter.connect(analyser, channel);
        return analyser;
      });
    }
    return ctx.state === "suspended" ? ctx.resume() : Promise.resolve();
  }

  // One volume for every deck: all the sliders show and change this same value
  function setVolume(value) {
    volume = value;
    previewAudio.volume = volume;
    if (userVolumeGain) userVolumeGain.gain.setTargetAtTime(volume, ctx.currentTime, 0.05);
    syncVolumeSliders();
  }

  function syncVolumeSliders() {
    document.querySelectorAll(".music-volume").forEach((slider) => {
      if (Number(slider.value) !== volume) slider.value = String(volume);
    });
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

    const fade = forceStereo(ctx.createGain());
    fade.gain.value = 0.0001;

    chain(input, filter("highpass", mst.highpass_hz || 70, 0.707), comp, makeup, ...eq, limiter, clip, fade, userVolumeGain);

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
      input, reverbSend, delaySend, fade,
      dispose() {
        fade.disconnect();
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
    stopAll();
    muteHeroVideo();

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

      // Soft opening: 6 s from -12 dB, after a click-free 60 ms ramp
      const now = ctx.currentTime;
      const { gain } = s.graph.fade;
      gain.setValueAtTime(0.0001, now);
      gain.linearRampToValueAtTime(dbToGain(-12), now + 0.06);
      gain.exponentialRampToValueAtTime(1, now + 6);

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

  function stopDeck() {
    const s = session;
    if (!s) return;
    session = null;
    s.stopped = true;
    s.playing = false;
    s.loading = false;
    s.timers.forEach(clearTimeout);
    s.timers.clear();
    if (s.graph) {
      const now = ctx.currentTime;
      const { gain } = s.graph.fade;
      const from = Math.max(0.0001, gain.value);
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(from, now);
      gain.exponentialRampToValueAtTime(0.0001, now + STOP_FADE_S);
      setTimeout(() => {
        for (const node of s.nodes) try { node.stop(); } catch {}
        s.graph.dispose();
      }, STOP_FADE_S * 1000 + 40);
    }
    syncUi();
  }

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
        btn.setAttribute("data-i18n-aria", key);
        btn.setAttribute("aria-label", t(key));
        btn.setAttribute("title", t(key));
      }
    });
    // FFT + volume (top player and deck cards): only visible while their deck plays
    const focused = document.activeElement;
    document.querySelectorAll(".sound-player, .deck-fft").forEach((panel) => {
      const on = Boolean(session && session.playing && session.deckId === panel.getAttribute("data-fft-deck"));
      panel.classList.toggle("is-visible", on);
    });
    // The top FFT is also a pause button: when it hides itself, keyboard focus goes to the play button beside it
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
    if (!activePreviewSrc) return;
    activePreviewBtn = [...document.querySelectorAll(".deck-audio-btn")].find((b) => b.getAttribute("data-audio") === activePreviewSrc) || activePreviewBtn;
    setPreviewBtnState(activePreviewBtn, true);
  }

  function stopPreview() {
    previewSessionId++; // invalidates any play() still pending
    if (!activePreviewSrc) return;
    previewAudio.pause();
    previewAudio.currentTime = 0;
    activePreviewSrc = null;
    setPreviewBtnState(activePreviewBtn, false);
    activePreviewBtn = null;
  }

  function togglePreview(src, btn) {
    const same = activePreviewSrc === src;
    stopAll();
    if (!src || same) return;
    muteHeroVideo();
    const id = ++previewSessionId;
    activePreviewBtn = btn;
    activePreviewSrc = src;
    previewAudio.volume = volume;
    previewAudio.src = src;
    previewAudio.play().catch(() => { if (id === previewSessionId) stopPreview(); });
    if (typeof gtag === "function") gtag("event", "audio_play", { deck: btn.getAttribute("data-deck-id"), engine: "preview" });
    setPreviewBtnState(btn, true);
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
  const spectra = new Map(); // number of bars -> spectrum (typed arrays, see createSpectrum)
  let freqData = null; // [left, right]
  let timeData = null; // scratch buffer, used by one channel at a time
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
        if (view) measureView(view, e.devicePixelContentBoxSize && e.devicePixelContentBoxSize[0]);
      }
    })
    : null;

  function measureView(view, exact) {
    const w = view.canvas.clientWidth;
    const h = view.canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = exact && Math.abs(exact.inlineSize - w * dpr) <= 1 ? exact.inlineSize : Math.round(w * dpr);
    const height = Math.round(h * dpr);
    // As many bars as fit sharply: at least 2 CSS px for each bar and its gap, and 1 device px for each of the two
    // (2 px bars on the top FFT, which has room for them). It never goes below 56 (phones), the cards never below 40.
    const fits = (n) => w >= n * 2 && width >= (view.top ? n * 3 : n * 2 + 1);
    view.bars = view.top ? [216, 180, 144, 120, 108, 96, 72, 64].find(fits) || 56 : [144, 120, 108, 96, 72, 56, 48].find(fits) || 40;
    if (view.canvas.width !== width || view.canvas.height !== height) {
      view.canvas.width = width;
      view.canvas.height = height;
    }
    const host = view.canvas.parentElement;
    const css = getComputedStyle(host);
    const radius = Math.max(0, (parseFloat(css.borderTopLeftRadius) || 0) - (parseFloat(css.borderTopWidth) || 0));
    view.geo = barGeometry(view.bars, width, height, dpr, radius * dpr);
    view.bars = view.geo.bars; // the pitch may fit a few more bars than the preset
    view.gradients = {};
    drawView(view);
  }

  // Positions and height limits of the bars, in device pixels. The bars span the whole width. They stay `margin` (at
  // least 1 CSS px, and at least one gap) off the border, also along the rounded corners.
  function barGeometry(bars, cw, ch, dpr, corner) {
    // 31/12 08:42 (Alexandre): every gap exactly the same. Whole device pixels only: one integer pitch (bar + gap)
    // for all the bars; what is left over is split between the two ends instead of between the bars.
    const minInset = Math.max(1, Math.round(1.25 * dpr));
    const pitch = Math.max(2, Math.floor((cw - 2 * minInset + 1) / bars));
    const barW = Math.max(1, Math.min(Math.round(3 * dpr), pitch - 1, Math.round(pitch * 0.6)));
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
      if (views[i].canvas.isConnected) continue;
      if (viewIO) viewIO.unobserve(views[i].canvas);
      if (viewRO) viewRO.unobserve(views[i].canvas);
      views.splice(i, 1);
    }
    document.querySelectorAll("canvas[data-fft-deck]").forEach((canvas) => {
      if (viewOf(canvas)) return;
      const view = {
        canvas, c2d: canvas.getContext("2d"), deckId: canvas.getAttribute("data-fft-deck"),
        top: !canvas.closest(".deck-fft"), onScreen: !viewIO, bars: 56, geo: null, gradients: {}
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

  // Splits 45 Hz..TOP_HZ into logarithmic bands: bar i covers the FFT bins from edges[i] up to edges[i + 1]. The
  // range up to the deck's kneeHz has almost all the bars; the rare highs above it share the last few.
  // Band edges only move forward, so no FFT bin is shared between two bars.
  function createSpectrum(bars, deckId) {
    const bins = analysers[0].frequencyBinCount;
    const binHz = ctx.sampleRate / (bins * 2);
    const minHz = 45;
    const knee = DECKS[deckId].kneeHz;
    // MYS-139 31/12 02:32 (Alexandre): give back half of the room the highs lost. Before 8f55ace8 the bars spread
    // evenly on a log scale over 45 Hz..12 kHz, so knee..12 kHz had ln(12000/knee)/ln(12000/45) of the bars
    // (Bauhaus 19.7%, others 9.7%); since then it had TAIL_BARS (7%). Now: the middle of the two.
    const before = Math.log(12000 / knee) / Math.log(12000 / minHz);
    const tail = (before + TAIL_BARS) / 2 + 0.05; // 31/12 08:32 (Alexandre): +5% of the width for the highs: Bauhaus ~18.3%, Gaia, Classic and Chinese ~13.3%
    const main = bars - Math.max(3, Math.round(bars * tail));
    const edges = new Int32Array(bars + 1);
    const tilt = new Float32Array(bars);
    edges[0] = Math.max(1, Math.round(minHz / binHz));
    for (let i = 0; i < bars; i++) {
      const hz = i < main ? minHz * Math.pow(knee / minHz, (i + 1) / main) : knee * Math.pow(TOP_HZ / knee, (i + 1 - main) / (bars - main));
      edges[i + 1] = Math.min(bins, Math.max(edges[i] + 1, Math.round(hz / binHz)));
      const centre = Math.sqrt(edges[i] * edges[i + 1]) * binHz;
      tilt[i] = Math.max(0, Math.min(TILT_MAX, Math.log2(centre / TILT_FROM_HZ) * TILT));
    }
    const pair = () => [new Float32Array(bars), new Float32Array(bars)];
    return { bars, edges, tilt, level: pair(), peak: pair(), smooth: pair(), ref: REF_MIN, stamp: 0, moving: false };
  }

  // The single analysis pass of the frame: one read per channel. Bars move only with real audio.
  function readAnalysers() {
    if (!freqData) {
      freqData = [new Uint8Array(analysers[0].frequencyBinCount), new Uint8Array(analysers[1].frequencyBinCount)];
      timeData = new Float32Array(analysers[0].fftSize);
    }
    const sounding = session && session.playing && ctx.state === "running";
    for (let channel = 0; channel < 2; channel++) {
      const data = freqData[channel];
      if (!sounding) {
        data.fill(0);
        continue;
      }
      analysers[channel].getByteFrequencyData(data);
      // The analyser can retain smoothed data after its channel goes silent: ignore that stale spectrum
      analysers[channel].getFloatTimeDomainData(timeData);
      let i = 0;
      while (i < timeData.length && timeData[i] < 0.000001 && timeData[i] > -0.000001) i++;
      if (i === timeData.length) data.fill(0);
    }
  }

  // Moves the bars `dt` seconds towards the current sound. Automatic gain: the recent loudest band sits near the
  // top, falling slowly in quieter passages; a curve keeps the middle levels moving.
  function updateSpectrum(sp, dt, eased) {
    const { bars, edges, tilt } = sp;
    let max = 0;
    for (let channel = 0; channel < 2; channel++) {
      const data = freqData[channel];
      const level = sp.level[channel];
      for (let i = 0; i < bars; i++) {
        let top = 0;
        for (let b = edges[i]; b < edges[i + 1]; b++) if (data[b] > top) top = data[b];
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
      const smooth = sp.smooth[channel];
      for (let i = 0; i < bars; i++) {
        const x = level[i];
        peak[i] = Math.max(x, peak[i] - REF_FALL * dt);
        const ref = sp.ref - BAND_GAIN * Math.max(0, sp.ref - peak[i]);
        const floor = Math.max(3 * DB, ref - WINDOW);
        const aim = x > floor ? Math.pow(Math.min(1, (x - floor) / (ref + HEADROOM - floor)), CURVE) : 0;
        const next = smooth[i] + (aim - smooth[i]) * (aim > smooth[i] ? up : down);
        smooth[i] = aim === 0 && next < 0.01 ? 0 : next;
        if (smooth[i] > 0) sp.moving = true;
      }
    }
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
    const mine = session && session.deckId === view.deckId ? session : null;
    const live = view.deckId === vizDeck ? spectra.get(view.bars) : null;
    const { x, up, down, barW, mid, minH, round } = geo;
    const fills = viewGradients(view, mine && mine.playing ? "playing" : mine ? "loading" : "idle");

    c2d.clearRect(0, 0, canvas.width, canvas.height);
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
  }

  const isDrawn = (v) => v.onScreen && v.deckId === vizDeck;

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

  function frame(ms) {
    frameId = 0;
    if (!canAnimate()) return;
    const playing = Boolean(session && session.playing);
    const calm = Boolean(reduceMotion && reduceMotion.matches);
    // Reduced motion: four quiet updates per second instead of a full-rate animation
    if (ms - lastFrameMs >= (calm && playing ? 250 : MIN_FRAME_MS)) {
      const dt = Math.min(0.25, (ms - lastFrameMs) / 1000);
      lastFrameMs = ms;
      frameNo++;
      readAnalysers();
      let moving = false;
      for (let i = 0; i < views.length; i++) {
        const view = views[i];
        if (!isDrawn(view)) continue;
        let sp = spectra.get(view.bars);
        if (!sp) spectra.set(view.bars, (sp = createSpectrum(view.bars, vizDeck)));
        if (sp.stamp !== frameNo) {
          sp.stamp = frameNo;
          updateSpectrum(sp, dt, !calm);
        }
        moving = moving || sp.moving;
        drawView(view);
      }
      if (!playing && !moving) { // the bars have settled after a stop: nothing left to animate
        vizDeck = null;
        return;
      }
    }
    if (playing ? ctx.state === "running" : true) frameId = requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------- init

  function init() {
    document.querySelectorAll("#sound [data-music-deck]").forEach((btn) => {
      btn.addEventListener("click", () => toggleDeck(btn.getAttribute("data-music-deck")));
    });
    // Delegated: the catalog is rendered again on language changes
    document.addEventListener("input", (event) => {
      if (event.target.matches(".music-volume")) setVolume(Number(event.target.value));
    });
    previewAudio.addEventListener("ended", stopPreview);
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
      previewPlaying: Boolean(activePreviewSrc) && !previewAudio.paused
    };
  }

  return { init, toggleDeck, stopAll, togglePreview, syncUi, getState, dailyChapters, dailyOpening, dayCycles };
})();
