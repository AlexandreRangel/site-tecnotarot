// Footer globe ("planetinha") + world map modal: 30 languages and aggregated visits by country.
// Data comes from the static file data/world-stats.json (aggregated GA4 totals, refreshed manually/periodically).
// Numbers are never invented: if the file says 0, the modal says the site just launched.
window.TecnoWorldMap = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const W = 1000;
  const LAT_TOP = 84;

  // Where each of the 30 site/app languages is mainly spoken (ISO 3166-1 alpha-2) + a label anchor [lon, lat].
  const LANG_GEO = {
    "en":      { iso: ["US", "GB", "CA", "AU", "NZ", "IE"], at: [-98, 39] },
    "pt-BR":   { iso: ["BR", "PT", "AO", "MZ"], at: [-52, -10] },
    "es":      { iso: ["ES", "MX", "AR", "CO", "CL", "PE", "VE", "EC", "BO", "PY", "UY", "GT", "CU", "DO", "HN", "SV", "NI", "CR", "PA"], at: [-4, 40] },
    "fr":      { iso: ["FR", "BE", "CH", "CA", "SN", "CI", "ML", "BF", "NE", "GN", "BJ", "TG", "CM", "GA", "CG", "CD", "MG"], at: [2.5, 47] },
    "de":      { iso: ["DE", "AT", "CH"], at: [10.3, 51] },
    "it":      { iso: ["IT", "CH"], at: [12.5, 42.8] },
    "nl":      { iso: ["NL", "BE", "SR"], at: [5.5, 52.2] },
    "ru":      { iso: ["RU", "BY", "KZ", "KG"], at: [60, 58] },
    "ja":      { iso: ["JP"], at: [138, 37] },
    "ko":      { iso: ["KR", "KP"], at: [127.8, 36.5] },
    "zh-Hans": { iso: ["CN", "SG"], at: [104, 35] },
    "zh-Hant": { iso: ["TW"], at: [121, 23.7] },
    "ar":      { iso: ["SA", "EG", "DZ", "MA", "SD", "IQ", "SY", "YE", "JO", "LB", "LY", "TN", "OM", "AE", "KW", "QA", "MR", "EH", "PS"], at: [44, 24] },
    "tr":      { iso: ["TR", "CY"], at: [35, 39] },
    "pl":      { iso: ["PL"], at: [19.4, 52] },
    "cs":      { iso: ["CZ"], at: [15.3, 49.8] },
    "da":      { iso: ["DK", "GL"], at: [9.5, 56] },
    "el":      { iso: ["GR", "CY"], at: [22, 39.3] },
    "fi":      { iso: ["FI"], at: [26, 64] },
    "he":      { iso: ["IL"], at: [34.9, 31.4] },
    "hi":      { iso: ["IN"], at: [79, 22.5] },
    "hu":      { iso: ["HU"], at: [19.4, 47.2] },
    "id":      { iso: ["ID"], at: [113, -2.5] },
    "ms":      { iso: ["MY", "BN", "SG"], at: [102, 4] },
    "nb":      { iso: ["NO"], at: [9, 61.5] },
    "ro":      { iso: ["RO", "MD"], at: [25, 45.9] },
    "sv":      { iso: ["SE", "FI"], at: [16, 62.5] },
    "th":      { iso: ["TH"], at: [101, 15.5] },
    "uk":      { iso: ["UA"], at: [31.5, 49] },
    "vi":      { iso: ["VN"], at: [106.5, 16.5] }
  };

  let modal, panel, openBtn, mapWrap, tooltip, detail, langsBox, statsRow, launchNote;
  let languages = [];
  let stats = null;
  let svgLoaded = false;
  let lastFocus = null;
  let activeLang = null;

  const t = (key) => (window.TecnoI18n ? window.TecnoI18n.t(key) : key);
  const uiLang = () => (window.TecnoI18n ? window.TecnoI18n.getLang() : "en");

  function fmt(n) {
    try { return new Intl.NumberFormat(uiLang()).format(n); } catch { return String(n); }
  }

  function project(lon, lat) {
    return [((lon + 180) / 360) * W, ((LAT_TOP - lat) / 360) * W];
  }

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function countryVisits(iso) {
    if (!stats || !stats.countries) return 0;
    const c = stats.countries;
    const v = c[iso];
    if (v === undefined) return 0;
    return typeof v === "object" && v !== null ? num(v.visits) : num(v);
  }

  // Label with correct singular/plural form for the current UI language.
  function unit(n, key) {
    let form = "other";
    try { form = new Intl.PluralRules(uiLang()).select(n); } catch {}
    const one = t(`world.${key}One`);
    if (n === 1 && form === "one" && typeof one === "string" && one !== `world.${key}One`) return one;
    return t(`world.${key}`);
  }

  function langVisits(code) {
    if (!stats) return 0;
    if (stats.languages && stats.languages[code] !== undefined) {
      const v = stats.languages[code];
      return typeof v === "object" && v !== null ? num(v.visits) : num(v);
    }
    // Fallback: sum countries where the language is mainly spoken
    const geo = LANG_GEO[code];
    if (!geo) return 0;
    return geo.iso.reduce((acc, iso) => acc + countryVisits(iso), 0);
  }

  function totalVisits() {
    if (!stats) return 0;
    const explicit = num(stats.totalVisits);
    if (explicit) return explicit;
    if (stats.countries) {
      return Object.keys(stats.countries).reduce((a, iso) => a + countryVisits(iso), 0);
    }
    return 0;
  }

  function langMeta(code) {
    return languages.find((l) => l.code === code);
  }

  function langName(code) {
    const m = langMeta(code);
    return m ? m.nativeName : code;
  }

  async function loadData() {
    const jobs = [];
    if (!languages.length) {
      jobs.push(fetch("/i18n/languages.json").then((r) => (r.ok ? r.json() : [])).then((d) => { languages = Array.isArray(d) ? d : []; }).catch(() => {}));
    }
    jobs.push(fetch("/data/world-stats.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).then((d) => { stats = d; }).catch(() => { stats = null; }));
    if (!svgLoaded) {
      jobs.push(fetch("/assets/world-map.svg").then((r) => (r.ok ? r.text() : "")).then((txt) => {
        if (!txt) return;
        const doc = new DOMParser().parseFromString(txt, "image/svg+xml");
        const svg = doc.documentElement;
        if (!svg || svg.nodeName.toLowerCase() !== "svg") return;
        svg.removeAttribute("role");
        svg.setAttribute("aria-hidden", "true");
        mapWrap.appendChild(document.importNode(svg, true));
        svgLoaded = true;
        buildMarkers();
        bindMap();
      }).catch(() => {}));
    }
    await Promise.all(jobs);
  }

  function svgEl() {
    return mapWrap.querySelector("svg");
  }

  function buildMarkers() {
    const svg = svgEl();
    if (!svg) return;
    const layer = svg.querySelector(".world-markers");
    if (!layer) return;
    layer.innerHTML = "";
    Object.keys(LANG_GEO).forEach((code) => {
      const [x, y] = project(LANG_GEO[code].at[0], LANG_GEO[code].at[1]);
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "marker");
      g.setAttribute("data-lang", code);
      const halo = document.createElementNS(SVG_NS, "circle");
      halo.setAttribute("class", "marker-halo");
      halo.setAttribute("cx", x.toFixed(1));
      halo.setAttribute("cy", y.toFixed(1));
      halo.setAttribute("r", "9");
      const dot = document.createElementNS(SVG_NS, "circle");
      dot.setAttribute("class", "marker-dot");
      dot.setAttribute("cx", x.toFixed(1));
      dot.setAttribute("cy", y.toFixed(1));
      dot.setAttribute("r", "3.6");
      g.appendChild(halo);
      g.appendChild(dot);
      layer.appendChild(g);
    });
    // Mark countries tied to at least one language (interactive cursor)
    const linked = new Set();
    Object.values(LANG_GEO).forEach((g) => g.iso.forEach((i) => linked.add(i)));
    svg.querySelectorAll(".world-countries path").forEach((p) => {
      if (linked.has(p.getAttribute("data-iso"))) p.classList.add("has-lang");
      if (countryVisits(p.getAttribute("data-iso")) > 0) p.classList.add("has-visits");
    });
  }

  function langsForCountry(iso) {
    return Object.keys(LANG_GEO).filter((code) => LANG_GEO[code].iso.includes(iso));
  }

  function setActive(code, pinned = false) {
    activeLang = code;
    const svg = svgEl();
    const geo = code ? LANG_GEO[code] : null;
    if (svg) {
      svg.querySelectorAll(".world-countries path").forEach((p) => {
        const iso = p.getAttribute("data-iso");
        p.classList.toggle("is-active", !!(geo && geo.iso.includes(iso)));
      });
      svg.querySelectorAll(".world-markers g.marker").forEach((m) => {
        m.classList.toggle("is-active", m.getAttribute("data-lang") === code);
      });
    }
    langsBox.querySelectorAll(".world-lang-pill").forEach((b) => {
      b.classList.toggle("is-active", b.getAttribute("data-lang") === code);
    });
    if (!code) {
      detail.textContent = t("world.hint");
      return;
    }
    const visits = langVisits(code);
    const countries = geo ? geo.iso.length : 0;
    detail.innerHTML = "";
    const b = document.createElement("b");
    const m = langMeta(code);
    b.textContent = `${m ? m.flag + " " : ""}${langName(code)}`;
    detail.appendChild(b);
    const rest = document.createElement("span");
    rest.textContent = ` · ${fmt(countries)} ${unit(countries, "countriesLabel")} · ${fmt(visits)} ${unit(visits, "visitsLabel")}`;
    detail.appendChild(rest);
    if (pinned) detail.dataset.pinned = code; else delete detail.dataset.pinned;
  }

  function showTooltip(evt, html) {
    const rect = mapWrap.getBoundingClientRect();
    tooltip.innerHTML = html;
    tooltip.hidden = false;
    let x = evt.clientX - rect.left;
    let y = evt.clientY - rect.top;
    const tw = tooltip.offsetWidth;
    x = Math.max(tw / 2 + 4, Math.min(rect.width - tw / 2 - 4, x));
    if (y < tooltip.offsetHeight + 14) y = tooltip.offsetHeight + 14;
    tooltip.style.left = `${x}px`;
    tooltip.style.top = `${y}px`;
  }

  function hideTooltip() {
    tooltip.hidden = true;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function countryTip(p) {
    const iso = p.getAttribute("data-iso");
    const name = p.getAttribute("data-name") || iso;
    const langs = langsForCountry(iso).map((c) => langName(c));
    const visits = countryVisits(iso);
    return `<b>${esc(name)}</b>${langs.length ? " · " + esc(langs.join(", ")) : ""}<br>${fmt(visits)} ${esc(unit(visits, "visitsLabel"))}`;
  }

  function bindMap() {
    const svg = svgEl();
    if (!svg) return;
    svg.addEventListener("pointermove", (e) => {
      const marker = e.target.closest("g.marker");
      if (marker) {
        const code = marker.getAttribute("data-lang");
        setActive(code);
        showTooltip(e, `<b>${esc(langName(code))}</b><br>${fmt(langVisits(code))} ${esc(unit(langVisits(code), "visitsLabel"))}`);
        return;
      }
      const p = e.target.closest(".world-countries path");
      if (p) {
        showTooltip(e, countryTip(p));
      } else {
        hideTooltip();
      }
    });
    svg.addEventListener("pointerleave", () => {
      hideTooltip();
      if (!detail.dataset.pinned) setActive(null);
    });
    svg.addEventListener("click", (e) => {
      const marker = e.target.closest("g.marker");
      if (marker) {
        const code = marker.getAttribute("data-lang");
        setActive(code, true);
        showTooltip(e, `<b>${esc(langName(code))}</b><br>${fmt(langVisits(code))} ${esc(unit(langVisits(code), "visitsLabel"))}`);
        return;
      }
      const p = e.target.closest(".world-countries path");
      if (p) {
        const langs = langsForCountry(p.getAttribute("data-iso"));
        if (langs.length) setActive(langs[0], true);
        showTooltip(e, countryTip(p));
      } else {
        hideTooltip();
      }
    });
  }

  function renderLangPills() {
    langsBox.innerHTML = "";
    const total = totalVisits();
    languages.forEach((l) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "world-lang-pill";
      b.setAttribute("data-lang", l.code);
      const flag = document.createElement("span");
      flag.setAttribute("aria-hidden", "true");
      flag.textContent = l.flag;
      const name = document.createElement("span");
      name.textContent = l.nativeName;
      b.appendChild(flag);
      b.appendChild(name);
      if (total > 0) {
        const c = document.createElement("span");
        c.className = "wl-count";
        c.textContent = fmt(langVisits(l.code));
        b.appendChild(c);
      }
      const activate = () => setActive(l.code);
      b.addEventListener("pointerenter", activate);
      b.addEventListener("focus", activate);
      b.addEventListener("click", () => setActive(l.code, true));
      langsBox.appendChild(b);
    });
    langsBox.onpointerleave = () => { if (!detail.dataset.pinned) setActive(null); };
  }

  function renderStats() {
    const total = totalVisits();
    statsRow.innerHTML = "";
    const add = (value, label) => {
      const s = document.createElement("span");
      const st = document.createElement("strong");
      st.textContent = fmt(value);
      s.appendChild(st);
      s.appendChild(document.createTextNode(label));
      statsRow.appendChild(s);
    };
    add(total, unit(total, "totalVisits"));
    const countriesWithVisits = stats && stats.countries ? Object.keys(stats.countries).filter((k) => countryVisits(k) > 0).length : 0;
    add(countriesWithVisits, unit(countriesWithVisits, "countriesReached"));
    add(languages.length || 30, t("world.languagesCount"));
    if (stats && stats.updatedAt && total > 0) {
      const s = document.createElement("span");
      s.textContent = `${t("world.updated")} ${stats.updatedAt}`;
      statsRow.appendChild(s);
    }
    launchNote.hidden = total > 0;
  }

  function focusables() {
    return Array.from(panel.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled && el.offsetParent !== null);
  }

  async function open() {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("world-modal-open");
    await loadData();
    buildMarkers();
    renderStats();
    renderLangPills();
    delete detail.dataset.pinned;
    setActive(null);
    const closeBtn = panel.querySelector(".world-modal-close");
    (closeBtn || panel).focus();
    if (typeof gtag === "function") gtag("event", "world_map_open");
  }

  function close() {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.classList.remove("world-modal-open");
    hideTooltip();
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  }

  function init() {
    modal = document.getElementById("world-modal");
    openBtn = document.getElementById("world-globe-btn");
    if (!modal || !openBtn) return;
    panel = modal.querySelector(".world-modal-panel");
    mapWrap = document.getElementById("world-map-wrap");
    tooltip = document.getElementById("world-tooltip");
    detail = document.getElementById("world-detail");
    langsBox = document.getElementById("world-langs");
    statsRow = document.getElementById("world-stats-row");
    launchNote = document.getElementById("world-launch-note");

    openBtn.addEventListener("click", open);
    modal.querySelectorAll("[data-world-close]").forEach((el) => el.addEventListener("click", close));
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
    window.addEventListener("tecnotarot:langchange", () => {
      if (modal.hidden) return;
      renderStats();
      renderLangPills();
      setActive(activeLang, !!detail.dataset.pinned);
    });
  }

  return { init, open, close };
})();
