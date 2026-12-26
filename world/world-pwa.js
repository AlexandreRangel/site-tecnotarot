// /world/ — standalone "Around the World" map app (PWA), 26/12/2026, Alexandre.
// Opens the existing world map (/js/world-map.js) automatically and keeps it open; registers the
// service worker scoped to /world/ only.
(function () {
  document.documentElement.classList.add("world-pwa-root");

  function modalEl() { return document.getElementById("world-modal"); }

  function ensureOpen() {
    var modal = modalEl();
    if (modal && modal.hidden && window.TecnoWorldMap) window.TecnoWorldMap.open();
  }

  async function boot() {
    try {
      if (window.TecnoI18n) await window.TecnoI18n.init();
    } catch (e) {}
    if (window.TecnoWorldMap) {
      window.TecnoWorldMap.init();
      ensureOpen();
    }
    var modal = modalEl();
    if (modal) {
      // Standalone: if anything closes the map (Escape, backdrop), bring it straight back.
      new MutationObserver(ensureOpen).observe(modal, { attributes: true, attributeFilter: ["hidden"] });
      var panel = modal.querySelector(".world-modal-panel");
      if (panel && document.activeElement && panel.contains(document.activeElement)) document.activeElement.blur();
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("/world/sw.js", { scope: "/world/" }).catch(function () {});
    });
  }
})();
