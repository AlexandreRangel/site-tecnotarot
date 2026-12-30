// "Historical info" popup of the Pamela Colman Smith deck (30/12/2026, Alexandre).
// The link is rendered by js/decks-catalog.js in that deck card only. The popup and its text are pre-rendered in the
// static HTML of each language (index.html + scripts/build-i18n-pages.mjs, texts in i18n/<lang>.json, "pamelaHistory").
// This file handles open/close, focus and Esc, like js/presskit.js.
(() => {
  const modal = document.getElementById("history-modal");
  if (!modal) return;
  const panel = modal.querySelector(".history-panel");
  const body = modal.querySelector(".history-body");
  const closeBtn = modal.querySelector(".history-close");
  const LINK = ".deck-history-link";

  function open() {
    modal.hidden = false;
    document.body.classList.add("world-modal-open");
    body.scrollTop = 0;
    closeBtn.focus({ preventScroll: true });
  }

  function close() {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("world-modal-open");
    // Looked up again: the deck cards are rendered anew when the language changes.
    const link = document.querySelector(LINK);
    if (link) link.focus({ preventScroll: true });
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest(LINK)) open();
  });
  modal.querySelectorAll("[data-history-close]").forEach((el) => el.addEventListener("click", close));

  document.addEventListener("keydown", (e) => {
    if (modal.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    // Two stops: the close button and the text, which scrolls with the arrow keys.
    const stops = [closeBtn, body];
    const at = stops.indexOf(document.activeElement);
    const next = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
    e.preventDefault();
    stops[next].focus();
  });
})();
