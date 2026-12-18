// Per-deck card titles rendered exactly as in the Tecno Tarot app (tarot-app title_style.json):
//   Bauhaus        — League Spartan 600, lowercase, left, navy on the cream bottom band; number top-right
//   Deusas de Gaia — Alegreya SC Medium, uppercase, centred on the bottom wooden plaque; number on the top plaque
//   Alien          — Exo 2 600, uppercase, centred, warm white with halo; number (Exo 2 300) + thin rule above it
// Titles/numbers live in an SVG with the app canvas viewBox (1856x3181), so positions scale with the card.
window.TecnoCardTitles = (() => {
  const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X",
    "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI"];

  // Same numbering as the app packs: 0 for the Fool, Roman for majors, I–X for pips, none for court cards.
  function numberFor(id) {
    if (!Number.isInteger(id) || id < 0 || id > 77) return "";
    if (id === 0) return "0";
    if (id <= 21) return ROMAN[id];
    const rank = (id - 22) % 14; // 0 = ace ... 9 = ten, 10..13 = page..king
    if (rank === 0) return "I";
    if (rank <= 9) return ROMAN[rank + 1];
    return "";
  }

  const FIT = {
    "chrome-bauhaus": { title: { max: 1654, base: 327.7, min: 0.026 / 0.068 }, num: { max: 826, base: 282.0, min: 0.0412 / 0.0585 } },
    "chrome-gaia":    { title: { max: 992,  base: 147.1, min: 0.0217 / 0.0295 }, num: { max: 311, base: 149.6, min: 0.0207 / 0.03 } },
    "chrome-alien":   { title: { max: 1366, base: 193.6, min: 0.0289 / 0.042 }, num: { max: 1114, base: 186.7, min: 0.0286 / 0.0405 } },
  };

  function deckOf(svg) {
    return Object.keys(FIT).find((k) => svg.classList.contains(k));
  }

  function fitText(el, spec) {
    if (!el || !spec) return;
    el.style.fontSize = "";
    if (!el.textContent.trim()) return;
    let len = 0;
    try { len = el.getComputedTextLength(); } catch { return; }
    if (!len || len <= spec.max) return;
    const scale = Math.max(spec.min, spec.max / len);
    el.style.fontSize = (spec.base * scale).toFixed(1) + "px";
  }

  function fitAll() {
    document.querySelectorAll("svg.card-chrome").forEach((svg) => {
      const deck = deckOf(svg);
      if (!deck) return;
      fitText(svg.querySelector(".card-title"), FIT[deck].title);
      fitText(svg.querySelector(".card-num"), FIT[deck].num);
    });
  }

  function updateNumbers() {
    document.querySelectorAll("[data-card-num-id]").forEach((el) => {
      el.textContent = numberFor(Number(el.getAttribute("data-card-num-id")));
    });
  }

  function init() {
    updateNumbers();
    const run = () => fitAll();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
    run();
    window.addEventListener("tecnotarot:langchange", () => {
      // i18n updates showcase title text just before this event
      requestAnimationFrame(run);
    });
    window.addEventListener("resize", run);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return { numberFor, fitAll, updateNumbers };
})();
