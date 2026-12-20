// Bauhaus Live Web Audio Generative Engine + Deck Preview Audio Coordinator
window.TecnoAudio = (() => {
  const GEN_SAMPLES = {
    drones: ["drone_A1.m4a", "drone_E2.m4a"],
    pads: ["t7pad_bauhau_A2.m4a", "t7pad_bauhau_E3.m4a"],
    bells: ["bell_A3.m4a", "bell_E4.m4a", "crotale_C4.m4a", "crotale_G4.m4a"],
    melodic: ["vibes_A3.m4a", "vibes_D3.m4a", "vibes_E4.m4a", "glass_A3.m4a", "glass_E4.m4a", "toypiano_b_t7_C5.m4a"],
  };
  // Bauhaus 12-tone serial row from bauhaus/music/engine.json
  const SERIE_ROW = [0, 9, 10, 11, 7, 8, 2, 1, 5, 4, 3, 6];

  let ctx = null;
  let masterGain = null;
  let delayNode = null;
  let delayFeedback = null;
  let analyser = null;
  const buffers = new Map();
  let loadingPromise = null;
  let genPlaying = false;
  let genTimers = [];
  let rowIndex = 0;
  let activeNodes = new Set();

  // Deck preview audio element (single instance ensures only 1 audio plays at a time)
  const previewAudio = new Audio();
  previewAudio.preload = "none";
  let activePreviewBtn = null;

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      masterGain = ctx.createGain();
      const volSlider = document.getElementById("audio-volume");
      masterGain.gain.value = volSlider ? parseFloat(volSlider.value) : 0.72;

      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;

      // Soft spatial stereo delay for contemplative room ambience
      delayNode = ctx.createDelay(1.2);
      delayNode.delayTime.value = 0.42;
      delayFeedback = ctx.createGain();
      delayFeedback.gain.value = 0.34;
      const delayFilter = ctx.createBiquadFilter();
      delayFilter.type = "lowpass";
      delayFilter.frequency.value = 2600;

      delayNode.connect(delayFilter);
      delayFilter.connect(delayFeedback);
      delayFeedback.connect(delayNode);
      delayFilter.connect(masterGain);

      masterGain.connect(analyser);
      analyser.connect(ctx.destination);
    }
    if (ctx.state === "suspended") return ctx.resume();
    return Promise.resolve();
  }

  async function preloadSamples() {
    if (loadingPromise) return loadingPromise;
    const allFiles = [
      ...GEN_SAMPLES.drones,
      ...GEN_SAMPLES.pads,
      ...GEN_SAMPLES.bells,
      ...GEN_SAMPLES.melodic,
    ];
    loadingPromise = Promise.all(
      allFiles.map(async (fn) => {
        if (buffers.has(fn)) return;
        const res = await fetch(`/assets/audio/bauhaus-gen/${fn}`);
        if (!res.ok) return;
        const ab = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(ab);
        buffers.set(fn, decoded);
      })
    );
    return loadingPromise;
  }

  function triggerSample(filename, { gain = 0.35, rate = 1.0, pan = 0, send = 0.38 } = {}) {
    if (!genPlaying || !ctx) return;
    const buf = buffers.get(filename);
    if (!buf) return;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;

    const g = ctx.createGain();
    const now = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), now + 0.08);

    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    if (panner) {
      panner.pan.value = Math.max(-0.85, Math.min(0.85, pan));
      src.connect(g);
      g.connect(panner);
      panner.connect(masterGain);
      const sendGain = ctx.createGain();
      sendGain.gain.value = send;
      panner.connect(sendGain);
      sendGain.connect(delayNode);
    } else {
      src.connect(g);
      g.connect(masterGain);
    }

    activeNodes.add(src);
    src.onended = () => activeNodes.delete(src);
    src.start(now);
  }

  function scheduleDrone() {
    if (!genPlaying) return;
    const fn = GEN_SAMPLES.drones[Math.floor(Math.random() * GEN_SAMPLES.drones.length)];
    triggerSample(fn, { gain: 0.24, rate: 1.0, pan: (Math.random() - 0.5) * 0.35, send: 0.25 });
    const padFn = GEN_SAMPLES.pads[Math.floor(Math.random() * GEN_SAMPLES.pads.length)];
    const tPad = setTimeout(() => {
      if (genPlaying) triggerSample(padFn, { gain: 0.2, rate: 1.0, pan: (Math.random() - 0.5) * 0.55, send: 0.4 });
    }, 1800);
    genTimers.push(tPad);
    const nextMs = 9500 + Math.random() * 5500;
    genTimers.push(setTimeout(scheduleDrone, nextMs));
  }

  function scheduleBellGesture() {
    if (!genPlaying) return;
    // "One bell, then silence": sparse serialist interval + spacious rest
    const semitone = SERIE_ROW[rowIndex % SERIE_ROW.length];
    rowIndex++;
    // Subtle micro-transposition within +/- 4 semitones so samples stay organic
    const shift = ((semitone % 7) - 3);
    const rate = Math.pow(2, shift / 12);
    const useBell = Math.random() < 0.45;
    const pool = useBell ? GEN_SAMPLES.bells : GEN_SAMPLES.melodic;
    const fn = pool[Math.floor(Math.random() * pool.length)];
    const pan = (Math.random() - 0.5) * 1.3;
    triggerSample(fn, {
      gain: useBell ? 0.32 : 0.26,
      rate,
      pan,
      send: 0.52,
    });

    // Optional soft answering note
    if (Math.random() < 0.42) {
      const answerDelay = 900 + Math.random() * 1400;
      genTimers.push(setTimeout(() => {
        if (!genPlaying) return;
        const fn2 = GEN_SAMPLES.melodic[Math.floor(Math.random() * GEN_SAMPLES.melodic.length)];
        triggerSample(fn2, { gain: 0.18, rate: 1.0, pan: -pan * 0.7, send: 0.55 });
      }, answerDelay));
    }

    const silenceMs = 3400 + Math.random() * 3800;
    genTimers.push(setTimeout(scheduleBellGesture, silenceMs));
  }

  function updateGenUi() {
    const btn = document.getElementById("gen-play-btn");
    const status = document.getElementById("gen-status");
    if (!btn) return;
    const t = window.TecnoI18n ? window.TecnoI18n.t : (k) => k;
    btn.textContent = genPlaying ? `❚❚ ${t("sound.stopLive")}` : `▶ ${t("sound.playLive")}`;
    btn.setAttribute("aria-pressed", String(genPlaying));
    if (status) status.textContent = genPlaying ? t("sound.liveStatusPlaying") : t("sound.liveStatusIdle");
  }

  async function startGenerative() {
    stopPreview();
    muteHeroVideo();
    await ensureContext();
    await preloadSamples();
    genPlaying = true;
    updateGenUi();
    if (typeof gtag === "function") {
      gtag("event", "audio_play", { deck: "bauhaus", engine: "generative" });
    }
    scheduleDrone();
    genTimers.push(setTimeout(scheduleBellGesture, 650));
  }

  function stopGenerative() {
    genPlaying = false;
    genTimers.forEach(clearTimeout);
    genTimers = [];
    for (const node of activeNodes) {
      try { node.stop(); } catch {}
    }
    activeNodes.clear();
    updateGenUi();
  }

  function toggleGenerative() {
    if (genPlaying) stopGenerative();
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

  function stopPreview() {
    previewAudio.pause();
    previewAudio.currentTime = 0;
    if (activePreviewBtn) {
      activePreviewBtn.classList.remove("playing");
      activePreviewBtn.setAttribute("aria-pressed", "false");
      const label = window.TecnoI18n ? window.TecnoI18n.t("decks.previewPlay") : "Preview music";
      setPreviewLabel(activePreviewBtn, "▶", label);
      const dn = activePreviewBtn.getAttribute("data-deck-name");
      if (dn) activePreviewBtn.setAttribute("aria-label", `${label} — ${dn}`);
      activePreviewBtn = null;
    }
  }

  function togglePreview(src, btnEl) {
    if (activePreviewBtn === btnEl && !previewAudio.paused) {
      stopPreview();
      return;
    }
    stopGenerative();
    muteHeroVideo();
    stopPreview();

    activePreviewBtn = btnEl;
    previewAudio.src = src && !src.startsWith("/") && !/^https?:/.test(src) ? "/" + src : src;
    previewAudio.play().catch(() => {});
    if (typeof gtag === "function") {
      const deck = (String(src).split("/").pop() || "").replace(/\.[a-z0-9]+$/i, "") || "unknown";
      gtag("event", "audio_play", { deck, engine: "preview" });
    }
    btnEl.classList.add("playing");
    btnEl.setAttribute("aria-pressed", "true");
    const label = window.TecnoI18n ? window.TecnoI18n.t("decks.previewPause") : "Pause preview";
    setPreviewLabel(btnEl, "❚❚", label);
    const deckName = btnEl.getAttribute("data-deck-name");
    if (deckName) btnEl.setAttribute("aria-label", `${label} — ${deckName}`);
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

  function startVisualizer() {
    const canvas = document.getElementById("audio-viz");
    if (!canvas) return;
    const c2d = canvas.getContext("2d");
    const data = new Uint8Array(64);
    let phase = 0;

    function frame() {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(200, Math.floor(rect.width * dpr));
      const ch = Math.max(40, Math.floor(rect.height * dpr));
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      c2d.clearRect(0, 0, cw, ch);
      phase += genPlaying ? 0.025 : 0.008;

      if (analyser && genPlaying) {
        analyser.getByteFrequencyData(data);
      } else {
        for (let i = 0; i < data.length; i++) {
          data[i] = Math.floor(14 + 10 * Math.sin(phase + i * 0.35));
        }
      }

      // Bauhaus geometric circles + harmonic bars
      const cy = ch / 2;
      const bars = 32;
      const step = cw / (bars + 2);
      for (let i = 0; i < bars; i++) {
        const v = data[i] / 255;
        const h = Math.max(4 * dpr, v * ch * 0.68);
        const x = (i + 1.5) * step;
        c2d.fillStyle = i % 3 === 0 ? "rgba(255, 193, 77, 0.85)" : "rgba(244, 232, 200, 0.42)";
        c2d.fillRect(x - 2 * dpr, cy - h / 2, 4 * dpr, h);
      }

      // Central geometric ring reacting to bass energy
      const energy = (data[1] + data[2] + data[3]) / (3 * 255);
      c2d.strokeStyle = "rgba(255, 193, 77, 0.55)";
      c2d.lineWidth = 1.6 * dpr;
      c2d.beginPath();
      c2d.arc(cw / 2, cy, (22 + energy * 48) * dpr, 0, Math.PI * 2);
      c2d.stroke();

      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }

  function init() {
    const playBtn = document.getElementById("gen-play-btn");
    const volSlider = document.getElementById("audio-volume");
    if (playBtn) playBtn.addEventListener("click", toggleGenerative);
    if (volSlider) {
      volSlider.addEventListener("input", () => {
        if (masterGain && ctx) masterGain.gain.setTargetAtTime(parseFloat(volSlider.value), ctx.currentTime, 0.05);
      });
    }
    previewAudio.addEventListener("ended", stopPreview);
    window.addEventListener("tecnotarot:langchange", updateGenUi);
    startVisualizer();
  }

  return { init, togglePreview, stopPreview, stopGenerative };
})();
