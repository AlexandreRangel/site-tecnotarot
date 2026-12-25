// PressKit button + modal (25/12/2026): press kit PDFs in the 30 languages, hosted on media.tecnotarot.com (Cloudflare R2).
// The links are pre-rendered in the static HTML of each language (scripts/build-i18n-pages.mjs + data/presskit.json),
// so the popup works without JavaScript-generated content; this file only handles open/close, focus and Esc.
(() => {
  const modal = document.getElementById("presskit-modal");
  const openBtn = document.getElementById("presskit-btn");
  if (!modal || !openBtn) return;
  const panel = modal.querySelector(".presskit-panel");
  let lastFocus = null;

  function focusables() {
    return Array.from(panel.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')).filter(
      (el) => !el.disabled && el.offsetParent !== null
    );
  }

  function open() {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("world-modal-open");
    const closeBtn = panel.querySelector(".presskit-close");
    (closeBtn || panel).focus();
    if (typeof gtag === "function") gtag("event", "presskit_open");
  }

  function close() {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("world-modal-open");
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  }

  openBtn.addEventListener("click", open);
  modal.querySelectorAll("[data-presskit-close]").forEach((el) => el.addEventListener("click", close));
  document.addEventListener("keydown", (e) => {
    if (modal.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "Tab") {
      const f = focusables();
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  });
})();
