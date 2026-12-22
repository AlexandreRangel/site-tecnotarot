// Bootstrap, Hero Particle Logo Video (play/pause + reduced motion), Mobile Nav, Download tiles focus
document.addEventListener("DOMContentLoaded", async () => {
  if (window.TecnoI18n) await window.TecnoI18n.init();
  if (window.TecnoParallax) window.TecnoParallax.init();
  if (window.TecnoDailyDraw) window.TecnoDailyDraw.init();
  if (window.TecnoAudio) window.TecnoAudio.init();
  if (window.TecnoDecks) await window.TecnoDecks.init();
  if (window.TecnoWorldMap) window.TecnoWorldMap.init();

  const tr = (key, fallback) => {
    const v = window.TecnoI18n ? window.TecnoI18n.t(key) : null;
    return typeof v === "string" && v !== key ? v : fallback;
  };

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
    const storeMap = {
      ios: "app_store",
      android: "google_play",
      macos: "mac_app_store",
      windows: "microsoft_store",
    };
    dlButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (typeof gtag === "function") {
          const platform = btn.dataset.platform;
          gtag("event", "download_platform_click", { platform });
          const store = storeMap[platform];
          if (store) {
            const lang = (window.TecnoI18n && typeof window.TecnoI18n.getLang === "function"
              ? window.TecnoI18n.getLang()
              : document.documentElement.lang) || "en";
            gtag("event", "store_click", { store, lang });
          }
        }
        // Move keyboard focus to the destination section heading
        const heading = document.getElementById("app-heading");
        if (heading) {
          setTimeout(() => heading.focus({ preventScroll: true }), 0);
        }
      });
    });
  }

  // Hero particle logo video: click / Enter / Space toggles play-pause; respects prefers-reduced-motion
  const vid = document.getElementById("hero-logo-video");
  if (vid) {
    vid.style.cursor = "pointer";
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncVideoUi = () => {
      const playing = !vid.paused && !vid.ended;
      vid.setAttribute("aria-pressed", String(playing));
      const key = playing ? "hero.logoPause" : "hero.logoPlay";
      vid.setAttribute("data-i18n-aria", key);
      vid.setAttribute("aria-label", tr(key, playing ? "Pause the animated particle logo" : "Play the animated particle logo"));
      const stage = vid.closest(".logo-stage");
      if (stage) stage.classList.toggle("is-paused", vid.paused && !vid.ended);
    };
    const showPoster = () => {
      vid.pause();
      try { vid.currentTime = 0; } catch {}
      vid.load(); // reloads and shows the poster frame
      syncVideoUi();
    };
    if (motionQuery.matches) {
      vid.removeAttribute("autoplay");
      vid.autoplay = false;
      showPoster();
    }
    const toggleVideo = () => {
      if (vid.paused || vid.ended) {
        if (vid.ended) vid.currentTime = 0;
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    };
    vid.addEventListener("click", toggleVideo);
    vid.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        toggleVideo();
      }
    });
    ["play", "pause", "ended"].forEach((ev) => vid.addEventListener(ev, syncVideoUi));
    if (motionQuery.addEventListener) {
      motionQuery.addEventListener("change", (e) => {
        if (e.matches) showPoster();
      });
    }
    window.addEventListener("tecnotarot:langchange", syncVideoUi);
    syncVideoUi();
  }

  // Compact mobile navigation menu
  const navWrap = document.getElementById("mobile-nav");
  const navBtn = document.getElementById("mobile-nav-btn");
  const navMenu = document.getElementById("mobile-nav-menu");
  if (navWrap && navBtn && navMenu) {
    const isOpen = () => navBtn.getAttribute("aria-expanded") === "true";
    const openMenu = () => {
      navMenu.hidden = false;
      navBtn.setAttribute("aria-expanded", "true");
      navWrap.classList.add("open");
    };
    const closeMenu = (returnFocus = false) => {
      if (!isOpen()) return;
      navMenu.hidden = true;
      navBtn.setAttribute("aria-expanded", "false");
      navWrap.classList.remove("open");
      if (returnFocus) navBtn.focus({ preventScroll: true });
    };
    navBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isOpen()) closeMenu(false);
      else openMenu();
    });
    navMenu.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", () => {
        closeMenu(false);
        const id = (a.getAttribute("href") || "").slice(1);
        const target = id && document.getElementById(id);
        if (target) {
          const h = target.querySelector("h2, h1") || target;
          if (!h.hasAttribute("tabindex")) h.setAttribute("tabindex", "-1");
          setTimeout(() => h.focus({ preventScroll: true }), 0);
        }
      });
    });
    document.addEventListener("click", (e) => {
      if (isOpen() && !navWrap.contains(e.target)) closeMenu(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isOpen()) {
        e.preventDefault();
        closeMenu(true);
      }
    });
    window.matchMedia("(min-width: 761px)").addEventListener("change", (e) => {
      if (e.matches) closeMenu(false);
    });
  }
});
