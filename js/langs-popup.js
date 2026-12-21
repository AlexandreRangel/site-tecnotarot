// Showcase subtitle: "30 languages" (localized) becomes a dotted-underline trigger that opens a
// scrollable 2-column popup (Language + flag | Users) on hover, keyboard focus or tap/click.
// Language order and numbers follow the world map modal (js/world-map.js): visits in the countries where
// each language is mainly spoken, then visits by language, then localized name. Numbers come from the
// same live world-stats JSON (https://stats.tecnotarot.com/world-stats.json) with /data/world-stats.json fallback.
(() => {
  const STATS_LIVE_URL = "https://stats.tecnotarot.com/world-stats.json";
  const STATS_FALLBACK_URL = "/data/world-stats.json";
  const LANG_GEO = {
    "en": ["US", "GB", "CA", "AU", "NZ", "IE"],
    "pt-BR": ["BR", "PT", "AO", "MZ", "CV", "GW", "ST", "TL"],
    "es": ["ES", "MX", "AR", "CO", "CL", "PE", "VE", "EC", "BO", "PY", "UY", "GT", "CU", "DO", "HN", "SV", "NI", "CR", "PA"],
    "fr": ["FR", "BE", "CH", "CA", "SN", "CI", "ML", "BF", "NE", "GN", "BJ", "TG", "CM", "GA", "CG", "CD", "MG"],
    "de": ["DE", "AT", "CH"],
    "it": ["IT", "CH"],
    "nl": ["NL", "BE", "SR"],
    "ru": ["RU", "BY", "KZ", "KG"],
    "ja": ["JP"],
    "ko": ["KR", "KP"],
    "zh-Hans": ["CN", "SG"],
    "zh-Hant": ["TW"],
    "ar": ["SA", "EG", "DZ", "MA", "SD", "IQ", "SY", "YE", "JO", "LB", "LY", "TN", "OM", "AE", "KW", "QA", "MR", "EH", "PS"],
    "tr": ["TR", "CY"],
    "pl": ["PL"],
    "cs": ["CZ"],
    "da": ["DK", "GL"],
    "el": ["GR", "CY"],
    "fi": ["FI"],
    "he": ["IL"],
    "hi": ["IN"],
    "hu": ["HU"],
    "id": ["ID"],
    "ms": ["MY", "BN", "SG"],
    "nb": ["NO"],
    "ro": ["RO", "MD"],
    "sv": ["SE", "FI"],
    "th": ["TH"],
    "uk": ["UA"],
    "vi": ["VN"],
  };

  let sub = null;
  let languages = null;
  let stats = null;
  let statsAt = 0;
  let host = null, btn = null, tip = null;
  let pinned = false;       // opened by click/tap: stays open until outside click / Escape / second click
  let hoverTimer = null;

  const t = (key, fallback) => {
    const v = window.TecnoI18n ? window.TecnoI18n.t(key) : null;
    return typeof v === "string" && v && v !== key ? v : fallback;
  };
  const uiLang = () => (window.TecnoI18n ? window.TecnoI18n.getLang() : (document.documentElement.lang || "en"));
  const fmt = (n) => { try { return new Intl.NumberFormat(uiLang()).format(n); } catch { return String(n); } };
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const canHover = () => !!(window.matchMedia && window.matchMedia("(hover: hover)").matches);

  function countryVisits(iso) {
    if (!stats || !stats.countries) return 0;
    const v = stats.countries[iso];
    if (v === undefined) return 0;
    return typeof v === "object" && v !== null ? num(v.visits) : num(v);
  }
  function langScore(code) {
    const v = stats && stats.languages ? stats.languages[code] : undefined;
    if (v === undefined || v === null) return 0;
    return typeof v === "object" ? num(v.visits) : num(v);
  }
  function countryScore(code) {
    return (LANG_GEO[code] || []).reduce((a, iso) => a + countryVisits(iso), 0);
  }
  function langVisits(code) {
    if (!stats) return 0;
    if (stats.languages && stats.languages[code] !== undefined) return langScore(code);
    return countryScore(code);
  }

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
    const base = code === "pt-BR" ? "pt" : code;
    try {
      if (typeof Intl !== "undefined" && Intl.DisplayNames) {
        const dn = new Intl.DisplayNames([ui, "en"], { type: "language", fallback: "none" });
        const s = dn.of(base);
        if (s && s.toLowerCase() !== base.toLowerCase()) return s.charAt(0).toLocaleUpperCase(ui) + s.slice(1);
      }
    } catch {}
    const m = (languages || []).find((l) => l.code === code);
    return m ? m.nativeName : code;
  }

  function fetchJson(url) {
    return fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d === "object" && d.countries && typeof d.countries === "object" ? d : null))
      .catch(() => null);
  }
  async function loadData() {
    const jobs = [];
    if (!languages) {
      jobs.push(fetch("/i18n/languages.json").then((r) => (r.ok ? r.json() : [])).then((d) => { languages = Array.isArray(d) ? d : []; }).catch(() => { languages = []; }));
    }
    if (!stats || Date.now() - statsAt > 60 * 1000) {
      jobs.push(fetchJson(STATS_LIVE_URL).then((d) => {
        statsAt = Date.now();
        if (d) { stats = d; return; }
        return fetchJson(STATS_FALLBACK_URL).then((f) => { if (f) stats = f; });
      }));
    }
    await Promise.all(jobs);
  }

  // Wrap the localized "30 languages" phrase of the subtitle in the trigger button.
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

  function renderList() {
    if (!tip) return;
    const ui = uiLang();
    const scroll = tip.querySelector(".langs-pop-scroll");
    const keepScroll = scroll ? scroll.scrollTop : 0;
    tip.textContent = "";
    const table = document.createElement("span");
    table.className = "langs-pop-table";
    table.setAttribute("role", "table");
    const head = document.createElement("span");
    head.className = "langs-pop-head";
    head.setAttribute("role", "row");
    const h1 = document.createElement("span");
    h1.className = "lp-lang";
    h1.setAttribute("role", "columnheader");
    h1.textContent = t("showcase.langsColLanguage", "Language");
    const h2 = document.createElement("span");
    h2.className = "lp-users";
    h2.setAttribute("role", "columnheader");
    h2.textContent = t("showcase.langsColUsers", "Users");
    head.appendChild(h1);
    head.appendChild(h2);
    table.appendChild(head);
    const list = document.createElement("span");
    list.className = "langs-pop-scroll";
    list.setAttribute("role", "rowgroup");
    (languages || []).slice()
      .map((l) => ({ l, cs: countryScore(l.code), ls: langScore(l.code), name: langName(l.code) }))
      .sort((a, b) => (b.cs - a.cs) || (b.ls - a.ls) || a.name.localeCompare(b.name, ui, { sensitivity: "base" }))
      .forEach(({ l, name }) => {
        const row = document.createElement("span");
        row.className = "langs-pop-row";
        row.setAttribute("role", "row");
        row.dataset.lang = l.code;
        const lang = document.createElement("span");
        lang.className = "lp-lang";
        lang.setAttribute("role", "cell");
        const cc = flagCc(l.flag);
        if (cc) {
          const img = document.createElement("img");
          img.className = "wl-flag";
          img.src = "/assets/flags/" + cc + ".svg";
          img.alt = "";
          img.width = 16;
          img.height = 12;
          img.decoding = "async";
          img.loading = "lazy";
          img.setAttribute("aria-hidden", "true");
          lang.appendChild(img);
        }
        const nm = document.createElement("span");
        nm.className = "lp-name";
        nm.lang = l.code;
        nm.textContent = name;
        lang.appendChild(nm);
        const users = document.createElement("span");
        users.className = "lp-users";
        users.setAttribute("role", "cell");
        users.textContent = fmt(langVisits(l.code));
        row.appendChild(lang);
        row.appendChild(users);
        list.appendChild(row);
      });
    table.appendChild(list);
    tip.appendChild(table);
    list.scrollTop = keepScroll;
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
    const below = window.innerHeight - hr.bottom;
    tip.classList.toggle("is-above", below < tip.offsetHeight + 12 && hr.top > below);
  }

  function setOpen(open) {
    if (!host || !btn) return;
    host.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", String(open));
    if (open) {
      renderList();
      place();
      loadData().then(() => { if (host && host.classList.contains("is-open")) { renderList(); place(); } });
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
    btn.addEventListener("focus", () => { if (btn.matches(":focus-visible")) open(); });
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
    window.addEventListener("tecnotarot:langchange", decorate);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
