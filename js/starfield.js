// Lightweight ambient starfield matching AppBackgroundTheme
(() => {
  const canvas = document.getElementById("starfield");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const COLORS = ["#FFC14D", "#FFEBA0", "#C79EFF", "#F4E8C8"];
  let stars = [];
  let w = 0, h = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = window.innerWidth;
    h = window.innerHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(95, Math.max(36, Math.floor((w * h) / 16000)));
    stars = Array.from({ length: count }, (_, i) => ({
      x: Math.random() * w,
      y: Math.random() * h,
      r: Math.random() * 1.35 + 0.35,
      a: Math.random() * 0.45 + 0.12,
      sp: Math.random() * 0.006 + 0.002,
      ph: Math.random() * Math.PI * 2,
      col: COLORS[i % COLORS.length],
    }));
    draw(0);
  }

  function draw(t) {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      const base = 0.22 + (s.a - 0.12) * 1.4;
      const alpha = reduced ? base : base * (0.75 + 0.25 * Math.sin(t * s.sp + s.ph));
      ctx.fillStyle = s.col;
      if (s.r >= 0.9) {
        ctx.globalAlpha = alpha * 0.10;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = alpha * 0.16;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r * 1.12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    if (!reduced) requestAnimationFrame(draw);
  }

  window.addEventListener("resize", resize, { passive: true });
  resize();
})();
