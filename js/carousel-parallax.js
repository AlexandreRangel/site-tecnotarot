// Parallax stage of the deck carousels (MYS-168, 02/01/2027, Alexandre): each card enters, stays still, tilts along one
// diagonal and back, and rests. js/decks-catalog.js owns the rhythm and the static images; this file only loads the
// layers of one card, lays them over its static image and plays the gesture. Anything missing means "static card".
window.TecnoCarouselParallax = (() => {
  const BASE = "https://media.tecnotarot.com/carousel/parallax-v20270102";

  // depth: share of the card width a layer travels at full tilt, in both directions (same values as the app packs; the eight Bauhaus plates
  // are merged into four groups). zoom: extra scale of the layers per unit of tilt, only while tilted, so that their
  // edges stay out of sight; Gaia needs little because its art continues behind the frame.
  const DECKS = {
    bauhaus: { frame: true, zoom: 0.149, layers: [{ id: "l0", depth: -0.068 }, { id: "l1", depth: 0.015 }, { id: "l2", depth: 0.048 }, { id: "l3", depth: 0.072 }] },
    gaia: { frame: true, zoom: 0.045, layers: [{ id: "bg", depth: -0.046 }, { id: "mid", depth: -0.0207 }, { id: "figure", depth: 0 }, { id: "energy", depth: 0.012, screen: true }, { id: "fg", depth: 0.04025 }] },
    chinese: { frame: false, zoom: 0.096, layers: [{ id: "bg", depth: -0.046 }, { id: "mid", depth: -0.0207, cards: [0, 3, 6, 8, 9] }, { id: "figure", depth: 0 }] }
  };
  const CARD_COUNT = 11;

  const TILT_DEG = 3.75;      // at full tilt; the gesture uses 80% of it (3 degrees)
  // Per unit of tilt, smallest scale and shift of the whole card that keep its receding edges outside the slot.
  // The shift saves most of the zoom, which would push the title out of the bottom. Solved for PERSPECTIVE and TILT_DEG.
  const TILT_ZOOM = 0.0172;
  const TILT_SHIFT_X = 0.0042; // in card widths
  const TILT_SHIFT_Y = 0.0189;
  const PERSPECTIVE = 4;      // in card widths
  const ASPECT = 7 / 12;      // card width / height
  const AMPLITUDE = 0.8;
  const AMPLITUDE_LOW = 0.5;

  // Gesture, counted from the moment the card stops: still, corner A, hold, opposite corner B, hold, centre.
  // MOVES holds the keyframe times at speed 1; PARALLAX_SPEED is the one number that makes the movement faster or slower
  // (0.5 = half speed, by request, 02/01/2027). A slower gesture also needs a longer CAROUSEL_PAUSE_MS in js/decks-catalog.js.
  const PARALLAX_SPEED = 0.5;
  const STILL_MS = 800;
  const MOVES = [0, 900, 1150, 2550, 2800, 3800].map((ms) => ms / PARALLAX_SPEED); // 0, 1800, 2300, 5100, 5600, 7600
  const GESTURE_MS = MOVES[MOVES.length - 1];
  const EASE = "cubic-bezier(0.45, 0, 0.3, 1)";
  const LATE_MS = 2000;       // layers that arrive later than this after the card stops are not shown
  const FADE_MS = 200;
  const SETTLE_MS = 400;

  // Frame-rate watch: this many slow frames within one gesture turn the parallax off for the rest of the visit.
  const SLOW_FRAME_MS = 50;
  const SLOW_FRAMES = 5;

  let tooSlow = false;

  function enabled() {
    if (tooSlow || typeof Element === "undefined" || !Element.prototype.animate) return false;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    const net = navigator.connection;
    return !(net && (net.saveData === true || net.effectiveType === "slow-2g" || net.effectiveType === "2g"));
  }

  // d = desktop, m = phone, l = light (small screens, modest phones, 3G).
  function tierFor(wrap) {
    const net = navigator.connection;
    const touch = Boolean(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    const modest = navigator.deviceMemory <= 2
      || (/Android/i.test(navigator.userAgent) && navigator.hardwareConcurrency <= 4);
    const px = wrap.clientWidth * Math.min(window.devicePixelRatio || 1, 3);
    if (modest || (net && net.effectiveType === "3g") || (touch && px <= 325)) return "l";
    return px <= 470 ? "m" : "d";
  }

  function load(src) {
    const img = new Image();
    img.decoding = "async";
    img.alt = "";
    img.draggable = false;
    const done = new Promise((resolve) => {
      img.onload = () => (img.decode ? img.decode().then(() => resolve(true), () => resolve(true)) : resolve(true));
      img.onerror = () => resolve(false);
    });
    img.src = src;
    return { img, done };
  }

  // Starts loading every image of one card. Returns null when this deck / card / device stays static.
  function prepare(deckId, card, lang, wrap) {
    const deck = DECKS[deckId];
    if (!deck || card >= CARD_COUNT || !enabled()) return null;
    const tier = tierFor(wrap);
    const nn = String(card).padStart(2, "0");
    const parts = deck.layers
      .filter((l) => !l.cards || l.cards.includes(card))
      .map((l) => ({ depth: l.depth, screen: l.screen, ...load(`${BASE}/layers/${tier}/${deckId}/${nn}/${l.id}.webp`) }));
    if (deck.frame) parts.push({ fixed: true, ...load(`${BASE}/frames/${tier}/${deckId}.webp`) });
    parts.push({ fixed: true, ...load(`${BASE}/titles/${lang}/${deckId}/${nn}.webp`) });
    const set = {
      card, lang, parts, zoom: deck.zoom, amplitude: tier === "l" ? AMPLITUDE_LOW : AMPLITUDE, ready: false,
      promise: null,
      // Drops what is still downloading.
      abort() {
        parts.forEach((p) => { p.img.onload = null; p.img.onerror = null; if (!p.img.complete) p.img.removeAttribute("src"); });
      }
    };
    set.promise = Promise.all(parts.map((p) => p.done)).then((ok) => (set.ready = ok.every(Boolean)));
    return set;
  }

  function transforms(nx, ny, set, peak) {
    return {
      tilt: (px) => `perspective(${px}px) translate3d(${(nx * TILT_SHIFT_X * 100).toFixed(3)}%, ${(ny * TILT_SHIFT_Y * ASPECT * 100).toFixed(3)}%, 0) rotateX(${(-ny * TILT_DEG).toFixed(3)}deg) rotateY(${(nx * TILT_DEG).toFixed(3)}deg) scale(${(1 + TILT_ZOOM * peak).toFixed(4)})`,
      layer: (depth) => `translate3d(${(nx * depth * 100).toFixed(3)}%, ${(ny * depth * ASPECT * 100).toFixed(3)}%, 0) scale(${(1 + set.zoom * peak).toFixed(4)})`
    };
  }

  // Lays a loaded card over the static slide. `className` gives it the same slide classes, so both travel together.
  function mount(wrap, set, className) {
    const el = document.createElement("div");
    el.className = `${className} deck-parallax`;
    el.setAttribute("aria-hidden", "true");
    const tilt = document.createElement("div");
    tilt.className = "deck-parallax-tilt";
    set.parts.forEach((p) => {
      if (!p.fixed) p.img.classList.add("is-moving");
      if (p.screen) p.img.classList.add("is-screen");
      tilt.appendChild(p.img);
    });
    el.appendChild(tilt);
    wrap.appendChild(el);

    let animations = [];
    let raf = 0;
    let removed = false;

    function watchFrames() {
      let last = 0;
      let slow = 0;
      const begin = performance.now() + STILL_MS + 100;
      const end = begin + GESTURE_MS - 100;
      const tick = (now) => {
        raf = 0;
        if (removed || document.hidden || now > end) return;
        if (last && now > begin && now - last > SLOW_FRAME_MS && ++slow >= SLOW_FRAMES) {
          tooSlow = true;
          settle();
          return;
        }
        last = now;
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }

    // Eases back to the centre from wherever the gesture is, then leaves only the static image.
    function settle() {
      const targets = animations.map((a) => ({ el: a.effect.target, from: getComputedStyle(a.effect.target).transform }));
      animations.forEach((a) => a.cancel());
      animations = targets.filter((x) => x.from && x.from !== "none")
        .map((x) => x.el.animate([{ transform: x.from }, { transform: "none" }], { duration: SETTLE_MS, easing: "ease-out" }));
      setTimeout(remove, SETTLE_MS);
    }

    // Even cards: up-left to down-right. Odd cards: up-right to down-left.
    function play() {
      if (removed || !enabled()) return;
      const a = set.amplitude;
      const side = set.card % 2 ? 1 : -1;
      const rest = transforms(0, 0, set, 0);
      const first = transforms(side * a, -a, set, a);
      const second = transforms(-side * a, a, set, a);
      const poses = [rest, first, first, second, second, rest];
      const frames = (pick) => poses.map((pose, i) => ({
        offset: MOVES[i] / GESTURE_MS,
        easing: i % 2 ? "linear" : EASE,
        transform: pick(pose)
      }));
      const timing = { duration: GESTURE_MS, delay: STILL_MS };
      const px = Math.round(wrap.clientWidth * PERSPECTIVE);
      animations = [tilt.animate(frames((p) => p.tilt(px)), timing)];
      // A layer with no depth still follows the zoom, so that the art keeps its proportions.
      set.parts.filter((p) => !p.fixed).forEach((p) => animations.push(p.img.animate(frames((t) => t.layer(p.depth)), timing)));
      watchFrames();
    }

    function remove() {
      if (removed) return;
      removed = true;
      cancelAnimationFrame(raf);
      animations.forEach((an) => an.cancel());
      animations = [];
      el.remove();
    }

    return { el, play, remove };
  }

  // Layers that finished loading after the card stopped: they fade in over the identical static image.
  function mountLate(wrap, set, className) {
    const stage = mount(wrap, set, className);
    stage.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS });
    return stage;
  }

  return { prepare, mount, mountLate, enabled, LATE_MS, BASE };
})();
