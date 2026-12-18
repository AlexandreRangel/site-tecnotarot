// Real 3D Multi-Layer Parallax Engine (Pointer + Touch + Mobile Gyroscope)
window.TecnoParallax = (() => {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const instances = new Set();
  let gyroEnabled = false;
  let gyroX = 0;
  let gyroY = 0;
  let rafRunning = false;

  function attach(cardEl) {
    if (!cardEl || cardEl._parallaxAttached) return;
    cardEl._parallaxAttached = true;

    const tiltEl = cardEl.querySelector(".parallax-tilt");
    const layers = Array.from(cardEl.querySelectorAll(".parallax-layer"));
    const state = {
      el: cardEl,
      tiltEl,
      layers,
      tx: 0,
      ty: 0,
      cx: 0,
      cy: 0,
      active: false,
      phase: Math.random() * Math.PI * 2,
    };

    function setPointer(clientX, clientY) {
      const rect = cardEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
      const ny = ((clientY - rect.top) / rect.height) * 2 - 1;
      state.tx = Math.max(-1, Math.min(1, nx));
      state.ty = Math.max(-1, Math.min(1, ny));
      cardEl.style.setProperty("--mx", `${((nx + 1) * 50).toFixed(1)}%`);
      cardEl.style.setProperty("--my", `${((ny + 1) * 50).toFixed(1)}%`);
    }

    cardEl.addEventListener("pointerenter", (e) => {
      state.active = true;
      cardEl.classList.add("interacting");
      setPointer(e.clientX, e.clientY);
    });
    cardEl.addEventListener("pointermove", (e) => {
      state.active = true;
      setPointer(e.clientX, e.clientY);
    });
    cardEl.addEventListener("pointerleave", () => {
      state.active = false;
      cardEl.classList.remove("interacting");
      state.tx = 0;
      state.ty = 0;
    });

    instances.add(state);
    if (!rafRunning && !reduced) {
      rafRunning = true;
      requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    const t = now * 0.001;
    for (const s of instances) {
      let targetX = s.tx;
      let targetY = s.ty;
      if (!s.active) {
        if (gyroEnabled) {
          targetX = gyroX;
          targetY = gyroY;
        } else {
          // Gentle contemplative breathing motion matching app AutoParallaxConfig
          targetX = Math.sin(t * 0.65 + s.phase) * 0.38;
          targetY = Math.cos(t * 0.48 + s.phase) * 0.28;
        }
      }
      s.cx += (targetX - s.cx) * 0.12;
      s.cy += (targetY - s.cy) * 0.12;

      if (s.tiltEl) {
        const rotY = s.cx * 5.2;
        const rotX = -s.cy * 5.2;
        s.tiltEl.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
      }

      for (const layer of s.layers) {
        const depth = parseFloat(layer.dataset.depth || "0");
        const ov = parseFloat(layer.dataset.overscan || "1.12");
        const dx = (s.cx * depth * 100).toFixed(2);
        const dy = (s.cy * depth * 100).toFixed(2);
        layer.style.transform = `translate3d(${dx}%, ${dy}%, 0) scale(${ov})`;
      }
    }
    requestAnimationFrame(tick);
  }

  function bindGyroButton() {
    const btn = document.getElementById("gyro-btn");
    if (!btn) return;
    if (!("DeviceOrientationEvent" in window)) {
      btn.classList.add("hidden");
      return;
    }

    function startListening() {
      window.addEventListener("deviceorientation", (e) => {
        if (e.gamma == null || e.beta == null) return;
        gyroX = Math.max(-1, Math.min(1, e.gamma / 22));
        gyroY = Math.max(-1, Math.min(1, (e.beta - 42) / 22));
        gyroEnabled = true;
      }, { passive: true });
      btn.textContent = window.TecnoI18n ? window.TecnoI18n.t("showcase.gyroActive") : "Gyroscope active";
      btn.disabled = true;
    }

    btn.addEventListener("click", async () => {
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        try {
          const perm = await DeviceOrientationEvent.requestPermission();
          if (perm === "granted") startListening();
        } catch {
          // User dismissed permission
        }
      } else {
        startListening();
      }
    });
  }

  function init() {
    document.querySelectorAll(".parallax-card").forEach(attach);
    bindGyroButton();
  }

  return { init, attach };
})();
