// Showcase subtitle: "32 languages" (localized) becomes a dotted-underline trigger that opens a
// popup on hover, keyboard focus or tap/click. It always lists all 32 supported languages with flags,
// in alphabetical order of the displayed name. "Around the world" opens the existing world map modal.
(() => {
  const SUPPORTED = [
    { code: "en", nativeName: "English", flag: "🇺🇸" },
    { code: "pt-BR", nativeName: "Português (Brasil)", flag: "🇧🇷" },
    { code: "pt-PT", nativeName: "Português (Portugal)", flag: "🇵🇹" },
    { code: "es", nativeName: "Español", flag: "🇲🇽" },
    { code: "es-ES", nativeName: "Español (España)", flag: "🇪🇸" },
    { code: "fr", nativeName: "Français", flag: "🇫🇷" },
    { code: "de", nativeName: "Deutsch", flag: "🇩🇪" },
    { code: "it", nativeName: "Italiano", flag: "🇮🇹" },
    { code: "nl", nativeName: "Nederlands", flag: "🇳🇱" },
    { code: "ru", nativeName: "Русский", flag: "🇷🇺" },
    { code: "ja", nativeName: "日本語", flag: "🇯🇵" },
    { code: "ko", nativeName: "한국어", flag: "🇰🇷" },
    { code: "zh-Hans", nativeName: "简体中文", flag: "🇨🇳" },
    { code: "zh-Hant", nativeName: "繁體中文", flag: "🇭🇰" },
    { code: "ar", nativeName: "العربية", flag: "🇪🇬" },
    { code: "tr", nativeName: "Türkçe", flag: "🇹🇷" },
    { code: "pl", nativeName: "Polski", flag: "🇵🇱" },
    { code: "cs", nativeName: "Čeština", flag: "🇨🇿" },
    { code: "da", nativeName: "Dansk", flag: "🇩🇰" },
    { code: "el", nativeName: "Ελληνικά", flag: "🇬🇷" },
    { code: "fi", nativeName: "Suomi", flag: "🇫🇮" },
    { code: "he", nativeName: "עברית", flag: "🇮🇱" },
    { code: "hi", nativeName: "हिन्दी", flag: "🇮🇳" },
    { code: "hu", nativeName: "Magyar", flag: "🇭🇺" },
    { code: "id", nativeName: "Bahasa Indonesia", flag: "🇮🇩" },
    { code: "ms", nativeName: "Bahasa Melayu", flag: "🇲🇾" },
    { code: "nb", nativeName: "Norsk bokmål", flag: "🇳🇴" },
    { code: "ro", nativeName: "Română", flag: "🇷🇴" },
    { code: "sv", nativeName: "Svenska", flag: "🇸🇪" },
    { code: "th", nativeName: "ไทย", flag: "🇹🇭" },
    { code: "uk", nativeName: "Українська", flag: "🇺🇦" },
    { code: "vi", nativeName: "Tiếng Việt", flag: "🇻🇳" }
  ];

  let sub = null;
  let languages = SUPPORTED;
  let languagesLoaded = false;
  let loading = null;
  let host = null, btn = null, tip = null;
  let pinned = false;       // opened by click/tap: stays open until outside click / Escape / second click
  let hoverTimer = null;
  let suppressFocusOpen = false;
  let returnFromWorld = false;

  const t = (key, fallback) => {
    const v = window.TecnoI18n ? window.TecnoI18n.t(key) : null;
    return typeof v === "string" && v && v !== key ? v : fallback;
  };
  const uiLang = () => (window.TecnoI18n ? window.TecnoI18n.getLang() : (document.documentElement.lang || "en"));
  const canHover = () => !!(window.matchMedia && window.matchMedia("(hover: hover)").matches);

  function flagCc(emoji) {
    if (!emoji) return "";
    let out = "";
    for (const ch of emoji) {
      const cp = ch.codePointAt(0);
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF) out += String.fromCharCode(cp - 0x1F1E6 + 97);
    }
    return out;
  }
  function langName(code) {
    const ui = uiLang();
    // "standard" keeps the regional siblings apart: "Portuguese (Brazil)", "Portuguese (Portugal)", "Spanish (Spain)".
    try {
      if (typeof Intl !== "undefined" && Intl.DisplayNames) {
        const dn = new Intl.DisplayNames([ui, "en"], { type: "language", languageDisplay: "standard", fallback: "none" });
        const s = dn.of(code);
        if (s && s.toLowerCase() !== code.toLowerCase()) return s.charAt(0).toLocaleUpperCase(ui) + s.slice(1);
      }
    } catch {}
    const m = languages.find((l) => l.code === code);
    return m ? m.nativeName : code;
  }

  function loadData() {
    if (languagesLoaded) return Promise.resolve(false);
    if (loading) return loading;
    loading = fetch("/i18n/languages.json?v=20261230-mys134")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => {
        if (!Array.isArray(d) || !d.length) return false;
        languages = SUPPORTED.map((base) => {
          const found = d.find((l) => l && l.code === base.code);
          return found ? { ...base, ...found, flag: found.flag || base.flag } : base;
        });
        languagesLoaded = true;
        return true;
      })
      .catch(() => false)
      .finally(() => { loading = null; });
    return loading;
  }

  // Wrap the localized "32 languages" phrase of the subtitle in the trigger button.
  function decorate() {
    if (!sub) return;
    const wasOpen = !!(host && host.classList.contains("is-open"));
    const text = sub.textContent;
    const phrase = t("showcase.langsPhrase", "");
    const idx = phrase ? text.indexOf(phrase) : -1;
    sub.textContent = "";
    host = btn = tip = null;
    if (idx < 0) { sub.textContent = text; return; }
    sub.appendChild(document.createTextNode(text.slice(0, idx)));
    host = document.createElement("span");
    host.className = "langs-pop-host";
    btn = document.createElement("button");
    btn.type = "button";
    btn.className = "langs-pop-btn";
    btn.id = "langs-pop-btn";
    btn.textContent = phrase;
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "langs-pop");
    tip = document.createElement("span");
    tip.className = "langs-pop";
    tip.id = "langs-pop";
    tip.setAttribute("role", "region");
    tip.setAttribute("aria-label", phrase);
    host.appendChild(btn);
    host.appendChild(tip);
    sub.appendChild(host);
    sub.appendChild(document.createTextNode(text.slice(idx + phrase.length)));
    bind();
    if (wasOpen) open();
    else renderList();
  }

  function openWorld() {
    clearTimeout(hoverTimer);
    const trigger = btn;
    setOpen(false);
    if (trigger) {
      suppressFocusOpen = true;
      trigger.focus({ preventScroll: true });
      suppressFocusOpen = false;
    }
    if (window.TecnoWorldMap && typeof window.TecnoWorldMap.open === "function") {
      returnFromWorld = true;
      window.TecnoWorldMap.open();
    }
  }

  function renderList() {
    if (!tip) return;
    const ui = uiLang();
    const scroll = tip.querySelector(".langs-pop-scroll");
    const keepScroll = scroll ? scroll.scrollTop : 0;
    const worldFocused = !!(document.activeElement && document.activeElement.classList.contains("langs-pop-world"));
    tip.textContent = "";
    const table = document.createElement("span");
    table.className = "langs-pop-table";
    const head = document.createElement("span");
    head.className = "langs-pop-head";
    const h1 = document.createElement("span");
    h1.className = "lp-lang";
    h1.textContent = t("showcase.langsColLanguage", "Language");
    const world = document.createElement("button");
    world.type = "button";
    world.className = "langs-pop-world";
    world.setAttribute("aria-haspopup", "dialog");
    world.setAttribute("aria-controls", "world-modal");
    world.textContent = t("showcase.langsColUsers", "Around the world");
    world.addEventListener("click", (e) => {
      e.stopPropagation();
      openWorld();
    });
    head.appendChild(h1);
    head.appendChild(world);
    table.appendChild(head);
    const list = document.createElement("span");
    list.className = "langs-pop-scroll";
    list.setAttribute("role", "list");
    languages
      .map((l) => ({ l, name: langName(l.code) }))
      .sort((a, b) => {
        let c = 0;
        try { c = a.name.localeCompare(b.name, ui, { sensitivity: "base" }); }
        catch { c = a.name.localeCompare(b.name, "en", { sensitivity: "base" }); }
        return c || a.l.code.localeCompare(b.l.code);
      })
      .forEach(({ l, name }) => {
        const row = document.createElement("span");
        row.className = "langs-pop-row";
        row.setAttribute("role", "listitem");
        row.dataset.lang = l.code;
        const lang = document.createElement("span");
        lang.className = "lp-lang";
        const cc = flagCc(l.flag);
        if (cc) {
          const img = document.createElement("img");
          img.className = "wl-flag";
          img.src = "/assets/flags/" + cc + ".svg";
          img.alt = "";
          img.width = 16;
          img.height = 12;
          img.decoding = "async";
          img.setAttribute("aria-hidden", "true");
          lang.appendChild(img);
        }
        const nm = document.createElement("span");
        nm.className = "lp-name";
        nm.lang = l.code;
        nm.textContent = name;
        lang.appendChild(nm);
        row.appendChild(lang);
        list.appendChild(row);
      });
    table.appendChild(list);
    tip.appendChild(table);
    list.scrollTop = keepScroll;
    if (worldFocused) world.focus({ preventScroll: true });
  }

  // Keep the popup fully inside the viewport (340px phones included).
  function place() {
    if (!tip || !host) return;
    tip.style.left = "";
    tip.style.right = "";
    tip.style.transform = "";
    const vw = document.documentElement.clientWidth;
    const margin = 8;
    const hr = host.getBoundingClientRect();
    const w = tip.offsetWidth;
    let left = hr.left + hr.width / 2 - w / 2;      // centered under the phrase
    left = Math.max(margin, Math.min(left, vw - margin - w));
    // Always anchor with physical `left`: in RTL, anchoring with `right` makes the popup add
    // scrollable overflow on the left and the page scrolls sideways on phones.
    tip.style.right = "auto";
    tip.style.left = (left - hr.left) + "px";
    // open upward if there is not enough room below and more room above
    tip.style.top = "";
    tip.style.bottom = "";
    tip.classList.remove("is-above");
    const list = tip.querySelector(".langs-pop-scroll");
    if (list) list.style.maxHeight = "";
    const below = window.innerHeight - hr.bottom;
    const above = below < tip.offsetHeight + 12 && hr.top > below;
    tip.classList.toggle("is-above", above);
    if (list && tip.offsetHeight > window.innerHeight - 2 * margin) {
      const chrome = tip.offsetHeight - list.offsetHeight;
      list.style.maxHeight = Math.max(80, window.innerHeight - 2 * margin - chrome) + "px";
    }
    // If neither side has enough room, shift the whole popup into the viewport.
    const h = tip.offsetHeight;
    const natural = above ? hr.top - 8 - h : hr.bottom + 8;
    const clamped = Math.max(margin, Math.min(natural, window.innerHeight - margin - h));
    if (Math.abs(clamped - natural) > 1) {
      tip.style.bottom = "auto";
      tip.style.top = (clamped - hr.top) + "px";
    }
  }

  function setOpen(open) {
    if (!host || !btn) return;
    host.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      renderList();
      place();
      if (!languagesLoaded) loadData().then((changed) => { if (changed && host && host.classList.contains("is-open")) { renderList(); place(); } });
    } else {
      pinned = false;
    }
  }
  const open = () => { clearTimeout(hoverTimer); setOpen(true); };

  function bind() {
    btn.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch" && canHover()) open(); });
    host.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "touch" || !canHover() || pinned) return;
      hoverTimer = setTimeout(() => setOpen(false), 180);
    });
    host.addEventListener("pointerenter", () => clearTimeout(hoverTimer));
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (pinned) { setOpen(false); return; }
      pinned = true;
      open();
    });
    btn.addEventListener("focus", () => {
      const world = document.getElementById("world-modal");
      if (returnFromWorld) { returnFromWorld = false; return; }
      if (suppressFocusOpen || (world && !world.hidden)) return;
      if (btn.matches(":focus-visible")) open();
    });
    host.addEventListener("focusout", (e) => {
      if (!host.contains(e.relatedTarget) && !pinned) setOpen(false);
    });
  }

  document.addEventListener("click", (e) => {
    if (host && host.classList.contains("is-open") && !host.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && host && host.classList.contains("is-open")) {
      const hadFocus = host.contains(document.activeElement);
      setOpen(false);
      if (hadFocus && btn) btn.focus();
    }
  });
  window.addEventListener("resize", () => { if (host && host.classList.contains("is-open")) place(); });

  function init() {
    sub = document.querySelector('#showcase .section-subtitle[data-i18n="showcase.subtitle"]');
    if (!sub) return;
    decorate();
    loadData();
    window.addEventListener("tecnotarot:langchange", decorate);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
