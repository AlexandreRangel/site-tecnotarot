// Gamified Decks Catalog — 100% Data-Driven from data/decks.json
window.TecnoDecks = (() => {
  let catalog = null;

  function pickLoc(obj, lang) {
    if (!obj) return "";
    if (typeof obj === "string") return obj;
    return obj[lang] || obj.en || Object.values(obj)[0] || "";
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function cardMarkup(deck, tier, lang, t) {
    const name = pickLoc(deck.name, lang);
    const tagline = pickLoc(deck.tagline, lang);
    // Chinese deck: release date localized in all 30 languages via i18n (decks.chineseRelease); decks.json keeps the same texts as fallback.
    const i18nRelease = tier === "upcoming" && deck.id === "chinese" ? t("decks.chineseRelease") : "";
    const releaseText = i18nRelease && i18nRelease !== "decks.chineseRelease" ? i18nRelease : pickLoc(deck.releaseDateText, lang);
    const badgeClass = tier === "included" ? "badge-gold" : tier === "released" ? "badge-paid" : "badge-upcoming";
    const badgeLabel = tier === "included"
      ? t("decks.cardsCount")
      : (releaseText || t("decks.cardsCount"));

    return `
      <article class="deck-card tier-${tier}">
        <div class="deck-thumb-wrap">
          <img src="${esc(deck.thumb && !deck.thumb.startsWith("/") && !/^https?:/.test(deck.thumb) ? "/" + deck.thumb : deck.thumb)}" alt="${esc(name)}" loading="lazy" decoding="async">
        </div>
        <div class="deck-body">
          <div class="deck-title-row">
            <h4>${esc(name)}</h4>
            <span class="badge ${badgeClass}">${esc(badgeLabel)}</span>
          </div>
          <p class="deck-tagline">${esc(tagline)}</p>
          ${deck.generativeLive ? `<span class="deck-release-note">✦ ${esc(t("decks.liveEngineTag"))}</span>` : ""}
          ${deck.audioPreview ? `
            <button type="button" class="deck-audio-btn" data-audio="${esc(deck.audioPreview && !deck.audioPreview.startsWith("/") && !/^https?:/.test(deck.audioPreview) ? "/" + deck.audioPreview : deck.audioPreview)}" aria-pressed="false" data-deck-name="${esc(name)}" aria-label="${esc(t("decks.previewPlay"))} — ${esc(name)}">
              <span class="deck-audio-icon" aria-hidden="true">▶</span><span class="deck-audio-label">${esc(t("decks.previewPlay"))}</span>
            </button>
          ` : ""}
        </div>
      </article>
    `;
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
