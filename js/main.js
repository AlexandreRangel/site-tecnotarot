// Bootstrap & Hero Particle Logo Video
document.addEventListener("DOMContentLoaded", async () => {
  if (window.TecnoI18n) await window.TecnoI18n.init();
  if (window.TecnoParallax) window.TecnoParallax.init();
  if (window.TecnoDailyDraw) window.TecnoDailyDraw.init();
  if (window.TecnoAudio) window.TecnoAudio.init();
  if (window.TecnoDecks) await window.TecnoDecks.init();
  if (window.TecnoWorldMap) window.TecnoWorldMap.init();

  // Hero download panel: highlight the visitor's platform and track platform clicks (no personal data)
  const dlButtons = Array.from(document.querySelectorAll(".dl-platform[data-platform]"));
  if (dlButtons.length) {
    const detectPlatform = () => {
      const ua = navigator.userAgent || "";
      const hint = (navigator.userAgentData && navigator.userAgentData.platform) || "";
      const touchMac = /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1; // iPadOS reports itself as Mac
      if (/iPhone|iPad|iPod/i.test(ua) || /iOS/i.test(hint) || touchMac) return "ios";
      if (/Android/i.test(ua) || /Android/i.test(hint)) return "android";
      if (/Win/i.test(hint) || /Windows/i.test(ua)) return "windows";
      if (/macOS/i.test(hint) || /Macintosh|Mac OS X/i.test(ua)) return "macos";
      return null; // Linux or unknown: no highlight
    };
    const detected = detectPlatform();
    if (detected) {
      dlButtons.forEach((btn) => {
        if (btn.dataset.platform === detected) {
          btn.classList.add("is-detected");
          btn.setAttribute("aria-current", "true");
        }
      });
    }
    dlButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof gtag === "function") {
          gtag("event", "download_platform_click", { platform: btn.dataset.platform });
        }
      });
    });
  }

  // Hero particle logo video: clean tap/click to replay
  const vid = document.getElementById("hero-logo-video");
  if (vid) {
    vid.style.cursor = "pointer";
    vid.addEventListener("click", () => {
      vid.currentTime = 0;
      vid.play().catch(() => {});
    });
  }
});
