// Full 78-Card Bauhaus Daily Draw (Strictly 1 Card Per Local Day)
window.TecnoDailyDraw = (() => {
  const STORAGE_KEY = "tecnotarot_daily_v1";
  let drawnCardId = null;

  function todayKey() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function readSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (obj && obj.date === todayKey() && Number.isInteger(obj.cardId) && obj.cardId >= 0 && obj.cardId < 78) {
        return obj.cardId;
      }
    } catch {
      // ignore storage errors
    }
    return null;
  }

  function saveDraw(cardId) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: todayKey(), cardId }));
    } catch {
      // ignore storage errors
    }
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function announceDrawn() {
    const live = document.getElementById("daily-live");
    const nameEl = document.getElementById("daily-card-name");
    if (!live || !nameEl) return;
    const badge = window.TecnoI18n ? window.TecnoI18n.t("daily.drawnBadge") : "Today's card";
    live.textContent = `${badge}: ${nameEl.textContent}`.trim();
  }

  function renderDrawnCard(cardId, animate = false) {
    drawnCardId = cardId;
    const backWrap = document.getElementById("daily-back-wrap");
    const revealWrap = document.getElementById("daily-reveal-wrap");
    const idlePanel = document.getElementById("daily-panel-idle");
    const drawnPanel = document.getElementById("daily-panel-drawn");
    if (!backWrap || !revealWrap || !idlePanel || !drawnPanel) return;

    backWrap.classList.add("hidden");
    revealWrap.classList.remove("hidden");
    idlePanel.classList.add("hidden");
    drawnPanel.classList.remove("hidden");

    const folder = pad2(cardId);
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
      }
      if (animate) {
        cardEl.classList.remove("card-reveal-anim");
        void cardEl.offsetWidth;
        cardEl.classList.add("card-reveal-anim");
      }
      cardEl._parallaxAttached = false;
      if (window.TecnoParallax) window.TecnoParallax.attach(cardEl);
    }

    updateCardText();
  }

  function updateCardText() {
    if (drawnCardId === null) return;
    const cards = window.TecnoI18n ? window.TecnoI18n.getCards() : [];
    const card = cards.find((c) => c.id === drawnCardId);
    const nameEl = document.getElementById("daily-card-name");
    const ribbonEl = document.getElementById("daily-card-ribbon");
    const arcanaEl = document.getElementById("daily-card-arcana");
    const teaserEl = document.getElementById("daily-card-teaser");

    const name = card ? card.name : `Card #${drawnCardId}`;
    if (nameEl) nameEl.textContent = name;
    if (ribbonEl) ribbonEl.textContent = name;
    const numEl = document.getElementById("daily-card-num");
    if (numEl) numEl.textContent = window.TecnoCardTitles ? window.TecnoCardTitles.numberFor(drawnCardId) : "";
    if (window.TecnoCardTitles) window.TecnoCardTitles.fitAll();
    if (arcanaEl && window.TecnoI18n) {
      const isMajor = card ? card.arcana === "maior" : drawnCardId < 22;
      arcanaEl.textContent = isMajor ? window.TecnoI18n.t("daily.majorArcana") : window.TecnoI18n.t("daily.minorArcana");
    }
    if (teaserEl) {
      teaserEl.textContent = card && card.teaser ? card.teaser : "";
    }
  }

  function focusDrawnCard() {
    const nameEl = document.getElementById("daily-card-name");
    if (!nameEl) return;
    if (!nameEl.hasAttribute("tabindex")) nameEl.setAttribute("tabindex", "-1");
    // Wait a frame so the revealed panel is laid out before moving focus
    requestAnimationFrame(() => {
      nameEl.focus({ preventScroll: true });
      nameEl.scrollIntoView({ block: "nearest", behavior: "auto" });
      announceDrawn();
    });
  }

  function triggerDraw() {
    const existing = readSaved();
    if (existing !== null) {
      renderDrawnCard(existing, false);
      focusDrawnCard();
      return;
    }
    const rand = new Uint32Array(1);
    crypto.getRandomValues(rand);
    const picked = rand[0] % 78;
    saveDraw(picked);
    renderDrawnCard(picked, true);
    focusDrawnCard();
    if (typeof gtag === "function") {
      gtag("event", "daily_card_draw", { card_id: picked });
    }
  }

  function init() {
    const backBtn = document.getElementById("daily-deck-btn");
    const drawBtn = document.getElementById("daily-draw-btn");
    if (backBtn) backBtn.addEventListener("click", triggerDraw);
    if (drawBtn) drawBtn.addEventListener("click", triggerDraw);

    const saved = readSaved();
    if (saved !== null) {
      renderDrawnCard(saved, false);
    }

    window.addEventListener("tecnotarot:langchange", updateCardText);
  }

  return { init, triggerDraw, getDrawnId: () => drawnCardId };
})();
