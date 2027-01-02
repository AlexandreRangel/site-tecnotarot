// Gamified Decks Catalog — 100% Data-Driven from data/decks.json
window.TecnoDecks = (() => {
  let catalog = null;

  // Non-interactive infinite carousel of Major Arcana 00–10 (The Fool to Wheel of Fortune; 00–21 until 02/01/2027) in the
  // image slot of the free deck cards and the Chinese deck card (26 Dec 2026: baked per-language WebPs on R2).
  // MYS-168: Bauhaus, Gaia and Chinese cards also tilt in parallax while on screen (js/carousel-parallax.js);
  // the Pamela Colman Smith deck has no layers and stays still, in step with the others.
  const CAROUSEL_DECKS = { bauhaus: "bauhaus", gaia: "gaia", classic: "classic", chinese: "chinese" };
  const CAROUSEL_BASE = "https://media.tecnotarot.com/carousel/v20261226";
  const CAROUSEL_LANGS = new Set([
    "ar", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he",
    "hi", "hu", "id", "it", "ja", "ko", "ms", "nb", "nl", "pl",
    "pt-br", "ro", "ru", "sv", "th", "tr", "uk", "vi", "zh-hans", "zh-hant"
  ]);
  const CAROUSEL_COUNT = 11;
  const CAROUSEL_FIRST_PAUSE_MS = 1000;
  // Stay of each card: 800 still + 7600 gesture (STILL_MS and MOVES in js/carousel-parallax.js) + 2400 at rest.
  const CAROUSEL_PAUSE_MS = 10800;
  const CAROUSEL_SLIDE_MS = 1600;
  const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  function pickLoc(obj, lang) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    return obj[lang] || obj.en || Object.values(obj)[0] || "";
  }

  // Translations stay plain text; only this subtitle emphasizes the card count.
  const additionalDeckCardCounts = {
    "en": "78-card",
    "pt-BR": "78 cartas",
    "pt-PT": "78 cartas",
    "es": "78 cartas",
    "es-ES": "78 cartas",
    "fr": "78 cartes",
    "de": "78 Karten",
    "it": "78 carte",
    "nl": "78 kaarten",
    "ru": "78 карт",
    "ja": "78枚",
    "ko": "78장",
    "zh-Hans": "78张牌",
    "zh-Hant": "78 張牌",
    "ar": "78 بطاقة",
    "tr": "78 kartlık",
    "pl": "78 kart",
    "cs": "78 kartách",
    "da": "78 kort",
    "el": "78 καρτών",
    "fi": "78 kortin",
    "he": "78 קלפים",
    "hi": "78 कार्ड",
    "hu": "78 lapos",
    "id": "78 kartu",
    "ms": "78 kad",
    "nb": "78 kort",
    "ro": "78 de cărți",
    "sv": "78 kort",
    "th": "78 ใบ",
    "uk": "78 карт",
    "vi": "78 lá"
  };
  function additionalDeckSubtitle(text, lang) {
    const s = String(text);
    let phrase = additionalDeckCardCounts[lang];
    if (!phrase || !s.includes(phrase)) {
      phrase = [...new Set(Object.values(additionalDeckCardCounts))].sort((a, b) => b.length - a.length).find((p) => s.includes(p));
    }
    if (!phrase) return esc(s);
    const i = s.indexOf(phrase);
    return esc(s.slice(0, i)) + "<strong>" + esc(phrase) + "</strong>" + esc(s.slice(i + phrase.length));
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function assetUrl(p) {
    return p && !p.startsWith("/") && !/^https?:/.test(p) ? "/" + p : p;
  }

  function carouselLang(lang) {
    const k = String(lang || "en").toLowerCase();
    if (CAROUSEL_LANGS.has(k)) return k;
    // The 78 card names are spelled the same in both regional siblings (as in the app), so they share the baked images.
    if (k === "pt" || k === "pt-pt") return "pt-br";
    if (k === "es-es") return "es";
    return "en";
  }

  // 30 Dec 2026 (MYS-130): pt-BR Deusas de Gaia cards 01, 03, 04, 05, 06, 07 and 09 use the titles aligned with the app
  // (O Mago, A Imperatriz, O Imperador, O Hierofante, Os Enamorados, O Carro, O Eremita), published under carousel/v20261230.
  // Every other carousel image stays on CAROUSEL_BASE (v20261226).
  const CAROUSEL_PT_GAIA_FIX_BASE = "https://media.tecnotarot.com/carousel/v20261230";
  const CAROUSEL_PT_GAIA_FIX_CARDS = new Set([1, 3, 4, 5, 6, 7, 9]);

  // MYS-168: the Chinese deck uses the art of its final package (31 Dec 2026), the same as its parallax layers.
  const CAROUSEL_CHINESE_BASE = "https://media.tecnotarot.com/carousel/parallax-v20270102/static";

  function carouselSrc(deckId, i, lang) {
    const l = carouselLang(lang);
    if (deckId === "chinese") return `${CAROUSEL_CHINESE_BASE}/${l}/chinese/${String(i).padStart(2, "0")}.webp`;
    const fixed = l === "pt-br" && CAROUSEL_DECKS[deckId] === "gaia" && CAROUSEL_PT_GAIA_FIX_CARDS.has(Number(i));
    const base = fixed ? CAROUSEL_PT_GAIA_FIX_BASE : CAROUSEL_BASE;
    return `${base}/${l}/${CAROUSEL_DECKS[deckId]}/${String(i).padStart(2, "0")}.webp`;
  }

  // Live music: large button + FFT panel and volume right below it (shown by js/audio.js only while this deck plays).
  // Icon, label and state are filled in by TecnoAudio.syncUi(), shared with the top Bauhaus button.
  function liveMusicMarkup(deck, t) {
    const id = esc(deck.id);
    return `
          <div class="deck-music">
            <button type="button" class="btn btn-secondary music-btn" data-music-deck="${id}" aria-pressed="false"><svg class="gen-play-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"></svg><span class="gen-play-label"><span class="gen-play-text"></span></span></button>
            <div class="deck-fft" data-fft-deck="${id}">
              <div class="deck-fft-clip">
                <div class="deck-fft-panel"><canvas data-fft-deck="${id}" aria-hidden="true"></canvas></div>
                <label class="volume-wrap"><span aria-hidden="true">🔊</span><input type="range" class="music-volume" min="0" max="1" step="0.02" aria-label="${esc(t("a11y.musicVolume"))}"></label>
              </div>
            </div>
          </div>`;
  }

  // Only the Pamela Colman Smith deck: link right below its text that opens the history popup (js/history-popup.js).
  const HISTORY_DECK = "classic";
  function historyLinkMarkup(t) {
    return `
            <button type="button" class="deck-history-link" aria-haspopup="dialog" aria-controls="history-modal">${esc(t("pamelaHistory.link"))}</button>`;
  }

  // Decks without live music (reserve tiers) keep the small pill that plays a static file.
  function filePreviewMarkup(deck, name, t) {
    const label = esc(t("decks.previewPlay"));
    return `
          <button type="button" class="deck-audio-btn" data-deck-id="${esc(deck.id)}" data-audio="${esc(assetUrl(deck.audioPreview))}" aria-pressed="false" data-deck-name="${esc(name)}" aria-label="${label}: ${esc(name)}">
            <span class="deck-audio-icon" aria-hidden="true">▶</span><span class="deck-audio-label">${label}</span>
          </button>`;
  }

  // MYS-173 (Alexandre, 02/01/2027): "N collectors" in the Chinese deck bubble, with the download-count style (.dl-count).
  // js/main.js reads decks.chinese.collectors from public-totals into window.TecnoChineseCollectors; 0 until then.
  function collectorsLabel(lang, t) {
    const n = window.TecnoChineseCollectors || 0;
    const forms = t("decks.collectors");
    let category = "other";
    let number = String(n);
    try {
      category = new Intl.PluralRules(lang).select(n);
      number = new Intl.NumberFormat(lang).format(n);
    } catch {}
    // "zero" is set only where the plural rule for 0 does not read well (pt-BR) or has its own form (ar).
    const template = (n === 0 && forms.zero) || forms[category] || forms.other;
    return template ? template.replace("{n}", number) : "";
  }

  function updateCollectors() {
    if (!window.TecnoI18n) return;
    const text = collectorsLabel(window.TecnoI18n.getLang(), window.TecnoI18n.t);
    document.querySelectorAll('[data-collectors="chinese"]').forEach((el) => { el.textContent = text; });
  }

  function cardMarkup(deck, tier, lang, t) {
    const name = pickLoc(deck.name, lang);
    const tagline = pickLoc(deck.tagline, lang);
    // Chinese deck: status label ("Available now" since 02/01/2027; was "Coming soon", MYS-143) localized in all 32 languages via i18n (decks.chineseRelease); decks.json keeps the same texts as fallback.
    const i18nRelease = tier === "upcoming" && deck.id === "chinese" ? t("decks.chineseRelease") : "";
    const releaseText = i18nRelease && i18nRelease !== "decks.chineseRelease" ? i18nRelease : pickLoc(deck.releaseDateText, lang);
    const badgeClass = tier === "included" ? "badge-gold" : tier === "released" ? "badge-paid" : "badge-upcoming";
    // Free decks: no badge pill at all (21 Dec 2026, by request: the pill repeated the deck title). Only the Chinese deck keeps its release pill.
    const includedBadge = tier === "included" ? pickLoc(deck.badge, lang) : "";
    const badgeLabel = tier === "included"
      ? (includedBadge || name)
      : (releaseText || t("decks.cardsCount"));
    const isCarousel = Boolean(CAROUSEL_DECKS[deck.id]);
    const carousel = isCarousel ? ` deck-carousel" data-carousel-deck="${esc(deck.id)}" data-carousel-lang="${esc(carouselLang(lang))}` : "";
    const initialSrc = isCarousel ? carouselSrc(deck.id, 0, lang) : assetUrl(deck.thumb);
    // Alexandre, 02/01/2027: Chinese deck order is title, status label, collectors counter, blank line, text.
    const collectors = deck.id === "chinese" ? `
            <span class="dl-count deck-collectors" data-collectors="chinese">${esc(collectorsLabel(lang, t))}</span>` : "";
    return `
      <article class="deck-card tier-${tier}">
        <div class="deck-thumb-wrap${carousel}">
          <img class="deck-slide is-current" src="${esc(initialSrc)}" alt="${esc(name)}" loading="lazy" decoding="async">
        </div>
        <div class="deck-body">
          <div class="deck-text">
            <div class="deck-title-row">
              <h4>${esc(name)}</h4>
              ${tier === "included" ? "" : `<span class="badge ${badgeClass}">${esc(badgeLabel)}</span>`}
            </div>${collectors}
            <p class="deck-tagline">${esc(tagline).replace(/\n/g, "<br>")}</p>${deck.id === HISTORY_DECK ? historyLinkMarkup(t) : ""}
          </div>
          ${deck.liveMusic ? liveMusicMarkup(deck, t) : deck.audioPreview ? filePreviewMarkup(deck, name, t) : ""}
        </div>
      </article>
    `;
  }

  function preload(src) {
    return new Promise((resolve) => {
      const im = new Image();
      im.decoding = "async";
      im.onload = () => (im.decode ? im.decode().then(() => resolve(im), () => resolve(im)) : resolve(im));
      im.onerror = () => resolve(null);
      im.src = src;
    });
  }

  // Rhythm (26 Dec 2026, per Alexandre): the first slide starts 1 s after the carousel is seen;
  // afterwards every card stays for 10.8 s (CAROUSEL_PAUSE_MS; 5 s until 02/01/2027), and the lateral wipe lasts 1.6 s with ease-in-out (28 Dec 2026, per Alexandre).
  // The parallax gesture starts on the second card and fits inside that stay.
  const CAROUSEL_RETRY_MS = 1500;

  // Active carousel controllers of the current render; torn down before every re-render (language change).
  let carouselControllers = [];

  function destroyCarouselControllers() {
    carouselControllers.forEach((c) => c.destroy());
    carouselControllers = [];
  }

  // One controller drives one or more carousel wraps from a single shared state
  // (index, hasStarted, visible, busy, timer). The 3 included decks (classic, bauhaus, gaia) share one
  // controller so they always change card on the same frame and show the same Major Arcana side by side;
  // the Chinese deck keeps its own controller with the same rhythm.
  function createCarouselController(wraps, observeTargets) {
    const members = wraps.map((wrap) => ({
      wrap,
      deckId: wrap.getAttribute("data-carousel-deck"),
      current: wrap.querySelector("img"),
      onScreen: false,
      layers: null,   // parallax layers of the next card, while they load
      stage: null     // parallax stage of the card on display
    }));
    const parallax = window.TecnoCarouselParallax || null;
    let index = 0;
    let hasStarted = false;
    let visible = false;
    let busy = false;
    let timer = null;
    let destroyed = false;
    let io = null;
    // Preloaded next cards: { next, lang, promise } — started as soon as the pause begins.
    let pending = null;

    const connected = () => !destroyed && members.every((m) => m.wrap.isConnected);
    const motionOk = () => !(reduceMotion && reduceMotion.matches);
    const canRun = () => connected() && visible && !document.hidden && motionOk();
    const pauseFor = () => (hasStarted ? CAROUSEL_PAUSE_MS : CAROUSEL_FIRST_PAUSE_MS);

    const currentLang = () => (window.TecnoI18n && window.TecnoI18n.getLang && window.TecnoI18n.getLang())
      || members[0].wrap.getAttribute("data-carousel-lang") || "en";

    function warmNext() {
      const next = (index + 1) % CAROUSEL_COUNT;
      const lang = currentLang();
      if (pending && pending.next === next && pending.lang === lang) return pending;
      const entry = { next, lang, ok: false, promise: null };
      entry.promise = Promise.all(members.map((m) => preload(carouselSrc(m.deckId, next, lang)))).then((images) => {
        entry.ok = images.every(Boolean);
        // A failed load is not kept, so the retry really tries again.
        if (!entry.ok && pending === entry) pending = null;
        return images;
      });
      pending = entry;
      return entry;
    }

    function dropLayers(m) {
      if (m.layers) m.layers.abort();
      m.layers = null;
    }

    function dropStage(m) {
      if (m.stage) m.stage.remove();
      m.stage = null;
    }

    // Layers of the next card, only for decks that are on screen themselves, and only after every static image is in.
    async function warmLayers() {
      if (!parallax || !pending) return;
      const entry = pending;
      await entry.promise;
      if (pending !== entry || !entry.ok || busy || !canRun()) return;
      const lang = carouselLang(entry.lang);
      members.forEach((m) => {
        if (!m.onScreen || (m.layers && m.layers.card === entry.next && m.layers.lang === lang)) return;
        dropLayers(m);
        m.layers = parallax.prepare(m.deckId, entry.next, lang, m.wrap);
      });
    }

    // The card has just stopped: start its gesture now, or as soon as its layers arrive if they are only a little late.
    function startGesture(m, set) {
      if (!m.onScreen || !canRun()) { dropStage(m); if (set) set.abort(); return; }
      if (m.stage) { m.stage.play(); return; }
      if (!set) return;
      const stoppedAt = performance.now();
      const slide = m.current;
      set.promise.then((ok) => {
        const inTime = performance.now() - stoppedAt <= parallax.LATE_MS;
        if (!ok || !inTime || m.current !== slide || busy || !m.onScreen || !canRun()) { set.abort(); return; }
        m.stage = parallax.mountLate(m.wrap, set, "deck-slide is-current");
        m.stage.play();
      });
    }

    const schedule = (delay) => {
      clearTimeout(timer);
      timer = null;
      if (!connected()) { destroy(); return; }
      if (!visible || document.hidden || !motionOk() || busy) return;
      warmNext(); // load the next card(s) while the current one pauses
      warmLayers();
      timer = setTimeout(step, delay);
    };

    async function step() {
      timer = null;
      if (busy || !canRun()) return;
      busy = true;
      const entry = warmNext();
      const next = entry.next;
      const images = await entry.promise;
      if (!connected()) { busy = false; destroy(); return; }
      if (!visible || document.hidden || !motionOk()) { busy = false; return; }
      if (!images.every(Boolean)) {
        // Some image failed: retry later, keeping every wrap of the group on the same index.
        busy = false;
        schedule(CAROUSEL_RETRY_MS);
        return;
      }

      // Prepare the incoming slides of every wrap first…
      const slides = members.map((m, i) => {
        const incoming = document.createElement("img");
        incoming.className = "deck-slide is-incoming";
        incoming.src = images[i].src;
        incoming.alt = "";
        incoming.setAttribute("aria-hidden", "true");
        incoming.decoding = "async";
        m.wrap.appendChild(incoming);
        // enabled() again: the parallax may have been turned off (slow frames, data saver) after these layers were loaded.
        if (m.layers && (m.layers.card !== next || !parallax.enabled())) dropLayers(m);
        const set = m.layers;
        m.layers = null;
        const stage = set && set.ready && m.onScreen ? parallax.mount(m.wrap, set, "deck-slide is-incoming") : null;
        return { member: m, incoming, outgoing: m.current, set, stage, outgoingStage: m.stage };
      });
      // …force layout so every transition starts from the edge…
      slides.forEach((s) => { void s.incoming.offsetWidth; });
      slides.forEach((s) => s.member.wrap.classList.add("is-sliding"));

      let remaining = slides.length;
      const finishOne = (s) => {
        if (s.done) return;
        s.done = true;
        if (s.outgoing && s.outgoing.parentNode) s.outgoing.remove();
        if (s.outgoingStage) s.outgoingStage.remove();
        s.incoming.classList.remove("is-incoming");
        s.incoming.classList.add("is-current");
        if (s.stage) {
          s.stage.el.classList.remove("is-incoming");
          s.stage.el.classList.add("is-current");
        }
        s.member.stage = s.stage;
        s.member.wrap.classList.remove("is-sliding");
        s.member.current = s.incoming;
        remaining -= 1;
        if (remaining > 0) return;
        index = next;
        pending = null;
        hasStarted = true;
        busy = false;
        schedule(CAROUSEL_PAUSE_MS);
        slides.forEach((x) => startGesture(x.member, x.set));
      };
      slides.forEach((s) => {
        s.incoming.addEventListener("transitionend", (ev) => {
          if (ev.target === s.incoming && ev.propertyName === "transform") finishOne(s);
        });
        setTimeout(() => finishOne(s), CAROUSEL_SLIDE_MS + 400);
      });

      // …and start every transition of the group in the same animation frame.
      requestAnimationFrame(() => {
        if (destroyed) return;
        slides.forEach((s) => {
          s.incoming.classList.add("is-in");
          if (s.outgoing) s.outgoing.classList.add("is-out");
          if (s.stage) s.stage.el.classList.add("is-in");
          if (s.outgoingStage) s.outgoingStage.el.classList.add("is-out");
        });
      });
    }

    const onVisibility = () => {
      if (!connected()) { destroy(); return; }
      if (document.hidden) { clearTimeout(timer); timer = null; if (!busy) members.forEach(dropStage); return; }
      schedule(pauseFor());
    };
    const onMotionChange = () => {
      if (!connected()) { destroy(); return; }
      if (!motionOk()) members.forEach((m) => { dropLayers(m); if (!busy) dropStage(m); });
      schedule(pauseFor());
    };

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearTimeout(timer);
      timer = null;
      members.forEach((m) => { dropLayers(m); dropStage(m); });
      if (io) { io.disconnect(); io = null; }
      document.removeEventListener("visibilitychange", onVisibility);
      if (reduceMotion && reduceMotion.removeEventListener) reduceMotion.removeEventListener("change", onMotionChange);
    }

    if ("IntersectionObserver" in window) {
      const seen = new Map();
      io = new IntersectionObserver((entries) => {
        if (!connected()) { destroy(); return; }
        entries.forEach((e) => seen.set(e.target, e.isIntersecting));
        // The group keeps its rhythm while any deck is on screen, but each deck loads and animates layers only for itself.
        members.forEach((m) => {
          const was = m.onScreen;
          m.onScreen = seen.get(m.wrap) === true;
          if (was && !m.onScreen) { dropLayers(m); if (!busy) dropStage(m); }
        });
        const nowVisible = Array.from(seen.values()).some(Boolean);
        if (nowVisible === visible) { warmLayers(); return; }
        visible = nowVisible;
        if (visible) schedule(pauseFor());
        else { clearTimeout(timer); timer = null; }
      }, { threshold: 0.2 });
      observeTargets.forEach((t) => io.observe(t));
    } else {
      visible = true;
      members.forEach((m) => { m.onScreen = true; });
      schedule(pauseFor());
    }
    document.addEventListener("visibilitychange", onVisibility);
    if (reduceMotion && reduceMotion.addEventListener) reduceMotion.addEventListener("change", onMotionChange);

    return { destroy };
  }

  function setupCarousels(root) {
    destroyCarouselControllers();
    const wraps = Array.from(root.querySelectorAll(".deck-thumb-wrap[data-carousel-deck]"));
    const included = wraps.filter((w) => w.closest(".tier-included"));
    const others = wraps.filter((w) => !w.closest(".tier-included"));
    if (included.length) {
      // Observe the 3 wraps: the group is "visible" when any of them is on screen.
      carouselControllers.push(createCarouselController(included, included));
    }
    others.forEach((w) => carouselControllers.push(createCarouselController([w], [w])));
  }

  function render() {
    const root = document.getElementById("decks-catalog-root");
    if (!root || !catalog || !window.TecnoI18n) return;
    destroyCarouselControllers();
    const lang = window.TecnoI18n.getLang();
    const t = window.TecnoI18n.t;
    const tiers = catalog.tiers || {};

    root.innerHTML = `
      <div class="deck-tier">
        <div class="tier-head">
          <h3>${esc(t("decks.tierIncluded"))}</h3>
          <p>${esc(t("decks.tierIncludedSub"))}</p>
        </div>
        <div class="decks-grid">
          ${(tiers.included || []).map((d) => cardMarkup(d, "included", lang, t)).join("")}
        </div>
      </div>

      ${""/* "Optional decks for purchase" tier hidden by request (20/12/2026). Kept to restore later:
      <div class="deck-tier">
        <div class="tier-head">
          <h3>${esc(t("decks.tierReleased"))}</h3>
          <p>${esc(t("decks.tierReleasedSub"))}</p>
        </div>
        <div class="decks-grid">
          ${(tiers.released || []).map((d) => cardMarkup(d, "released", lang, t)).join("")}
        </div>
        <p class="apple-note">ⓘ ${esc(t("decks.appleUniversal"))}</p>
      </div>
      */}

      ${(tiers.upcoming || []).length ? `<div class="deck-tier">
        <div class="tier-head tier-head--additional">
          <h3>${esc(t("decks.tierUpcoming"))}</h3>
          <p>${additionalDeckSubtitle(t("decks.tierUpcomingSub"), lang)}</p>
        </div>
        <div>
          ${(tiers.upcoming || []).map((d) => cardMarkup(d, "upcoming", lang, t)).join("")}
        </div>
      </div>` : ""}
    `;

    root.querySelectorAll(".music-btn").forEach((btn) => {
      btn.addEventListener("click", () => window.TecnoAudio.toggleDeck(btn.getAttribute("data-music-deck")));
    });
    root.querySelectorAll(".deck-audio-btn").forEach((btn) => {
      btn.addEventListener("click", () => window.TecnoAudio.togglePreview(btn.getAttribute("data-audio"), btn));
    });

    setupCarousels(root);
    // New buttons must show the real playback state (e.g. language change while music plays)
    window.TecnoAudio.syncUi();
    window.dispatchEvent(new Event("tecnotarot:decksrendered"));
  }

  async function init() {
    try {
      const res = await fetch("/data/decks.json?v=20270102-mys175");
      if (res.ok) catalog = await res.json();
    } catch {
      return;
    }
    render();
    window.addEventListener("tecnotarot:langchange", render);
    window.addEventListener("tecnotarot:collectors", updateCollectors);
  }

  return { init, render };
})();
