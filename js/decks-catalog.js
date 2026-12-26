// Gamified Decks Catalog — 100% Data-Driven from data/decks.json
window.TecnoDecks = (() => {
  let catalog = null;

  // Non-interactive infinite carousel of the 22 Major Arcana (00–21) in the image slot
  // of the free deck cards and the Chinese deck card (26 Dec 2026: baked per-language WebPs on R2).
  const CAROUSEL_DECKS = { bauhaus: "bauhaus", gaia: "gaia", classic: "classic", chinese: "chinese" };
  const CAROUSEL_BASE = "https://media.tecnotarot.com/carousel/v20261226";
  const CAROUSEL_LANGS = new Set([
    "ar", "cs", "da", "de", "el", "en", "es", "fi", "fr", "he",
    "hi", "hu", "id", "it", "ja", "ko", "ms", "nb", "nl", "pl",
    "pt-br", "ro", "ru", "sv", "th", "tr", "uk", "vi", "zh-hans", "zh-hant"
  ]);
  const CAROUSEL_COUNT = 22;
  const CAROUSEL_PAUSE_MS = 3000;
  const CAROUSEL_SLIDE_MS = 900;
  const reduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  function pickLoc(obj, lang) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    return obj[lang] || obj.en || Object.values(obj)[0] || "";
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
    if (k === "pt") return "pt-br";
    return "en";
  }

  function carouselSrc(deckId, i, lang) {
    return `${CAROUSEL_BASE}/${carouselLang(lang)}/${CAROUSEL_DECKS[deckId]}/${String(i).padStart(2, "0")}.webp`;
  }

  function cardMarkup(deck, tier, lang, t) {
    const name = pickLoc(deck.name, lang);
    const tagline = pickLoc(deck.tagline, lang);
    // Chinese deck: release date localized in all 30 languages via i18n (decks.chineseRelease); decks.json keeps the same texts as fallback.
    const i18nRelease = tier === "upcoming" && deck.id === "chinese" ? t("decks.chineseRelease") : "";
    const releaseText = i18nRelease && i18nRelease !== "decks.chineseRelease" ? i18nRelease : pickLoc(deck.releaseDateText, lang);
    const badgeClass = tier === "included" ? "badge-gold" : tier === "released" ? "badge-paid" : "badge-upcoming";
    // Free decks: no badge pill at all (21 Dec 2026, by request: the pill repeated the deck title). Only the Chinese deck keeps its release-date pill.
    const includedBadge = tier === "included" ? pickLoc(deck.badge, lang) : "";
    const badgeLabel = tier === "included"
      ? (includedBadge || name)
      : (releaseText || t("decks.cardsCount"));
    const isCarousel = Boolean(CAROUSEL_DECKS[deck.id]);
    const carousel = isCarousel ? ` deck-carousel" data-carousel-deck="${esc(deck.id)}" data-carousel-lang="${esc(carouselLang(lang))}` : "";
    const initialSrc = isCarousel ? carouselSrc(deck.id, 0, lang) : assetUrl(deck.thumb);

    return `
      <article class="deck-card tier-${tier}">
        <div class="deck-thumb-wrap${carousel}">
          <img class="deck-slide is-current" src="${esc(initialSrc)}" alt="${esc(name)}" loading="lazy" decoding="async">
        </div>
        <div class="deck-body">
          <div class="deck-title-row">
            <h4>${esc(name)}</h4>
            ${tier === "included" ? "" : `<span class="badge ${badgeClass}">${esc(badgeLabel)}</span>`}
          </div>
          <p class="deck-tagline">${esc(tagline)}</p>
          ${deck.generativeLive ? `<span class="deck-release-note">✦ ${esc(t("decks.liveEngineTag"))}</span>` : ""}
          ${deck.audioPreview ? `
            <button type="button" class="deck-audio-btn" data-audio="${esc(assetUrl(deck.audioPreview))}" aria-pressed="false" data-deck-name="${esc(name)}" aria-label="${esc(t("decks.previewPlay"))} — ${esc(name)}">
              <span class="deck-audio-icon" aria-hidden="true">▶</span><span class="deck-audio-label">${esc(t("decks.previewPlay"))}</span>
            </button>
          ` : ""}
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

  function setupCarousel(wrap) {
    if (wrap.dataset.carouselReady) return;
    wrap.dataset.carouselReady = "1";
    const deckId = wrap.getAttribute("data-carousel-deck");
    let current = wrap.querySelector("img");
    let index = 0;
    let visible = false;
    let busy = false;
    let timer = null;

    const schedule = (delay) => {
      clearTimeout(timer);
      if (!wrap.isConnected) return;
      if (!visible || document.hidden || (reduceMotion && reduceMotion.matches)) return;
      timer = setTimeout(step, delay);
    };

    async function step() {
      if (busy || !wrap.isConnected) return;
      busy = true;
      const next = (index + 1) % CAROUSEL_COUNT;
      const lang = (window.TecnoI18n && window.TecnoI18n.getLang && window.TecnoI18n.getLang())
        || wrap.getAttribute("data-carousel-lang") || "en";
      const loaded = await preload(carouselSrc(deckId, next, lang));
      if (!wrap.isConnected) { busy = false; return; }
      if (!loaded) { busy = false; schedule(CAROUSEL_PAUSE_MS); return; }
      const incoming = document.createElement("img");
      incoming.className = "deck-slide is-incoming";
      incoming.src = loaded.src;
      incoming.alt = "";
      incoming.setAttribute("aria-hidden", "true");
      incoming.decoding = "async";
      wrap.appendChild(incoming);
      // force layout so the slide transition starts from the right edge
      void incoming.offsetWidth;
      wrap.classList.add("is-sliding");
      const outgoing = current;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (outgoing && outgoing.parentNode) outgoing.remove();
        incoming.classList.remove("is-incoming");
        incoming.classList.add("is-current");
        wrap.classList.remove("is-sliding");
        current = incoming;
        index = next;
        busy = false;
        // warm the following card while this one pauses
        schedule(CAROUSEL_PAUSE_MS);
      };
      incoming.addEventListener("transitionend", finish, { once: true });
      setTimeout(finish, CAROUSEL_SLIDE_MS + 400);
      requestAnimationFrame(() => {
        incoming.classList.add("is-in");
        if (outgoing) outgoing.classList.add("is-out");
      });
    }

    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        if (!wrap.isConnected) { io.disconnect(); clearTimeout(timer); return; }
        visible = entries.some((e) => e.isIntersecting);
        schedule(CAROUSEL_PAUSE_MS);
      }, { threshold: 0.2 });
      io.observe(wrap);
    } else {
      visible = true;
      schedule(CAROUSEL_PAUSE_MS);
    }
    const onVis = () => {
      if (!wrap.isConnected) { document.removeEventListener("visibilitychange", onVis); return; }
      schedule(CAROUSEL_PAUSE_MS);
    };
    document.addEventListener("visibilitychange", onVis);
    if (reduceMotion && reduceMotion.addEventListener) {
      reduceMotion.addEventListener("change", () => schedule(CAROUSEL_PAUSE_MS));
    }
  }

  function render() {
    const root = document.getElementById("decks-catalog-root");
    if (!root || !catalog || !window.TecnoI18n) return;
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
        <div class="tier-head">
          <h3>${esc(t("decks.tierUpcoming"))}</h3>
        </div>
        <div>
          ${(tiers.upcoming || []).map((d) => cardMarkup(d, "upcoming", lang, t)).join("")}
        </div>
      </div>` : ""}
    `;

    root.querySelectorAll(".deck-audio-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (window.TecnoAudio) {
          window.TecnoAudio.togglePreview(btn.getAttribute("data-audio"), btn);
        }
      });
    });

    root.querySelectorAll(".deck-thumb-wrap[data-carousel-deck]").forEach(setupCarousel);
  }

  async function init() {
    try {
      const res = await fetch("/data/decks.json");
      if (res.ok) catalog = await res.json();
    } catch {
      return;
    }
    render();
    window.addEventListener("tecnotarot:langchange", render);
  }

  return { init, render };
})();
