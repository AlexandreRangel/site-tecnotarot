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

  function pad2(n) {
    return String(n).padStart(2, "0");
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
      fichaUiPromise = fetch("/data/ficha-ui.json")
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
      out.push({
        id: "number",
        label: f.number || "Number",
        value: ROMAN_MAJORS[n] ?? String(n),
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

  function renderFicha(card, ui, locale) {
    const root = document.getElementById("daily-ficha");
    if (!root) return;

    const noTrack = NO_TRACK_LOCALES.has(locale);
    root.classList.toggle("ficha-no-track", noTrack);

    const folder = pad2(card.id);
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
      </div>
    `;
  }

  async function renderDrawnCard(cardId, animate = false) {
    drawnCardId = cardId;
    const backWrap = document.getElementById("daily-back-wrap");
    const revealWrap = document.getElementById("daily-reveal-wrap");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    if (!backWrap || !revealWrap || !drawnPanel) return;

    const folder = pad2(cardId);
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
    revealWrap.classList.remove("hidden");
    drawnPanel.classList.remove("hidden");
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
    const cards = window.TecnoI18n ? window.TecnoI18n.getCards() : [];
    const card = cards.find((c) => c.id === drawnCardId) || {
      id: drawnCardId,
      name: `Card #${drawnCardId}`,
      arcana: drawnCardId < 22 ? "maior" : "menor",
      numero: drawnCardId,
      sections: [],
    };

    const ribbonEl = document.getElementById("daily-card-ribbon");
    if (ribbonEl) ribbonEl.textContent = card.name;
    const numEl = document.getElementById("daily-card-num");
    if (numEl) numEl.textContent = window.TecnoCardTitles ? window.TecnoCardTitles.numberFor(drawnCardId) : "";
    if (window.TecnoCardTitles) window.TecnoCardTitles.fitAll();

    renderFicha(card, ui, locale);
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
    const live = document.getElementById("daily-live");
    if (live) live.textContent = "";
  }

  function pickCard(previous) {
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    let picked = rand[0] % 78;
    // A new draw should not repeat the card that was just on the table
    if (previous !== null && picked === previous) picked = (picked + 1 + (rand[0] % 76)) % 78;
    return picked;
  }

  async function triggerDraw() {
    if (isShuffling) return;
    isShuffling = true;
    const previous = drawnCardId;
    setControlsBusy(true);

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

    const picked = pickCard(previous);
    const folder = pad2(picked);
    const preload = preloadImages([
      "/assets/bauhaus/" + folder + "/l0.webp",
      "/assets/bauhaus/" + folder + "/l1.webp",
      "/assets/bauhaus/" + folder + "/l2.webp",
      "/assets/bauhaus/" + folder + "/l3.webp",
    ]);
    await Promise.all([wait(prefersReducedMotion() ? REDUCED_SHUFFLE_MS : SHUFFLE_MS), preload]);

    if (deckBtn) {
      deckBtn.classList.remove("is-shuffling");
      deckBtn.classList.remove("deck-return-anim");
    }
    await renderDrawnCard(picked, true);
    isShuffling = false;
    setControlsBusy(false);
    focusDrawnCard();
    if (typeof gtag === "function") {
      gtag("event", "daily_card_draw", { card_id: picked });
    }
  }

  function bindDownloadCta() {
    const cta = document.getElementById("daily-download-cta");
    if (!cta) return;
    cta.addEventListener("click", (e) => {
      const target = document.getElementById("download");
      if (!target) return;
      e.preventDefault();
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      const firstLink = target.querySelector("a, button") || target;
      if (!firstLink.hasAttribute("tabindex") && firstLink === target) {
        target.setAttribute("tabindex", "-1");
      }
      setTimeout(() => firstLink.focus({ preventScroll: true }), 450);
    });
  }

  function init() {
    const backBtn = document.getElementById("daily-deck-btn");
    const drawBtn = document.getElementById("daily-draw-btn");
    if (backBtn) backBtn.addEventListener("click", triggerDraw);
    if (drawBtn) drawBtn.addEventListener("click", triggerDraw);
    bindDownloadCta();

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
