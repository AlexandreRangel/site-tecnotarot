// Bauhaus Day 1 Live Web Audio Engine + Deck Preview Audio Coordinator
// Strict stereo effects chain (StereoPannerNode, decorrelated stereo ConvolverNode IR,
// true L/R ping-pong delay, explicit 2-channel stereo master bus & post-master AnalyserNode).
window.TecnoAudio = (() => {
  const AUDIO_BASE = "/assets/audio/bauhaus-gen/";
  const ENGINE_URL = AUDIO_BASE + "engine.json";
  const NOTE_PC = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };

  let ctx = null;
  let engine = null;
  let engineFetchPromise = null;

  // Stereo audio graph nodes
  let masterIn = null;
  let masterHpf = null;
  let masterComp = null;
  let masterMakeup = null;
  let masterLimiter = null;
  let masterSoftClip = null;
  let fadeGain = null;
  let userVolumeGain = null;
  let analyser = null;
  let reverbSendBus = null;
  let delaySendBus = null;
  const groupGains = new Map();

  // Decoded AudioBuffers & in-flight fetches
  const buffers = new Map();
  const samplePromises = new Map();

  // Playback state
  let playing = false;
  let loading = false;
  let hasStarted = false; // the decorative idle silhouette only shows before the first play
  let sessionId = 0;
  let startTimeCtx = 0;
  let activeVoices = 0;
  const activeNodes = new Set();
  let timers = [];

  // Chapter & section state
  let chapterOrder = [];
  let chapterPos = 0;
  let currentChapter = null;
  let currentChapterId = null;
  let activeGroupIds = new Set(["base", "capitulos"]);
  let sectionVariation = { density: 0.75, octaveShift: 0 };
  let chapterStartedAtMs = 0;
  let nextChapterPreloaded = false;

  // Variety / hold / family tracking
  const holdUntilMs = new Map();
  const familyLastMs = new Map();
  const familyLastSample = new Map();
  const randomWalkDegree = new Map();

  // Day sample tracking (for status/diagnostics)
  let daySampleFiles = new Set();

  // Deck preview audio element (single instance ensures only 1 audio plays at a time)
  const previewAudio = new Audio();
  previewAudio.preload = "none";
  let activePreviewBtn = null;
  let activePreviewSrc = null;
  let previewSessionId = 0;

  function dbToGain(db) {
    return Math.pow(10, (db || 0) / 20);
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function forceStereo(node) {
    try {
      node.channelCount = 2;
      node.channelCountMode = "explicit";
      node.channelInterpretation = "speakers";
    } catch {}
    return node;
  }

  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  }

  function makePrng(seed) {
    let s = (seed >>> 0) || 1;
    return () => {
      s = (Math.imul(1664525, s) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function getTodayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function computeDailyChapterOrder(list) {
    if (!Array.isArray(list) || !list.length) return [];
    const key = getTodayKey();
    const h = hashString("bauhaus|" + key);
    const firstIdx = h % list.length;
    const rng = makePrng(h ^ 0x9e3779b9);
    const rest = list.filter((_, i) => i !== firstIdx);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = rest[i];
      rest[i] = rest[j];
      rest[j] = tmp;
    }
    return [list[firstIdx], ...rest];
  }

  function createSoftClipCurve(ceiling) {
    const n = 2048;
    const curve = new Float32Array(n);
    const lim = ceiling || 0.78;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = lim * Math.tanh(x / lim);
    }
    return curve;
  }

  function createStereoReverbIR(audioCtx, t60s, predelayMs) {
    const sr = audioCtx.sampleRate;
    const dur = Math.max(2, Math.min(8.5, t60s || 7));
    const preSamples = Math.floor(((predelayMs || 18) / 1000) * sr);
    const total = Math.floor(dur * sr) + preSamples;
    const buf = audioCtx.createBuffer(2, total, sr);
    const decay = Math.log(1000) / dur; // -60 dB at t = t60s

    // Two strictly decorrelated exponential-decay stereo channels with gentle HF damping
    for (let ch = 0; ch < 2; ch++) {
      const out = buf.getChannelData(ch);
      const rng = makePrng(ch === 0 ? 0x51a7b3c1 : 0x8f2d9e47);
      let lp = 0;
      let energy = 0;
      for (let i = preSamples; i < total; i++) {
        const t = (i - preSamples) / sr;
        // Box-Muller Gaussian noise for smooth hall density
        const u1 = Math.max(1e-6, rng());
        const u2 = rng();
        const g = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        const env = Math.exp(-decay * t);
        // Subtle time-varying lowpass damping to mimic 6.5 kHz hall absorption
        const alpha = 0.35 + 0.45 * Math.exp(-t * 0.4);
        lp = lp + alpha * (g - lp);
        const sample = lp * env;
        out[i] = sample;
        energy += sample * sample;
      }
      const norm = energy > 0 ? 1 / Math.sqrt(energy) : 1;
      for (let i = preSamples; i < total; i++) {
        out[i] *= norm;
      }
    }
    return buf;
  }

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      buildAudioGraph();
    }
    if (ctx.state === "suspended") return ctx.resume();
    return Promise.resolve();
  }

  function buildAudioGraph() {
    const revCfg = (engine && engine.effects && engine.effects.reverb) || {};
    const dlyCfg = (engine && engine.effects && engine.effects.delay) || {};
    const mstCfg = (engine && engine.effects && engine.effects.master) || {};
    const beatS = 60 / ((engine && engine.tempo_bpm) || 64);

    // Stereo master input bus
    masterIn = forceStereo(ctx.createGain());
    masterIn.gain.value = 1;

    // 1. Master HPF 70 Hz (stereo)
    masterHpf = forceStereo(ctx.createBiquadFilter());
    masterHpf.type = "highpass";
    masterHpf.frequency.value = mstCfg.highpass_hz || 70;
    masterHpf.Q.value = 0.707;

    // 2. Soft Bus Compressor (stereo)
    masterComp = forceStereo(ctx.createDynamicsCompressor());
    const compCfg = mstCfg.compressor || {};
    masterComp.threshold.value = compCfg.threshold_dbfs ?? -25;
    masterComp.knee.value = compCfg.knee_db ?? 6;
    masterComp.ratio.value = compCfg.ratio ?? 2;
    masterComp.attack.value = (compCfg.attack_ms ?? 30) / 1000;
    masterComp.release.value = (compCfg.release_ms ?? 350) / 1000;

    // 3. Makeup Gain (engine.json layers sit around -35 dB; makeup brings to -14 LUFS)
    masterMakeup = forceStereo(ctx.createGain());
    const makeupDb = (mstCfg.makeup_db ?? (engine && engine.measured && engine.measured.makeup_db) ?? 38.99);
    // Slightly conservative (-4 dB headroom) on Web Audio where convolver + limiter differ from offline LUFS
    masterMakeup.gain.value = dbToGain(makeupDb - 4);

    // 4. Master EQ chain (stereo): low-shelf 180 Hz +0.5 dB, peaking 1200 Hz -0.5 dB, high-shelf 5000 Hz -3 dB
    let eqTail = masterMakeup;
    const eqBands = Array.isArray(mstCfg.eq) && mstCfg.eq.length ? mstCfg.eq : [
      { type: "low_shelf", freq_hz: 180, gain_db: 0.5 },
      { type: "peaking", freq_hz: 1200, gain_db: -0.5, q: 0.7 },
      { type: "high_shelf", freq_hz: 5000, gain_db: -3 }
    ];
    for (const band of eqBands) {
      const f = forceStereo(ctx.createBiquadFilter());
      f.type = band.type === "low_shelf" ? "lowshelf" : band.type === "high_shelf" ? "highshelf" : "peaking";
      f.frequency.value = band.freq_hz || 1000;
      f.gain.value = band.gain_db || 0;
      if (band.q) f.Q.value = band.q;
      eqTail.connect(f);
      eqTail = f;
    }

    // 5. Soft Limiter + Safety Soft Clipper (stereo)
    masterLimiter = forceStereo(ctx.createDynamicsCompressor());
    const limCfg = mstCfg.limiter || {};
    masterLimiter.threshold.value = limCfg.ceiling_dbfs ?? -2.5;
    masterLimiter.knee.value = 3;
    masterLimiter.ratio.value = 20;
    masterLimiter.attack.value = (limCfg.attack_ms ?? 1) / 1000;
    masterLimiter.release.value = (limCfg.release_ms ?? 200) / 1000;

    masterSoftClip = forceStereo(ctx.createWaveShaper());
    masterSoftClip.curve = createSoftClipCurve(dbToGain(limCfg.ceiling_dbfs ?? -2.0));
    masterSoftClip.oversample = "2x";

    // 6. Fade envelope gain (6s fade-in from -12 dB, smooth fade-out on pause)
    fadeGain = forceStereo(ctx.createGain());
    fadeGain.gain.value = 0.0001;

    // 7. User volume slider (#audio-volume, default 0.5)
    userVolumeGain = forceStereo(ctx.createGain());
    const volSlider = document.getElementById("audio-volume");
    userVolumeGain.gain.value = volSlider ? parseFloat(volSlider.value) : 0.5;

    // 8. Post-master AnalyserNode (stereo)
    analyser = forceStereo(ctx.createAnalyser());
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.45;
    analyser.minDecibels = -85;
    analyser.maxDecibels = -15;

    // Wire Master Chain
    masterIn.connect(masterHpf);
    masterHpf.connect(masterComp);
    masterComp.connect(masterMakeup);
    eqTail.connect(masterLimiter);
    masterLimiter.connect(masterSoftClip);
    masterSoftClip.connect(fadeGain);
    fadeGain.connect(userVolumeGain);
    userVolumeGain.connect(analyser);
    analyser.connect(ctx.destination);

    // === REVERB (Stereo Convolver, 7s decorrelated IR, 18ms predelay, 220Hz 4th-order HPF send, 6.5kHz LPF return) ===
    reverbSendBus = forceStereo(ctx.createGain());
    reverbSendBus.gain.value = 1;
    const revHp1 = forceStereo(ctx.createBiquadFilter());
    revHp1.type = "highpass";
    revHp1.frequency.value = revCfg.send_highpass_hz || 220;
    revHp1.Q.value = 0.707;
    const revHp2 = forceStereo(ctx.createBiquadFilter());
    revHp2.type = "highpass";
    revHp2.frequency.value = revCfg.send_highpass_hz || 220;
    revHp2.Q.value = 0.707;

    const convolver = ctx.createConvolver();
    convolver.normalize = false;
    convolver.buffer = createStereoReverbIR(ctx, revCfg.t60_s || 7, 18);

    const revLp = forceStereo(ctx.createBiquadFilter());
    revLp.type = "lowpass";
    revLp.frequency.value = revCfg.return_lowpass_hz || 6500;
    revLp.Q.value = 0.707;

    const revRet = forceStereo(ctx.createGain());
    revRet.gain.value = dbToGain(revCfg.return_db ?? -1);

    reverbSendBus.connect(revHp1);
    revHp1.connect(revHp2);
    revHp2.connect(convolver);
    convolver.connect(revLp);
    revLp.connect(revRet);
    revRet.connect(masterIn);

    // === PING-PONG DELAY (True Stereo L/R, 0.3477 beat ≈ 326ms, feedback 0.55, LPF 2800Hz, HPF 220Hz) ===
    delaySendBus = forceStereo(ctx.createGain());
    delaySendBus.gain.value = 1;
    const dlyHp1 = forceStereo(ctx.createBiquadFilter());
    dlyHp1.type = "highpass";
    dlyHp1.frequency.value = dlyCfg.highpass_hz || 220;
    dlyHp1.Q.value = 0.707;
    const dlyHp2 = forceStereo(ctx.createBiquadFilter());
    dlyHp2.type = "highpass";
    dlyHp2.frequency.value = dlyCfg.highpass_hz || 220;
    dlyHp2.Q.value = 0.707;

    const delayTimeS = clamp((dlyCfg.time_beats || 0.3477) * beatS, 0.05, 1.5);
    const fbAmt = clamp(dlyCfg.feedback ?? 0.55, 0, 0.88);
    const lpHz = dlyCfg.lowpass_hz || 2800;

    const delayL = ctx.createDelay(2.0);
    delayL.delayTime.value = delayTimeS;
    const delayR = ctx.createDelay(2.0);
    delayR.delayTime.value = delayTimeS;

    const dlyLpL = ctx.createBiquadFilter();
    dlyLpL.type = "lowpass";
    dlyLpL.frequency.value = lpHz;
    const dlyLpR = ctx.createBiquadFilter();
    dlyLpR.type = "lowpass";
    dlyLpR.frequency.value = lpHz;

    const fbL = ctx.createGain();
    fbL.gain.value = fbAmt;
    const fbR = ctx.createGain();
    fbR.gain.value = fbAmt;

    const merger = ctx.createChannelMerger(2);
    const dlyRet = forceStereo(ctx.createGain());
    dlyRet.gain.value = 0.85;

    // Input enters Left tap -> bounces to Right tap -> bounces back to Left tap
    delaySendBus.connect(dlyHp1);
    dlyHp1.connect(dlyHp2);
    dlyHp2.connect(delayL);

    delayL.connect(dlyLpL);
    dlyLpL.connect(merger, 0, 0); // Left channel output
    dlyLpL.connect(fbL);
    fbL.connect(delayR);

    delayR.connect(dlyLpR);
    dlyLpR.connect(merger, 0, 1); // Right channel output
    dlyLpR.connect(fbR);
    fbR.connect(delayL);

    merger.connect(dlyRet);
    dlyRet.connect(masterIn);
  }

  function ensureGroupBuses() {
    if (!ctx || !engine || !masterIn) return;
    for (const g of engine.groups) {
      if (!groupGains.has(g.id)) {
        const gg = forceStereo(ctx.createGain());
        gg.gain.value = (g.id === "base" || g.id === "capitulos") ? 1 : 0.0001;
        gg.connect(masterIn);
        groupGains.set(g.id, gg);
      }
    }
  }

  async function loadEngineManifest() {
    if (engine) return engine;
    if (!engineFetchPromise) {
      engineFetchPromise = fetch(ENGINE_URL)
        .then((r) => {
          if (!r.ok) throw new Error("Failed to fetch engine.json: " + r.status);
          return r.json();
        })
        .then((data) => {
          engine = data;
          return engine;
        });
    }
    return engineFetchPromise;
  }

  function loadOneSample(file) {
    if (buffers.has(file)) return Promise.resolve(buffers.get(file));
    if (samplePromises.has(file)) return samplePromises.get(file);
    const p = fetch(AUDIO_BASE + file)
      .then((res) => {
        if (!res.ok) return null;
        return res.arrayBuffer();
      })
      .then((ab) => {
        if (!ab || !ctx) return null;
        return ctx.decodeAudioData(ab);
      })
      .then((decoded) => {
        if (decoded) buffers.set(file, decoded);
        return decoded;
      })
      .catch(() => null);
    samplePromises.set(file, p);
    return p;
  }

  async function loadBatch(files, concurrency = 6) {
    const queue = [...new Set(files)].filter((f) => f && !buffers.has(f));
    if (!queue.length) return;
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (idx < queue.length) {
        const file = queue[idx++];
        await loadOneSample(file);
      }
    });
    await Promise.all(workers);
  }

  function getSamplesForChapter(chapterId) {
    if (!engine) return { baseSamples: [], chapterSamples: [] };
    const baseSamples = [];
    const chapterSamples = [];
    for (const s of engine.samples) {
      if (!s.chapters || !s.chapters.length) {
        baseSamples.push(s);
      } else if (s.chapters.includes(chapterId)) {
        chapterSamples.push(s);
      }
    }
    return { baseSamples, chapterSamples };
  }

  function pickSamplesForInstrument(instName, chapterId) {
    if (!engine) return [];
    const matches = engine.samples.filter((s) => {
      if (s.instrument !== instName) return false;
      if (s.chapters && s.chapters.length) {
        return chapterId ? s.chapters.includes(chapterId) : false;
      }
      return true;
    });
    return matches.filter((s) => buffers.has(s.file));
  }

  function midiFromDegree(degree, octave) {
    const rootPc = NOTE_PC[engine.key.root] ?? 9;
    const scale = engine.scales[engine.key.mode] || [0, 9, 10, 11, 7, 8, 2, 1, 5, 4, 3, 6];
    const len = scale.length;
    const octShift = Math.floor(degree / len);
    const idx = ((degree % len) + len) % len;
    const oct = (octave ?? 3) + octShift + (sectionVariation.octaveShift || 0);
    return 12 * (oct + 1) + rootPc + scale[idx];
  }

  function applyRegister(midi) {
    const reg = engine.register || { ceiling_midi: 69, rare_prob: 0.05, rare_max_midi: 79, rare_db: -6, rare_max_dur_s: 1.5 };
    let m = midi;
    let extraDb = 0;
    let maxDur = null;
    if (m > reg.ceiling_midi) {
      if (Math.random() < (reg.rare_prob || 0.05)) {
        while (m > reg.rare_max_midi) m -= 12;
        extraDb = reg.rare_db || -6;
        maxDur = reg.rare_max_dur_s || 1.5;
      } else {
        while (m > reg.ceiling_midi) m -= 12;
      }
    }
    while (m < 28) m += 12;
    return { midi: m, extraDb, maxDur };
  }

  function tuningCents(midi) {
    const tun = engine.tuning;
    if (!tun || !Array.isArray(tun.cents) || !tun.cents.length) return 0;
    const idx = (((midi - (tun.tonic_pc ?? 9)) % 12) + 12) % 12;
    return tun.cents[idx] || 0;
  }

  function euclidMask(k, n, rot) {
    const out = new Array(n).fill(false);
    if (n <= 0 || k <= 0) return out;
    for (let i = 0; i < n; i++) {
      if (Math.floor((i * k) / n) !== Math.floor(((i - 1) * k) / n)) {
        out[(i + (rot || 0) + n) % n] = true;
      }
    }
    return out;
  }

  function checkVarietyAndFamily(instName, pool) {
    const nowMs = performance.now();
    const hold = holdUntilMs.get(instName) || 0;
    if (nowMs < hold) return null;

    if (engine.variety && Array.isArray(engine.variety.families)) {
      for (const fam of engine.variety.families) {
        if (fam.instruments && fam.instruments.includes(instName)) {
          const last = familyLastMs.get(fam.id) || 0;
          if (nowMs - last < (fam.min_gap_s || 0) * 1000) return null;
          familyLastMs.set(fam.id, nowMs);
          if (fam.no_repeat && pool.length > 1) {
            const prevId = familyLastSample.get(fam.id);
            const filtered = pool.filter((s) => s.id !== prevId);
            if (filtered.length) {
              const chosen = filtered[Math.floor(Math.random() * filtered.length)];
              familyLastSample.set(fam.id, chosen.id);
              return chosen;
            }
          }
          const chosen = pool[Math.floor(Math.random() * pool.length)];
          familyLastSample.set(fam.id, chosen.id);
          return chosen;
        }
      }
    }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function triggerVoice({ groupId, layer, instName, midi, velocity, durS, pan, detuneSemis = 0, extraDb = 0 }) {
    if (!playing || !ctx || !engine) return;
    if (!activeGroupIds.has(groupId)) return;
    const maxVoices = engine.max_voices || 24;
    if (activeVoices >= maxVoices) return;

    const pool = pickSamplesForInstrument(instName, currentChapterId);
    if (!pool.length) return;

    let sample = null;
    if (midi != null && pool.some((s) => s.pitched && s.root != null)) {
      let bestDist = Infinity;
      for (const s of pool) {
        const d = Math.abs((s.root ?? 60) - midi);
        if (d < bestDist) {
          bestDist = d;
          sample = s;
        }
      }
    } else {
      sample = checkVarietyAndFamily(instName, pool);
    }
    if (!sample) return;

    const buf = buffers.get(sample.file);
    if (!buf) return;

    const insMeta = (engine.instruments && engine.instruments[instName]) || {};
    let rate = 1;
    let regExtraDb = extraDb;
    let regMaxDur = null;

    if (sample.pitched && sample.root != null && midi != null) {
      const reg = applyRegister(midi);
      regExtraDb += reg.extraDb;
      regMaxDur = reg.maxDur;
      const cents = tuningCents(reg.midi) + detuneSemis * 100;
      const semis = reg.midi - sample.root + cents / 100;
      rate = clamp(Math.pow(2, semis / 12), 0.25, 4.0);
    } else if (detuneSemis) {
      rate = clamp(Math.pow(2, detuneSemis / 12), 0.5, 2.0);
    }

    const totalDb = (layer.gain_db ?? -32) + (insMeta.gain_db ?? 0) + (sample.gainDb ?? 0) + regExtraDb;
    const gainLin = clamp(dbToGain(totalDb) * clamp(velocity ?? 0.5, 0.05, 1.0), 0.0001, 1.5);

    const panLim = engine.pan_limit ?? 0.6;
    const clampedPan = insMeta.lowsCentered ? 0 : clamp(pan ?? 0, -panLim, panLim);

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const attackS = Math.max(0.012, layer.attack_s ?? 0.03);
    const naturalDur = buf.duration / rate;
    const targetDur = Math.min(naturalDur, regMaxDur || durS || naturalDur);
    const releaseS = Math.min(0.6, Math.max(0.06, targetDur * 0.25));

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(gainLin, now + Math.min(attackS, targetDur * 0.45));
    if (targetDur < naturalDur - 0.05) {
      const relStart = Math.max(now + attackS, now + targetDur - releaseS);
      env.gain.setValueAtTime(gainLin, relStart);
      env.gain.linearRampToValueAtTime(0.0001, relStart + releaseS);
    }

    let postEnv = env;
    if (layer.lowpass_hz && layer.lowpass_hz < 18000) {
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = layer.lowpass_hz;
      lp.Q.value = 0.707;
      env.connect(lp);
      postEnv = lp;
    }

    // Strict StereoPannerNode for every voice, clamped to [-0.6, 0.6]
    const panner = ctx.createStereoPanner();
    panner.pan.value = clampedPan;

    src.connect(env);
    postEnv.connect(panner);

    const groupBus = groupGains.get(groupId) || masterIn;
    panner.connect(groupBus);

    // Pre-pan, post-envelope sends to stereo Reverb & Ping-Pong Delay
    const revAmt = clamp(layer.reverb_send ?? 0, 0, 1);
    if (revAmt > 0.001 && reverbSendBus) {
      const rs = ctx.createGain();
      rs.gain.value = revAmt;
      postEnv.connect(rs);
      rs.connect(reverbSendBus);
    }
    const dlyAmt = clamp(layer.delay_send ?? 0, 0, 1);
    if (dlyAmt > 0.001 && delaySendBus) {
      const ds = ctx.createGain();
      ds.gain.value = dlyAmt;
      postEnv.connect(ds);
      ds.connect(delaySendBus);
    }

    activeVoices++;
    activeNodes.add(src);
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      activeNodes.delete(src);
      try {
        src.disconnect();
        env.disconnect();
        panner.disconnect();
      } catch {}
    };

    src.start(now);
    if (targetDur < naturalDur - 0.05) {
      try { src.stop(now + targetDur + 0.08); } catch {}
    }
  }

  function scheduleTimer(fn, delayMs, sid) {
    const id = setTimeout(() => {
      if (!playing || sid !== sessionId) return;
      fn();
    }, Math.max(30, delayMs));
    timers.push(id);
    return id;
  }

  function startLayerSchedulers(sid) {
    const beatS = 60 / (engine.tempo_bpm || 64);

    for (const g of engine.groups) {
      for (const layer of g.layers) {
        const insts = layer.instruments || [];
        if (!insts.length) continue;

        if (layer.type === "eno_loops") {
          const voices = layer.voices || [{ degree: 0, period_s: 14 }];
          voices.forEach((v, vi) => {
            const periodMs = Math.max(2500, (v.period_s || 14) * 1000);
            const initialOffset = vi * 1400 + Math.random() * 2000;
            const tick = () => {
              if (!playing || sid !== sessionId) return;
              const prob = clamp((layer.play_prob ?? 0.8) * sectionVariation.density, 0.1, 1);
              if (Math.random() < prob) {
                const inst = insts[Math.floor(Math.random() * insts.length)];
                const velRange = layer.velocity || [0.3, 0.5];
                const vel = velRange[0] + Math.random() * (velRange[1] - velRange[0]);
                const pan = (layer.pan || 0) + (Math.random() * 2 - 1) * (layer.pan_jitter || 0.15);
                const midi = midiFromDegree(v.degree || 0, layer.octave ?? 2);
                triggerVoice({ groupId: g.id, layer, instName: inst, midi, velocity: vel, durS: layer.dur_s || 10, pan });
              }
              scheduleTimer(tick, periodMs * (0.9 + Math.random() * 0.2), sid);
            };
            scheduleTimer(tick, initialOffset, sid);
          });
        } else if (layer.type === "bed") {
          const xf = Math.max(1.5, layer.crossfade_s || 2.5);
          const loopBed = () => {
            if (!playing || sid !== sessionId) return;
            const inst = insts[0];
            const pool = pickSamplesForInstrument(inst, currentChapterId);
            const buf = pool.length ? buffers.get(pool[0].file) : null;
            const durS = buf ? buf.duration : 12;
            const width = clamp(layer.width ?? 0.5, 0, 0.6);
            triggerVoice({
              groupId: g.id,
              layer: { ...layer, attack_s: Math.min(xf, durS * 0.35) },
              instName: inst,
              midi: null,
              velocity: 0.85,
              durS,
              pan: (Math.random() < 0.5 ? -1 : 1) * width * 0.45
            });
            scheduleTimer(loopBed, Math.max(3000, (durS - xf) * 1000), sid);
          };
          scheduleTimer(loopBed, 250, sid);
        } else if (layer.type === "scatter") {
          const perMin = Math.max(0.05, layer.per_min || 1.0);
          const meanMs = (60 / perMin) * 1000;
          const nextScatter = () => {
            if (!playing || sid !== sessionId) return;
            const inst = insts[Math.floor(Math.random() * insts.length)];
            const velRange = layer.velocity || [0.4, 0.8];
            const vel = velRange[0] + Math.random() * (velRange[1] - velRange[0]);
            const pan = (layer.pan || 0) + (Math.random() * 2 - 1) * (layer.pan_range || 0.4);
            const degRange = layer.degree_range || [0, 11];
            const deg = degRange[0] + Math.floor(Math.random() * (degRange[1] - degRange[0] + 1));
            const midi = layer.octave != null ? midiFromDegree(deg, layer.octave) : null;
            const detuneSd = layer.detune_semitones_sd || 0;
            const detune = detuneSd ? ((Math.random() + Math.random() + Math.random() - 1.5) * detuneSd) : 0;
            triggerVoice({ groupId: g.id, layer, instName: inst, midi, velocity: vel, durS: layer.dur_s || null, pan, detuneSemis: detune });
            const expWait = -Math.log(Math.max(0.05, Math.random())) * (meanMs / Math.max(0.45, sectionVariation.density));
            scheduleTimer(nextScatter, clamp(expWait, 1200, 90000), sid);
          };
          scheduleTimer(nextScatter, 1200 + Math.random() * Math.min(meanMs, 8000), sid);
        } else if (layer.type === "random_walk") {
          const stepBeats = layer.step_beats || 1;
          const stepMs = Math.max(220, stepBeats * beatS * 1000);
          const euc = layer.euclid || [1, 4, 0];
          const mask = euclidMask(euc[0], euc[1], euc[2]);
          const range = layer.range || [0, 7];
          const weights = layer.step_weights || [[-1, 3], [0, 1], [1, 3]];
          const wTotal = weights.reduce((a, w) => a + w[1], 0);
          let stepIdx = 0;
          randomWalkDegree.set(layer.id, layer.start_degree ?? range[0]);

          const tickWalk = () => {
            if (!playing || sid !== sessionId) return;
            const hit = mask[stepIdx % mask.length];
            stepIdx++;
            const restProb = clamp((layer.rest_prob ?? 0.3) + (1 - sectionVariation.density) * 0.25, 0, 0.92);
            if (hit && Math.random() > restProb) {
              let deg = randomWalkDegree.get(layer.id) ?? 0;
              let r = Math.random() * wTotal;
              for (const [delta, w] of weights) {
                r -= w;
                if (r <= 0) {
                  deg += delta;
                  break;
                }
              }
              deg = clamp(deg, range[0], range[1]);
              randomWalkDegree.set(layer.id, deg);

              const inst = insts[Math.floor(Math.random() * insts.length)];
              const velRange = layer.velocity || [0.35, 0.6];
              const vel = velRange[0] + Math.random() * (velRange[1] - velRange[0]);
              const pan = (layer.pan || 0) + (Math.random() * 2 - 1) * (layer.pan_spread || 0.35);
              const midi = midiFromDegree(deg, layer.octave ?? 3);
              const durS = (layer.dur_beats || stepBeats) * beatS;
              const hum = (layer.humanize_s || 0) * Math.random() * 1000;
              scheduleTimer(() => {
                triggerVoice({ groupId: g.id, layer, instName: inst, midi, velocity: vel, durS, pan });
              }, hum, sid);
            }
            scheduleTimer(tickWalk, stepMs, sid);
          };
          scheduleTimer(tickWalk, 900 + Math.random() * 1500, sid);
        } else if (layer.type === "pattern") {
          const stepBeats = layer.step_beats || 0.5;
          const stepMs = Math.max(180, stepBeats * beatS * 1000);
          const euc = layer.euclid || [5, 12, 0];
          const mask = euclidMask(euc[0], euc[1], euc[2]);
          let stepIdx = 0;

          const tickPat = () => {
            if (!playing || sid !== sessionId) return;
            const pos = stepIdx % mask.length;
            const hit = mask[pos];
            stepIdx++;
            const restProb = clamp((layer.rest_prob ?? 0.5) + (1 - sectionVariation.density) * 0.2, 0, 0.94);
            if (hit && Math.random() > restProb) {
              const inst = insts[Math.floor(Math.random() * insts.length)];
              const velRange = layer.velocity || [0.3, 0.55];
              const vel = velRange[0] + Math.random() * (velRange[1] - velRange[0]);
              const accent = pos === 0 ? (layer.accent_db || 0) : 0;
              const pan = (layer.pan || 0) + (Math.random() * 2 - 1) * (layer.pan_spread || 0.45);
              triggerVoice({ groupId: g.id, layer, instName: inst, midi: null, velocity: vel, durS: null, pan, extraDb: accent });
            }
            scheduleTimer(tickPat, stepMs, sid);
          };
          scheduleTimer(tickPat, 1600 + Math.random() * 1600, sid);
        }
      }
    }
  }

  function scheduleSections(sid) {
    const secCfg = engine.sections || { length_s: [40, 80], crossfade_s: [10, 16], min_groups: 2, max_groups: 3 };
    const optionalGroups = engine.groups.map((g) => g.id).filter((id) => id !== "base" && id !== "capitulos");

    const rotateSection = (isFirst) => {
      if (!playing || sid !== sessionId) return;
      const minG = secCfg.min_groups || 2;
      const maxG = Math.min(optionalGroups.length, secCfg.max_groups || 3);
      const count = minG + Math.floor(Math.random() * (maxG - minG + 1));
      const shuffled = [...optionalGroups].sort(() => Math.random() - 0.5);
      const nextActive = new Set(["base", "capitulos", ...shuffled.slice(0, count)]);
      activeGroupIds = nextActive;

      const dens = (secCfg.variation && secCfg.variation.density) || [0.5, 0.9];
      sectionVariation.density = dens[0] + Math.random() * (dens[1] - dens[0]);
      const octs = (secCfg.variation && secCfg.variation.octave_shift) || [0];
      sectionVariation.octaveShift = octs[Math.floor(Math.random() * octs.length)] || 0;

      const xfRange = secCfg.crossfade_s || [10, 16];
      const xfS = isFirst ? 3.5 : (xfRange[0] + Math.random() * (xfRange[1] - xfRange[0]));
      const now = ctx.currentTime;
      for (const [gid, gnode] of groupGains.entries()) {
        const target = nextActive.has(gid) ? 1.0 : 0.0001;
        gnode.gain.cancelScheduledValues(now);
        gnode.gain.setValueAtTime(Math.max(0.0001, gnode.gain.value), now);
        gnode.gain.linearRampToValueAtTime(target, now + xfS);
      }

      const lenRange = secCfg.length_s || [40, 80];
      const lenMs = (lenRange[0] + Math.random() * (lenRange[1] - lenRange[0])) * 1000;
      scheduleTimer(() => rotateSection(false), lenMs, sid);
    };

    rotateSection(true);
  }

  function scheduleChapterProgression(sid) {
    const chCfg = engine.chapters || { length_s: [480, 540], crossfade_s: [20, 40] };
    const lenRange = chCfg.length_s || [480, 540];
    const xfRange = chCfg.crossfade_s || [20, 40];
    const durMs = (lenRange[0] + Math.random() * (lenRange[1] - lenRange[0])) * 1000;
    const preloadAheadMs = Math.max(30000, durMs - 45000);

    // Preload next chapter's 3-5 samples ~45s before chapter crossfade
    scheduleTimer(() => {
      if (!playing || sid !== sessionId || chapterOrder.length < 2) return;
      const nextCh = chapterOrder[(chapterPos + 1) % chapterOrder.length];
      const { chapterSamples } = getSamplesForChapter(nextCh.id);
      nextChapterPreloaded = true;
      loadBatch(chapterSamples.map((s) => s.file), 4);
    }, preloadAheadMs, sid);

    // Crossfade cleanly to next chapter
    scheduleTimer(() => {
      if (!playing || sid !== sessionId || chapterOrder.length < 2) return;
      chapterPos = (chapterPos + 1) % chapterOrder.length;
      currentChapter = chapterOrder[chapterPos];
      currentChapterId = currentChapter.id;
      chapterStartedAtMs = performance.now();
      nextChapterPreloaded = false;

      const capGain = groupGains.get("capitulos");
      if (capGain && ctx) {
        const xfS = xfRange[0] + Math.random() * (xfRange[1] - xfRange[0]);
        const now = ctx.currentTime;
        capGain.gain.cancelScheduledValues(now);
        capGain.gain.setValueAtTime(Math.max(0.0001, capGain.gain.value), now);
        capGain.gain.linearRampToValueAtTime(0.35, now + xfS * 0.45);
        capGain.gain.linearRampToValueAtTime(1.0, now + xfS);
      }
      scheduleChapterProgression(sid);
    }, durMs, sid);
  }

  function initStartHolds() {
    holdUntilMs.clear();
    familyLastMs.clear();
    familyLastSample.clear();
    if (!engine || !engine.variety || !Array.isArray(engine.variety.start_holds)) return;
    const nowMs = performance.now();
    for (const h of engine.variety.start_holds) {
      const range = h.hold_s || [0, 0];
      const waitS = range[0] + Math.random() * Math.max(0, range[1] - range[0]);
      for (const inst of h.instruments || []) {
        const prev = holdUntilMs.get(inst) || 0;
        holdUntilMs.set(inst, Math.max(prev, nowMs + waitS * 1000));
      }
    }
  }

  function updateGenUi() {
    const t = window.TecnoI18n ? window.TecnoI18n.t : (k) => k;
    const playLabel = t("sound.playLive");
    const stopLabel = t("sound.stopLive");

    const btn = document.getElementById("gen-play-btn");
    const status = document.getElementById("gen-status");
    if (btn) {
      const iconName = playing ? "pause" : loading ? "loading" : "play";
      const icon = btn.querySelector(":scope > .gen-play-icon");
      const text = btn.querySelector(":scope > .gen-play-label > .gen-play-text");
      if (icon && text) {
        const key = playing ? "sound.stopLive" : "sound.playLive";
        const value = playing ? stopLabel : playLabel;
        text.setAttribute("data-i18n", key);
        if (text.textContent !== value) text.textContent = value;
        if (icon.getAttribute("data-icon") !== iconName) {
          icon.setAttribute("data-icon", iconName);
          const shapes = {
            play: '<path d="M8 5.8v12.4c0 .65.7 1.05 1.26.72l10.1-6.2a.85.85 0 0 0 0-1.44l-10.1-6.2A.84.84 0 0 0 8 5.8Z" fill="currentColor" fill-opacity="0.16"/>',
            pause: '<rect x="6.5" y="5.5" width="3.5" height="13" rx="1.2" fill="currentColor" fill-opacity="0.16"/><rect x="14" y="5.5" width="3.5" height="13" rx="1.2" fill="currentColor" fill-opacity="0.16"/>',
            loading: '<path d="M20 12a8 8 0 1 1-8-8" />'
          };
          icon.innerHTML = shapes[iconName];
        }
        btn.setAttribute("aria-busy", String(loading));
        btn.dispatchEvent(new Event("tecnotarot:musiclabel"));
      }
      btn.setAttribute("aria-pressed", String(playing));
      btn.classList.toggle("is-playing", playing);
      btn.classList.toggle("is-loading", loading);
    }
    if (status) {
      status.textContent = playing ? t("sound.liveStatusPlaying") : t("sound.liveStatusIdle");
    }

    const heroBtn = document.getElementById("gen-music-viz-btn");
    if (heroBtn) {
      const activeLabel = playing ? stopLabel : playLabel;
      heroBtn.setAttribute("aria-pressed", String(playing));
      heroBtn.setAttribute("aria-label", activeLabel);
      heroBtn.setAttribute("title", activeLabel);
      heroBtn.setAttribute("data-i18n-aria", playing ? "sound.stopLive" : "sound.playLive");
      heroBtn.classList.toggle("is-playing", playing);
      heroBtn.classList.toggle("is-loading", loading);
    }

    // Bauhaus deck card button(s): same engine, same state
    const deckLabel = playing ? t("decks.previewPause") : t("decks.previewPlay");
    const deckIcon = playing ? "❚❚" : loading ? "…" : "▶";
    document.querySelectorAll('.deck-audio-btn[data-audio-mode="generative"]').forEach((deckBtn) => {
      deckBtn.classList.toggle("playing", playing);
      deckBtn.classList.toggle("is-playing", playing);
      deckBtn.classList.toggle("is-loading", loading);
      deckBtn.setAttribute("aria-pressed", String(playing));
      deckBtn.setAttribute("aria-busy", String(loading));
      setPreviewLabel(deckBtn, deckIcon, deckLabel);
      const deckName = deckBtn.getAttribute("data-deck-name");
      if (deckName) deckBtn.setAttribute("aria-label", `${deckLabel} — ${deckName}`);
    });
  }

  async function startGenerative() {
    if (playing || loading) return;
    stopPreview();
    muteHeroVideo();

    const sid = ++sessionId;
    loading = true;
    hasStarted = true;
    updateGenUi();

    try {
      await loadEngineManifest();
      if (sid !== sessionId) return;

      await ensureContext();
      if (sid !== sessionId) return;
      ensureGroupBuses();

      if (!chapterOrder.length && engine.chapters && Array.isArray(engine.chapters.list)) {
        chapterOrder = computeDailyChapterOrder(engine.chapters.list);
        chapterPos = 0;
      }
      currentChapter = chapterOrder[chapterPos] || { id: "campo_branco_1", title: "Campo Branco I" };
      currentChapterId = currentChapter.id;

      // Select ONLY non-chapter (base, 63) + today's chapter (4-5) samples (~3.3-3.6 MB, never all 126)
      const { baseSamples, chapterSamples } = getSamplesForChapter(currentChapterId);
      const allDaySamples = [...baseSamples, ...chapterSamples];
      daySampleFiles = new Set(allDaySamples.map((s) => s.file));

      // Priority bootstrap batch: essential base drones/pads/gestures + today's chapter samples
      const priorityInsts = new Set(["drone", "overtone", "gesture", "cap_cama_base", "bell", "t7pad_bauhau"]);
      const bootstrapFiles = [
        ...baseSamples.filter((s) => priorityInsts.has(s.instrument)).map((s) => s.file),
        ...chapterSamples.map((s) => s.file)
      ];
      const remainingFiles = allDaySamples
        .map((s) => s.file)
        .filter((f) => !bootstrapFiles.includes(f));

      await loadBatch(bootstrapFiles, 6);
      if (sid !== sessionId) return;

      loading = false;
      playing = true;
      startTimeCtx = ctx.currentTime;
      chapterStartedAtMs = performance.now();
      initStartHolds();
      updateGenUi();

      // Smooth 6s fade-in starting from -12 dB (0.251 linear) with click-free 60ms ramp from 0
      const now = ctx.currentTime;
      const startGain = dbToGain(-12);
      fadeGain.gain.cancelScheduledValues(now);
      fadeGain.gain.setValueAtTime(0.0001, now);
      fadeGain.gain.linearRampToValueAtTime(startGain, now + 0.06);
      fadeGain.gain.exponentialRampToValueAtTime(1.0, now + 6.0);

      if (typeof gtag === "function") {
        gtag("event", "audio_play", { deck: "bauhaus", chapter: currentChapterId });
      }

      scheduleSections(sid);
      startLayerSchedulers(sid);
      scheduleChapterProgression(sid);

      // Finish decoding the remaining base samples for today in the background
      loadBatch(remainingFiles, 6);
    } catch {
      if (sid === sessionId) {
        loading = false;
        playing = false;
        updateGenUi();
      }
    }
  }

  function stopGenerative() {
    sessionId++;
    const wasPlaying = playing;
    playing = false;
    loading = false;
    timers.forEach(clearTimeout);
    timers = [];

    if (ctx && fadeGain && wasPlaying) {
      const now = ctx.currentTime;
      fadeGain.gain.cancelScheduledValues(now);
      fadeGain.gain.setValueAtTime(Math.max(0.0001, fadeGain.gain.value), now);
      fadeGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      const nodesToStop = [...activeNodes];
      activeNodes.clear();
      setTimeout(() => {
        for (const node of nodesToStop) {
          try { node.stop(); } catch {}
        }
        activeVoices = 0;
      }, 480);
    } else {
      for (const node of activeNodes) {
        try { node.stop(); } catch {}
      }
      activeNodes.clear();
      activeVoices = 0;
    }

    updateGenUi();
  }

  function toggleGenerative() {
    if (playing || loading) stopGenerative();
    else startGenerative();
  }

  function setPreviewLabel(btnEl, icon, label) {
    btnEl.textContent = "";
    const ic = document.createElement("span");
    ic.className = "deck-audio-icon";
    ic.setAttribute("aria-hidden", "true");
    ic.textContent = icon;
    const tx = document.createElement("span");
    tx.className = "deck-audio-label";
    tx.textContent = label;
    btnEl.appendChild(ic);
    btnEl.appendChild(tx);
  }

  function normalizePreviewSrc(src) {
    return src && !src.startsWith("/") && !/^https?:/.test(src) ? "/" + src : src;
  }

  function setPreviewBtnState(btnEl, active) {
    const key = active ? "decks.previewPause" : "decks.previewPlay";
    const label = window.TecnoI18n ? window.TecnoI18n.t(key) : active ? "Pause preview" : "Preview music";
    btnEl.classList.toggle("playing", active);
    btnEl.setAttribute("aria-pressed", String(active));
    setPreviewLabel(btnEl, active ? "❚❚" : "▶", label);
    const deckName = btnEl.getAttribute("data-deck-name");
    if (deckName) btnEl.setAttribute("aria-label", `${label} — ${deckName}`);
  }

  // Rebinds the active preview to its button after the deck catalog is re-rendered (language change)
  function syncPreviewUi() {
    if (!activePreviewSrc) return;
    const match = Array.from(document.querySelectorAll(".deck-audio-btn[data-audio]"))
      .find((b) => normalizePreviewSrc(b.getAttribute("data-audio")) === activePreviewSrc);
    if (match) activePreviewBtn = match;
    if (activePreviewBtn) setPreviewBtnState(activePreviewBtn, true);
  }

  function syncUi() {
    updateGenUi();
    syncPreviewUi();
  }

  function syncPreviewVolume() {
    const volSlider = document.getElementById("audio-volume");
    previewAudio.volume = volSlider ? clamp(parseFloat(volSlider.value), 0, 1) : 0.5;
  }

  function stopPreview() {
    previewSessionId++; // invalidates any play() still pending
    previewAudio.pause();
    previewAudio.currentTime = 0;
    activePreviewSrc = null;
    if (activePreviewBtn) {
      setPreviewBtnState(activePreviewBtn, false);
      activePreviewBtn = null;
    }
  }

  function togglePreview(src, btnEl) {
    const nextSrc = normalizePreviewSrc(src);
    if (!nextSrc) return;
    if (activePreviewSrc === nextSrc && !previewAudio.paused) {
      stopPreview();
      return;
    }
    stopGenerative();
    muteHeroVideo();
    stopPreview();

    const sid = ++previewSessionId;
    activePreviewBtn = btnEl;
    activePreviewSrc = nextSrc;
    syncPreviewVolume();
    previewAudio.src = nextSrc;
    previewAudio.play().catch(() => {
      if (sid === previewSessionId) stopPreview();
    });
    if (typeof gtag === "function") {
      const deck = (String(src).split("/").pop() || "").replace(/\.[a-z0-9]+$/i, "") || "unknown";
      gtag("event", "audio_play", { deck, engine: "preview" });
    }
    setPreviewBtnState(btnEl, true);
  }

  function muteHeroVideo() {
    const vid = document.getElementById("hero-logo-video");
    const muteBtn = document.getElementById("hero-sound-btn");
    if (vid && !vid.muted) {
      vid.muted = true;
      if (muteBtn && window.TecnoI18n) {
        muteBtn.textContent = `🔇 ${window.TecnoI18n.t("hero.videoSoundOff")}`;
      }
    }
  }

  function drawRoundedBar(c2d, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    c2d.beginPath();
    c2d.moveTo(x + rad, y);
    c2d.lineTo(x + w - rad, y);
    c2d.quadraticCurveTo(x + w, y, x + w, y + rad);
    c2d.lineTo(x + w, y + h - rad);
    c2d.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    c2d.lineTo(x + rad, y + h);
    c2d.quadraticCurveTo(x, y + h, x, y + h - rad);
    c2d.lineTo(x, y + rad);
    c2d.quadraticCurveTo(x, y, x + rad, y);
    c2d.closePath();
    c2d.fill();
  }

  // Splits ~45 Hz..12 kHz into logarithmic bands and returns the peak (0..1) of each one.
  // Band edges only move forward, so no FFT bin is shared between two bars.
  function readLogBands(data, bars, out) {
    const binHz = (ctx ? ctx.sampleRate : 48000) / (data.length * 2);
    const minHz = 45;
    const maxHz = 12000;
    let lo = Math.max(1, Math.round(minHz / binHz));
    for (let i = 0; i < bars; i++) {
      const edgeHz = minHz * Math.pow(maxHz / minHz, (i + 1) / bars);
      const hi = Math.min(data.length, Math.max(lo + 1, Math.round(edgeHz / binHz)));
      let peak = 0;
      for (let b = lo; b < hi; b++) {
        if (data[b] > peak) peak = data[b];
      }
      out[i] = peak / 255;
      lo = hi;
    }
  }

  function startVisualizers() {
    const soundCanvas = document.getElementById("audio-viz");
    const heroCanvas = document.getElementById("hero-music-viz");
    if (!soundCanvas && !heroCanvas) return;

    const soundCtx = soundCanvas ? soundCanvas.getContext("2d") : null;
    const heroCtx = heroCanvas ? heroCanvas.getContext("2d") : null;
    let freqData = new Uint8Array(512);
    let timeData = new Float32Array(1024);
    const heroSmooth = new Float32Array(72);
    const bands = new Float32Array(72);

    // Exact device-pixel width of the hero canvas box (where supported), so 1px bars are not resampled
    let heroDeviceWidth = 0;
    if (heroCanvas && window.ResizeObserver) {
      try {
        new ResizeObserver((entries) => {
          const size = entries[0].devicePixelContentBoxSize;
          heroDeviceWidth = size && size[0] ? size[0].inlineSize : 0;
        }).observe(heroCanvas, { box: "device-pixel-content-box" });
      } catch (e) { /* unsupported: fall back to rect.width * dpr */ }
    }

    // Idle bar heights shaped gently like a subtle minimalist soundwave/play silhouette (no circle)
    const IDLE_PROFILE = [0.16, 0.28, 0.42, 0.56, 0.44, 0.34, 0.26, 0.22, 0.18, 0.14, 0.11];
    function frame() {
      if (analyser && freqData.length !== analyser.frequencyBinCount) {
        freqData = new Uint8Array(analyser.frequencyBinCount);
      }
      // Bars move only with real audio: no synthetic data while loading, idle or suspended
      if (analyser && playing && !loading && ctx && ctx.state === "running") {
        analyser.getByteFrequencyData(freqData);
        // The analyser can retain smoothed frequency data after playback stops.
        // Ignore that stale spectrum when the current output is actually silent.
        if (timeData.length !== analyser.fftSize) timeData = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(timeData);
        let audible = false;
        for (let i = 0; i < timeData.length; i++) {
          if (Math.abs(timeData[i]) > 0.000001) { audible = true; break; }
        }
        if (!audible) freqData.fill(0);
      } else {
        freqData.fill(0);
      }

      // 1. Sound section visualizer (#audio-viz)
      if (soundCanvas && soundCtx) {
        const rect = soundCanvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const cw = Math.max(200, Math.floor(rect.width * dpr));
          const ch = Math.max(40, Math.floor(rect.height * dpr));
          if (soundCanvas.width !== cw || soundCanvas.height !== ch) {
            soundCanvas.width = cw;
            soundCanvas.height = ch;
          }
          soundCtx.clearRect(0, 0, cw, ch);
          const cy = ch / 2;
          const bars = 32;
          const step = cw / (bars + 2);
          readLogBands(freqData, bars, bands);
          for (let i = 0; i < bars; i++) {
            const h = Math.max(2.5 * dpr, bands[i] * ch * 0.68);
            const x = (i + 1.5) * step;
            soundCtx.fillStyle = i % 3 === 0 ? "rgba(255, 193, 77, 0.85)" : "rgba(244, 232, 200, 0.42)";
            soundCtx.fillRect(x - 2 * dpr, cy - h / 2, 4 * dpr, h);
          }
          // Ring follows the average level between ~190 and ~750 Hz
          const binHz = (ctx ? ctx.sampleRate : 48000) / (freqData.length * 2);
          const from = Math.round(190 / binHz);
          const to = Math.max(from + 1, Math.round(750 / binHz));
          let sum = 0;
          for (let b = from; b < to; b++) sum += freqData[b];
          const energy = sum / ((to - from) * 255);
          soundCtx.strokeStyle = "rgba(255, 193, 77, 0.55)";
          soundCtx.lineWidth = 1.6 * dpr;
          soundCtx.beginPath();
          soundCtx.arc(cw / 2, cy, (22 + energy * 48) * dpr, 0, Math.PI * 2);
          soundCtx.stroke();
        }
      }

      // 2. Music section discrete FFT visualizer (#hero-music-viz) — thin adaptive bars, NO circle
      if (heroCanvas && heroCtx) {
        const rect = heroCanvas.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const dpr = Math.min(window.devicePixelRatio || 1, 3);
          // Round (not floor) keeps the backing store 1:1 with the device pixels it covers
          const estimated = Math.round(rect.width * dpr);
          const exact = Math.abs(heroDeviceWidth - estimated) <= 1 ? heroDeviceWidth : estimated;
          const cw = Math.max(36, exact);
          const ch = Math.max(24, Math.round(rect.height * dpr));
          if (heroCanvas.width !== cw || heroCanvas.height !== ch) {
            heroCanvas.width = cw;
            heroCanvas.height = ch;
          }
          heroCtx.clearRect(0, 0, cw, ch);

          // Fixed bar counts: 72 on wide screens (>= 768px), 48 on compact ones
          const bars = window.innerWidth >= 768 ? 72 : 48;
          // Edge to edge on whole device pixels: the first bar starts at 0, the last one ends at cw,
          // and the rounding remainder is spread evenly across the gaps (they differ by 1px at most)
          const barW = Math.max(1, Math.min(Math.round(2 * dpr), Math.floor(cw / (bars * 2 - 1))));
          const step = (cw - barW) / (bars - 1);
          const radius = barW >= 4 ? barW / 2 : 0; // rounding very thin bars only softens them
          const maxH = ch * 0.66;
          const minH = 2.5 * dpr;
          const cy = ch / 2;

          const gradient = heroCtx.createLinearGradient(0, 0, cw, 0);
          if (playing) {
            gradient.addColorStop(0, "rgba(255, 211, 120, 0.94)");
            gradient.addColorStop(0.5, "rgba(205, 230, 164, 0.94)");
            gradient.addColorStop(1, "rgba(138, 240, 212, 0.94)");
          } else if (loading) {
            gradient.addColorStop(0, "rgba(255, 211, 120, 0.7)");
            gradient.addColorStop(1, "rgba(138, 240, 212, 0.7)");
          } else {
            gradient.addColorStop(0, "rgba(255, 211, 120, 0.72)");
            gradient.addColorStop(1, "rgba(138, 240, 212, 0.48)");
          }
          heroCtx.fillStyle = gradient;

          const idle = !hasStarted && !playing && !loading;
          readLogBands(freqData, bars, bands);

          for (let i = 0; i < bars; i++) {
            if (idle) {
              // Static silhouette, drawn as is (no easing)
              const pos = (i / (bars - 1)) * (IDLE_PROFILE.length - 1);
              const lo = Math.floor(pos);
              const hi = Math.min(IDLE_PROFILE.length - 1, lo + 1);
              heroSmooth[i] = IDLE_PROFILE[lo] + (IDLE_PROFILE[hi] - IDLE_PROFILE[lo]) * (pos - lo);
            } else if (loading) {
              heroSmooth[i] = 0;
            } else {
              const target = Math.pow(bands[i], 1.35) * 0.96;
              const current = heroSmooth[i];
              const next = current + (target - current) * (target > current ? 0.65 : 0.28);
              heroSmooth[i] = target === 0 && next < 0.01 ? 0 : next;
            }

            const h = Math.round(Math.max(minH, heroSmooth[i] * maxH));
            const x = Math.round(i * step);
            const y = Math.round(cy - h / 2);
            drawRoundedBar(heroCtx, x, y, barW, h, radius);
          }
        }
      }

      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function init() {
    const playBtn = document.getElementById("gen-play-btn");
    const heroBtn = document.getElementById("gen-music-viz-btn");
    const volSlider = document.getElementById("audio-volume");
    if (playBtn) playBtn.addEventListener("click", toggleGenerative);
    if (heroBtn) heroBtn.addEventListener("click", toggleGenerative);
    if (volSlider) {
      volSlider.addEventListener("input", () => {
        syncPreviewVolume();
        if (userVolumeGain && ctx) {
          userVolumeGain.gain.setTargetAtTime(parseFloat(volSlider.value), ctx.currentTime, 0.05);
        }
      });
    }
    previewAudio.addEventListener("ended", stopPreview);
    // If the hero video is ever unmuted, it becomes the only audio source
    const heroVideo = document.getElementById("hero-logo-video");
    if (heroVideo) {
      heroVideo.addEventListener("volumechange", () => {
        if (heroVideo.muted) return;
        stopGenerative();
        stopPreview();
      });
    }
    window.addEventListener("tecnotarot:langchange", syncUi);
    syncUi();
    startVisualizers();
  }

  function getState() {
    return {
      playing,
      loading,
      chapterId: currentChapterId,
      chapterTitle: currentChapter ? currentChapter.title : null,
      loadedSamples: buffers.size,
      totalDaySamples: daySampleFiles.size,
      audioState: ctx ? ctx.state : "uninitialized",
      activeVoices,
      previewPlaying: Boolean(activePreviewSrc) && !previewAudio.paused,
      activePreviewSrc
    };
  }

  return { init, togglePreview, stopPreview, stopGenerative, toggleGenerative, syncUi, getState };
})();
