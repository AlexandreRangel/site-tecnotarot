// 30-Language i18n Engine + Lazy Card Data Loader
window.TecnoI18n = (() => {
  const STORAGE_KEY = "tecnotarot_lang_v1";
  let languages = [];
  let enDict = null;
  let currentDict = null;
  let currentLang = "en";
  const dictCache = new Map();
  const cardsCache = new Map();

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
      const data = await fetchJson(`i18n/${code}.json`);
      // Pending skeleton files only contain _meta; fallback gracefully to enDict
      const usable = data && data.hero ? data : enDict;
      dictCache.set(code, usable);
      return usable;
    } catch {
      return enDict;
    }
  }

  async function loadCards(code) {
    if (cardsCache.has(code)) return cardsCache.get(code);
    try {
      const data = await fetchJson(`data/cards/${code}.json`);
      cardsCache.set(code, data);
      return data;
    } catch {
      if (code !== "en") return loadCards("en");
      return [];
    }
  }

  function applyDomTranslations() {
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const key = el.getAttribute("data-i18n");
      const val = t(key);
      if (typeof val === "string") el.textContent = val;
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
    // Render advantages list
    const advGrid = document.getElementById("adv-grid");
    const items = t("advantages.items");
    const icons = ["∞", "✦", "◎", "❖", "☾", "♫"];
    if (advGrid && Array.isArray(items)) {
      advGrid.innerHTML = items.map((item, i) => `
        <article class="adv-card">
          <div class="adv-icon" aria-hidden="true">${icons[i % icons.length]}</div>
          <h3>${escapeHtml(item.title)}</h3>
          <p>${escapeHtml(item.body)}</p>
        </article>
      `).join("");
    }
    const metaTitle = t("meta.title");
    if (typeof metaTitle === "string") document.title = metaTitle;
    const metaDesc = document.querySelector('meta[name="description"]');
    const descVal = t("meta.description");
    if (metaDesc && typeof descVal === "string") metaDesc.setAttribute("content", descVal);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
  }

  function updateShowcaseTitles(cards) {
    if (!Array.isArray(cards) || !cards.length) return;
    const byId = new Map(cards.map((c) => [c.id, c]));
    document.querySelectorAll("[data-card-title-id]").forEach((el) => {
      const id = Number(el.getAttribute("data-card-title-id"));
      const card = byId.get(id);
      if (card && card.name) el.textContent = card.name;
    });
  }

  function renderPicker() {
    const menu = document.getElementById("lang-menu");
    const btn = document.getElementById("lang-btn");
    const picker = document.getElementById("lang-picker");
    if (!menu || !btn || !picker) return;

    menu.innerHTML = languages.map((l) => `
      <button type="button" class="lang-option" role="option" data-lang="${l.code}" aria-selected="${l.code === currentLang}">
        <span class="lang-option-left">
          <span class="lang-flag" aria-hidden="true">${l.flag}</span>
          <span>${escapeHtml(l.nativeName)}</span>
        </span>
        <span class="lang-code">${l.code}</span>
      </button>
    `).join("");

    const active = languages.find((l) => l.code === currentLang) || languages[0];
    if (active) {
      btn.querySelector(".lang-btn-flag").textContent = active.flag;
      btn.querySelector(".lang-btn-name").textContent = active.nativeName;
    }

    menu.querySelectorAll(".lang-option").forEach((opt) => {
      opt.addEventListener("click", () => {
        const next = opt.getAttribute("data-lang");
        picker.classList.remove("open");
        btn.setAttribute("aria-expanded", "false");
        if (next && next !== currentLang && typeof gtag === "function") {
          gtag("event", "language_change", { language: next });
        }
        setLanguage(next);
      });
    });
  }

  function detectInitialLang() {
    const params = new URLSearchParams(window.location.search);
    const q = params.get("lang");
    if (q && languages.some((l) => l.code.toLowerCase() === q.toLowerCase())) {
      return languages.find((l) => l.code.toLowerCase() === q.toLowerCase()).code;
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && languages.some((l) => l.code === saved)) return saved;
    return "en";
  }

  async function setLanguage(code) {
    const meta = languages.find((l) => l.code === code) || languages[0];
    currentLang = meta.code;
    localStorage.setItem(STORAGE_KEY, currentLang);

    // Sync URL ?lang= cleanly without reload (omit for default 'en')
    const url = new URL(window.location.href);
    if (currentLang === "en") url.searchParams.delete("lang");
    else url.searchParams.set("lang", currentLang);
    window.history.replaceState({}, "", url.toString());

    document.documentElement.lang = currentLang;
    document.documentElement.dir = meta.dir || "ltr";

    currentDict = await loadDict(currentLang);
    const cards = await loadCards(currentLang);

    applyDomTranslations();
    updateShowcaseTitles(cards);
    renderPicker();

    window.dispatchEvent(new CustomEvent("tecnotarot:langchange", {
      detail: { lang: currentLang, meta, cards }
    }));
  }

  async function init() {
    languages = await fetchJson("i18n/languages.json");
    enDict = await fetchJson("i18n/en.json");
    dictCache.set("en", enDict);

    const picker = document.getElementById("lang-picker");
    const btn = document.getElementById("lang-btn");
    if (picker && btn) {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = picker.classList.toggle("open");
        btn.setAttribute("aria-expanded", String(open));
      });
      document.addEventListener("click", (e) => {
        if (!picker.contains(e.target)) {
          picker.classList.remove("open");
          btn.setAttribute("aria-expanded", "false");
        }
      });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          picker.classList.remove("open");
          btn.setAttribute("aria-expanded", "false");
        }
      });
    }

    await setLanguage(detectInitialLang());
  }

  return {
    init,
    t,
    setLanguage,
    getLang: () => currentLang,
    getCards: () => cardsCache.get(currentLang) || cardsCache.get("en") || [],
    loadCards,
  };
})();
