// 32-Language i18n Engine + Static-URL Router
window.TecnoI18n = (() => {
  const STORAGE_KEY = "tecnotarot_lang_v1";
  let languages = [];
  let enDict = null;
  let currentDict = null;
  let currentLang = "en";
  const dictCache = new Map();
  const showcaseTitlesCache = new Map();

  function getNested(obj, path) {
    return path.split(".").reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
  }

  function t(key) {
    const v = getNested(currentDict, key);
    if (v !== undefined) return v;
    const fb = getNested(enDict, key);
    return fb !== undefined ? fb : key;
  }

  async function fetchJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }

  async function loadDict(code) {
    if (dictCache.has(code)) return dictCache.get(code);
    try {
      const data = await fetchJson(`/i18n/${code}.json?v=20261230-mys138`);
      const usable = data && data.hero ? data : enDict;
      dictCache.set(code, usable);
      return usable;
    } catch {
      return enDict;
    }
  }

  // Only the 3 showcase card titles (ids 0, 3, 17) per locale. The readings
  // themselves are served one card at a time by the draw Worker.
  async function loadShowcaseTitles(code) {
    if (showcaseTitlesCache.size) return showcaseTitlesCache.get(code) || {};
    try {
      const data = await fetchJson("/data/showcase-titles.json?v=20261230-mys134");
      Object.entries(data || {}).forEach(([k, v]) => showcaseTitlesCache.set(k, v));
    } catch {
      // titles stay as pre-rendered in the static page
    }
    return showcaseTitlesCache.get(code) || {};
  }

  function langUrl(code) {
    return code === "en" ? "/" : `/${code.toLowerCase()}/`;
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  const RUSSIAN_TIME_ZONES = new Set([
    "Europe/Moscow", "Europe/Kaliningrad", "Europe/Samara", "Europe/Volgograd",
    "Europe/Astrakhan", "Europe/Saratov", "Europe/Ulyanovsk", "Europe/Kirov",
    "Asia/Yekaterinburg", "Asia/Omsk", "Asia/Novosibirsk", "Asia/Barnaul",
    "Asia/Tomsk", "Asia/Novokuznetsk", "Asia/Krasnoyarsk", "Asia/Irkutsk",
    "Asia/Chita", "Asia/Yakutsk", "Asia/Khandyga", "Asia/Vladivostok",
    "Asia/Ust-Nera", "Asia/Magadan", "Asia/Sakhalin", "Asia/Srednekolymsk",
    "Asia/Kamchatka", "Asia/Anadyr"
  ]);

  function applyAndroidStore() {
    const android = document.querySelector('.dl-platform[data-platform="android"]');
    if (!android) return;
    const lang = currentLang || document.documentElement.lang || "en";
    const browserLangs = navigator.languages && navigator.languages.length
      ? Array.from(navigator.languages)
      : [navigator.language || ""];
    let timeZone = "";
    try { timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
    const useRuStore = /^ru(?:-|$)/i.test(lang)
      || browserLangs.some((l) => typeof l === "string" && /^ru(?:-|$)/i.test(l))
      || RUSSIAN_TIME_ZONES.has(timeZone);
    const store = android.querySelector(".dl-store");
    if (store) store.textContent = useRuStore ? "RuStore" : "Google Play";
    if (useRuStore) android.setAttribute("data-store", "rustore");
    else android.removeAttribute("data-store");
    const tip = document.getElementById("dl-tip-android");
    if (tip) {
      const key = useRuStore ? "hero.dlTip_androidRuStore" : "hero.dlTip_android";
      const value = t(key);
      tip.setAttribute("data-i18n", key);
      if (typeof value === "string" && value !== key) tip.textContent = value;
    }
  }

  function applyDomTranslations() {
    applyAndroidStore();
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      const val = t(key);
      if (typeof val === "string") {
        // Text pre-rendered with soft hyphens (scripts/build-i18n-pages.mjs): same text, so its hyphenation stays.
        if (el.textContent.includes("\u00AD") && el.textContent.replace(/\u00AD/g, "") === val) return;
        el.textContent = val;
      }
    });
    document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
      const key = el.getAttribute("data-i18n-placeholder");
      const val = t(key);
      if (typeof val === "string") el.setAttribute("placeholder", val);
    });
    document.querySelectorAll("[data-i18n-title]").forEach((el) => {
      const key = el.getAttribute("data-i18n-title");
      const val = t(key);
      if (typeof val === "string") el.setAttribute("title", val);
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
      const key = el.getAttribute("data-i18n-aria");
      const val = t(key);
      if (typeof val === "string") el.setAttribute("aria-label", val);
    });
    // data-i18n-alt: localized image alt text; data-i18n-content: localized meta content (e.g. og:image:alt)
    document.querySelectorAll("[data-i18n-alt]").forEach((el) => {
      const val = t(el.getAttribute("data-i18n-alt"));
      if (typeof val === "string") el.setAttribute("alt", val);
    });
    document.querySelectorAll("[data-i18n-content]").forEach((el) => {
      const val = t(el.getAttribute("data-i18n-content"));
      if (typeof val === "string") el.setAttribute("content", val);
    });
    const advGrid = document.getElementById("adv-grid");
    const items = t("advantages.items");
    if (advGrid && Array.isArray(items)) {
      advGrid.innerHTML = items.map((item, i) => `
        <article class="adv-card">
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.body)}</p>
        </article>
      `).join("");
    }
    const seoTitle = getNested(currentDict, "seo.title") || t("meta.title");
    if (typeof seoTitle === "string") document.title = seoTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    const descVal = getNested(currentDict, "seo.description") || t("meta.description");
    if (metaDesc && typeof descVal === "string") metaDesc.setAttribute("content", descVal);
  }

  function updateShowcaseTitles(titles) {
    if (!titles || typeof titles !== "object") return;
    document.querySelectorAll("[data-card-title-id]").forEach((el) => {
      const name = titles[el.getAttribute("data-card-title-id")];
      if (name) el.textContent = name;
    });
  }

  function flagImgHtml(emoji) {
    if (!emoji) return "";
    let cc = "";
    for (const ch of emoji) {
      const cp = ch.codePointAt(0);
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF) cc += String.fromCharCode(cp - 0x1F1E6 + 97);
    }
    if (!cc) return emoji;
    return `<img class="wl-flag" src="/assets/flags/${cc}.svg" alt="" width="18" height="12" decoding="async" aria-hidden="true">`;
  }

  function renderPicker() {
    const menu = document.getElementById("lang-menu");
    const btn = document.getElementById("lang-btn");
    const picker = document.getElementById("lang-picker");
    if (!menu || !btn || !picker) return;

    menu.innerHTML = languages.map((l) => `
      <a class="lang-option" role="option" tabindex="-1" data-lang="${l.code}" href="${langUrl(l.code)}" hreflang="${l.code}" lang="${l.code}" aria-selected="${l.code === currentLang}"${l.code === currentLang ? ' aria-current="page"' : ""}>
        <span class="lang-option-left">
          <span class="lang-flag" aria-hidden="true">${flagImgHtml(l.flag)}</span>
          <span>${escapeHtml(l.nativeName)}</span>
        </span>
        <span class="lang-code">${l.code}</span>
      </a>
    `).join("");

    const active = languages.find((l) => l.code === currentLang) || languages[0];
    if (active) {
      btn.querySelector(".lang-btn-flag").innerHTML = flagImgHtml(active.flag);
      btn.querySelector(".lang-btn-name").textContent = active.nativeName;
      const codeEl = btn.querySelector(".lang-btn-code");
      if (codeEl) codeEl.textContent = active.code.split("-")[0].toUpperCase();
    }

    menu.querySelectorAll(".lang-option").forEach((opt) => {
      opt.addEventListener("click", (e) => {
        const next = opt.getAttribute("data-lang");
        closeLangMenu(false);
        if (!next) return;
        // Real <a href> links: keep the saved preference + analytics, keep the current #hash,
        // and let modified clicks (new tab/window) use the native link behaviour.
        try { localStorage.setItem(STORAGE_KEY, next); } catch {}
        if (next === currentLang) { e.preventDefault(); return; }
        if (typeof gtag === "function") {
          gtag("event", "language_change", { language: next });
        }
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        const hash = window.location.hash || "";
        if (hash) {
          e.preventDefault();
          window.location.assign(langUrl(next) + hash);
        }
      });
    });
  }

  // Any BCP 47 tag -> site language, with the same regional rules as the app: pt-PT and es-ES have their own
  // variant, every other pt-* follows pt-BR and every other es-* follows the general Spanish.
  function matchLang(tag) {
    const wanted = String(tag || "").trim().replace(/_/g, "-").toLowerCase();
    if (!wanted) return null;
    const byCode = (c) => (languages.find((l) => l.code.toLowerCase() === c) || {}).code || null;
    const exact = byCode(wanted);
    if (exact) return exact;
    const base = wanted.split("-")[0];
    if (/^pt-(?:.+-)?pt(?:-|$)/.test(wanted)) return byCode("pt-pt");
    if (/^es-(?:.+-)?es(?:-|$)/.test(wanted)) return byCode("es-es");
    if (base === "pt") return byCode("pt-br");
    if (base === "zh") return byCode(/-(hant|tw|hk|mo)(-|$)/.test(wanted) ? "zh-hant" : "zh-hans");
    if (base === "no" || base === "nn") return byCode("nb");
    if (base === "iw") return byCode("he");
    if (base === "in") return byCode("id");
    return byCode(base);
  }

  function detectInitialLang() {
    // 1. Static URL path first (/pt-br/, /ja/, /ar/, etc.) — never auto-redirect bots from /
    const segMatch = window.location.pathname.match(/^\/([^\/]+)(?:\/|$)/);
    if (segMatch) {
      const seg = segMatch[1].toLowerCase();
      const found = languages.find((l) => l.code.toLowerCase() === seg);
      if (found) return found.code;
    }
    // 2. Explicit ?lang= query param fallback
    const params = new URLSearchParams(window.location.search);
    const q = params.get("lang");
    if (q) {
      const found = matchLang(q);
      if (found) return found;
    }
    // 3. Default root / is always English (SEO-safe: no automatic IP/localStorage redirects)
    return "en";
  }

  async function setLanguage(code) {
    const meta = languages.find((l) => l.code === code) || languages[0];
    currentLang = meta.code;

    document.documentElement.lang = currentLang;
    document.documentElement.dir = meta.dir || "ltr";

    currentDict = await loadDict(currentLang);
    const titles = await loadShowcaseTitles(currentLang);

    applyDomTranslations();
    updateShowcaseTitles(titles);
    renderPicker();

    window.dispatchEvent(new CustomEvent("tecnotarot:langchange", {
      detail: { lang: currentLang, meta }
    }));
  }

  // Accessible listbox behaviour for the 32-language selector
  function langOptions() {
    return Array.from(document.querySelectorAll("#lang-menu .lang-option"));
  }
  function isLangOpen() {
    const picker = document.getElementById("lang-picker");
    return !!picker && picker.classList.contains("open");
  }
  function focusLangOption(idx) {
    const opts = langOptions();
    if (!opts.length) return;
    const i = Math.max(0, Math.min(opts.length - 1, idx));
    opts.forEach((o, k) => o.setAttribute("tabindex", k === i ? "0" : "-1"));
    opts[i].focus({ preventScroll: true });
    opts[i].scrollIntoView({ block: "nearest" });
  }
  function openLangMenu(focusSelected = true) {
    const picker = document.getElementById("lang-picker");
    const btn = document.getElementById("lang-btn");
    if (!picker || !btn) return;
    picker.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    if (focusSelected) {
      const opts = langOptions();
      let i = opts.findIndex((o) => o.getAttribute("aria-selected") === "true");
      if (i < 0) i = 0;
      focusLangOption(i);
    }
  }
  function closeLangMenu(returnFocus = true) {
    const picker = document.getElementById("lang-picker");
    const btn = document.getElementById("lang-btn");
    if (!picker || !btn) return;
    const wasOpen = picker.classList.contains("open");
    picker.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
    langOptions().forEach((o) => o.setAttribute("tabindex", "-1"));
    if (wasOpen && returnFocus) btn.focus({ preventScroll: true });
  }
  let typeaheadBuf = "";
  let typeaheadTimer = null;
  function setupLangKeyboard(picker, btn) {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (isLangOpen()) closeLangMenu(true);
      else openLangMenu(true);
    });
    btn.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        openLangMenu(true);
        if (e.key === "ArrowUp") focusLangOption(langOptions().length - 1);
      }
    });
    picker.addEventListener("keydown", (e) => {
      if (!isLangOpen()) return;
      const opts = langOptions();
      const cur = opts.indexOf(document.activeElement);
      switch (e.key) {
        case "ArrowDown":
          e.preventDefault();
          focusLangOption(cur < 0 ? 0 : (cur + 1) % opts.length);
          break;
        case "ArrowUp":
          e.preventDefault();
          focusLangOption(cur < 0 ? opts.length - 1 : (cur - 1 + opts.length) % opts.length);
          break;
        case "Home":
          e.preventDefault();
          focusLangOption(0);
          break;
        case "End":
          e.preventDefault();
          focusLangOption(opts.length - 1);
          break;
        case "Escape":
          e.preventDefault();
          e.stopPropagation();
          closeLangMenu(true);
          break;
        case "Tab":
          closeLangMenu(false);
          break;
        default:
          if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== " ") {
            typeaheadBuf += e.key.toLowerCase();
            clearTimeout(typeaheadTimer);
            typeaheadTimer = setTimeout(() => { typeaheadBuf = ""; }, 700);
            const q = typeaheadBuf;
            const match = opts.findIndex((o) => {
              const code = (o.getAttribute("data-lang") || "").toLowerCase();
              const nameEl = o.querySelector(".lang-option-left span:last-child");
              const name = (nameEl ? nameEl.textContent : o.textContent).trim().toLowerCase();
              return name.startsWith(q) || code.startsWith(q);
            });
            if (match >= 0) {
              e.preventDefault();
              focusLangOption(match);
            }
          }
      }
    });
    picker.addEventListener("focusout", (e) => {
      if (isLangOpen() && e.relatedTarget && !picker.contains(e.relatedTarget)) closeLangMenu(false);
    });
    document.addEventListener("click", (e) => {
      if (!picker.contains(e.target)) closeLangMenu(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isLangOpen()) closeLangMenu(true);
    });
  }

  async function init() {
    languages = await fetchJson("/i18n/languages.json?v=20261230-mys134");
    enDict = await fetchJson("/i18n/en.json?v=20261230-mys138");
    dictCache.set("en", enDict);

    const picker = document.getElementById("lang-picker");
    const btn = document.getElementById("lang-btn");
    if (picker && btn) {
      setupLangKeyboard(picker, btn);
    }

    await setLanguage(detectInitialLang());
  }

  return {
    init,
    t,
    setLanguage,
    langUrl,
    matchLang,
    applyAndroidStore,
    getLang: () => currentLang,
  };
})();
