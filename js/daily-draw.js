// Full 78-Card Bauhaus Daily Draw
// App-like flow: the page always opens with the deck face-down; each Draw shuffles,
// then reveals a freshly drawn card and its reading. Nothing is restored on load.
// Replicates the complete Reading Ficha from tarot-app (ReadingFichaView.swift)
window.TecnoDailyDraw = (() => {
  const STORAGE_KEY = "tecnotarot_daily_v1";
  const NO_TRACK_LOCALES = new Set(["ar", "he", "hi", "ja", "ko", "th", "zh-Hans", "zh-Hant"]);
  const ROMAN_MAJORS = [
    "0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
    "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI",
  ];

  let drawnCardId = null;
  let isShuffling = false;
  const SHUFFLE_MS = 1050;
  const REDUCED_SHUFFLE_MS = 220;
  let fichaUiCache = null;
  let fichaUiPromise = null;
  // Drawn card payloads returned by the Cloudflare Worker, keyed by locale.
  // The full readings bank is no longer shipped as static JSON.
  const DRAW_ENDPOINT = "https://tecnotarot-draw.rangel-ce2.workers.dev/draw";
  const DRAW_TIMEOUT_MS = 12000;
  let drawnCard = null; // { lang, card, fullInApp }
  let lastDrawnId = null; // last card shown, kept across re-draws so it is not repeated

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  // The draw Worker identifies cards by the Marseille index (8 = Justice, 11 = Strength),
  // but the Bauhaus art folders on the site follow the Rider-Waite-Smith order
  // (bauhaus/08 = Strength, bauhaus/11 = Justice). Swap only the art/thumb folder.
  const BAUHAUS_ART_FOLDER_BY_ID = { 8: 11, 11: 8 };
  // Number printed on the Bauhaus card (RWS order): Justice XI, Strength VIII.
  const BAUHAUS_PRINTED_NUMBER = { 8: 11, 11: 8 };

  function bauhausFolder(id) {
    const mapped = BAUHAUS_ART_FOLDER_BY_ID[id];
    return pad2(mapped === undefined ? id : mapped);
  }

  function bauhausPrintedNumber(id) {
    const mapped = BAUHAUS_PRINTED_NUMBER[id];
    return mapped === undefined ? id : mapped;
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[m]));
  }

  async function loadFichaUi() {
    if (fichaUiCache) return fichaUiCache;
    if (!fichaUiPromise) {
      fichaUiPromise = fetch("/data/ficha-ui.json?v=20261226-mys97")
        .then((r) => (r.ok ? r.json() : {}))
        .then((data) => {
          fichaUiCache = data || {};
          return fichaUiCache;
        })
        .catch(() => ({}));
    }
    return fichaUiPromise;
  }

  function preloadImages(urls) {
    return Promise.all(
      urls.map(
        (src) =>
          new Promise((resolve) => {
            const img = new Image();
            img.decoding = "async";
            img.src = src;
            if (typeof img.decode === "function") {
              img.decode().then(resolve, resolve);
            } else {
              img.onload = resolve;
              img.onerror = resolve;
            }
          })
      )
    );
  }

  function announceDrawn() {
    const live = document.getElementById("daily-live");
    const nameEl = document.getElementById("daily-card-name");
    if (!live || !nameEl) return;
    const badge = window.TecnoI18n ? window.TecnoI18n.t("daily.drawnBadge") : "Today's card";
    live.textContent = `${badge}: ${nameEl.textContent}`.trim();
  }

  function buildFacts(card, ui) {
    const f = ui.facts || {};
    const out = [];
    const isMajor = card.arcana === "maior" || card.id < 22;
    out.push({
      id: "arcana",
      label: f.arcana || "Arcana",
      value: isMajor ? f.major || "Major" : f.minor || "Minor",
    });

    if (isMajor) {
      const n = typeof card.numero === "number" ? card.numero : card.id;
      // Bauhaus prints Justice as XI and Strength as VIII; show the printed number
      // followed by the Marseille number, as the app does.
      const swapped = card.id === 8 || card.id === 11;
      const printed = swapped ? bauhausPrintedNumber(card.id) : n;
      let value = ROMAN_MAJORS[printed] ?? String(printed);
      if (swapped && printed !== card.id) {
        const template = ui.marseilleParenthetical;
        if (template) {
          value += " " + template.replace("{roman}", ROMAN_MAJORS[card.id] ?? String(card.id));
        }
      }
      out.push({
        id: "number",
        label: f.number || "Number",
        value,
      });
    } else if (typeof card.numero === "number" && card.numero >= 1 && card.numero <= 10) {
      out.push({
        id: "number",
        label: f.number || "Number",
        value: String(card.numero),
      });
    }

    if (card.astro) {
      out.push({
        id: "astro",
        label: f.astro || "Astrology",
        value: card.astro,
      });
    }

    if (card.element && ui.elements && ui.elements[card.element]) {
      out.push({
        id: "element",
        label: f.element || "Element",
        value: ui.elements[card.element],
      });
    }
    return out;
  }

  function renderFicha(card, ui, locale, options) {
    const root = document.getElementById("daily-ficha");
    if (!root) return;

    const noTrack = NO_TRACK_LOCALES.has(locale);
    root.classList.toggle("ficha-no-track", noTrack);

    const folder = bauhausFolder(card.id);
    const thumbSrc = `/assets/bauhaus/thumbs/${folder}.webp`;
    const kicker = ui.kicker || "Single card";
    const keywords = Array.isArray(card.keywords) ? card.keywords : [];
    const keywordsStr = keywords.join("\u00A0· ");
    const keywordsAria = `${ui.facts?.keywords || "Keywords"}: ${keywords.join(", ")}`;
    const facts = buildFacts(card, ui);

    const factsHtml = facts.length
      ? `<div class="ficha-facts" data-count="${facts.length}">${facts
          .map(
            (fact) => `
          <div class="ficha-fact">
            <span class="ficha-fact-label">${escapeHtml(fact.label)}</span>
            <span class="ficha-fact-value">${escapeHtml(fact.value)}</span>
          </div>`
          )
          .join("")}</div>`
      : "";

    const headings = ui.headings || {};
    const sections = Array.isArray(card.sections) && card.sections.length
      ? card.sections
      : card.teaser
      ? [{ kind: "about", paragraphs: [card.teaser] }]
      : [];

    const fullInApp = Boolean(options && options.fullInApp);
    const noticeText = ui.fullInAppNotice || "The complete reading is available in the Tecno Tarot app.";
    const noticeHtml = fullInApp
      ? `
      <aside class="ficha-app-note">
        <span class="ficha-app-note-mark" aria-hidden="true">✦</span>
        <p><a class="ficha-app-note-link" href="#waitlist">${escapeHtml(noticeText)}</a></p>
      </aside>`
      : "";

    const sectionsHtml = sections
      .map((sec) => {
        const title = headings[sec.kind] || sec.kind;
        let bodyHtml = "";
        if (sec.kind === "lightShadow" && sec.light && sec.shadow) {
          bodyHtml = `
            <div class="ficha-body ficha-body-flush">
              <p><strong class="ficha-lead-in">${escapeHtml(ui.lightLeadIn || "Light: ")}</strong>${escapeHtml(sec.light)}</p>
              <p><strong class="ficha-lead-in">${escapeHtml(ui.shadowLeadIn || "Shadow: ")}</strong>${escapeHtml(sec.shadow)}</p>
            </div>`;
        } else if (sec.kind === "advice") {
          bodyHtml = `
            <div class="ficha-advice">
              <div class="ficha-body ficha-body-flush">
                ${(sec.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
              </div>
            </div>`;
        } else {
          const flush = sec.kind === "question" || sec.kind === "lightShadow";
          bodyHtml = `
            <div class="ficha-body${flush ? " ficha-body-flush" : ""}">
              ${(sec.paragraphs || []).map((p) => `<p>${escapeHtml(p)}</p>`).join("")}
            </div>`;
        }

        return `
          <section class="ficha-section" data-kind="${escapeHtml(sec.kind)}">
            <div class="ficha-sec-head">
              <h4 class="ficha-sec-title">${escapeHtml(title)}</h4>
              <span class="ficha-sec-rule" aria-hidden="true"></span>
            </div>
            ${bodyHtml}
          </section>`;
      })
      .join("");

    root.innerHTML = `
      <header class="ficha-plate">
        <div class="ficha-plate-top">
          <div class="ficha-thumb-wrap" aria-hidden="true">
            <img class="ficha-thumb" src="${thumbSrc}" alt="" width="240" height="411" decoding="async">
          </div>
          <div class="ficha-plate-meta">
            <p class="ficha-kicker">${escapeHtml(kicker)}</p>
            <h3 class="ficha-card-name" id="daily-card-name" tabindex="-1">${escapeHtml(card.name)}</h3>
            ${card.subtitle ? `<p class="ficha-subtitle">${escapeHtml(card.subtitle)}</p>` : ""}
            ${keywords.length ? `<p class="ficha-keywords" aria-label="${escapeHtml(keywordsAria)}">${escapeHtml(keywordsStr)}</p>` : ""}
          </div>
        </div>
        ${factsHtml}
      </header>
      <div class="ficha-sections">
        ${sectionsHtml}
      </div>${noticeHtml}
    `;
    bindAppNoteLink(root);
  }

  function scrollToDownload(target) {
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    const firstLink = target.querySelector("a, button") || target;
    if (!firstLink.hasAttribute("tabindex") && firstLink === target) {
      target.setAttribute("tabindex", "-1");
    }
    setTimeout(() => firstLink.focus({ preventScroll: true }), 450);
  }

  function bindAppNoteLink(root) {
    const link = root.querySelector(".ficha-app-note-link");
    if (!link) return;
    link.addEventListener("click", (e) => {
      // B2: until launch, the reading's app note opens the email signup too.
      const cta = document.getElementById("daily-download-cta");
      if (cta && cta.hasAttribute("data-open-waitlist")) {
        e.preventDefault();
        cta.click();
        return;
      }
      const target = document.getElementById("download");
      if (!target) return;
      e.preventDefault();
      scrollToDownload(target);
    });
  }

  // Message shown in the reading area when the draw cannot be completed
  // (rate limit or network failure). The deck stays face-down.
  function renderDrawMessage(text, locale) {
    const root = document.getElementById("daily-ficha");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    if (!root || !drawnPanel) return;
    root.classList.toggle("ficha-no-track", NO_TRACK_LOCALES.has(locale));
    root.innerHTML = `
      <div class="ficha-draw-message" role="alert">
        <span class="ficha-app-note-mark" aria-hidden="true">✦</span>
        <p>${escapeHtml(text)}</p>
      </div>`;
    drawnPanel.classList.remove("hidden");
    placePostDrawCta();
    drawnPanel.classList.add("ficha-message-only");
    drawnPanel.classList.remove("ficha-fade-in");
    void drawnPanel.offsetWidth;
    drawnPanel.classList.add("ficha-fade-in");
  }

  class DrawError extends Error {
    constructor(kind) {
      super(kind);
      this.kind = kind;
    }
  }

  // Ask the Worker for one freshly drawn card (drawn on the server), with only
  // the site portion of its reading (~first 5 of 7 sections).
  async function requestDraw(locale, excludeId) {
    const url = new URL(DRAW_ENDPOINT);
    url.searchParams.set("lang", locale);
    if (excludeId !== null && excludeId !== undefined) url.searchParams.set("exclude", String(excludeId));
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), DRAW_TIMEOUT_MS) : null;
    let res;
    try {
      res = await fetch(url.toString(), {
        method: "GET",
        cache: "no-store",
        credentials: "omit",
        signal: controller ? controller.signal : undefined,
      });
    } catch {
      throw new DrawError("network");
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (res.status === 429) throw new DrawError("rate");
    if (!res.ok) throw new DrawError("network");
    let data;
    try {
      data = await res.json();
    } catch {
      throw new DrawError("network");
    }
    const card = data && data.card;
    if (!card || typeof card.id !== "number" || card.id < 0 || card.id > 77) throw new DrawError("network");
    return {
      lang: data.lang || locale,
      card,
      fullInApp: Boolean(data.fullInApp || card.fullInApp),
    };
  }

  // Only the top card of the deck is animated. The three cards underneath keep
  // the static Bauhaus back, which also remains as the fallback for the top card.
  let backAnimation = null;

  function stopBackAnimation() {
    if (!backAnimation) return;
    backAnimation.stop();
    backAnimation = null;
  }

  function startBackAnimation() {
    const backWrap = document.getElementById("daily-back-wrap");
    if (!backWrap || backWrap.classList.contains("hidden")) {
      stopBackAnimation();
      return;
    }
    if (backAnimation) return;
    const top = backWrap.querySelector(".deck-stack-card--0");
    if (!top || !window.BauhausCardBack || typeof window.BauhausCardBack.start !== "function") return;
    if (typeof window.ResizeObserver !== "function" || typeof window.IntersectionObserver !== "function" || typeof window.BigInt !== "function") return;

    let canvas = top.querySelector(".daily-back-canvas");
    try {
      if (!canvas) {
        canvas = document.createElement("canvas");
        canvas.className = "daily-back-canvas";
        canvas.setAttribute("aria-hidden", "true");
        top.appendChild(canvas);
      }
      backAnimation = window.BauhausCardBack.start(canvas);
    } catch {
      backAnimation = null;
      if (canvas) canvas.remove();
    }
  }

  async function renderDrawnCard(cardId, animate = false) {
    drawnCardId = cardId;
    lastDrawnId = cardId;
    const backWrap = document.getElementById("daily-back-wrap");
    const revealWrap = document.getElementById("daily-reveal-wrap");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    if (!backWrap || !revealWrap || !drawnPanel) return;

    const folder = bauhausFolder(cardId);
    const layerUrls = [
      `/assets/bauhaus/${folder}/l0.webp`,
      `/assets/bauhaus/${folder}/l1.webp`,
      `/assets/bauhaus/${folder}/l2.webp`,
      `/assets/bauhaus/${folder}/l3.webp`,
      `/assets/bauhaus/frame.webp`,
      `/assets/bauhaus/thumbs/${folder}.webp`,
    ];

    // Preload and decode all card layers + ficha UI before revealing (prevents Fold black/white flash)
    await Promise.all([preloadImages(layerUrls), loadFichaUi()]);

    backWrap.classList.add("hidden");
    stopBackAnimation();
    revealWrap.classList.remove("hidden");
    drawnPanel.classList.remove("hidden");
    placePostDrawCta();
    drawnPanel.classList.remove("ficha-message-only");
    placePostDrawCta();
    setDrawButtonHidden(true);
    drawnPanel.classList.remove("ficha-fade-in");
    void drawnPanel.offsetWidth;
    drawnPanel.classList.add("ficha-fade-in");

    const cardEl = document.getElementById("daily-parallax-card");
    if (cardEl) {
      const tilt = cardEl.querySelector(".parallax-tilt");
      if (tilt) {
        tilt.innerHTML = `
          <img class="parallax-layer" data-depth="-0.068" data-overscan="1.18" src="/assets/bauhaus/${folder}/l0.webp" alt="" decoding="async">
          <img class="parallax-layer" data-depth="0.015" data-overscan="1.18" src="/assets/bauhaus/${folder}/l1.webp" alt="" decoding="async">
          <img class="parallax-layer" data-depth="0.048" data-overscan="1.18" src="/assets/bauhaus/${folder}/l2.webp" alt="" decoding="async">
          <img class="parallax-layer" data-depth="0.072" data-overscan="1.18" src="/assets/bauhaus/${folder}/l3.webp" alt="" decoding="async">
          <img class="parallax-frame" src="/assets/bauhaus/frame.webp" alt="" decoding="async">
          <div class="parallax-sheen" aria-hidden="true"></div>
          <svg class="card-chrome chrome-bauhaus" viewBox="0 0 1856 3181" aria-hidden="true" focusable="false">
            <text class="card-num" id="daily-card-num" x="1753.9" y="262.4"></text>
            <text class="card-title" id="daily-card-ribbon" x="100.2" y="3085.6"></text>
          </svg>
        `;
        if (animate) {
          tilt.classList.remove("card-reveal-anim");
          void tilt.offsetWidth;
          tilt.classList.add("card-reveal-anim");
          // Drop the reveal animation when it ends so its filled transform
          // does not override the 3D parallax tilt afterwards.
          tilt.addEventListener(
            "animationend",
            () => tilt.classList.remove("card-reveal-anim"),
            { once: true }
          );
        }
      }
      if (window.TecnoParallax) window.TecnoParallax.attach(cardEl);
    }

    await updateCardText();
  }

  async function updateCardText() {
    if (drawnCardId === null) return;
    const allUi = await loadFichaUi();
    const locale = window.TecnoI18n ? window.TecnoI18n.getLang() : "en";
    const ui = allUi[locale] || allUi.en || {};
    if (!drawnCard || drawnCard.card.id !== drawnCardId) return;
    const card = drawnCard.card;

    const ribbonEl = document.getElementById("daily-card-ribbon");
    if (ribbonEl) ribbonEl.textContent = card.name;
    const numEl = document.getElementById("daily-card-num");
    if (numEl) numEl.textContent = window.TecnoCardTitles ? window.TecnoCardTitles.numberFor(bauhausPrintedNumber(drawnCardId)) : "";
    if (window.TecnoCardTitles) window.TecnoCardTitles.fitAll();

    renderFicha(card, ui, locale, { fullInApp: drawnCard.fullInApp });
  }

  function focusDrawnCard() {
    const nameEl = document.getElementById("daily-card-name");
    if (!nameEl) return;
    if (!nameEl.hasAttribute("tabindex")) nameEl.setAttribute("tabindex", "-1");
    requestAnimationFrame(() => {
      nameEl.focus({ preventScroll: true });
      nameEl.scrollIntoView({ block: "nearest", behavior: "auto" });
      announceDrawn();
    });
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // After a card is drawn, hide "Draw my daily card" so the reading stays clean (21/12/2026).
  // It comes back whenever the face-down deck returns (showFaceDownDeck).
  function setDrawButtonHidden(hide) {
    const drawBtn = document.getElementById("daily-draw-btn");
    if (!drawBtn) return;
    drawBtn.classList.toggle("hidden", hide);
    const actions = drawBtn.closest(".daily-draw-actions");
    if (actions) actions.classList.toggle("hidden", hide);
  }

  function setControlsBusy(busy) {
    const drawBtn = document.getElementById("daily-draw-btn");
    const backBtn = document.getElementById("daily-deck-btn");
    if (drawBtn) {
      drawBtn.disabled = busy;
      drawBtn.setAttribute("aria-busy", busy ? "true" : "false");
    }
    if (backBtn) {
      backBtn.disabled = busy;
      backBtn.classList.toggle("is-shuffling", busy);
    }
  }

  // Face-down deck on the table, no card and no reading revealed (initial state and re-draws)
  function showFaceDownDeck() {
    const backWrap = document.getElementById("daily-back-wrap");
    const revealWrap = document.getElementById("daily-reveal-wrap");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    if (backWrap) backWrap.classList.remove("hidden");
    if (revealWrap) revealWrap.classList.add("hidden");
    if (drawnPanel) drawnPanel.classList.add("hidden");
    drawnCardId = null;
    drawnCard = null;
    setDrawButtonHidden(false);
    placePostDrawCta();
    const msgPanel = document.getElementById("daily-panel-drawn");
    if (msgPanel) msgPanel.classList.remove("ficha-message-only");
    const live = document.getElementById("daily-live");
    if (live) live.textContent = "";
    startBackAnimation();
  }

  async function triggerDraw() {
    if (isShuffling) return;
    isShuffling = true;
    const previous = drawnCardId !== null ? drawnCardId : null;
    const excludeId = previous !== null ? previous : lastDrawnId;
    setControlsBusy(true);

    // Ask the Worker right away, so the card arrives while the deck is shuffling
    const locale = window.TecnoI18n ? window.TecnoI18n.getLang() : "en";
    const drawRequest = requestDraw(locale, excludeId).then(
      async (result) => {
        // Start decoding the card layers as soon as the draw arrives, during the shuffle
        const folder = bauhausFolder(result.card.id);
        preloadImages([
          "/assets/bauhaus/" + folder + "/l0.webp",
          "/assets/bauhaus/" + folder + "/l1.webp",
          "/assets/bauhaus/" + folder + "/l2.webp",
          "/assets/bauhaus/" + folder + "/l3.webp",
        ]);
        return { result };
      },
      (error) => ({ error })
    );

    // Bring the face-down deck back to the table (also for a re-draw) and shuffle it
    showFaceDownDeck();
    const deckBtn = document.getElementById("daily-deck-btn");
    if (deckBtn) {
      deckBtn.classList.remove("deck-return-anim");
      if (previous !== null && !prefersReducedMotion()) {
        void deckBtn.offsetWidth;
        deckBtn.classList.add("deck-return-anim");
      }
      deckBtn.classList.add("is-shuffling");
    }

    await wait(prefersReducedMotion() ? REDUCED_SHUFFLE_MS : SHUFFLE_MS);
    const outcome = await drawRequest;

    if (deckBtn) {
      deckBtn.classList.remove("is-shuffling");
      deckBtn.classList.remove("deck-return-anim");
    }

    if (outcome.error) {
      const allUi = await loadFichaUi();
      const uiLocale = window.TecnoI18n ? window.TecnoI18n.getLang() : locale;
      const ui = allUi[uiLocale] || allUi.en || {};
      const rate = outcome.error instanceof DrawError && outcome.error.kind === "rate";
      const text = rate
        ? ui.rateLimited || "Too many draws in a short time. Please wait a few minutes and try again."
        : ui.drawError || "The card could not be drawn right now. Please try again in a moment.";
      renderDrawMessage(text, uiLocale);
      isShuffling = false;
      setControlsBusy(false);
      return;
    }

    drawnCard = outcome.result;
    const picked = drawnCard.card.id;
    const folder = bauhausFolder(picked);
    await preloadImages([
      "/assets/bauhaus/" + folder + "/l0.webp",
      "/assets/bauhaus/" + folder + "/l1.webp",
      "/assets/bauhaus/" + folder + "/l2.webp",
      "/assets/bauhaus/" + folder + "/l3.webp",
    ]);
    await renderDrawnCard(picked, true);
    isShuffling = false;
    setControlsBusy(false);
    focusDrawnCard();
    if (typeof gtag === "function") {
      gtag("event", "daily_card_draw", { card_id: picked });
    }
  }

  // On phones and tablets the reading is long, so the post-draw call sits right
  // under the drawn card instead of after the whole reading. Desktop keeps it
  // at the end of the reading column.
  const ctaMobileQuery = window.matchMedia("(max-width: 960px)");

  function placePostDrawCta() {
    const box = document.querySelector(".daily-cta-box");
    const slot = document.querySelector(".daily-card-slot");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    const reveal = document.getElementById("daily-reveal-wrap");
    if (!box || !slot || !drawnPanel || !reveal) return;
    const drawn = drawnCardId !== null && !drawnPanel.classList.contains("ficha-message-only");
    if (ctaMobileQuery.matches) {
      if (reveal.nextElementSibling !== box) reveal.after(box);
      box.classList.toggle("hidden", !drawn);
    } else {
      if (box.parentElement !== drawnPanel) drawnPanel.appendChild(box);
      box.classList.remove("hidden");
    }
  }

  function bindDownloadCta() {
    const cta = document.getElementById("daily-download-cta");
    if (!cta) return;
    // B2: until launch the post-draw button links to #waitlist and is handled by
    // the shared signup opener in js/main.js.
    if (cta.hasAttribute("data-open-waitlist")) return;
    cta.addEventListener("click", (e) => {
      const target = document.getElementById("download");
      if (!target) return;
      e.preventDefault();
      scrollToDownload(target);
    });
  }

  function init() {
    const backBtn = document.getElementById("daily-deck-btn");
    const drawBtn = document.getElementById("daily-draw-btn");
    if (backBtn) backBtn.addEventListener("click", triggerDraw);
    if (drawBtn) drawBtn.addEventListener("click", triggerDraw);
    bindDownloadCta();
    placePostDrawCta();
    if (ctaMobileQuery.addEventListener) ctaMobileQuery.addEventListener("change", placePostDrawCta);
    else if (ctaMobileQuery.addListener) ctaMobileQuery.addListener(placePostDrawCta);

    // Always start face-down, like the app: forget any card saved by the old
    // "one card per day" behaviour so a returning visitor never lands on a drawn card.
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
    showFaceDownDeck();

    window.addEventListener("tecnotarot:langchange", updateCardText);
  }

  return { init, triggerDraw, getDrawnId: () => drawnCardId, isShuffling: () => isShuffling };
})();
