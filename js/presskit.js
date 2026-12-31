// PressKit button + modal (25/12/2026): Press Kit PDF and complete press kit .zip per language, hosted on media.tecnotarot.com (Cloudflare R2).
// The language dropdown (32 languages, pre-selected with the page language) and both links are pre-rendered in the static HTML
// of each language (scripts/build-i18n-pages.mjs + data/presskit.json), so the popup works without JavaScript.
// This file handles open/close, focus and Esc, and points both links at the language chosen in the dropdown.
(() => {
  const modal = document.getElementById("presskit-modal");
  const openBtn = document.getElementById("presskit-btn");
  if (!modal || !openBtn) return;
  const panel = modal.querySelector(".presskit-panel");
  let lastFocus = null;

  const PDF_BASE = "https://media.tecnotarot.com/press-kit/pdfs/press-kit-tecno-tarot-";
  const ZIP_BASE = "https://media.tecnotarot.com/press-kit/zips/press-kit-tecno-tarot-";
  const FILE_QUERY = "?v=20261230-33"; // same as "fileVersion" in data/presskit.json
  const select = modal.querySelector("#presskit-lang-select");
  const pdfLink = modal.querySelector("#presskit-pdf");
  const zipLink = modal.querySelector("#presskit-complete");

  function syncLinks() {
    if (!select) return;
    const opt = select.options[select.selectedIndex];
    const slug = select.value;
    if (!slug) return;
    const code = (opt && opt.getAttribute("lang")) || slug;
    if (pdfLink) {
      pdfLink.href = PDF_BASE + slug + ".pdf" + FILE_QUERY;
      pdfLink.setAttribute("hreflang", code);
      pdfLink.setAttribute("data-presskit-slug", slug);
    }
    if (zipLink) {
      zipLink.href = ZIP_BASE + slug + ".zip" + FILE_QUERY;
      zipLink.setAttribute("hreflang", code);
      zipLink.setAttribute("data-presskit-slug", slug);
    }
  }
  if (select) {
    select.addEventListener("change", syncLinks);
    syncLinks();
  }

  // MYS-133 (30/12/2026): anonymous count of press kit downloads per language, PDF and ZIP apart.
  // One small POST to the downloads Worker when a download link is clicked (left or middle button).
  // It never delays or blocks the download, and a failure is ignored. Nothing is sent from automated browsers or local copies.
  const COUNT_URL = "https://downloads.tecnotarot.com/api/presskit/download";
  function countable() {
    if (navigator.webdriver) return false;
    const h = location.hostname;
    return h === "tecnotarot.com" || h === "www.tecnotarot.com";
  }
  function countDownload(link, format) {
    try {
      if (!countable()) return;
      const slug = (select && select.value) || link.getAttribute("data-presskit-slug") || "";
      if (!slug) return;
      const body = JSON.stringify({ slug: slug, format: format });
      if (navigator.sendBeacon) {
        try {
          if (navigator.sendBeacon(COUNT_URL, new Blob([body], { type: "text/plain;charset=UTF-8" }))) return;
        } catch (e) {}
      }
      if (typeof fetch === "function") {
        fetch(COUNT_URL, { method: "POST", body: body, keepalive: true, mode: "cors", credentials: "omit" }).catch(() => {});
      }
    } catch (e) {}
  }
  [[pdfLink, "pdf"], [zipLink, "zip"]].forEach(([link, format]) => {
    if (!link) return;
    link.addEventListener("click", (e) => {
      if (e.button === 0) countDownload(link, format);
    });
    link.addEventListener("auxclick", (e) => {
      if (e.button === 1) countDownload(link, format);
    });
  });

  function focusables() {
    return Array.from(panel.querySelectorAll('button, select, [href], [tabindex]:not([tabindex="-1"])')).filter(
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
