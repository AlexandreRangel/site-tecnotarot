// Orbiting Starfield behind the Daily Draw Table
// Mirrors HomeStarfieldMath.swift + HomeStarfieldView.swift from tarot-app
(() => {
  const canvas = document.getElementById("daily-starfield");
  const section = document.getElementById("daily-draw");
  if (!canvas || !section) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Gold, pale gold, lilac halos matching HomeStarfieldView.swift
  const PALETTE = [
    [255, 193, 77],
    [255, 235, 160],
    [199, 158, 255],
  ];

  const CFG = {
    slotMin: 43,
    slotMax: 66,
    restMin: 0.5,
    restMax: 6,
    fadeInMin: 5,
    fadeInMax: 9,
    holdMin: 8,
    holdMax: 16,
    fadeOutMin: 5,
    fadeOutMax: 9,
    blinkChance: 1 / 15,
    blinkFadeMin: 2.8,
    blinkFadeMax: 3.4,
    blinkHoldMax: 0.4,
    rMin: 0.6,
    rMax: 3.18,
    coreFactor: 0.7,
    haloFactor: 3.0,
    peakMin: 0.25,
    peakMax: 0.75,
    haloOpacityFactor: 0.18,
    startScale: 0.7,
    pulseAmpMin: 0.05,
    pulseAmpMax: 0.12,
    pulsePerMin: 2.5,
    pulsePerMax: 5.5,
    orbitRMin: 0.7,
    orbitRMax: 1.2,
    orbitTiltMin: 0.12,
    orbitTiltMax: 0.22,
    frontChance: 0.55,
    frontSpeedMin: 10,
    frontSpeedMax: 16,
    backSpeedMin: 5,
    backSpeedMax: 9,
    backRadiusScale: 0.62,
    backOpacityScale: 0.6,
  };

  const rand = (a, b) => a + Math.random() * (b - a);

  let w = 0;
  let h = 0;
  let slots = [];
  let visible = false;
  let rafId = 0;

  function makeStar(now) {
    const isFront = Math.random() < CFG.frontChance;
    const blink = Math.random() < CFG.blinkChance;
    const fadeIn = blink ? rand(CFG.blinkFadeMin, CFG.blinkFadeMax) : rand(CFG.fadeInMin, CFG.fadeInMax);
    const hold = blink ? rand(0, CFG.blinkHoldMax) : rand(CFG.holdMin, CFG.holdMax);
    const fadeOut = blink ? rand(CFG.blinkFadeMin, CFG.blinkFadeMax) : rand(CFG.fadeOutMin, CFG.fadeOutMax);
    const duration = fadeIn + hold + fadeOut;

    const rx = Math.max(w, 320) * rand(CFG.orbitRMin, CFG.orbitRMax);
    const ry = rx * rand(CFG.orbitTiltMin, CFG.orbitTiltMax);
    const speed = isFront ? rand(CFG.frontSpeedMin, CFG.frontSpeedMax) : rand(CFG.backSpeedMin, CFG.backSpeedMax);
    const omega = (speed / rx) * (isFront ? 1 : -1);
    // Spread across the visible arc of the ellipse
    const theta0 = isFront ? rand(0.18 * Math.PI, 0.82 * Math.PI) : rand(1.18 * Math.PI, 1.82 * Math.PI);
    const yOffset = rand(-h * 0.42, h * 0.42);

    const baseR = rand(CFG.rMin, CFG.rMax) * (isFront ? 1 : CFG.backRadiusScale);
    const peak = rand(CFG.peakMin, CFG.peakMax) * (isFront ? 1 : CFG.backOpacityScale);

    return {
      start: now,
      duration,
      end: now + duration,
      fadeIn,
      hold,
      fadeOut,
      rx,
      ry,
      omega,
      theta0,
      yOffset,
      r: baseR,
      peak,
      pulseAmp: rand(CFG.pulseAmpMin, CFG.pulseAmpMax),
      pulsePer: rand(CFG.pulsePerMin, CFG.pulsePerMax),
      pulsePhase: rand(0, Math.PI * 2),
      col: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    };
  }

  function seed(now) {
    const count = Math.floor(rand(CFG.slotMin, CFG.slotMax + 1));
    slots = Array.from({ length: count }, () => {
      const star = makeStar(now);
      if (reduced) {
        star.start = now - star.fadeIn - star.hold * 0.5;
        return { star, restUntil: 0 };
      }
      if (Math.random() < 0.72) {
        star.start = now - rand(0, star.duration);
        star.end = star.start + star.duration;
        return { star, restUntil: 0 };
      }
      return { star: null, restUntil: now + rand(CFG.restMin, CFG.restMax) };
    });
  }

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const nw = Math.max(1, Math.floor(rect.width));
    const nh = Math.max(1, Math.floor(rect.height));
    if (Math.abs(nw - w) < 2 && Math.abs(nh - h) < 2 && slots.length) return;
    w = nw;
    h = nh;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = performance.now() * 0.001;
    seed(now);
    render(now);
  }

  function render(now) {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    const cx = w * 0.5;
    const cy = h * 0.5;

    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      if (!reduced) {
        if (slot.star && now >= slot.star.end) {
          slot.star = null;
          slot.restUntil = now + rand(CFG.restMin, CFG.restMax);
        }
        if (!slot.star && now >= slot.restUntil) {
          slot.star = makeStar(now);
        }
      }
      const s = slot.star;
      if (!s) continue;

      const age = Math.max(0, now - s.start);
      let env = 1;
      if (age < s.fadeIn) {
        env = age / s.fadeIn;
      } else if (age > s.fadeIn + s.hold) {
        env = Math.max(0, 1 - (age - s.fadeIn - s.hold) / s.fadeOut);
      }
      // Smoothstep envelope
      const smooth = env * env * (3 - 2 * env);
      if (smooth <= 0.005) continue;

      const theta = s.theta0 + s.omega * age;
      const x = cx + Math.cos(theta) * s.rx;
      const y = cy + s.yOffset + Math.sin(theta) * s.ry;
      if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;

      const pulse = reduced ? 1 : 1 + Math.sin((age / s.pulsePer) * Math.PI * 2 + s.pulsePhase) * s.pulseAmp;
      const scale = (CFG.startScale + (1 - CFG.startScale) * smooth) * pulse;
      const rCore = s.r * CFG.coreFactor * scale;
      const rHalo = s.r * CFG.haloFactor * scale;
      const coreAlpha = s.peak * smooth;
      const haloAlpha = coreAlpha * CFG.haloOpacityFactor;
      const [cr, cg, cb] = s.col;

      // Soft colored halo
      const grad = ctx.createRadialGradient(x, y, 0, x, y, rHalo);
      grad.addColorStop(0, `rgba(${cr},${cg},${cb},${(haloAlpha * 1.9).toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(${cr},${cg},${cb},${(haloAlpha * 0.7).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(x, y, rHalo, 0, Math.PI * 2);
      ctx.fill();

      // White-tinted luminous core
      ctx.fillStyle = `rgba(255,252,245,${coreAlpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, rCore, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  function loop(ts) {
    rafId = 0;
    if (!visible || document.hidden || reduced) return;
    render(ts * 0.001);
    rafId = requestAnimationFrame(loop);
  }

  function start() {
    if (reduced) {
      resize();
      return;
    }
    if (!rafId && visible && !document.hidden) {
      resize();
      rafId = requestAnimationFrame(loop);
    }
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  const io = new IntersectionObserver(
    (entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) start();
      else stop();
    },
    { rootMargin: "100px 0px" }
  );
  io.observe(section);

  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(() => {
      if (visible) resize();
    });
    ro.observe(canvas.parentElement);
  } else {
    window.addEventListener("resize", () => { if (visible) resize(); }, { passive: true });
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else if (visible) start();
  });
})();
