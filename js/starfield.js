// Ambient page starfield: the site's own dots, halos and pulse, moving like the app's home stars.
// Motion from tarot-app HomeStarfieldMath.swift / .kt: flat ellipses seen slightly from above, the
// near layer (larger) going left -> right and the far layer (smaller) right -> left, more slowly.
// The app starfield does not react to scroll, pointer or tilt, so neither does this one.
(() => {
  const canvas = document.getElementById("starfield");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const COLORS = ["#FFC14D", "#FFEBA0", "#C79EFF", "#F4E8C8"];
  const R_MIN = 0.35;
  const R_MAX = 1.7;
  const HALO = 3.2;
  // App values (HomeStarfieldConfig), px and px/s. The app draws the layer at random and then shrinks
  // the far one; here the size picks the layer and the speed, so a larger star is never slower.
  const FRONT_CHANCE = 0.55;
  const FRONT_SPEED = [10, 16];
  const BACK_SPEED = [5, 9];
  const ORBIT_RADIUS = [0.7, 1.2]; // x width
  const ORBIT_TILT = [0.12, 0.22]; // vertical / horizontal radius
  const FRAME_MS = 1000 / 30 - 4; // app cadence (30 Hz), with slack for the display's vsync
  const MAX_STEP_MS = 100; // a stalled frame slows the sky down instead of making it jump

  let reduced = motion.matches;
  let stars = [];
  let w = 0, h = 0;
  let fieldH = 0; // height already filled with stars (never shrinks between reseeds)
  let density = 0; // visible stars per px2
  let owed = 0; // fraction of a star still to add when the field grows
  let clock = 0; // animation time in ms; stands still while paused
  let last = 0;
  let rafId = 0;

  const rand = (min, max) => min + Math.random() * (max - min);
  const mix = (range, k) => range[0] + (range[1] - range[0]) * k;
  const starCount = () => Math.min(95, Math.max(36, Math.floor((w * h) / 16000)));

  // `top` / `bottom`: the stretch of screen the star is for. Its path enters and leaves at the same
  // height, both outside the screen by more than its halo, so wrapping around is never visible.
  function addStar(top, bottom, strip) {
    const r = rand(R_MIN, R_MAX);
    const k = (r - R_MIN) / (R_MAX - R_MIN);
    const farShare = 1 - FRONT_CHANCE;
    const front = k >= farShare;
    const speed = front
      ? mix(FRONT_SPEED, (k - farShare) / FRONT_CHANCE)
      : mix(BACK_SPEED, k / farShare);
    const m = r * HALO + 2;
    const rx = Math.max(w * rand(ORBIT_RADIUS[0], ORBIT_RADIUS[1]), w / 2 + m + 1);
    const ry = rx * rand(ORBIT_TILT[0], ORBIT_TILT[1]);
    const edge = (w / 2 + m) / rx;
    const edgeRise = ry * Math.sqrt(1 - edge * edge);
    const arc = ry - edgeRise; // how far the path bows: down for the near layer, up for the far one
    const below = m + (front ? 0 : arc);
    const above = m + (front ? arc : 0);
    const lo = strip ? top + below : top - above;
    const hi = bottom + below;
    const edgeY = rand(lo, hi);
    const dir = front ? 1 : -1;
    stars.push({
      x: rand(-m, w + m),
      cy: edgeY - dir * edgeRise,
      rx,
      ry: dir * ry,
      m,
      v: (dir * speed) / 1000,
      r,
      a: Math.random() * 0.45 + 0.12,
      sp: Math.random() * 0.006 + 0.002,
      ph: Math.random() * Math.PI * 2,
      col: COLORS[stars.length % COLORS.length],
    });
    // Share of its life this star spends inside [top, bottom] of the screen.
    return (w / (w + 2 * m)) * (strip ? 1 : (bottom - top) / (hi - lo));
  }

  function seed() {
    stars = [];
    fieldH = h;
    owed = starCount();
    density = owed / (w * h);
    while (owed > 0) owed -= addStar(0, h, false);
  }

  // Only the height changed (mobile address bar): the sky stays put and new stars fill what appears.
  function grow() {
    owed += density * w * (h - fieldH);
    while (owed > 0) owed -= addStar(fieldH, h, true);
    fieldH = h;
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const nw = Math.max(1, window.innerWidth);
    const nh = Math.max(1, window.innerHeight);
    const cw = Math.floor(nw * dpr);
    const ch = Math.floor(nh * dpr);
    if (nw === w && nh === h && canvas.width === cw && canvas.height === ch) return;
    const sameWidth = nw === w;
    w = nw;
    h = nh;
    canvas.width = cw;
    canvas.height = ch;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!sameWidth || Math.abs(starCount() / (w * h) / density - 1) > 0.35) seed();
    else if (h > fieldH) grow();
    draw();
  }

  function move(dt) {
    clock += dt;
    for (const s of stars) {
      s.x += s.v * dt;
      if (s.x > w + s.m) s.x -= w + 2 * s.m;
      else if (s.x < -s.m) s.x += w + 2 * s.m;
    }
  }

  function draw() {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      const u = (s.x - w / 2) / s.rx;
      const y = s.cy + s.ry * Math.sqrt(1 - u * u);
      if (y < -s.m || y > h + s.m) continue;
      const base = 0.22 + (s.a - 0.12) * 1.4;
      const alpha = reduced ? base : base * (0.75 + 0.25 * Math.sin(clock * s.sp + s.ph));
      ctx.fillStyle = s.col;
      if (s.r >= 0.9) {
        ctx.globalAlpha = alpha * 0.10;
        ctx.beginPath();
        ctx.arc(s.x, y, s.r * HALO, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha * 0.16;
        ctx.beginPath();
        ctx.arc(s.x, y, s.r * 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, y, s.r * 1.12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function frame(ts) {
    rafId = requestAnimationFrame(frame);
    if (!last) last = ts;
    const dt = ts - last;
    if (dt < FRAME_MS) return;
    last = ts;
    move(Math.min(dt, MAX_STEP_MS));
    draw();
  }

  // The only place that starts or stops the loop: at most one frame is ever pending.
  function sync() {
    const run = !reduced && !document.hidden;
    if (run && !rafId) {
      last = 0;
      rafId = requestAnimationFrame(frame);
    } else if (!run && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  window.addEventListener("resize", resize, { passive: true });
  document.addEventListener("visibilitychange", sync);
  if (motion.addEventListener) {
    motion.addEventListener("change", () => {
      reduced = motion.matches;
      sync();
      draw();
    });
  }
  resize();
  sync();
})();
