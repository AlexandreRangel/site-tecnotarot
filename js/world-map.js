// Footer globe ("planetinha") + world map modal: 32 languages and aggregated visits by country.
// Countries are coloured as a heatmap by real aggregated visits (no dots/markers). With 0 visits every country stays neutral.
// Data comes from https://stats.tecnotarot.com/world-stats.json (hourly Cloudflare Worker reading GA4),
// with /data/world-stats.json as static fallback (aggregated GA4 totals).
// Numbers are never invented: if the file says 0, the modal says the site just launched.
window.TecnoWorldMap = (() => {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const W = 1000;
  const LAT_TOP = 84;

  // Where each of the 32 site/app languages is mainly spoken (ISO 3166-1 alpha-2) + a label anchor [lon, lat].
  const LANG_GEO = {
    "en":      { iso: ["US", "GB", "CA", "AU", "NZ", "IE"], at: [-98, 39] },
    "pt-BR":   { iso: ["BR", "AO", "MZ", "CV", "GW", "ST", "TL"], at: [-52, -10] },
    "pt-PT":   { iso: ["PT"], at: [-8, 39.6] },
    "es":      { iso: ["MX", "AR", "CO", "CL", "PE", "VE", "EC", "BO", "PY", "UY", "GT", "CU", "DO", "HN", "SV", "NI", "CR", "PA"], at: [-102, 23.5] },
    "es-ES":   { iso: ["ES"], at: [-4, 40] },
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

  let modal, panel, openBtn, mapWrap, detail, langsBox, statsRow;
  let languages = [];
  let stats = null;
  let heatRefOverride = null;        // colour-scale reference while the timeline plays (23/12/2026)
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

  function flagCc(emoji) {
    if (!emoji) return "";
    let out = "";
    for (const ch of emoji) {
      const cp = ch.codePointAt(0);
      if (cp >= 0x1F1E6 && cp <= 0x1F1FF) out += String.fromCharCode(cp - 0x1F1E6 + 97);
    }
    return out;
  }
  function makeFlagEl(emoji) {
    const cc = flagCc(emoji);
    if (!cc) return null;
    const img = document.createElement("img");
    img.className = "wl-flag";
    img.src = `/assets/flags/${cc}.svg`;
    img.alt = "";
    img.width = 16;
    img.height = 12;
    img.decoding = "async";
    img.setAttribute("aria-hidden", "true");
    return img;
  }

  function langMeta(code) {
    return languages.find((l) => l.code === code);
  }

  // Language names localized into the current browsing language (map modal only), e.g. "Japonês" on /pt-br/.
  // "standard" keeps the regional siblings apart, e.g. "Português (Brasil)" / "Português (Portugal)" and "Espanhol" / "Espanhol (Espanha)".
  const langNameCache = {};
  function langName(code) {
    const ui = uiLang();
    const key = ui + "|" + code;
    if (langNameCache[key]) return langNameCache[key];
    let out = "";
    try {
      if (typeof Intl !== "undefined" && Intl.DisplayNames) {
        const dn = new Intl.DisplayNames([ui, "en"], { type: "language", languageDisplay: "standard", fallback: "none" });
        const s = dn.of(code);
        if (s && s.toLowerCase() !== code.toLowerCase()) out = s.charAt(0).toLocaleUpperCase(ui) + s.slice(1);
      }
    } catch { out = ""; }
    if (!out) out = nativeLangName(code);
    langNameCache[key] = out;
    return out;
  }

  function nativeLangName(code) {
    const m = langMeta(code);
    return m ? m.nativeName : code;
  }

  // Live stats from the hourly Cloudflare Worker; falls back to the static file if it fails or is invalid.
  const STATS_LIVE_URL = "https://stats.tecnotarot.com/world-stats.json";
  const STATS_FALLBACK_URL = "/data/world-stats.json";
  function fetchStatsJson(url) {
    // no-store: never reuse a cached copy (the live file is Cache-Control: max-age=300). No custom headers -> no CORS preflight.
    return fetch(url, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d === "object" && d.countries && typeof d.countries === "object" ? d : null))
      .catch(() => null);
  }

  // --- Live auto-refresh while the map modal is open (21/12/2026) ---
  // Before: stats were fetched on every open, but never again while the modal stayed open,
  // so new hourly numbers only appeared after closing + reopening the modal or reloading the page.
  const REFRESH_EVERY_MS = 5 * 60 * 1000;   // periodic check while open
  const HOURLY_MINUTE = 1;                  // :01 past each hour, just after the Worker cron (0 * * * *) wrote the new file
  const HOURLY_RETRY_MS = 2 * 60 * 1000;    // one extra check at :03 if the :01 file was still the old one
  const VISIBLE_MIN_GAP_MS = 60 * 1000;     // throttle refreshes when the tab becomes visible again
  const STALE_ON_OPEN_MS = 60 * 1000;       // reopening within 1 min reuses the in-memory snapshot
  let statsFetchedAt = 0;
  let statsAreLive = false;
  let refreshTimer = null;
  let hourlyRetryTimer = null;
  let refreshInFlight = false;
  let openSeq = 0;
  let pendingPulses = [];

  function clearRefreshTimers() {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
    if (hourlyRetryTimer) { clearTimeout(hourlyRetryTimer); hourlyRetryTimer = null; }
  }

  function msUntilHourlyCheck(now = new Date()) {
    const next = new Date(now.getTime());
    next.setMinutes(HOURLY_MINUTE, 0, 0);
    if (next.getTime() <= now.getTime()) next.setHours(next.getHours() + 1);
    return next.getTime() - now.getTime();
  }

  function scheduleRefresh() {
    if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
    if (!modal || modal.hidden) return;
    const delay = Math.max(1000, Math.min(REFRESH_EVERY_MS, msUntilHourlyCheck()));
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!modal || modal.hidden) return;
      const m = new Date().getMinutes();
      const hourly = m === HOURLY_MINUTE;
      if (document.visibilityState === "hidden") { scheduleRefresh(); return; }
      refreshStats().then((changed) => {
        if (hourly && !changed && modal && !modal.hidden) {
          if (hourlyRetryTimer) clearTimeout(hourlyRetryTimer);
          hourlyRetryTimer = setTimeout(() => {
            hourlyRetryTimer = null;
            if (modal && !modal.hidden && document.visibilityState !== "hidden") refreshStats();
          }, HOURLY_RETRY_MS);
        }
      }).finally(scheduleRefresh);
    }, delay);
  }

  function statsKey(d) {
    if (!d) return "";
    try { return JSON.stringify([d.updatedAtIso || "", d.updatedAt || "", d.totalVisits ?? null, d.countries || null, d.languages || null]); }
    catch { return String(Math.random()); }
  }

  function visitsOf(d, iso) {
    if (!d || !d.countries) return 0;
    const v = d.countries[iso];
    if (v === undefined) return 0;
    return typeof v === "object" && v !== null ? num(v.visits) : num(v);
  }
  function totalOf(d) {
    if (!d) return 0;
    const explicit = num(d.totalVisits);
    if (explicit) return explicit;
    return d.countries ? Object.keys(d.countries).reduce((a, iso) => a + visitsOf(d, iso), 0) : 0;
  }
  function visitedCountOf(d) {
    return d && d.countries ? Object.keys(d.countries).filter((k) => visitsOf(d, k) > 0).length : 0;
  }
  function langVisitsOf(d, code) {
    if (!d) return 0;
    if (d.languages && d.languages[code] !== undefined) {
      const v = d.languages[code];
      return typeof v === "object" && v !== null ? num(v.visits) : num(v);
    }
    const geo = LANG_GEO[code];
    if (!geo) return 0;
    return geo.iso.reduce((acc, iso) => acc + visitsOf(d, iso), 0);
  }

  // Fetch fresh live stats and, only if something changed, re-render in place keeping the user's selection.
  async function refreshStats() {
    if (refreshInFlight || !modal || modal.hidden || tl) return false;   // no live refresh while the timeline plays
    refreshInFlight = true;
    try {
      const d = await fetchStatsJson(STATS_LIVE_URL);
      statsFetchedAt = Date.now();
      if (!modal || modal.hidden || tl) return false;   // closed, or playback started while loading
      if (!d) { updateNewWindow(); return false; }
      statsAreLive = true;
      if (stats && statsKey(d) === statsKey(stats)) { updateNewWindow(); return false; }   // identical payload: no re-render, no flicker
      const prev = stats;
      applyStatsUpdate(prev, d);
      return true;
    } finally {
      refreshInFlight = false;
    }
  }

  function applyStatsUpdate(prev, next) {
    if (tl) return;   // timeline playback owns the view until it ends
    const pinned = detail.dataset.pinned || "";
    const tipWasOpen = !!statsRow.querySelector(".world-stat-countries.is-open");
    // What grew compared with the previous snapshot (only when there was a previous snapshot).
    const grew = { total: false, countries: false, langs: [], isos: [] };
    if (prev) {
      grew.total = totalOf(next) > totalOf(prev);
      grew.countries = visitedCountOf(next) > visitedCountOf(prev);
      const codes = new Set([...Object.keys(prev.languages || {}), ...Object.keys(next.languages || {}), ...languages.map((l) => l.code)]);
      codes.forEach((code) => { if (langVisitsOf(next, code) > langVisitsOf(prev, code)) grew.langs.push(code); });
      const isos = new Set([...Object.keys(prev.countries || {}), ...Object.keys(next.countries || {})]);
      isos.forEach((iso) => { if (visitsOf(next, iso) > visitsOf(prev, iso)) grew.isos.push(iso); });
    }
    stats = next;
    applyHeatmap();
    renderStats();
    renderLangPills();
    // keep the user's current selection (pinned language or pinned country)
    if (pinned) {
      detail.dataset.pinned = pinned;
      restoreDetail();
    } else {
      setActive(null);
    }
    if (tipWasOpen) {
      const host = statsRow.querySelector(".world-stat-countries");
      if (host) setTipOpen(host, host.querySelector("button"), true);
    }
    const anyGrew = grew.total || grew.langs.length > 0 || grew.isos.length > 0;
    if (anyGrew) showWhatsNew(WHATS_NEW_MS);
    // A tab that slept through several readings blinks only what the "New" line lists, not everything missed.
    const skipped = prev && readingMs(next) - readingMs(prev) > HOUR_MS;
    if (prev && !skipped) pulseGrown(grew);
    const seq = openSeq;
    updateNewWindow().then(() => {
      if (skipped && anyGrew && seq === openSeq && !modal.hidden && !tl) pulseGrown(grewInWindow(newWindow(newMode)));
    });
  }

  // --- "What's new" in the hint line under the map during the 9 s update blink (22/12/2026, Alexandre) ---
  // 23/12/2026, Alexandre: never group or cut the list (no "+N more"), no "+" signs; every country that gained
  // visits is listed as "Country: N, Country: N" with short country names, wrapping onto extra lines if needed.
  // e.g. PT-BR "Novos: Brasil: 1, Hong Kong: 3" (23/12/2026, Alexandre: short prefix "Novos:" / "New:" and the shortest natural word per language).
  // --- NEW-WINDOW START (MYS-165, 02/01/2027, Alexandre) ---
  // "New" lists the visits added in a fixed window, never the difference since the page was opened:
  // the last hour by default; clicking "New" switches to the last 24 hours and back.
  // The window ends at the latest hourly reading (updatedAtIso) and its interval is always shown in local time.
  // Count = latest cumulative reading - the log record in force at the start of the window. The log skips hours
  // without changes, so the newest record at or before the start is the right baseline.
  // /world/ keeps the line on screen; the home modal shows it at the same moments as before.
  const WHATS_NEW_MS = 9000;
  const NEW_TOGGLED_MS = 20000;             // home modal: time to read the list after switching the window
  const HOUR_MS = 3600000;
  const NEW_HOURS = { "1h": 1, "24h": 24 };
  const NEW_MAX_AGE_MS = 2.5 * HOUR_MS;     // tolerates one missed hourly reading; older data is not "the last hour"
  const LOG_TIMEOUT_MS = 20000;
  let newMode = "1h";
  let whatsNew = false;       // the line is being announced (glow; temporary in the home modal)
  let whatsNewTimer = null;
  let newLog = null;          // hourly records of the log, oldest first
  let newLogPromise = null;
  const lastWindow = {};      // last good window per mode, kept on screen while a newer log loads
  let newToggleBtn = null;

  const newAlwaysShown = () => document.body.classList.contains("world-pwa");

  function readingMs(d) {
    return Date.parse((d && typeof d.updatedAtIso === "string" && d.updatedAtIso) || "");
  }

  // One request at a time, shared with the timeline. Resolves to the hourly records, or null on failure.
  function requestHourlyLog() {
    if (newLogPromise) return newLogPromise;
    const opts = { cache: "no-store" };
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) opts.signal = AbortSignal.timeout(LOG_TIMEOUT_MS);
    newLogPromise = fetch(LOG_URL, opts)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || !Array.isArray(d.entries)) return null;
        const entries = d.entries
          .filter((e) => e && typeof e.ts === "string" && !Number.isNaN(Date.parse(e.ts)) && e.countries && typeof e.countries === "object")
          .map((e) => ({ t: Date.parse(e.ts), ts: e.ts, deltaCountries: e.deltaCountries && typeof e.deltaCountries === "object" ? e.deltaCountries : null, stats: { totalVisits: num(e.total), countries: e.countries, languages: e.langs && typeof e.langs === "object" ? e.langs : {} } }))
          .sort((a, b) => a.t - b.t);
        if (!entries.length) return null;
        newLog = entries;
        return entries;
      })
      .catch(() => null)
      .finally(() => { newLogPromise = null; });
    return newLogPromise;
  }

  // { start, end, countries: [{ iso, delta }] }, or { error: "stale" | "log" }. Never falls back to cumulative totals.
  function computeWindow(hours, live, log, now) {
    const end = readingMs(live);
    if (Number.isNaN(end) || now - end > NEW_MAX_AGE_MS) return { error: "stale" };
    const start = end - hours * HOUR_MS;
    let base = null;
    for (const e of log || []) { if (e.t > start) break; base = e; }
    if (!base) return { error: "log" };
    // The log ends before the window starts although the visits changed: it is behind (or stopped), so the change
    // may be older than the window. Say so instead of adding up days.
    const last = log[log.length - 1];
    if (last.t < start && Object.keys(live.countries || {}).some((iso) => visitsOf(live, iso) !== visitsOf(last.stats, iso))) return { error: "log" };
    const countries = Object.keys(live.countries || {})
      .map((iso) => ({ iso, delta: visitsOf(live, iso) - visitsOf(base.stats, iso) }))
      .filter((c) => c.delta > 0)
      .sort((a, b) => b.delta - a.delta);
    return { start, end, countries };
  }

  function newWindow(mode) {
    const win = computeWindow(NEW_HOURS[mode], statsAreLive ? stats : null, newLog, Date.now());
    if (!win.error) { lastWindow[mode] = win; return win; }
    if (win.error === "log" && newLogPromise) return lastWindow[mode] || { loading: true };
    return win;
  }

  // The result is read from the current mode when the answer arrives, so quick toggles cannot show the wrong window.
  async function updateNewWindow() {
    const live = statsAreLive ? stats : null;
    if (Object.values(NEW_HOURS).some((h) => computeWindow(h, live, newLog, Date.now()).error === "log")) {
      const request = requestHourlyLog();
      renderWhatsNew();
      await request;
    }
    if (modal && !modal.hidden) renderWhatsNew();
  }

  function grewInWindow(win) {
    return { total: !!(win.countries && win.countries.length), countries: false, langs: [], isos: (win.countries || []).map((c) => c.iso) };
  }

  function zoneName(d) {
    for (const timeZoneName of ["shortOffset", "short"]) {
      try {
        const part = new Intl.DateTimeFormat(uiLang(), { timeZoneName }).formatToParts(d).find((p) => p.type === "timeZoneName");
        if (part) return part.value;
      } catch { /* older engines without shortOffset */ }
    }
    return "";
  }

  // "00:00–01:00 (GMT-3)", or with dates "1 Jan 01:00 – 2 Jan 01:00 (GMT-3)". 24-hour clock like the other stamps.
  function windowRange(win, withDates) {
    const s = new Date(win.start), e = new Date(win.end);
    const p2 = (n) => String(n).padStart(2, "0");
    const point = (d) => (withDates ? new Intl.DateTimeFormat(uiLang(), { day: "numeric", month: "short" }).format(d) + " " : "") +
      p2(d.getHours()) + ":" + p2(d.getMinutes());
    const zs = zoneName(s), ze = zoneName(e);
    const zone = (z) => (z ? " (" + z + ")" : "");
    return point(s) + (zs !== ze ? zone(zs) : "") + (withDates || zs !== ze ? " – " : "–") + point(e) + zone(ze);   // both zones if the clock changed
  }

  // Short country name in the page language (e.g. "EUA"/"US", "Hong Kong"), falling back to the normal name.
  function regionNameShort(iso) {
    try {
      const dn = new Intl.DisplayNames([uiLang(), "en"], { type: "region", style: "short" });
      const s = dn.of(iso);
      if (s) return s;
    } catch { /* older engines without style:"short" */ }
    return regionName(iso);
  }

  // List separator (23/12/2026, Alexandre: "Brasil: 1, Hong Kong: 3"): comma + space, Arabic comma in Arabic.
  function listSeparator() {
    return /^ar\b/i.test(uiLang()) ? "، " : ", ";
  }

  // Only take over the hint line while nothing is pinned and the timeline is not playing.
  function whatsNewIdle() {
    return (whatsNew || newAlwaysShown()) && !detail.dataset.pinned && !tl;
  }

  function renderWhatsNew() {
    if (!whatsNewIdle()) { detail.classList.remove("world-detail-whats-new"); return false; }
    const win = newWindow(newMode);
    const prefix = t("world.whatsNewPrefix");
    const colon = (prefix.match(/\s*[:：]\s*$/) || [":"])[0];
    const word = prefix.slice(0, prefix.length - (prefix.endsWith(colon) ? colon.length : 0));
    let body;
    if (win.loading) body = "…";
    else if (win.error) body = t("world.whatsNewUnavailable");
    else if (!win.countries.length) body = t("world.whatsNewNone");
    else body = win.countries.map((c) => regionNameShort(c.iso) + ": " + fmt(c.delta)).join(listSeparator());   // all items, never grouped (23/12/2026, Alexandre)
    // The same button is kept between renders so refreshes never steal keyboard focus.
    if (!newToggleBtn || newToggleBtn.parentNode !== detail) {
      newToggleBtn = document.createElement("button");
      newToggleBtn.type = "button";
      newToggleBtn.className = "world-new-toggle";
      const list = document.createElement("span");
      list.className = "world-new-list";
      detail.replaceChildren(newToggleBtn, list);
    }
    const range = win.start ? windowRange(win, newMode === "24h") : "";
    const key = [word, range, colon].join("|");
    if (newToggleBtn.dataset.key !== key) {
      newToggleBtn.dataset.key = key;
      const bdi = document.createElement("bdi");   // keeps the interval in order inside right-to-left text
      bdi.textContent = range;
      newToggleBtn.replaceChildren(word + (range ? " " : ""), bdi, colon);
    }
    newToggleBtn.dataset.window = newMode;
    newToggleBtn.title = t(newMode === "1h" ? "world.whatsNewShow24h" : "world.whatsNewShow1h");
    const text = " " + body;
    if (detail.lastChild.textContent !== text) detail.lastChild.textContent = text;
    detail.classList.toggle("world-lang-prompt-new", whatsNew);
    detail.classList.add("world-detail-whats-new");
    return true;
  }

  function showWhatsNew(ms) {
    whatsNew = true;
    if (whatsNewTimer) clearTimeout(whatsNewTimer);
    renderWhatsNew();
    whatsNewTimer = setTimeout(expireWhatsNew, ms);
  }

  // Home modal: do not take the line away while it is being used (keyboard focus or mouse over it).
  function expireWhatsNew() {
    const canHover = window.matchMedia && window.matchMedia("(hover: hover)").matches;
    const inUse = !newAlwaysShown() && whatsNewIdle() &&
      ((newToggleBtn && newToggleBtn.matches(":focus-visible")) || (canHover && detail.matches(":hover")));
    if (inUse) { whatsNewTimer = setTimeout(expireWhatsNew, 2000); return; }
    endWhatsNew();
  }

  function endWhatsNew() {
    if (whatsNewTimer) { clearTimeout(whatsNewTimer); whatsNewTimer = null; }
    if (!whatsNew) return;
    const wasShown = detail.classList.contains("world-lang-prompt-new");
    whatsNew = false;
    detail.classList.remove("world-lang-prompt-new");
    if (wasShown && modal && !modal.hidden) restoreDetail();
  }

  function toggleNewWindow() {
    newMode = newMode === "1h" ? "24h" : "1h";
    if (newAlwaysShown()) renderWhatsNew();
    else showWhatsNew(NEW_TOGGLED_MS);
    updateNewWindow();   // retries the log if it is missing
  }
  // --- NEW-WINDOW END ---

  const reduceMotion = () => !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  function pulse9(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.getBoundingClientRect();
    el.classList.add(cls);
    let done = false;
    if (el._pulseTimer) clearTimeout(el._pulseTimer);
    const cleanup = () => { if (done) return; done = true; clearTimeout(el._pulseTimer); el._pulseTimer = null; el.classList.remove(cls); el.removeEventListener("animationend", onEnd); };
    const onEnd = (e) => { if (e.target === el) cleanup(); };
    el.addEventListener("animationend", onEnd);
    pendingPulses.push(cleanup);
    el._pulseTimer = setTimeout(cleanup, 9600);
  }

  function pulseGrown(grew) {
    if (reduceMotion()) return;
    if (grew.total) pulse9(statsRow.querySelector(".world-stat-total strong"), "world-pulse-num");
    if (grew.countries) pulse9(statsRow.querySelector(".world-countries-btn strong"), "world-pulse-num");
    grew.langs.forEach((code) => {
      const pill = langsBox.querySelector(`.world-lang-pill[data-lang="${code}"] .wl-count`);
      pulse9(pill, "world-pulse-num");
    });
    const svg = svgEl();
    if (svg) grew.isos.forEach((iso) => pulse9(svg.querySelector(`.world-countries path[data-iso="${iso}"]`), "world-pulse-country"));
  }

  async function loadData() {
    const jobs = [];
    if (!languages.length) {
      jobs.push(fetch("/i18n/languages.json?v=20261230-mys134").then((r) => (r.ok ? r.json() : [])).then((d) => { languages = Array.isArray(d) ? d : []; }).catch(() => {}));
    }
    const fresh = stats && statsAreLive && Date.now() - statsFetchedAt < STALE_ON_OPEN_MS;
    if (!fresh) {
      jobs.push(fetchStatsJson(STATS_LIVE_URL).then((d) => {
        statsFetchedAt = Date.now();
        if (d) { stats = d; statsAreLive = true; return; }
        // live unavailable: keep what is shown if any, otherwise use the static fallback
        if (stats && statsAreLive) return;
        return fetchStatsJson(STATS_FALLBACK_URL).then((f) => { if (f || !stats) { stats = f; statsAreLive = false; } });
      }));
    }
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
        prepareMap();
        applyCountryTooltips();
        bindMap();
      }).catch(() => {}));
    }
    await Promise.all(jobs);
  }

  function svgEl() {
    return mapWrap.querySelector("svg");
  }

  // Remove any legacy language dots and paint the visit heatmap on the countries themselves.
  function prepareMap() {
    const svg = svgEl();
    if (!svg) return;
    ensureHatch(svg);
    const layer = svg.querySelector(".world-markers");
    if (layer) layer.innerHTML = "";
    applyHeatmap();
  }

  // Diagonal hatch used for countries highlighted by the selected language (distinct from the gold visit heatmap).
  function ensureHatch(svg) {
    if (svg.querySelector("#wl-hatch")) return;
    let defs = svg.querySelector("defs");
    if (!defs) { defs = document.createElementNS(SVG_NS, "defs"); svg.insertBefore(defs, svg.firstChild); }
    const pat = document.createElementNS(SVG_NS, "pattern");
    pat.setAttribute("id", "wl-hatch");
    pat.setAttribute("patternUnits", "userSpaceOnUse");
    pat.setAttribute("width", "6");
    pat.setAttribute("height", "6");
    pat.setAttribute("patternTransform", "rotate(45)");
    const bg = document.createElementNS(SVG_NS, "rect");
    bg.setAttribute("width", "6");
    bg.setAttribute("height", "6");
    bg.setAttribute("fill", "#1fb3a3");
    const line = document.createElementNS(SVG_NS, "rect");
    line.setAttribute("width", "2.4");
    line.setAttribute("height", "6");
    line.setAttribute("fill", "#fffaf0");
    pat.appendChild(bg);
    pat.appendChild(line);
    defs.appendChild(pat);
  }

  // Heatmap scale: absolute-ish log scale so 1 visit is a light warm tint and the colour gets
  // denser/brighter as visits accumulate (reference grows with the busiest country, min 100 visits).
  const HEAT_LOW = [92, 66, 34];      // first real visit: soft warm tint
  const HEAT_HIGH = [255, 200, 96];   // busiest country: bright gold
  function heatColor(t) {
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    // t in (0, 1]; keep low values clearly warm but subtle, ramp to gold.
    const rgb = t < 0.5 ? mix(HEAT_LOW, [176, 128, 52], t / 0.5) : mix([176, 128, 52], HEAT_HIGH, (t - 0.5) / 0.5);
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }
  function applyHeatmap() {
    const svg = svgEl();
    if (!svg) return;
    const paths = Array.from(svg.querySelectorAll(".world-countries path"));
    let max = 0;
    paths.forEach((p) => { max = Math.max(max, countryVisits(p.getAttribute("data-iso"))); });
    const ref = Math.log1p(Math.max(heatRefOverride != null ? heatRefOverride : max, 100));
    paths.forEach((p) => {
      const v = countryVisits(p.getAttribute("data-iso"));
      if (v > 0) {
        const t = Math.min(1, Math.log1p(v) / ref);
        p.classList.add("has-visits");
        p.style.setProperty("--heat", heatColor(Math.max(t, 0.02)));
        p.setAttribute("data-visits", String(v));
      } else {
        p.classList.remove("has-visits");
        p.style.removeProperty("--heat");
        p.removeAttribute("data-visits");
      }
    });
    svg.classList.toggle("has-any-visits", max > 0);
    refreshHoverTip();
  }

  function langsForCountry(iso) {
    return Object.keys(LANG_GEO).filter((code) => LANG_GEO[code].iso.includes(iso));
  }

  function setActive(code, pinned = false, preview = false) {
    if (!preview && pinnedCountry) {
      if (!(detail.dataset.pinned || "").startsWith("country:") || (pinned && code)) clearPinnedCountry();
    }
    activeLang = code;
    const svg = svgEl();
    const geo = code ? LANG_GEO[code] : null;
    if (svg) {
      svg.querySelectorAll(".world-countries path").forEach((p) => {
        const iso = p.getAttribute("data-iso");
        p.classList.toggle("is-active", !!(geo && geo.iso.includes(iso)));
      });
    }
    langsBox.querySelectorAll(".world-lang-pill").forEach((b) => {
      b.classList.toggle("is-active", b.getAttribute("data-lang") === code);
      if (pinned || !preview) b.setAttribute("aria-pressed", String(pinned && b.getAttribute("data-lang") === code));
    });
    if (!code) {
      if (!renderWhatsNew()) {
        detail.classList.remove("world-lang-prompt-new", "world-detail-whats-new");
        detail.textContent = t("world.hint");
      }
      scheduleLabels();
      return;
    }
    detail.classList.remove("world-lang-prompt-new", "world-detail-whats-new");
    const visits = langVisits(code);
    const countries = geo ? geo.iso.length : 0;
    detail.innerHTML = "";
    const b = document.createElement("b");
    const m = langMeta(code);
    const f = m ? makeFlagEl(m.flag) : null;
    if (f) b.appendChild(f);
    b.appendChild(document.createTextNode(langName(code)));
    detail.appendChild(b);
    const rest = document.createElement("span");
    rest.textContent = ` · ${fmt(countries)} ${unit(countries, "countriesLabel")} · ${fmt(visits)} ${unit(visits, "visitsLabel")}`;
    detail.appendChild(rest);
    if (pinned) detail.dataset.pinned = code; else if (!preview) delete detail.dataset.pinned;
    scheduleLabels();
  }

  // Info line under the map (fixed reserved height -> no layout shift).
  function showCountryDetail(p) {
    const iso = p.getAttribute("data-iso");
    detail.classList.remove("world-lang-prompt-new", "world-detail-whats-new");
    const name = p.getAttribute("data-name") || iso;
    const langs = langsForCountry(iso).map((c) => langName(c));
    const visits = countryVisits(iso);
    detail.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = name;
    detail.appendChild(b);
    const rest = document.createElement("span");
    rest.textContent = ` · ${fmt(visits)} ${unit(visits, "visitsLabel")}${langs.length ? " · " + langs.join(", ") : ""}`;
    detail.appendChild(rest);
  }

  function restoreDetail() {
    const pinned = detail.dataset.pinned;
    if (!pinned) { setActive(null); return; }
    if (pinned.startsWith("country:")) {
      const p = svgEl() && svgEl().querySelector(`.world-countries path[data-iso="${pinned.slice(8)}"]`);
      if (p) { showCountryDetail(p); return; }
    }
    setActive(pinned, true);
  }

  // Hover tooltip + selection labels (28/12/2026, Alexandre, follow-up to the "World map" tooltip fix):
  // - Desktop hover: a custom floating tooltip with the country name (same name as the hint line under the
  //   map), offset a little to the right and below the pointer (+14 / +16 px) and clamped inside the map.
  //   The native <title> tooltip cannot be offset, so no country <path> and no <svg> carries a <title>;
  //   each country keeps its name in aria-label and the <svg> keeps aria-label="World map".
  // - Click/tap on a country, or choosing a language, highlights the countries of that language (hatch)
  //   and shows a compact name label on each highlighted country, placed without overlaps (iterative
  //   relaxation + clamp inside the map) with a subtle leader line when a label had to move away.
  function countryTipName(p) {
    return p.getAttribute("data-name") || p.getAttribute("data-iso") || "";
  }

  function applyCountryTooltips() {
    const svg = svgEl();
    if (!svg) return;
    svg.querySelectorAll("title").forEach((el) => el.remove());
    if (svg.hasAttribute("title")) svg.removeAttribute("title");
    svg.querySelectorAll(".world-countries path").forEach((p) => {
      const name = countryTipName(p);
      if (p.getAttribute("aria-label") !== name) p.setAttribute("aria-label", name);
      if (p.hasAttribute("title")) p.removeAttribute("title");
    });
    ensureMapOverlays();
  }

  let hoverTip = null;
  let labelsLayer = null;
  let leadersSvg = null;
  let hoverIso = null;
  let hoverLast = null;
  let pinnedCountry = null;       // country popup opened by click/tap; anchor stored in country coordinates
  let showingPinnedTip = false;

  function ensureMapOverlays() {
    if (!mapWrap) return;
    if (!leadersSvg || !leadersSvg.isConnected) {
      leadersSvg = document.createElementNS(SVG_NS, "svg");
      leadersSvg.setAttribute("class", "world-country-leaders");
      leadersSvg.setAttribute("aria-hidden", "true");
      leadersSvg.setAttribute("focusable", "false");
      mapWrap.appendChild(leadersSvg);
    }
    if (!labelsLayer || !labelsLayer.isConnected) {
      labelsLayer = document.createElement("div");
      labelsLayer.className = "world-country-labels";
      labelsLayer.setAttribute("aria-hidden", "true");
      mapWrap.appendChild(labelsLayer);
    }
    if (!hoverTip || !hoverTip.isConnected) {
      hoverTip = document.createElement("div");
      hoverTip.className = "world-hover-tip";
      hoverTip.setAttribute("aria-hidden", "true");
      hoverTip.hidden = true;
      mapWrap.appendChild(hoverTip);
    }
    if (!mapWrap.dataset.labelsObserved && typeof ResizeObserver === "function") {
      mapWrap.dataset.labelsObserved = "1";
      let lastW = 0, lastH = 0;
      new ResizeObserver(() => {
        const w = mapWrap.clientWidth, h = mapWrap.clientHeight;
        if (w === lastW && h === lastH) return;
        lastW = w; lastH = h;
        scheduleLabels();
      }).observe(mapWrap);
    }
  }

  const TIP_DX = 14;
  const TIP_DY = 16;
  function clearTip() {
    hoverIso = null;
    hoverLast = null;
    showingPinnedTip = false;
    if (hoverTip) hoverTip.hidden = true;
  }
  // A transient hover ends by returning to the pinned country popup, if there is one.
  function hideHoverTip() {
    clearTip();
    if (pinnedCountry) showPinnedTip();
  }
  function renderTip(e, p, isPinned = false) {
    if (!hoverTip || !mapWrap) return;
    const iso = p.getAttribute("data-iso");
    // A highlighted country that already shows its own label does not need the hover tooltip as well.
    if (!isPinned && labelsLayer && labelsLayer.querySelector('.world-country-label[data-iso="' + iso + '"]')) {
      hideHoverTip();
      return;
    }
    const name = countryTipName(p) + ": " + fmt(countryVisits(iso));
    if (hoverTip.textContent !== name) hoverTip.textContent = name;
    hoverTip.hidden = false;
    hoverIso = iso;
    showingPinnedTip = isPinned;
    hoverLast = { x: e.clientX, y: e.clientY, p };
    const rect = mapWrap.getBoundingClientRect();
    const tw = hoverTip.offsetWidth, th = hoverTip.offsetHeight;
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    let x = px + TIP_DX, y = py + TIP_DY;
    if (x + tw > rect.width - 2) x = px - TIP_DX - tw;      // flip to the left near the right edge
    if (y + th > rect.height - 2) y = py - TIP_DY + 4 - th;  // flip above near the bottom edge
    x = Math.max(2, Math.min(x, rect.width - tw - 2));
    y = Math.max(2, Math.min(y, rect.height - th - 2));
    hoverTip.style.transform = "translate(" + Math.round(x) + "px, " + Math.round(y) + "px)";
  }
  function moveHoverTip(e, p) {
    renderTip(e, p, false);
  }
  // Hatch only the country whose popup was opened by click/tap; independent of hover and language pills.
  function syncCountryHatch() {
    const svg = svgEl();
    if (!svg) return;
    svg.querySelectorAll(".world-countries path").forEach((c) => {
      c.classList.toggle("is-country-selected", !!(pinnedCountry && c.getAttribute("data-iso") === pinnedCountry.iso));
    });
  }
  function pinCountry(e, p) {
    const ctm = p.getScreenCTM && p.getScreenCTM();
    let local;
    if (e.detail === 0 && e.clientX === 0 && e.clientY === 0) local = pathAnchor(p);
    else if (ctm) local = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
    else local = pathAnchor(p);
    pinnedCountry = { p, iso: p.getAttribute("data-iso"), x: local.x, y: local.y };
    syncCountryHatch();
    showPinnedTip();
  }
  function showPinnedTip() {
    if (!pinnedCountry) return;
    const { p, x, y } = pinnedCountry;
    const ctm = p.getScreenCTM && p.getScreenCTM();
    if (!ctm) { clearTip(); return; }
    const pt = new DOMPoint(x, y).matrixTransform(ctm);
    const svg = svgEl();
    const sr = svg && svg.getBoundingClientRect();
    if (sr && sr.width && sr.height &&
        (pt.x < sr.left - 1 || pt.x > sr.right + 1 || pt.y < sr.top - 1 || pt.y > sr.bottom + 1)) {
      clearTip();                   // off-screen anchor: reappears when the country comes back
      return;
    }
    renderTip({ clientX: pt.x, clientY: pt.y }, p, true);
  }
  function clearPinnedCountry() {
    if (!pinnedCountry) return;
    pinnedCountry = null;
    syncCountryHatch();
    if (showingPinnedTip) clearTip();
  }
  function dismissCountrySelection() {
    pinnedCountry = null;
    syncCountryHatch();
    clearTip();
    delete detail.dataset.pinned;
    setActive(null);
    const svg = svgEl();
    if (svg) svg.querySelectorAll(".world-countries path.is-active").forEach((c) => c.classList.remove("is-active"));
    clearCountryLabels();
    scheduleLabels();
  }

  // Keep a visible hover tooltip in sync when the displayed visit data changes.
  function refreshHoverTip() {
    if (pinnedCountry && (showingPinnedTip || (hoverTip && hoverTip.hidden))) {
      showPinnedTip();
      return;
    }
    if (hoverTip && !hoverTip.hidden && hoverLast) {
      moveHoverTip({ clientX: hoverLast.x, clientY: hoverLast.y }, hoverLast.p);
    }
  }

  // --- Selection labels ---
  function pinnedIsos() {
    const pinned = (detail && detail.dataset.pinned) || "";
    if (!pinned) return [];
    let code = pinned;
    if (pinned.startsWith("country:")) {
      // Desativado em 29/12/2026, a pedido do Alexandre: clique/toque em um país mostra só o popup daquele país,
      // sem hachura nem etiquetas de todos os países da mesma língua. Os botões de idioma continuam iguais.
      // const iso0 = pinned.slice(8);
      // const langs = langsForCountry(iso0);
      // code = langs.length ? langs[0] : null;
      // if (!code) return [iso0];
      return [];
    }
    const geo = LANG_GEO[code];
    return geo ? geo.iso.slice() : [];
  }

  // Visual anchor of a country in SVG user units: centroid of its largest polygon (shoelace),
  // falling back to the bounding-box centre.
  function pathAnchor(p) {
    const d = p.getAttribute("d") || "";
    let best = null;
    d.split(/(?=M)/).forEach((sub) => {
      const nums = sub.match(/-?\d*\.?\d+(?:e-?\d+)?/g);
      if (!nums || nums.length < 6) return;
      const pts = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push([+nums[i], +nums[i + 1]]);
      let a = 0, cx = 0, cy = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x0, y0] = pts[i];
        const [x1, y1] = pts[(i + 1) % pts.length];
        const c = x0 * y1 - x1 * y0;
        a += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
      }
      a /= 2;
      let cand;
      if (Math.abs(a) > 1e-3) cand = { x: cx / (6 * a), y: cy / (6 * a), area: Math.abs(a) };
      else {
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        cand = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, area: 0 };
      }
      if (!best || cand.area > best.area) best = cand;
    });
    if (best && best.area > 0) return best;
    try {
      const b = p.getBBox();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, area: b.width * b.height };
    } catch { return best || { x: 0, y: 0, area: 0 }; }
  }

  let labelsRaf = 0;
  function scheduleLabels() {
    if (labelsRaf) return;
    labelsRaf = requestAnimationFrame(() => { labelsRaf = 0; updateCountryLabels(); });
  }

  function clearCountryLabels() {
    if (labelsLayer) labelsLayer.innerHTML = "";
    if (leadersSvg) leadersSvg.innerHTML = "";
  }

  function updateCountryLabels() {
    const svg = svgEl();
    if (!svg || !mapWrap) return;
    ensureMapOverlays();
    const isos = tl ? [] : pinnedIsos();
    if (!isos.length || !mapWrap.clientWidth) { clearCountryLabels(); return; }
    if (!svg.getScreenCTM()) { clearCountryLabels(); return; }
    const rect = mapWrap.getBoundingClientRect();
    const W = rect.width, H = rect.height;
    const items = [];
    isos.forEach((iso) => {
      const p = svg.querySelector('.world-countries path[data-iso="' + iso + '"]');
      if (!p) return;
      const a = pathAnchor(p);
      const ctm = (typeof p.getScreenCTM === "function" && p.getScreenCTM()) || svg.getScreenCTM();
      const pt = new DOMPoint(a.x, a.y).matrixTransform(ctm);
      items.push({ iso, name: countryTipName(p), ax: pt.x - rect.left, ay: pt.y - rect.top, area: a.area });
    });
    if (!items.length) { clearCountryLabels(); return; }
    // Zoomed/panned: countries whose anchor is outside the visible map area get no label.
    if (view.k > 1) {
      const sr = svg.getBoundingClientRect();
      const vl = sr.left - rect.left, vt = sr.top - rect.top, vr = vl + sr.width, vbm = vt + sr.height;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (it.ax < vl - 1 || it.ax > vr + 1 || it.ay < vt - 1 || it.ay > vbm + 1) items.splice(i, 1);
      }
      if (!items.length) { clearCountryLabels(); return; }
    }

    labelsLayer.innerHTML = "";
    items.forEach((it) => {
      const el = document.createElement("span");
      el.className = "world-country-label";
      el.dataset.iso = it.iso;
      el.textContent = it.name;
      labelsLayer.appendChild(el);
      it.el = el;
    });
    items.forEach((it) => {
      it.w = it.el.offsetWidth;
      it.h = it.el.offsetHeight;
      it.x = it.ax;
      it.y = it.ay;
    });

    const pad = 2;
    const gap = 3;
    const clamp = (it) => {
      it.x = Math.max(pad + it.w / 2, Math.min(it.x, W - pad - it.w / 2));
      it.y = Math.max(pad + it.h / 2, Math.min(it.y, H - pad - it.h / 2));
    };
    items.forEach(clamp);
    const overlaps = (a, b) =>
      Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap;

    for (let iter = 0; iter < 400; iter++) {
      let moved = false;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i], b = items[j];
          if (!overlaps(a, b)) continue;
          moved = true;
          let dx = b.x - a.x, dy = b.y - a.y;
          if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) { dy = (i % 2 ? 1 : -1) * 0.5; dx = 0.3; }
          const ox = (a.w + b.w) / 2 + gap - Math.abs(dx);
          const oy = (a.h + b.h) / 2 + gap - Math.abs(dy);
          if (oy <= ox) {
            const push = oy / 2 + 0.05;
            const dir = dy >= 0 ? 1 : -1;
            a.y -= dir * push; b.y += dir * push;
          } else {
            const push = ox / 2 + 0.05;
            const dir = dx >= 0 ? 1 : -1;
            a.x -= dir * push; b.x += dir * push;
          }
          clamp(a); clamp(b);
        }
      }
      if (iter % 4 === 3) {
        items.forEach((it) => {
          const ox = it.x, oy = it.y;
          it.x += (it.ax - it.x) * 0.08;
          it.y += (it.ay - it.y) * 0.08;
          clamp(it);
          if (items.some((o) => o !== it && overlaps(it, o))) { it.x = ox; it.y = oy; }
        });
      }
      if (!moved && iter > 8) break;
    }

    // Last resort (very crowded small screens): radial candidate positions around the anchor.
    const stillOverlapping = (it) => items.some((o) => o !== it && overlaps(it, o));
    for (let pass = 0; pass < 3; pass++) {
      let any = false;
      items.forEach((it) => {
        if (!stillOverlapping(it)) return;
        any = true;
        const ox = it.x, oy = it.y;
        let bestPos = null;
        for (let r = 6; r <= Math.max(W, H) && !bestPos; r += 5) {
          for (let k = 0; k < 24; k++) {
            const ang = (k / 24) * Math.PI * 2;
            it.x = it.ax + Math.cos(ang) * r;
            it.y = it.ay + Math.sin(ang) * r;
            clamp(it);
            if (!stillOverlapping(it)) { bestPos = [it.x, it.y]; break; }
          }
        }
        if (bestPos) { it.x = bestPos[0]; it.y = bestPos[1]; } else { it.x = ox; it.y = oy; }
      });
      if (!any) break;
    }

    leadersSvg.innerHTML = "";
    leadersSvg.setAttribute("viewBox", "0 0 " + W + " " + H);
    items.forEach((it) => {
      it.el.style.transform = "translate(" + (it.x - it.w / 2).toFixed(1) + "px, " + (it.y - it.h / 2).toFixed(1) + "px)";
      const inside = Math.abs(it.ax - it.x) <= it.w / 2 && Math.abs(it.ay - it.y) <= it.h / 2;
      const dist = Math.hypot(it.ax - it.x, it.ay - it.y);
      if (!inside && dist > 6) {
        const vx = it.ax - it.x, vy = it.ay - it.y;
        const sx = vx !== 0 ? (it.w / 2 + 1) / Math.abs(vx) : Infinity;
        const sy = vy !== 0 ? (it.h / 2 + 1) / Math.abs(vy) : Infinity;
        const sc = Math.min(sx, sy, 1);
        const line = document.createElementNS(SVG_NS, "line");
        line.setAttribute("x1", it.ax.toFixed(1));
        line.setAttribute("y1", it.ay.toFixed(1));
        line.setAttribute("x2", (it.x + vx * sc).toFixed(1));
        line.setAttribute("y2", (it.y + vy * sc).toFixed(1));
        leadersSvg.appendChild(line);
        const dot = document.createElementNS(SVG_NS, "circle");
        dot.setAttribute("cx", it.ax.toFixed(1));
        dot.setAttribute("cy", it.ay.toFixed(1));
        dot.setAttribute("r", "1.6");
        leadersSvg.appendChild(dot);
      }
    });
    if (hoverIso && labelsLayer.querySelector('.world-country-label[data-iso="' + hoverIso + '"]') && hoverTip) hideHoverTip();
  }

  // --- Zoom + pan (28/12/2026, Alexandre): wheel / two-finger pinch zoom (1x..8x) anchored at the pointer or
  // pinch centre; drag with the mouse or one finger pans while zoomed, kept inside the map frame. At 1x the
  // wheel outwards and a one-finger drag keep scrolling the page (touch-action: pan-y). Double click / double
  // tap returns to 1x. A drag never selects a country (5 px threshold). No new visible controls.
  const ZOOM_MIN = 1;
  const ZOOM_MAX = 8;
  const DRAG_THRESHOLD = 5;       // px before a press becomes a drag
  const DOUBLE_TAP_MS = 320;
  const view = { k: 1, tx: 0, ty: 0 };
  let zoomLayer = null;
  let zoomBound = false;
  const activePointers = new Map();
  let dragState = null;           // one-pointer press / pan
  let pinchState = null;          // two-finger pinch
  let suppressClick = false;      // the click that follows a drag / pinch / double tap is ignored
  let pinnedBeforePress = "";     // selection before the first press of a possible double click / tap
  let pinnedCountryBeforePress = null;
  let mapGestureMoved = false;    // a drag ending outside the map must not dismiss the popup
  let lastTapAt = -Infinity;
  let lastTapX = 0, lastTapY = 0;
  let lastMouseClickAt = -Infinity;
  let lastHoverEvent = null;

  // While zoomed, extend the SVG viewport to the whole frame, keeping the same coordinate system.
  // The wrapper retains its original height; at 1x the SVG returns to normal flow.
  let frameExpansion = null;

  function expandMapFrame() {
    const svg = svgEl();
    if (!svg || !mapWrap || frameExpansion) return;
    const wr = mapWrap.getBoundingClientRect();
    const ctm = svg.getScreenCTM();
    if (!ctm || !wr.width || !wr.height) return;
    const cs = getComputedStyle(mapWrap);
    const n = (v) => parseFloat(v) || 0;
    const sx = n(cs.width) ? wr.width / n(cs.width) : 1;
    const sy = n(cs.height) ? wr.height / n(cs.height) : 1;
    const inv = ctm.inverse();
    const a = new DOMPoint(wr.left + n(cs.borderLeftWidth) * sx, wr.top + n(cs.borderTopWidth) * sy).matrixTransform(inv);
    const b = new DOMPoint(wr.right - n(cs.borderRightWidth) * sx, wr.bottom - n(cs.borderBottomWidth) * sy).matrixTransform(inv);
    if (!(b.x > a.x && b.y > a.y)) return;
    frameExpansion = {
      base: mapViewBox(),
      frame: { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y },
      viewBox: svg.getAttribute("viewBox"),
      preserveAspectRatio: svg.getAttribute("preserveAspectRatio"),
      wrapHeight: mapWrap.style.getPropertyValue("height"),
      wrapPriority: mapWrap.style.getPropertyPriority("height"),
    };
    mapWrap.style.setProperty("height", cs.height);
    mapWrap.classList.add("is-map-expanded");
    svg.setAttribute("viewBox", [a.x, a.y, b.x - a.x, b.y - a.y].map((v) => v.toFixed(5)).join(" "));
    svg.setAttribute("preserveAspectRatio", "none");
  }

  function collapseMapFrame() {
    if (!frameExpansion) return;
    const svg = svgEl();
    const saved = frameExpansion;
    frameExpansion = null;
    if (svg) {
      svg.setAttribute("viewBox", saved.viewBox);
      if (saved.preserveAspectRatio === null) svg.removeAttribute("preserveAspectRatio");
      else svg.setAttribute("preserveAspectRatio", saved.preserveAspectRatio);
    }
    mapWrap.classList.remove("is-map-expanded");
    if (saved.wrapHeight) mapWrap.style.setProperty("height", saved.wrapHeight, saved.wrapPriority);
    else mapWrap.style.removeProperty("height");
  }

  function mapViewBox() {
    if (frameExpansion) return frameExpansion.base;
    const svg = svgEl();
    const vb = svg && svg.viewBox && svg.viewBox.baseVal;
    if (vb && vb.width && vb.height) return { x: vb.x, y: vb.y, w: vb.width, h: vb.height };
    return { x: 0, y: 0, w: W, h: 388.9 };
  }

  function ensureZoomLayer() {
    const svg = svgEl();
    if (!svg) return null;
    if (zoomLayer && zoomLayer.isConnected && svg.contains(zoomLayer)) return zoomLayer;
    zoomLayer = svg.querySelector(":scope > .world-zoom-layer");
    if (!zoomLayer) {
      zoomLayer = document.createElementNS(SVG_NS, "g");
      zoomLayer.setAttribute("class", "world-zoom-layer");
      Array.from(svg.childNodes).forEach((n) => {
        if (n.nodeType === 1 && n.nodeName.toLowerCase() === "defs") return;
        zoomLayer.appendChild(n);
      });
      svg.appendChild(zoomLayer);
    }
    return zoomLayer;
  }

  // Client px -> SVG user units of the untransformed root <svg>.
  function clientToSvg(clientX, clientY) {
    const svg = svgEl();
    const ctm = svg && svg.getScreenCTM();
    if (!ctm) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function clampView(v = view) {
    const vb = mapViewBox();
    if (v.k <= ZOOM_MIN + 1e-4) { v.k = ZOOM_MIN; v.tx = 0; v.ty = 0; return; }
    v.k = Math.min(ZOOM_MAX, v.k);
    const frame = frameExpansion ? frameExpansion.frame : vb;
    // Cover the whole frame when the zoomed map is large enough. At smaller zooms
    // (the mobile PWA frame is tall), keep the smaller map inside the frame.
    const axis = (t, start, size, fStart, fSize) => {
      const a = fStart - v.k * start;
      const b = fStart + fSize - v.k * (start + size);
      return Math.min(Math.max(a, b), Math.max(Math.min(a, b), t));
    };
    v.tx = axis(v.tx, vb.x, vb.w, frame.x, frame.w);
    v.ty = axis(v.ty, vb.y, vb.h, frame.y, frame.h);
  }

  function applyView() {
    const svg = svgEl();
    const layer = ensureZoomLayer();
    if (!svg || !layer) return;
    if (view.k > ZOOM_MIN + 1e-4) expandMapFrame();
    else if (!zoomAnimation) collapseMapFrame();
    clampView();
    if (view.k === 1) layer.removeAttribute("transform");
    else layer.setAttribute("transform", "translate(" + view.tx.toFixed(3) + " " + view.ty.toFixed(3) + ") scale(" + view.k.toFixed(4) + ")");
    // Keep the selection hatch the same size on screen while zoomed.
    const pat = svg.querySelector("#wl-hatch");
    if (pat) pat.setAttribute("patternTransform", "rotate(45)" + (view.k === 1 ? "" : " scale(" + (1 / view.k).toFixed(4) + ")"));
    const zoomed = view.k > 1;
    svg.dataset.zoom = view.k.toFixed(3);
    if (mapWrap) {
      mapWrap.classList.toggle("is-zoomed", zoomed);
      mapWrap.style.touchAction = zoomed ? "none" : "pan-y";
    }
    scheduleLabels();
    refreshHoverAfterView();
  }

  // Zoom so that the map point under (clientX, clientY) stays under it.
  function zoomAtClient(clientX, clientY, nextK) {
    const p = clientToSvg(clientX, clientY);
    if (!p) return;
    nextK = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextK));
    if (Math.abs(nextK - view.k) < 1e-6) return;
    const cx = (p.x - view.tx) / view.k;
    const cy = (p.y - view.ty) / view.k;
    view.k = nextK;
    view.tx = p.x - cx * view.k;
    view.ty = p.y - cy * view.k;
    applyView();
  }

  // Wheel, keyboard and reset transitions. Successive inputs accumulate on the target;
  // every new segment starts from the currently displayed view, without jumps.
  const ZOOM_STEP = 1.12;
  const ZOOM_DURATION = 180;
  let zoomAnimation = null;

  function cancelZoomAnimation() {
    if (!zoomAnimation) return;
    cancelAnimationFrame(zoomAnimation.raf);
    zoomAnimation = null;
    if (view.k <= 1) collapseMapFrame();
  }

  function animateViewTo(target) {
    const to = { ...target };
    if (to.k <= ZOOM_MIN + 1e-4) { to.k = 1; to.tx = 0; to.ty = 0; }
    else {
      expandMapFrame();
      clampView(to);
    }
    if (zoomAnimation) cancelAnimationFrame(zoomAnimation.raf);
    zoomAnimation = null;

    const from = { k: view.k, tx: view.tx, ty: view.ty };
    const finish = () => {
      zoomAnimation = null;
      view.k = to.k; view.tx = to.tx; view.ty = to.ty;
      applyView();
    };
    if (reduceMotion() || typeof requestAnimationFrame !== "function") { finish(); return; }
    const anim = { to, start: performance.now(), raf: 0 };
    zoomAnimation = anim;
    const tick = (now) => {
      if (zoomAnimation !== anim) return;
      const progress = Math.min(1, Math.max(0, (now - anim.start) / ZOOM_DURATION));
      if (progress >= 1 || reduceMotion()) { finish(); return; }
      const e = 1 - Math.pow(1 - progress, 3);
      // Interpolating scale and translation together keeps the point under the pointer fixed.
      view.k = from.k + (to.k - from.k) * e;
      view.tx = from.tx + (to.tx - from.tx) * e;
      view.ty = from.ty + (to.ty - from.ty) * e;
      applyView();
      if (zoomAnimation === anim) anim.raf = requestAnimationFrame(tick);
    };
    anim.raf = requestAnimationFrame(tick);
  }

  function smoothZoomAtClient(clientX, clientY, factor) {
    const p = clientToSvg(clientX, clientY);
    if (!p) return;
    const fromTarget = zoomAnimation ? zoomAnimation.to.k : view.k;
    const nextK = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, fromTarget * factor));
    if (Math.abs(nextK - fromTarget) < 1e-6) return;
    // Anchor the transition to the map point currently under the pointer.
    const cx = (p.x - view.tx) / view.k;
    const cy = (p.y - view.ty) / view.k;
    animateViewTo({ k: nextK, tx: p.x - cx * nextK, ty: p.y - cy * nextK });
  }

  function animateResetZoom() {
    if (!zoomAnimation && view.k === 1 && view.tx === 0 && view.ty === 0) return;
    animateViewTo({ k: 1, tx: 0, ty: 0 });
  }

  function resetZoom() {
    cancelZoomAnimation();
    if (view.k === 1 && view.tx === 0 && view.ty === 0) { collapseMapFrame(); return; }
    view.k = 1; view.tx = 0; view.ty = 0;
    applyView();
  }

  function panBySvg(dx, dy) {
    if (view.k <= 1) return;
    cancelZoomAnimation();
    view.tx += dx;
    view.ty += dy;
    applyView();
  }

  // After zoom/pan the country under a resting pointer may change: keep the tooltip in sync.
  function refreshHoverAfterView() {
    if (pinnedCountry) { showPinnedTip(); return; }
    if (!lastHoverEvent || !hoverTip || dragState && dragState.active || pinchState) return;
    if (!(window.matchMedia && window.matchMedia("(hover: hover)").matches)) return;
    const { x, y } = lastHoverEvent;
    const el = document.elementFromPoint(x, y);
    const svg = svgEl();
    const p = el && svg && svg.contains(el) ? el.closest(".world-countries path") : null;
    if (p) moveHoverTip({ clientX: x, clientY: y }, p);
    else hideHoverTip();
  }

  function restorePinnedSelection(pinned) {
    const svg = svgEl();
    if (!pinned) {
      pinnedCountry = null;
      syncCountryHatch();
      clearTip();
      delete detail.dataset.pinned;
      setActive(null);
      if (svg) svg.querySelectorAll(".world-countries path.is-active").forEach((c) => c.classList.remove("is-active"));
      scheduleLabels();
      return;
    }
    if (pinned.startsWith("country:")) {
      // Desativado em 29/12/2026, a pedido do Alexandre: clique/toque em um país mostra só o popup daquele país,
      // sem hachura nem etiquetas de todos os países da mesma língua. Os botões de idioma continuam iguais.
      // const iso = pinned.slice(8);
      // const p = svg && svg.querySelector('.world-countries path[data-iso="' + iso + '"]');
      // const langs = langsForCountry(iso);
      // setActive(langs.length ? langs[0] : null, true);
      // if (p) showCountryDetail(p);
      // detail.dataset.pinned = pinned;
      // scheduleLabels();
      // return;
      const iso = pinned.slice(8);
      const p = svg && svg.querySelector('.world-countries path[data-iso="' + iso + '"]');
      pinnedCountry = null;
      setActive(null);
      clearCountryLabels();
      if (p) showCountryDetail(p);
      detail.dataset.pinned = pinned;
      pinnedCountry = pinnedCountryBeforePress;
      syncCountryHatch();
      clearTip();
      if (pinnedCountry) showPinnedTip();
      scheduleLabels();
      return;
    }
    setActive(pinned, true);
    detail.dataset.pinned = pinned;
    scheduleLabels();
  }

  function currentPinned() {
    return (detail && detail.dataset.pinned) || "";
  }

  function bindZoomPan() {
    const svg = svgEl();
    if (!svg || zoomBound) return;
    zoomBound = true;
    ensureZoomLayer();
    bindMapFrameResize();
    if (mapWrap) {
      mapWrap.style.touchAction = "pan-y";
      if (!mapWrap.hasAttribute("tabindex")) mapWrap.setAttribute("tabindex", "0");
    }
    applyView();

    svg.addEventListener("wheel", (e) => {
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 100 / 3;
      else if (e.deltaMode === 2) dy *= 400;
      if (!dy) return;
      const zoomIn = dy < 0;
      const targetK = zoomAnimation ? zoomAnimation.to.k : view.k;
      const atLimit = (targetK <= ZOOM_MIN + 1e-4 && !zoomIn) || (targetK >= ZOOM_MAX - 1e-4 && zoomIn);
      if (atLimit && !e.ctrlKey) return;          // let the page (or modal) scroll
      e.preventDefault();                         // also stops browser zoom on trackpad pinch (ctrl+wheel)
      if (atLimit) return;
      // Trackpad pinch arrives as ctrl+wheel with small deltas: make it a bit more responsive.
      const speed = e.ctrlKey ? 0.005 : Math.log(ZOOM_STEP) / 100;
      const factor = Math.exp(-Math.max(-10000, Math.min(10000, dy)) * speed);
      smoothZoomAtClient(e.clientX, e.clientY, factor);
    }, { passive: false });

    let touchGesture = null;
    let blockPinchClick = false;
    const mapTouches = new Set();

    document.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary && e.pointerType !== "mouse") return;
      blockPinchClick = false;
      if (e.pointerType === "touch" && e.isPrimary) {
        // A primary touch starts a new sequence: discard anything left by an interrupted gesture.
        touchGesture = null;
        mapTouches.clear();
        for (const [id, pt] of activePointers) if (pt.type === "touch") activePointers.delete(id);
      }
    }, true);

    svg.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.pointerType === "touch" && touchGesture) return;
      if (e.pointerType === "touch" && e.isPrimary && activePointers.size === 0) {
        pinchState = null;
        dragState = null;
      }
      activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
      if (activePointers.size === 1) {
        suppressClick = false;
        const now = performance.now();
        const continuingPair = (e.pointerType !== "mouse" && now - lastTapAt <= DOUBLE_TAP_MS) ||
          (e.pointerType === "mouse" && now - lastMouseClickAt <= 500);
        mapGestureMoved = false;
        if (!continuingPair) {
          pinnedBeforePress = currentPinned();
          pinnedCountryBeforePress = pinnedCountry;
        }
        dragState = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, active: false, type: e.pointerType, moved: false };
      } else if (activePointers.size === 2) {
        cancelZoomAnimation();
        const [a, b] = Array.from(activePointers.values());
        const c = clientToSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
        pinchState = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, k0: view.k, c0: c, content: null };
        if (c) pinchState.content = { x: (c.x - view.tx) / view.k, y: (c.y - view.ty) / view.k };
        if (dragState) dragState.active = false;
        dragState = null;
        suppressClick = true;
        mapGestureMoved = true;
        hideHoverTip();
        mapWrap && mapWrap.classList.remove("is-panning");
      }
    });

    svg.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch" && touchGesture) return;
      if (e.pointerType !== "touch") lastHoverEvent = { x: e.clientX, y: e.clientY };
      const tracked = activePointers.get(e.pointerId);
      if (!tracked) return;
      tracked.x = e.clientX;
      tracked.y = e.clientY;
      if (pinchState && activePointers.size >= 2) {
        const [a, b] = Array.from(activePointers.values());
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const c = clientToSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
        if (!c || !pinchState.content) return;
        // Pinch zooms around the moving centre, so two fingers also pan.
        view.k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinchState.k0 * (d / pinchState.d0)));
        view.tx = c.x - pinchState.content.x * view.k;
        view.ty = c.y - pinchState.content.y * view.k;
        applyView();
        return;
      }
      if (!dragState || dragState.id !== e.pointerId) return;
      const dist = Math.hypot(e.clientX - dragState.x0, e.clientY - dragState.y0);
      if (dist > DRAG_THRESHOLD) { dragState.moved = true; mapGestureMoved = true; }
      if (!dragState.active) {
        if (dist <= DRAG_THRESHOLD || view.k <= 1) return;
        dragState.active = true;
        suppressClick = true;
        hideHoverTip();
        mapWrap && mapWrap.classList.add("is-panning");
        try { svg.setPointerCapture(e.pointerId); } catch {}
      }
      const a = clientToSvg(dragState.x, dragState.y);
      const b = clientToSvg(e.clientX, e.clientY);
      dragState.x = e.clientX;
      dragState.y = e.clientY;
      if (a && b) panBySvg(b.x - a.x, b.y - a.y);
      if (e.cancelable && dragState.type !== "touch") e.preventDefault();
    });

    const endPointer = (e) => {
      if (e.pointerType === "touch" && touchGesture) return;
      const wasTracked = activePointers.delete(e.pointerId);
      if (!wasTracked) return;
      if (pinchState) {
        if (activePointers.size < 2) {
          pinchState = null;
          suppressClick = true;
          // One finger left after a pinch: continue as a pan if still zoomed.
          if (activePointers.size === 1 && view.k > 1) {
            const [id, p] = Array.from(activePointers.entries())[0];
            dragState = { id, x0: p.x, y0: p.y, x: p.x, y: p.y, active: true, type: p.type, moved: true };
            mapWrap && mapWrap.classList.add("is-panning");
          }
        }
        return;
      }
      if (!dragState || dragState.id !== e.pointerId) return;
      const ds = dragState;
      dragState = null;
      mapWrap && mapWrap.classList.remove("is-panning");
      try { if (svg.hasPointerCapture && svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId); } catch {}
      if (e.type !== "pointercancel" && Math.hypot(e.clientX - ds.x0, e.clientY - ds.y0) > DRAG_THRESHOLD) {
        ds.moved = true;
        mapGestureMoved = true;
      }
      if (ds.active) { suppressClick = true; return; }
      if (ds.moved) {
        // Dragging more than 5 px never opens or closes a country popup, even at 1x.
        suppressClick = true;
        lastTapAt = -Infinity;
        hideHoverTip();
        return;
      }
      if (e.type === "pointercancel") return;
      // Double tap (touch / pen) returns to 1x and keeps the selection as it was before the first tap.
      if (ds.type !== "mouse" && !ds.moved) {
        const now = performance.now();
        if (now - lastTapAt <= DOUBLE_TAP_MS && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 30) {
          lastTapAt = -Infinity;
          suppressClick = true;
          animateResetZoom();
          restorePinnedSelection(pinnedBeforePress);
        } else {
          lastTapAt = now;
          lastTapX = e.clientX;
          lastTapY = e.clientY;
          pinnedBeforePress = currentPinned();
          pinnedCountryBeforePress = pinnedCountry;
        }
      }
    };
    svg.addEventListener("pointerup", endPointer);
    svg.addEventListener("pointercancel", endPointer);
    svg.addEventListener("pointerleave", () => { lastHoverEvent = null; });

    // Native touch events are independent of pointercancel: with touch-action pan-y, Chrome cancels
    // the first finger's pointer as soon as it moves vertically. The whole frame accepts two fingers,
    // including the empty area above and below the map at 1x in /world/.
    const touchSurface = mapWrap || svg;
    const mapTouchList = (e) => Array.from(e.touches || []).filter((t) => mapTouches.has(t.identifier));
    const stopTouchDefault = (e) => { if (e.cancelable) e.preventDefault(); };
    const touchDistance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);

    const startTouchPinch = (list) => {
      cancelZoomAnimation();
      const [a, b] = list;
      const c = clientToSvg((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      const d = touchDistance(a, b);
      touchGesture = { ids: [a.identifier, b.identifier], pan: null };
      // Always measure from the positions at the moment this pair is formed.
      pinchState = {
        d0: d >= 2 ? d : 0,
        k0: view.k,
        c0: c,
        content: c ? { x: (c.x - view.tx) / view.k, y: (c.y - view.ty) / view.k } : null,
      };
      for (const [id, pt] of activePointers) {
        if (pt.type !== "touch") continue;
        activePointers.delete(id);
        try { if (svg.hasPointerCapture && svg.hasPointerCapture(id)) svg.releasePointerCapture(id); } catch {}
      }
      dragState = null;
      suppressClick = true;
      blockPinchClick = true;
      mapGestureMoved = true;
      lastTapAt = -Infinity;
      hideHoverTip();
      if (mapWrap) mapWrap.classList.remove("is-panning");
    };

    (modal || touchSurface).addEventListener("touchstart", (e) => {
      const all = Array.from(e.touches || []);
      const alive = new Set(all.map((t) => t.identifier));
      for (const id of mapTouches) if (!alive.has(id)) mapTouches.delete(id);
      for (const t of Array.from(e.changedTouches || [])) {
        if (touchSurface.contains(t.target)) mapTouches.add(t.identifier);
      }
      let list = mapTouchList(e);
      // On phones the map is short: accept a partner finger that lands just above or below its frame.
      if (list.length === 1 && !touchGesture) {
        const r = touchSurface.getBoundingClientRect();
        const margin = 32;
        const partner = all.find((t) => !mapTouches.has(t.identifier) &&
          modal && !modal.hidden && modal.contains(t.target) &&
          !(t.target.closest && t.target.closest("button, a, input, select, textarea")) &&
          t.clientX >= r.left - margin && t.clientX <= r.right + margin &&
          t.clientY >= r.top - margin && t.clientY <= r.bottom + margin);
        if (partner) {
          mapTouches.add(partner.identifier);
          list = mapTouchList(e);
        }
      }
      if (list.length >= 2) {
        if (!touchGesture || !pinchState) startTouchPinch(list);
        stopTouchDefault(e);
      }
    }, { passive: false });

    document.addEventListener("touchmove", (e) => {
      if (!touchGesture) {
        // Recover if the second finger was only reported together with a movement.
        if (mapTouches.size >= 2) {
          const list = mapTouchList(e);
          if (list.length >= 2) startTouchPinch(list);
        }
        if (!touchGesture) return;
      }
      stopTouchDefault(e);
      const all = Array.from(e.touches || []);
      if (pinchState) {
        const a = all.find((t) => t.identifier === touchGesture.ids[0]);
        const b = all.find((t) => t.identifier === touchGesture.ids[1]);
        if (!a || !b) {
          const list = mapTouchList(e);
          if (list.length >= 2) startTouchPinch(list);
          return;
        }
        const d = touchDistance(a, b);
        if (!pinchState.d0) {
          if (d >= 2) startTouchPinch([a, b]);
          return;
        }
        const c = clientToSvg((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        if (!c || !pinchState.content) return;
        view.k = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pinchState.k0 * (d / pinchState.d0)));
        view.tx = c.x - pinchState.content.x * view.k;
        view.ty = c.y - pinchState.content.y * view.k;
        applyView();
        return;
      }
      const pan = touchGesture.pan;
      const t = pan && all.find((q) => q.identifier === pan.id);
      if (!t) return;
      const a = clientToSvg(pan.x, pan.y);
      const b = clientToSvg(t.clientX, t.clientY);
      pan.x = t.clientX;
      pan.y = t.clientY;
      if (a && b && view.k > 1) panBySvg(b.x - a.x, b.y - a.y);
    }, { passive: false });

    const endTouch = (e) => {
      const all = Array.from(e.touches || []);
      const alive = new Set(all.map((t) => t.identifier));
      for (const id of mapTouches) if (!alive.has(id)) mapTouches.delete(id);
      if (!touchGesture) return;
      stopTouchDefault(e);
      suppressClick = true;
      blockPinchClick = true;
      mapGestureMoved = true;
      lastTapAt = -Infinity;
      const list = all.filter((t) => mapTouches.has(t.identifier));
      if (!all.length || !list.length) {
        touchGesture = null;
        pinchState = null;
        dragState = null;
        mapTouches.clear();
        if (mapWrap) mapWrap.classList.remove("is-panning");
        return;
      }
      if (list.length >= 2) {
        if (!touchGesture.ids.every((id) => list.some((t) => t.identifier === id)) || !pinchState) startTouchPinch(list);
        return;
      }
      const t = list[0];
      pinchState = null;
      touchGesture.ids = [t.identifier];
      touchGesture.pan = { id: t.identifier, x: t.clientX, y: t.clientY };
      if (mapWrap) mapWrap.classList.toggle("is-panning", view.k > 1);
    };
    document.addEventListener("touchend", endTouch, { passive: false });
    document.addEventListener("touchcancel", endTouch, { passive: false });

    // No compatibility click from a multi-touch gesture may select a country or dismiss its popup.
    document.addEventListener("click", (e) => {
      if (!blockPinchClick || e.detail === 0) return;
      blockPinchClick = false;
      suppressClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);

    // Double click (mouse): back to 1x, keeping the selection as it was before the first click.
    svg.addEventListener("dblclick", (e) => {
      e.preventDefault();
      if (performance.now() - lastMouseClickAt > 600) return;
      animateResetZoom();
      restorePinnedSelection(pinnedBeforePress);
      suppressClick = false;
    });

    // Safari trackpad / touch gestures must not zoom the whole page over the map.
    (mapWrap || svg).addEventListener("gesturestart", (e) => e.preventDefault());

    if (mapWrap) {
      mapWrap.addEventListener("keydown", (e) => {
        if (e.target !== mapWrap || e.altKey || e.ctrlKey || e.metaKey) return;
        const r = svg.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const stepPx = Math.max(24, r.width * 0.12);
        const scale = (() => { const a = clientToSvg(0, 0), b = clientToSvg(stepPx, 0); return a && b ? b.x - a.x : 0; })();
        let handled = true;
        if (e.key === "+" || e.key === "=") smoothZoomAtClient(cx, cy, ZOOM_STEP);
        else if (e.key === "-" || e.key === "_") smoothZoomAtClient(cx, cy, 1 / ZOOM_STEP);
        else if (e.key === "0") animateResetZoom();
        else if (view.k > 1 && e.key === "ArrowLeft") panBySvg(scale, 0);
        else if (view.k > 1 && e.key === "ArrowRight") panBySvg(-scale, 0);
        else if (view.k > 1 && e.key === "ArrowUp") panBySvg(0, scale);
        else if (view.k > 1 && e.key === "ArrowDown") panBySvg(0, -scale);
        else handled = false;
        if (handled) e.preventDefault();
      });
    }
  }

  function bindMapFrameResize() {
    if (!mapWrap) return;
    let raf = 0;
    const refresh = () => {
      if (raf || !frameExpansion) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        if (!frameExpansion) return;
        collapseMapFrame();
        applyView();
      });
    };
    window.addEventListener("resize", refresh);
    window.addEventListener("resize", () => {
      requestAnimationFrame(() => {
        if (pinnedCountry && (showingPinnedTip || (hoverTip && hoverTip.hidden))) showPinnedTip();
      });
    });
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(refresh);
      ro.observe(mapWrap);
      if (mapWrap.parentElement) {
        ro.observe(mapWrap.parentElement);
        Array.from(mapWrap.parentElement.children).forEach((el) => {
          if (el !== mapWrap) ro.observe(el);
        });
      }
    }
  }

  function bindMap() {
    const svg = svgEl();
    if (!svg) return;
    if (typeof bindZoomPan === "function") bindZoomPan();
    svg.addEventListener("pointermove", (e) => {
      if (e.pointerType === "touch") return;
      if (dragState && dragState.active || pinchState) return;
      const p = e.target.closest(".world-countries path");
      if (p) { showCountryDetail(p); moveHoverTip(e, p); }
      else { restoreDetail(); hideHoverTip(); }
    });
    svg.addEventListener("pointerleave", () => {
      restoreDetail();
      hideHoverTip();
    });
    svg.addEventListener("click", (e) => {
      if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
      if (!e.pointerType || e.pointerType === "mouse") lastMouseClickAt = performance.now();
      const p = e.target.closest(".world-countries path");
      if (p) {
        const iso = p.getAttribute("data-iso");
        // Clicking/tapping the same pinned country again closes its popup.
        if (detail.dataset.pinned === "country:" + iso) {
          dismissCountrySelection();
          return;
        }
        // Desativado em 29/12/2026, a pedido do Alexandre: clique/toque em um país mostra só o popup daquele país,
        // sem hachura nem etiquetas de todos os países da mesma língua. Os botões de idioma continuam iguais.
        // const langs = langsForCountry(iso);
        // setActive(langs.length ? langs[0] : null, true);
        // showCountryDetail(p);
        // detail.dataset.pinned = `country:${iso}`;
        // scheduleLabels();
        pinnedCountry = null;
        setActive(null);
        svg.querySelectorAll(".world-countries path.is-active").forEach((c) => c.classList.remove("is-active"));
        clearCountryLabels();
        showCountryDetail(p);
        const announcement = document.createElement("span");
        announcement.className = "visually-hidden";
        announcement.textContent = ". " + countryTipName(p) + ": " + fmt(countryVisits(iso));
        detail.appendChild(announcement);
        detail.dataset.pinned = "country:" + iso;
        ensureMapOverlays();
        pinCountry(e, p);
        scheduleLabels();
      } else {
        dismissCountrySelection();
      }
    });
    // Outside the map, or on the empty background of its frame, dismiss only a clicked country.
    // Capture runs before language-pill handlers; their own language selection remains unchanged.
    document.addEventListener("pointerdown", (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (!path.includes(svg)) mapGestureMoved = false;
    }, true);
    document.addEventListener("click", (e) => {
      if (!pinnedCountry) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.includes(svg)) return;
      if (mapGestureMoved) { mapGestureMoved = false; return; }
      dismissCountrySelection();
    }, true);
  }

  // Short pill labels for the map modal (21/12/2026): long names such as "Simplified Chinese",
  // "Traditional Chinese" and "Norwegian Bokmål" were cut with an ellipsis on narrow phones.
  // The qualifier ("simplified"/"traditional") is abbreviated naturally in each UI language and
  // Norwegian Bokmål becomes just "Norwegian" (the site has a single Norwegian locale).
  // b.title / aria-label keep the full localized name.
  const PILL_SHORT_NAMES = {
    "zh-Hans": {
      "en": "Simp. Chinese", "pt-BR": "Chinês simp.", "pt-PT": "Chinês simp.", "es": "Chino simp.", "es-ES": "Chino simp.", "fr": "Chinois simp.",
      "de": "Chin. (vereinf.)", "it": "Cinese sempl.", "nl": "Chin. (vereenv.)", "ru": "Кит. (упрощ.)",
      "ar": "صينية مبسطة", "tr": "Basit. Çince", "pl": "Chiński uprosz.", "cs": "Čínština (zjedn.)",
      "da": "Forenk. kinesisk", "el": "Κινεζικά (απλ.)", "fi": "Kiina (yksink.)", "hu": "Egysz. kínai",
      "id": "Tionghoa (Sed.)", "nb": "Forenk. kinesisk", "ro": "Chineză simpl.", "sv": "Förenkl. kinesiska",
      "uk": "Кит. (спрощ.)", "vi": "Trung (giản thể)"
    },
    "zh-Hant": {
      "en": "Trad. Chinese", "pt-BR": "Chinês trad.", "pt-PT": "Chinês trad.", "es": "Chino trad.", "es-ES": "Chino trad.", "fr": "Chinois trad.",
      "de": "Chin. (trad.)", "it": "Cinese trad.", "nl": "Chinees (trad.)", "ru": "Кит. (трад.)",
      "ar": "صينية تقليدية", "tr": "Gelen. Çince", "pl": "Chiński trad.", "cs": "Čínština (trad.)",
      "da": "Trad. kinesisk", "el": "Κινεζικά (παρ.)", "fi": "Kiina (perint.)", "hu": "Hagy. kínai",
      "id": "Tionghoa (Trad.)", "ms": "Cina Trad.", "nb": "Trad. kinesisk", "ro": "Chineză trad.",
      "sv": "Trad. kinesiska", "uk": "Кит. (трад.)", "vi": "Trung (phồn thể)"
    }
  };
  // Regional siblings on the pills: "Português" (pt-BR, as before) and "Português (PT)", "Espanhol" and "Espanhol (ES)".
  // The flag and the title (full name) tell them apart.
  const PILL_REGIONS = { "pt-BR": "", "pt-PT": " (PT)", "es-ES": " (ES)" };
  function baseLangName(ui, base) {
    try {
      const dn = new Intl.DisplayNames([ui, "en"], { type: "language", fallback: "none" });
      const s = dn.of(base);
      if (s && s.toLowerCase() !== base) return s.charAt(0).toLocaleUpperCase(ui) + s.slice(1);
    } catch {}
    return "";
  }
  function pillLangName(code) {
    const ui = uiLang();
    const region = PILL_REGIONS[code];
    const regional = region === undefined ? "" : baseLangName(ui, code.split("-")[0]);
    const full = regional ? regional + region : langName(code);
    if (code === "nb") {
      const s = baseLangName(ui, "no");
      return s && s.length < full.length ? s : full;
    }
    const table = PILL_SHORT_NAMES[code];
    if (table && table[ui]) return table[ui];
    // Vietnamese prefixes almost every language with "Tiếng" ("Tiếng Bồ Đào Nha"); drop it on the pills.
    if (ui === "vi" && /^Tiếng\s+\S/.test(full)) {
      const s = full.replace(/^Tiếng\s+/, "");
      return s.charAt(0).toLocaleUpperCase(ui) + s.slice(1);
    }
    return full;
  }

  // Width (px) of a pill label in the current pill font, measured on a canvas.
  let measureCtx = null;
  function makePillMeasurer() {
    const probe = langsBox.querySelector(".wl-name") || langsBox;
    const cs = getComputedStyle(probe);
    if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d");
    const ctx = measureCtx;
    if (ctx) ctx.font = [cs.fontStyle, cs.fontWeight, cs.fontSize, cs.fontFamily].join(" ");
    const cache = {};
    return (text) => {
      if (cache[text] !== undefined) return cache[text];
      let w = text.length * 6.5;
      try { if (ctx) w = ctx.measureText(text).width; } catch {}
      cache[text] = w;
      return w;
    };
  }

  // Near-tie bands + long/short mixing (21/12/2026).
  // "sorted" is already ordered by visits (displayed language visits, descending). Languages whose visit
  // counts are exactly equal form a band; bands stay in descending visit order.
  // Inside a band the languages may be reordered so that each visual row of 3 mixes long and short names.
  // Rows are filled left to right; for each row the subset of the current band that brings the row's total
  // label width closest to an even share of all remaining labels is chosen, which pairs long names with
  // short ones and keeps every row's total similar. Ties keep the original visit/alphabetical order.
  function arrangeBands(sorted, scoreOf, widthOf) {
    const PER_ROW = 3;
    const bands = [];
    for (const item of sorted) {
      const band = bands[bands.length - 1];
      const s = scoreOf(item);
      if (band) {
        const a = band.score;
        const exact = s.cs === a.cs && s.ls === a.ls;
        // Only exact ties share a band (23/12/2026): near-equal counts are no longer mixed, so a language with
        // fewer visits never appears before one with more visits.
        if (exact) { band.items.push(item); continue; }
      }
      bands.push({ score: s, items: [item] });
    }
    const out = [];
    let bi = 0;
    let remainingSum = sorted.reduce((a, c) => a + widthOf(c), 0);
    let remainingCount = sorted.length;
    while (bi < bands.length) {
      let slots = PER_ROW;
      const rowItems = [];
      while (slots > 0 && bi < bands.length) {
        const pool = bands[bi].items;
        const k = Math.min(slots, pool.length);
        const target = remainingCount ? (remainingSum / remainingCount) * PER_ROW : 0;
        const chosen = k === pool.length ? pool.slice() : bestSubset(pool, k, rowItems, slots, bi, bands, widthOf, target);
        chosen.forEach((c) => {
          rowItems.push(c);
          pool.splice(pool.indexOf(c), 1);
          remainingSum -= widthOf(c);
          remainingCount--;
        });
        slots -= k;
        if (!pool.length) bi++;
      }
      rowItems.forEach((c) => out.push(c));
    }
    return out;
  }

  // Choose k items from pool for the current row: the subset whose row total (counting the pills already in
  // the row and, when the row continues into later bands, the average width of those bands) is closest to
  // an even share of the remaining labels.
  function bestSubset(pool, k, rowItems, slots, bi, bands, widthOf, target) {
    const base = rowItems.reduce((a, c) => a + widthOf(c), 0);
    const after = slots - k;
    let ahead = 0;
    if (after > 0) {
      let left = after;
      for (let j = bi + 1; j < bands.length && left > 0; j++) {
        const b = bands[j].items;
        const avg = b.reduce((a, c) => a + widthOf(c), 0) / b.length;
        const take = Math.min(left, b.length);
        ahead += avg * take;
        left -= take;
      }
    }
    let best = null;
    let bestScore = Infinity;
    const combine = (start, acc) => {
      if (acc.length === k) {
        const sum = acc.reduce((a, i) => a + widthOf(pool[i]), 0);
        const score = Math.abs(base + sum + ahead - target) + acc.reduce((a, i) => a + i, 0) * 1e-3;
        if (score < bestScore - 1e-9) { bestScore = score; best = acc.slice(); }
        return;
      }
      for (let i = start; i < pool.length; i++) {
        acc.push(i);
        combine(i + 1, acc);
        acc.pop();
      }
    };
    combine(0, []);
    return best.map((i) => pool[i]);
  }

  function renderLangPills() {
    langsBox.innerHTML = "";
    const total = totalVisits();
    langsBox.classList.toggle("has-counts", total > 0);
    // Order by most visits first (23/12/2026, Alexandre): primary key is ALWAYS the visit count shown on the pill
    // (langVisits, stats.languages), descending, on every page language (the page language is never pinned first).
    // Ties (including 0-visit languages) keep a deterministic order: localized name alphabetically.
    // Rows hold 3 pills each; only languages with exactly equal counts may swap places to mix long and short
    // names (see arrangeBands), so the displayed counts always read strictly descending.
    const langScore = (code) => langVisits(code);
    const ui = uiLang();
    const byVisits = languages.slice().sort((a, b) =>
      (langScore(b.code) - langScore(a.code)) ||
      langName(a.code).localeCompare(langName(b.code), ui, { sensitivity: "base" }) ||
      a.code.localeCompare(b.code));
    const measure = makePillMeasurer();
    const ordered = arrangeBands(byVisits,
      (l) => ({ cs: langScore(l.code), ls: langScore(l.code) }),
      (l) => measure(pillLangName(l.code)));
    let row = null;
    ordered.forEach((l, idx) => {
      if (idx % 3 === 0) {
        row = document.createElement("div");
        row.className = "world-lang-row";
        langsBox.appendChild(row);
      }
      const b = document.createElement("button");
      b.type = "button";
      b.className = "world-lang-pill";
      b.setAttribute("data-lang", l.code);
      const flag = makeFlagEl(l.flag);
      const name = document.createElement("span");
      name.className = "wl-name";
      name.textContent = pillLangName(l.code);
      b.title = langName(l.code);
      if (name.textContent !== b.title) b.setAttribute("aria-label", b.title);
      if (flag) b.appendChild(flag);
      b.appendChild(name);
      if (total > 0) {
        const c = document.createElement("span");
        c.className = "wl-count";
        c.textContent = fmt(langVisits(l.code));
        b.appendChild(c);
      }
      // Hover/focus previews without dropping the pinned choice; a second click on the pinned pill clears it.
      const activate = () => setActive(l.code, false, true);
      b.addEventListener("pointerenter", activate);
      b.addEventListener("focus", activate);
      b.addEventListener("click", () => {
        if (detail.dataset.pinned === l.code) {
          delete detail.dataset.pinned;
          setActive(null);
          b.setAttribute("aria-pressed", "false");
          return;
        }
        setActive(l.code, true);
      });
      b.setAttribute("aria-pressed", "false");
      row.appendChild(b);
    });
    langsBox.onpointerleave = () => { restoreDetail(); };
  }

  // "Updated" stamp: date + HH:MM in the visitor's local time when the live file carries updatedAtIso
  // (e.g. "2026-12-21T12:00:23Z"). Date-only data (fallback /data/world-stats.json) shows the date alone,
  // never a made-up 00:00.
  function formatUpdated(st) {
    const iso = st && typeof st.updatedAtIso === "string" ? st.updatedAtIso : "";
    if (/\dT\d{2}:\d{2}/.test(iso)) {
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) {
        const p2 = (n) => String(n).padStart(2, "0");
        return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
      }
    }
    const raw = String((st && st.updatedAt) || "");
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    return m ? `${m[1]} ${m[2]}` : raw;
  }

  function renderPrivacyUpdated(total) {
    const line = document.getElementById("world-privacy-updated");
    if (!line) return;
    if (stats && stats.updatedAt && total > 0) {
      line.textContent = `${t("world.updated")} ${formatUpdated(stats)}`;
      line.hidden = false;
    } else {
      line.textContent = "";
      line.hidden = true;
    }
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
    statsRow.lastElementChild.classList.add("world-stat-total");
    // Visits counter = hotspot (23/12/2026, Alexandre): click / tap / Enter / Space replays the
    // "latest additions" blink (7 times) and shows the list of countries that gained visits.
    statsRow.lastElementChild.setAttribute("role", "button");
    statsRow.lastElementChild.setAttribute("tabindex", "0");
    const visited = stats && stats.countries ? Object.keys(stats.countries).filter((k) => countryVisits(k) > 0) : [];
    renderCountriesStat(visited);
    // "Updated" stamp lives inside the (i) privacy popover, on its own line (21/12/2026).
    renderPrivacyUpdated(total);
    // Date always visible in the counters line (23/12/2026, Alexandre): day being played during playback,
    // otherwise the date + time of the last update.
    const dEl = document.createElement("span");
    dEl.className = "world-stat-date";
    dEl.textContent = currentDateText();
    if (dEl.textContent) statsRow.appendChild(dEl);
    applyStatsSlots();
    fitIdleStamp();
  }

  function regionName(iso) {
    try {
      const dn = new Intl.DisplayNames([uiLang(), "en"], { type: "region" });
      return dn.of(iso) || iso;
    } catch { return iso; }
  }

  // "{N} countries" is a toggle: hover (desktop), focus or tap opens a scrollable bubble listing the countries.
  function renderCountriesStat(visited) {
    const n = visited.length;
    const wrap = document.createElement("span");
    wrap.className = "world-stat-countries";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "world-countries-btn";
    btn.id = "world-countries-btn";
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", "world-countries-tip");
    const st = document.createElement("strong");
    st.textContent = fmt(n);
    btn.appendChild(st);
    btn.appendChild(document.createTextNode(unit(n, "countriesLabel")));
    wrap.appendChild(btn);
    statsRow.appendChild(wrap);
    const tip = document.createElement("div");
    tip.className = "world-tip world-countries-tip";
    tip.id = "world-countries-tip";
    tip.setAttribute("role", "region");
    tip.setAttribute("aria-label", unit(n, "countriesLabel"));
    const ul = document.createElement("ul");
    visited
      .map((iso) => ({ iso, v: countryVisits(iso), name: regionName(iso) }))
      .sort((a, b) => b.v - a.v || a.name.localeCompare(b.name, uiLang()))
      .forEach((c) => {
        const li = document.createElement("li");
        const nm = document.createElement("span");
        nm.className = "wc-name";
        nm.textContent = c.name;
        const ct = document.createElement("span");
        ct.className = "wc-count";
        ct.textContent = fmt(c.v);
        li.appendChild(nm);
        li.appendChild(ct);
        ul.appendChild(li);
      });
    tip.appendChild(ul);
    statsRow.appendChild(tip);
    if (!n) btn.disabled = true;
    bindTip(wrap, btn);
  }

  function setTipOpen(host, btn, open) {
    host.classList.toggle("is-open", open);
    if (btn) btn.setAttribute("aria-expanded", String(open));
    const tip = btn && document.getElementById(btn.getAttribute("aria-controls"));
    if (tip) tip.classList.toggle("is-open", open);
  }

  function closeTips(except) {
    if (!panel) return;
    panel.querySelectorAll(".world-info, .world-stat-countries").forEach((h) => {
      if (h === except) return;
      setTipOpen(h, h.querySelector("button"), false);
    });
  }

  function bindTip(host, btn) {
    const canHover = window.matchMedia && window.matchMedia("(hover: hover)").matches;
    const tipEl = document.getElementById(btn.getAttribute("aria-controls"));
    let hoverTimer = null;
    const show = () => { clearTimeout(hoverTimer); closeTips(host); setTipOpen(host, btn, true); };
    const hide = () => { hoverTimer = setTimeout(() => setTipOpen(host, btn, false), 160); };
    if (canHover) {
      [host, tipEl].forEach((el) => {
        if (!el) return;
        el.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") show(); });
        el.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") hide(); });
      });
    }
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = !host.classList.contains("is-open");
      closeTips(host);
      setTipOpen(host, btn, open);
    });
    btn.addEventListener("focus", () => { if (btn.matches(":focus-visible")) show(); });
    btn.addEventListener("blur", () => { if (!canHover) return; hide(); });
  }

  function focusables() {
    return Array.from(panel.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')).filter((el) => !el.disabled && el.offsetParent !== null);
  }

  async function open() {
    const seq = ++openSeq;
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.classList.add("world-modal-open");
    await loadData();
    if (seq !== openSeq || modal.hidden) return;   // closed while loading: don't render or start timers
    prepareMap();
    idleCompact = false;
    slotWidths = null;
    renderStats();
    renderLangPills();
    delete detail.dataset.pinned;
    newMode = "1h";
    setActive(null);
    updateNewWindow();
    fetchLog().then(() => { if (seq !== openSeq || modal.hidden || tl) return; lockIdleSlots(); fitIdleStamp(); });
    const closeBtn = panel.querySelector(".world-modal-close");
    (closeBtn || panel).focus();
    if (typeof gtag === "function") gtag("event", "world_map_open");
    scheduleRefresh();
  }

  function isMapHash() {
    const h = (window.location.hash || "").toLowerCase();
    return h === "#map" || h === "#mapa";
  }

  function close() {
    if (modal.hidden) return;
    clearPinnedCountry();
    openSeq++;
    clickPulseSeq++;
    clearRefreshTimers();   // zero background requests while the modal is closed
    pendingPulses.splice(0).forEach((fn) => fn());
    endWhatsNew();
    stopTimeline(true);   // closing the modal ends the playback cleanly and restores the live data
    resetZoom();          // next opening starts at 1x
    modal.hidden = true;
    document.body.classList.remove("world-modal-open");
    if (isMapHash() && window.history && typeof window.history.replaceState === "function") {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
  }

  function init() {
    modal = document.getElementById("world-modal");
    openBtn = document.getElementById("world-globe-btn");
    if (!modal || !openBtn) return;
    panel = modal.querySelector(".world-modal-panel");
    mapWrap = document.getElementById("world-map-wrap");
    detail = document.getElementById("world-detail");
    langsBox = document.getElementById("world-langs");
    statsRow = document.getElementById("world-stats-row");

    openBtn.addEventListener("click", open);
    playBtn = document.getElementById("world-play-btn");
    if (playBtn) playBtn.addEventListener("click", onPlayClick);
    // double click is handled through the two click events above; only stop text selection side effects
    if (playBtn) playBtn.addEventListener("dblclick", (e) => e.preventDefault());
    // Visits counter hotspot (23/12/2026, Alexandre)
    statsRow.addEventListener("click", (e) => {
      if (e.target.closest(".world-stat-total")) onVisitsHotspot();
    });
    statsRow.addEventListener("keydown", (e) => {
      const el = e.target.closest && e.target.closest(".world-stat-total");
      if (!el) return;
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        if (e.repeat) return;
        onVisitsHotspot();
      }
    });
    detail.addEventListener("click", (e) => {
      if (e.target.closest(".world-new-toggle")) toggleNewWindow();
    });
    const infoHost = document.getElementById("world-info");
    const infoBtn = document.getElementById("world-info-btn");
    if (infoHost && infoBtn) bindTip(infoHost, infoBtn);
    panel.addEventListener("click", (e) => {
      if (!e.target.closest(".world-info, .world-stat-countries, .world-tip")) closeTips(null);
    });
    modal.querySelectorAll("[data-world-close]").forEach((el) => el.addEventListener("click", close));
    document.addEventListener("keydown", (e) => {
      if (modal.hidden) return;
      if (e.key === "Escape") {
        e.preventDefault();
        if (panel.querySelector(".world-tip.is-open")) { closeTips(null); return; }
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
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible" || !modal || modal.hidden) return;
      if (Date.now() - statsFetchedAt < VISIBLE_MIN_GAP_MS) return;
      refreshStats().finally(scheduleRefresh);
    });
    window.addEventListener("tecnotarot:langchange", () => {
      if (modal.hidden) return;
      idleCompact = false;
      slotWidths = null;
      renderStats();
      renderLangPills();
      if (pinnedCountry) {
        applyCountryTooltips();
        restoreDetail();
        showPinnedTip();
      } else {
        setActive(activeLang, !!detail.dataset.pinned);
      }
      if (!tl) { lockIdleSlots(); fitIdleStamp(); }
      if (tl && !tl.loading) {
        setPlayState(playBtn ? playBtn.dataset.state : "idle");
        lockStatsSlots(tl.entries, tl.liveStats);
        showPlayDate(tl.shownDate || tl.entries[0].t);
        applyStatsSlots();
      }
    });
    window.addEventListener("hashchange", () => {
      if (isMapHash()) open();
      else if (!modal.hidden) close();
    });
    if (isMapHash()) open();
  }


  // --- Chronological timeline playback (23/12/2026, Alexandre) ---
  // Play button next to the (i): replays the hourly cumulative log from its first record to the latest,
  // at 24 fps on a single click, or one day per second on a double click, updating map colours, counters, countries and language pills, with the
  // date being played shown in the hint line. At the end (or when the modal closes) the current live data returns.
  const LOG_URL = "https://stats.tecnotarot.com/world-stats-log.json";
  const DAY_MS = 86400000;
  const MS_PER_DAY = 1000;           // playback speed: 2 seconds per day (23/12/2026, Alexandre: "dois segundos pra cada dia")
  const MIN_PLAY_MS = 4000;          // comfortable minimum when the log spans less than ~2.5 days
  const END_HOLD_MS = 900;           // hold the last played frame briefly before restoring the live data
  let playBtn = null;
  let logCache = null;               // in-memory cache after the first successful fetch
  let logHourly = null;              // all hourly records (fast mode: one hourly update per frame)
  let logPromise = null;
  let tl = null;                     // active playback state, null when idle

  function fetchLog() {
    if (logCache) return Promise.resolve(logCache);
    if (logPromise) return logPromise;
    logPromise = requestHourlyLog()
      .then((entries) => {
        logPromise = null;
        if (!entries || entries.length < 2) return null;
        logHourly = entries;   // every hourly record, used by the 24 fps fast mode (25/12/2026)
        // One frame per day (23/12/2026, Alexandre): keep only the last record of each UTC day,
        // so playback jumps from day to day with no intermediate hourly values.
        const byDay = new Map();
        entries.forEach((e) => byDay.set(new Date(e.t).toISOString().slice(0, 10), e));
        const daily = Array.from(byDay.values());
        if (daily.length < 2) return null;
        logCache = daily;
        return daily;
      })
      .catch(() => { logPromise = null; return null; });
    return logPromise;
  }

  function setPlayState(state) {
    if (!playBtn) return;
    playBtn.dataset.state = state;
    const playing = state === "playing" || state === "loading";
    const key = playing ? "world.pauseLabel" : "world.playLabel";
    const label = t(key);
    playBtn.setAttribute("aria-pressed", String(playing));
    if (typeof label === "string" && label !== key) {
      playBtn.setAttribute("aria-label", label);
      playBtn.setAttribute("title", label);
    }
    playBtn.setAttribute("data-i18n-aria", key);
    playBtn.setAttribute("data-i18n-title", key);
  }

  // Idle stamp (23/12/2026, Alexandre): outside playback the counters line shows the date + HH:MM of the
  // last update (world-stats.json updatedAtIso), in the page language and the visitor's local time.
  let idleCompact = false;
  function liveUpdatedDate() {
    const iso = stats && typeof stats.updatedAtIso === "string" ? stats.updatedAtIso : "";
    if (/\dT\d{2}:\d{2}/.test(iso)) {
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const raw = String((stats && stats.updatedAt) || "");
    const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? { dateOnly: true, y: +m[1], mo: +m[2], d: +m[3] } : null;
  }
  function formatIdleStamp(compact) {
    const d = liveUpdatedDate();
    if (!d) return "";
    try {
      if (d.dateOnly) {
        const dt = new Date(Date.UTC(d.y, d.mo - 1, d.d));
        return new Intl.DateTimeFormat(uiLang(), { day: compact ? "2-digit" : "numeric", month: compact ? "2-digit" : "short", year: "numeric", timeZone: "UTC" }).format(dt);
      }
      return formatStamp(d, compact);
    } catch {
      return d.dateOnly ? `${d.y}-${d.mo}-${d.d}` : d.toISOString().slice(0, 16).replace("T", " ");
    }
  }
  function currentDateText() {
    if (tl && !tl.loading && tl.shownDate) return formatPlayDate(tl.shownDate);
    return formatIdleStamp(idleCompact);
  }

  // Playback stamp (26/12/2026, Alexandre): the date never appears without a time during playback, and it
  // uses exactly the live stamp style (page language, visitor's local time, same Intl options).
  // - Fast mode (24 fps): date + round hour (:00) of that hourly record, in local time.
  // - Slow mode (one day per second): the UTC day being played + the round hour of the last live update,
  //   the same hour on every day ("as if going back to that hour of each day").
  function liveRoundHour() {
    const live = tl && tl.liveStats ? tl.liveStats : stats;
    const iso = live && typeof live.updatedAtIso === "string" ? live.updatedAtIso : "";
    if (/\dT\d{2}:\d{2}/.test(iso)) {
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) return d.getHours();
    }
    return 0;
  }
  function stampOptions(compact, withTime) {
    const o = { day: compact ? "2-digit" : "numeric", month: compact ? "2-digit" : "short", year: "numeric" };
    if (withTime) { o.hour = "2-digit"; o.minute = "2-digit"; o.hourCycle = "h23"; }
    return o;
  }
  // 24-hour time in every language (27/12/2026, Alexandre): 00:00–23:59, never AM/PM or 24:00.
  // Live view, both playback modes and the date-slot measurement all use this same formatter.
  const stampFormatters = new Map();
  function formatStamp(d, compact) {
    const lang = uiLang();
    const key = lang + (compact ? "|compact" : "|full");
    let f = stampFormatters.get(key);
    if (!f) {
      f = new Intl.DateTimeFormat(lang, stampOptions(compact, true));
      stampFormatters.set(key, f);
    }
    const parts = f.formatToParts(d);
    const h = parts.findIndex((x) => x.type === "hour");
    const m = parts.findIndex((x) => x.type === "minute");
    const p2 = (n) => String(n).padStart(2, "0");
    const time = p2(d.getHours()) + ":" + p2(d.getMinutes());
    if (h < 0 || m < 0) return f.format(d);
    const first = Math.min(h, m), last = Math.max(h, m);
    return parts.slice(0, first).filter((x) => x.type !== "dayPeriod").map((x) => x.value).join("") + time +
      parts.slice(last + 1).filter((x) => x.type !== "dayPeriod").map((x) => x.value).join("");
  }
  function slowPlayDate(ms) {
    const u = new Date(ms);
    return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), liveRoundHour(), 0, 0, 0);
  }
  function fastPlayDate(ms) {
    const d = new Date(ms);
    d.setMinutes(0, 0, 0);
    return d;
  }
  function formatPlayDate(ms) {
    try {
      if (tl && tl.fast) return formatStamp(fastPlayDate(ms), idleCompact);
      return formatStamp(slowPlayDate(ms), idleCompact);
    } catch {
      return new Date(ms).toISOString().slice(0, 10);
    }
  }

  // The date being played sits in the counters line above the map, right after the countries counter
  // (23/12/2026, Alexandre). #world-detail below the map keeps its normal hint text.
  // Fixed horizontal slots (23/12/2026, Alexandre): before playback, reserve for visits, countries and date
  // the width of their widest value (largest counts, singular/plural labels, every day label), so nothing
  // moves horizontally while the numbers and the date change. Numbers use tabular figures.
  let slotWidths = null;
  let measureBox = null;
  function measureWidth(sample, like) {
    if (!measureBox) {
      measureBox = document.createElement("span");
      measureBox.setAttribute("aria-hidden", "true");
      measureBox.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;inset-inline-start:-9999px;top:0;";
      document.body.appendChild(measureBox);
    }
    const cs = getComputedStyle(like);
    measureBox.style.font = cs.font;
    measureBox.style.fontVariantNumeric = "tabular-nums";
    measureBox.style.letterSpacing = cs.letterSpacing;
    measureBox.innerHTML = "";
    measureBox.appendChild(sample);
    return measureBox.getBoundingClientRect().width;
  }
  function statSample(value, label, strongLike) {
    const s = document.createElement("span");
    const st = document.createElement("strong");
    const sc = getComputedStyle(strongLike);
    st.style.font = sc.font;
    st.style.marginInlineEnd = sc.marginInlineEnd;
    st.style.fontVariantNumeric = "tabular-nums";
    st.textContent = fmt(value);
    s.appendChild(st);
    s.appendChild(document.createTextNode(label));
    return s;
  }
  function lockStatsSlots(frames, live) {
    const totalEl = statsRow.querySelector(".world-stat-total");
    const cBtn = statsRow.querySelector(".world-countries-btn");
    if (!totalEl || !cBtn) { slotWidths = null; return; }
    const strongT = totalEl.querySelector("strong") || totalEl;
    const strongC = cBtn.querySelector("strong") || cBtn;
    let maxTotal = live ? totalOf(live) : 0;
    let maxCountries = live ? visitedCountOf(live) : 0;
    frames.forEach((f) => { maxTotal = Math.max(maxTotal, totalOf(f.stats)); maxCountries = Math.max(maxCountries, visitedCountOf(f.stats)); });
    const labelSet = (key) => {
      const out = [t("world." + key), t("world." + key + "One"), unit(maxTotal, key), unit(maxCountries, key), unit(1, key), unit(2, key)];
      return out.filter((x, i, arr) => typeof x === "string" && x.indexOf("world.") !== 0 && arr.indexOf(x) === i);
    };
    let wT = 0;
    labelSet("totalVisits").forEach((lb) => {
      wT = Math.max(wT, measureWidth(statSample(maxTotal, lb, strongT), totalEl), measureWidth(statSample(1, lb, strongT), totalEl));
    });
    let wC = 0;
    labelSet("countriesLabel").forEach((lb) => {
      wC = Math.max(wC, measureWidth(statSample(maxCountries, lb, strongC), cBtn), measureWidth(statSample(1, lb, strongC), cBtn));
    });
    const dateProbe = document.createElement("span");
    dateProbe.className = "world-stat-date";
    statsRow.appendChild(dateProbe);
    let wD = 0;
    const dateLabels = new Set();
    const hourlyForWidth = logHourly && logHourly.length ? logHourly : [];
    frames.concat(hourlyForWidth).forEach((f) => {
      try {
        dateLabels.add(formatStamp(slowPlayDate(f.t), idleCompact));
        dateLabels.add(formatStamp(fastPlayDate(f.t), idleCompact));
      } catch { dateLabels.add(formatPlayDate(f.t)); }
    });
    dateLabels.forEach((txt) => { const sp = document.createElement("span"); sp.textContent = txt; wD = Math.max(wD, measureWidth(sp, dateProbe)); });
    { const txt = formatIdleStamp(idleCompact); if (txt) { const sp = document.createElement("span"); sp.textContent = txt; wD = Math.max(wD, measureWidth(sp, dateProbe)); } }
    dateProbe.remove();
    // small safety margin: cloned measurements can be a few px short of the live rendering
    const next = { total: Math.ceil(wT) + 3, countries: Math.ceil(wC) + 4, date: Math.ceil(wD) + 3 };
    // Never shrink a slot already reserved in this modal session (idle <-> playback must not move anything).
    if (slotWidths) {
      next.total = Math.max(next.total, slotWidths.total);
      next.countries = Math.max(next.countries, slotWidths.countries);
      next.date = Math.max(next.date, slotWidths.date);
    }
    slotWidths = next;
    applyStatsSlots();
    // Then make sure every reserved slot is at least as wide as what is really rendered right now.
    const grow = (sel, key) => {
      const el = statsRow.querySelector(sel);
      if (!el) return;
      const w = Math.ceil(el.getBoundingClientRect().width);
      if (w > slotWidths[key]) { slotWidths[key] = w; el.style.minWidth = w + "px"; }
    };
    grow(".world-stat-total", "total");
    grow(".world-stat-countries", "countries");
    grow(".world-stat-date", "date");
  }
  function applyStatsSlots() {
    if (!slotWidths) return;
    statsRow.classList.add("world-stats-locked");
    const totalEl = statsRow.querySelector(".world-stat-total");
    const cWrap = statsRow.querySelector(".world-stat-countries");
    if (totalEl) totalEl.style.minWidth = slotWidths.total + "px";
    if (cWrap) cWrap.style.minWidth = slotWidths.countries + "px";
    const d = statsRow.querySelector(".world-stat-date");
    if (d) d.style.minWidth = slotWidths.date + "px";
  }
  function unlockStatsSlots() {
    slotWidths = null;
    if (statsRow) statsRow.classList.remove("world-stats-locked");
  }
  // Keep the fixed slots in the idle view too, so entering or leaving playback never moves visits, countries or date.
  function lockIdleSlots() {
    if (!statsRow || tl) return;
    lockStatsSlots(logCache || [], stats);
  }
  // Narrow phones: if the counters line wraps (date + time pushed to a second line) or overflows,
  // switch the date to a compact numeric form, in the idle view and during playback alike.
  function statsRowWrapped() {
    const tEl = statsRow.querySelector(".world-stat-total");
    const d = statsRow.querySelector(".world-stat-date");
    if (!tEl || !d) return false;
    const tr = tEl.getBoundingClientRect();
    const dr = d.getBoundingClientRect();
    const rr = statsRow.getBoundingClientRect();
    const mid = (r) => r.top + r.height / 2;
    return Math.abs(mid(dr) - mid(tr)) > 8 || dr.right > rr.right + 0.5 || dr.left < rr.left - 0.5 || statsRow.scrollWidth > statsRow.clientWidth + 1;
  }
  function fitIdleStamp() {
    if (!statsRow || idleCompact) return;
    const d = statsRow.querySelector(".world-stat-date");
    if (!d || !statsRowWrapped()) return;
    idleCompact = true;
    slotWidths = null;
    d.textContent = currentDateText();
    if (tl) lockStatsSlots(tl.entries || [], tl.liveStats);
    else lockIdleSlots();
  }

  function showPlayDate(ms) {
    let el = statsRow.querySelector(".world-stat-date");
    if (!el) {
      el = document.createElement("span");
      el.className = "world-stat-date";
      statsRow.appendChild(el);
    }
    const txt = formatPlayDate(ms);
    if (el.textContent !== txt) el.textContent = txt;
  }

  // Frame between two hourly snapshots: counts interpolated linearly and rounded, so counters and colours move smoothly.
  function frameAt(entries, vt) {
    let i = 0;
    while (i < entries.length - 2 && entries[i + 1].t <= vt) i++;
    const a = entries[i];
    const b = entries[Math.min(i + 1, entries.length - 1)];
    const span = b.t - a.t;
    const k = span > 0 ? Math.max(0, Math.min(1, (vt - a.t) / span)) : 1;
    const mix = (ma, mb) => {
      const out = {};
      new Set([...Object.keys(ma || {}), ...Object.keys(mb || {})]).forEach((key) => {
        const va = ma && ma[key] !== undefined ? num(typeof ma[key] === "object" ? ma[key].visits : ma[key]) : 0;
        const vb = mb && mb[key] !== undefined ? num(typeof mb[key] === "object" ? mb[key].visits : mb[key]) : 0;
        const v = Math.round(va + (vb - va) * k);
        if (v > 0) out[key] = v;
      });
      return out;
    };
    return {
      totalVisits: Math.round(totalOf(a.stats) + (totalOf(b.stats) - totalOf(a.stats)) * k),
      countries: mix(a.stats.countries, b.stats.countries),
      languages: mix(a.stats.languages, b.stats.languages)
    };
  }

  // Last snapshot at or before vt (used for reduced motion: one discrete step per day).
  function snapshotAt(entries, vt) {
    let i = 0;
    while (i < entries.length - 1 && entries[i + 1].t <= vt) i++;
    return entries[i].stats;
  }

  function renderTimelineFrame(frame, dateMs) {
    if (tl) tl.shownDate = dateMs;
    stats = frame;
    applyHeatmap();
    renderStats();
    // Update pill counts in place (keeps the layout steady); rebuild only if the counts row appears/disappears.
    const wantCounts = totalVisits() > 0;
    // Rebuild when the visit order of the pills no longer matches this day's counts (23/12/2026), so the
    // chronological animation also reads strictly descending by visits.
    const pillOrderStale = () => {
      const pills = Array.from(langsBox.querySelectorAll(".world-lang-pill"));
      for (let i = 1; i < pills.length; i++) {
        if (langVisits(pills[i].getAttribute("data-lang")) > langVisits(pills[i - 1].getAttribute("data-lang"))) return true;
      }
      return false;
    };
    if (langsBox.classList.contains("has-counts") !== wantCounts || !langsBox.querySelector(".world-lang-pill") || pillOrderStale()) {
      renderLangPills();
    } else {
      langsBox.querySelectorAll(".world-lang-pill").forEach((p) => {
        const c = p.querySelector(".wl-count");
        if (c) c.textContent = fmt(langVisits(p.getAttribute("data-lang")));
      });
    }
    showPlayDate(dateMs);
    applyStatsSlots();
    fitIdleStamp();
  }

  function restoreLiveAfterTimeline() {
    clearFastFlashes();
    heatRefOverride = null;
    detail.setAttribute("aria-live", "polite");
    const live = tl && tl.liveStats;
    tl = null;
    if (live) stats = live;
    setPlayState("idle");
    if (!modal || modal.hidden) return;
    applyHeatmap();
    renderStats();
    renderLangPills();
    lockIdleSlots();
    fitIdleStamp();
    delete detail.dataset.pinned;
    setActive(null);
  }

  function stopTimeline(restore) {
    if (!tl) return;
    if (tl.raf) cancelAnimationFrame(tl.raf);
    if (tl.timer) clearTimeout(tl.timer);
    tl.raf = null;
    tl.timer = null;
    if (restore) restoreLiveAfterTimeline();
    else tl = null;
  }

  function timelineTick(now) {
    if (!tl || tl.paused || !modal || modal.hidden) return;
    const s = tl;
    s.raf = null;
    const elapsed = s.elapsed + Math.max(0, now - s.lastNow);
    const frames = s.entries;
    const idx = Math.min(frames.length - 1, Math.floor(elapsed / MS_PER_DAY));
    if (idx !== s.idx) {
      s.idx = idx;
      renderTimelineFrame(frames[idx].stats, frames[idx].t);
    }
    if (elapsed >= frames.length * MS_PER_DAY) {
      // last day has been shown for its 2 s: back to the normal live view
      restoreLiveAfterTimeline();
      return;
    }
    s.raf = requestAnimationFrame(timelineTick);
  }

  function startTimelineLoop() {
    if (!tl) return;
    tl.paused = false;
    tl.lastNow = performance.now();
    setPlayState("playing");
    tl.raf = requestAnimationFrame(timelineTick);
  }

  function pauseTimeline() {
    if (!tl || tl.paused) return;
    if (tl.fast) tl.fastPausedAt = performance.now();
    else tl.elapsed += performance.now() - tl.lastNow;
    tl.paused = true;
    if (tl.raf) cancelAnimationFrame(tl.raf);
    tl.raf = null;
    setPlayState("paused");
  }


  // --- Fast mode: 24 fps, one hourly update per frame (25/12/2026, Alexandre via Tarot Marketing) ---
  // Single click / single tap on the play icon (27/12/2026, Alexandre): replays every hourly record of the log at 24 frames per
  // second (24 hours per second = 1 day per second). Visits and countries counters are written straight
  // to the DOM on every frame, and the countries that gained visits in that hour flash briefly.
  // A double click / double tap starts the slow day-by-day playback (one day per second).
  const FAST_FPS = 24;
  const FAST_FRAME_MS = 1000 / FAST_FPS;
  const DBL_CLICK_MS = 380;          // 2nd click within this window = slow mode
  let lastPlayStartAt = -Infinity;   // when the latest single click started the fast playback
  let wantSlow = false;              // 2nd click arrived while the log was still loading

  function grewIsos(entries, i) {
    const cur = entries[i];
    if (cur.deltaCountries) return Object.keys(cur.deltaCountries).filter((iso) => num(cur.deltaCountries[iso]) > 0);
    const prev = i > 0 ? entries[i - 1].stats : null;
    return Object.keys(cur.stats.countries || {}).filter((iso) => visitsOf(cur.stats, iso) > (prev ? visitsOf(prev, iso) : 0));
  }

  function flashFast(isos) {
    const svg = svgEl();
    if (!svg || reduceMotion()) return;
    isos.forEach((iso) => {
      const el = svg.querySelector(`.world-countries path[data-iso="${iso}"]`);
      if (!el) return;
      // alternate two identical animations so a country that grows on consecutive hours restarts cleanly
      const on = el.classList.contains("world-flash-fast-a") ? "b" : "a";
      el.classList.remove("world-flash-fast-a", "world-flash-fast-b");
      el.classList.add("world-flash-fast-" + on);
    });
  }

  function clearFastFlashes() {
    const svg = svgEl();
    if (svg) svg.querySelectorAll(".world-flash-fast-a, .world-flash-fast-b").forEach((el) => el.classList.remove("world-flash-fast-a", "world-flash-fast-b"));
    if (modal) modal.classList.remove("world-fast-mode");
  }

  // Fast frame: writes the visits and countries counters (and the date) straight into the existing DOM nodes,
  // with no rebuild of the counters row, no pill re-layout and no layout measurement, so every hourly frame
  // is painted on time at 24 fps (25/12/2026).
  function setText(node, txt) { if (node && node.nodeValue !== txt) node.nodeValue = txt; }
  function renderFastFrame(frame, dateMs) {
    if (tl) tl.shownDate = dateMs;
    stats = frame;
    applyHeatmap();
    const total = totalVisits();
    const tStrong = statsRow.querySelector(".world-stat-total strong");
    const cBtn = statsRow.querySelector(".world-countries-btn");
    const cStrong = cBtn ? cBtn.querySelector("strong") : null;
    if (!tStrong || !cStrong) { renderTimelineFrame(frame, dateMs); return; }
    setText(tStrong.firstChild, fmt(total));
    const tLabel = tStrong.nextSibling;
    if (tLabel && tLabel.nodeType === 3) setText(tLabel, unit(total, "totalVisits"));
    const visited = stats && stats.countries ? Object.keys(stats.countries).filter((k) => countryVisits(k) > 0).length : 0;
    setText(cStrong.firstChild, fmt(visited));
    const cLabel = cStrong.nextSibling;
    if (cLabel && cLabel.nodeType === 3) setText(cLabel, unit(visited, "countriesLabel"));
    const wantCounts = total > 0;
    if (langsBox.classList.contains("has-counts") !== wantCounts || !langsBox.querySelector(".world-lang-pill")) {
      renderLangPills();
    } else {
      langsBox.querySelectorAll(".world-lang-pill").forEach((p) => {
        const c = p.querySelector(".wl-count");
        if (c) { const txt = fmt(langVisits(p.getAttribute("data-lang"))); if (c.textContent !== txt) c.textContent = txt; }
      });
    }
    const dEl = statsRow.querySelector(".world-stat-date");
    if (dEl) { const txt = formatPlayDate(dateMs); if (dEl.textContent !== txt) dEl.textContent = txt; }
    else showPlayDate(dateMs);
  }

  function showFastFrame(i) {
    const s = tl;
    const e = s.entries[i];
    s.idx = i;
    renderFastFrame(e.stats, e.t);
    flashFast(grewIsos(s.entries, i));
  }

  function fastTick(now) {
    if (!tl || !tl.fast || tl.paused || !modal || modal.hidden) return;
    const s = tl;
    s.raf = null;
    const frames = s.entries;
    // accumulator: how many 1/24 s frames are due since the start; catches up one hourly record at a time,
    // never skipping an hourly record
    const due = Math.min(frames.length - 1, (s.fastBase || 0) + Math.floor((now - s.startAt) / FAST_FRAME_MS));
    if (due > s.idx) showFastFrame(s.idx + 1);
    if (s.idx >= frames.length - 1 && now - s.startAt >= (frames.length - (s.fastBase || 0)) * FAST_FRAME_MS) {
      restoreLiveAfterTimeline();   // last hour shown for one frame: back to the live view
      return;
    }
    s.raf = requestAnimationFrame(fastTick);
  }

  // Daily index to continue from when slow mode starts mid-playback (27/12/2026, Alexandre):
  // the UTC day of the current record; already on the last day / last record: start again from the first day.
  function slowStartIndexFromHere() {
    const daily = logCache || [];
    if (!tl || !daily.length) return 0;
    const current = tl.entries && tl.entries[Math.max(0, tl.idx)];
    if (!current) return 0;
    const key = new Date(current.t).toISOString().slice(0, 10);
    let i = daily.findIndex((e) => new Date(e.t).toISOString().slice(0, 10) === key);
    if (i < 0) {
      i = 0;
      let best = Infinity;
      daily.forEach((e, k) => { const d = Math.abs(e.t - current.t); if (d < best) { best = d; i = k; } });
    }
    if (i >= daily.length - 1) return 0;
    return i;
  }

  function startSlowMode(fromIdx) {
    const daily = logCache && logCache.length >= 2 ? logCache : null;
    if (!tl || !daily) return false;
    const base = Math.max(0, Math.min(daily.length - 1, fromIdx || 0));
    if (tl.raf) cancelAnimationFrame(tl.raf);
    if (tl.timer) clearTimeout(tl.timer);
    tl.raf = null;
    tl.timer = null;
    tl.fast = false;
    tl.entries = daily;
    tl.paused = false;
    tl.finished = false;
    tl.idx = base;
    tl.elapsed = base * MS_PER_DAY;
    clearFastFlashes();
    lockStatsSlots(daily, tl.liveStats);
    renderTimelineFrame(daily[base].stats, daily[base].t);
    startTimelineLoop();
    return true;
  }

  function startFastMode(fromIdx) {
    const hourly = logHourly && logHourly.length >= 2 ? logHourly : null;
    if (!tl || !hourly) return false;
    const base = Math.max(0, Math.min(hourly.length - 1, fromIdx || 0));
    if (tl.raf) cancelAnimationFrame(tl.raf);
    if (tl.timer) clearTimeout(tl.timer);
    tl.raf = null;
    tl.timer = null;
    tl.fast = true;
    tl.entries = hourly;
    tl.paused = false;
    tl.finished = false;
    tl.idx = base - 1;
    tl.fastBase = base;
    lockStatsSlots(hourly, tl.liveStats);
    if (modal) modal.classList.add("world-fast-mode");
    setPlayState("playing");
    showFastFrame(base);
    tl.startAt = performance.now();
    tl.raf = requestAnimationFrame(fastTick);
    return true;
  }

  // Double click / double tap anywhere in the playback (27/12/2026, Alexandre): always goes to slow mode.
  // Any two clicks on the play button within DBL_CLICK_MS count as a double click, in any state.
  let lastPlayClickAt = -Infinity;

  async function onPlayClick() {
    if (!playBtn || !modal || modal.hidden) return;
    const clickAt = performance.now();
    const isDouble = clickAt - lastPlayClickAt <= DBL_CLICK_MS;
    lastPlayClickAt = clickAt;
    if (tl) {
      if (tl.loading) {
        // 2nd click while the log loads: start straight in slow mode once it arrives
        if (isDouble) wantSlow = true;
        return;
      }
      if (tl.finished) { stopTimeline(true); return; }   // click during the end hold: back to live right away
      // 2nd click while playing (the 1st one paused it) or while paused: one day per second from this day
      if (isDouble) {
        // 2nd click right after the start from idle: slow mode from the first day
        const fromStart = clickAt - lastPlayStartAt <= DBL_CLICK_MS;
        if (startSlowMode(fromStart ? 0 : slowStartIndexFromHere())) return;
      }
      if (tl.paused) {
        if (tl.fast) {
          // resume 24 fps from the same hourly record, excluding the time spent paused
          tl.startAt += performance.now() - tl.fastPausedAt;
          tl.paused = false;
          setPlayState("playing");
          tl.raf = requestAnimationFrame(fastTick);
        } else {
          startTimelineLoop();
        }
      } else {
        pauseTimeline();
      }
      return;
    }
    const seq = openSeq;
    lastPlayStartAt = clickAt;
    wantSlow = false;
    tl = { loading: true, liveStats: stats };
    setPlayState("loading");
    const entries = await fetchLog();
    if (!tl || !tl.loading) return;
    if (seq !== openSeq || !modal || modal.hidden) { tl = null; setPlayState("idle"); return; }
    if (!entries) {
      // graceful fallback: the live view stays exactly as it is
      tl = null;
      setPlayState("idle");
      return;
    }
    endWhatsNew();
    closeTips(null);
    delete detail.dataset.pinned;
    setActive(null);   // the hint line below the map keeps its normal text during playback
    const t0 = entries[0].t;
    const t1 = entries[entries.length - 1].t;
    const reduced = reduceMotion();
    let maxFinal = 0;
    const lastC = entries[entries.length - 1].stats.countries;
    Object.keys(lastC).forEach((iso) => { maxFinal = Math.max(maxFinal, visitsOf(entries[entries.length - 1].stats, iso)); });
    if (stats && stats.countries) Object.keys(stats.countries).forEach((iso) => { maxFinal = Math.max(maxFinal, visitsOf(stats, iso)); });
    heatRefOverride = maxFinal;
    lockStatsSlots(entries, tl.liveStats);
    tl = { loading: false, liveStats: tl.liveStats, entries, t0, t1, reduced, idx: -1, elapsed: 0, lastNow: 0, paused: false, finished: false, raf: null, timer: null, lastKey: "" };
    const slow = wantSlow;
    wantSlow = false;
    if (!slow && startFastMode(0)) return;
    startTimelineLoop();
  }


  // --- Visits counter hotspot (23/12/2026, Alexandre) ---
  // Clicking / tapping "N visitas" above the map (or Enter / Space on it) replays the hourly "what's new"
  // system on demand: the countries listed in the current "New" window blink 7 times (the automatic
  // hourly blink keeps its 9 blinks set by Alexandre on 22/12/2026) and #world-detail shows the full list
  // "Novos: País: N, País: N" (no "+", never grouped) for 7 s, then returns to the normal hint.
  const CLICK_PULSE_BLINKS = 7;
  const CLICK_PULSE_MS = CLICK_PULSE_BLINKS * 1000;
  let clickPulseSeq = 0;

  // Clear every running blink (hourly 9x or a previous click 7x) so the sequence restarts from zero.
  function clearAllPulses() {
    pendingPulses.splice(0).forEach((fn) => fn());
    const root = modal || document;
    root.querySelectorAll(".world-pulse-num, .world-pulse-country, .world-pulse-num-7, .world-pulse-country-7").forEach((el) => {
      el.classList.remove("world-pulse-num", "world-pulse-country", "world-pulse-num-7", "world-pulse-country-7");
    });
    void (modal && modal.getBoundingClientRect());
  }

  function pulse7(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.getBoundingClientRect();
    el.classList.add(cls);
    let done = false;
    if (el._pulseTimer) clearTimeout(el._pulseTimer);
    const cleanup = () => { if (done) return; done = true; clearTimeout(el._pulseTimer); el._pulseTimer = null; el.classList.remove(cls); el.removeEventListener("animationend", onEnd); };
    const onEnd = (e) => { if (e.target === el) cleanup(); };
    el.addEventListener("animationend", onEnd);
    pendingPulses.push(cleanup);
    el._pulseTimer = setTimeout(cleanup, CLICK_PULSE_MS + 600);
  }

  function pulseGrown7(grew) {
    if (reduceMotion()) return;
    if (grew.total) pulse7(statsRow.querySelector(".world-stat-total strong"), "world-pulse-num-7");
    if (grew.countries) pulse7(statsRow.querySelector(".world-countries-btn strong"), "world-pulse-num-7");
    grew.langs.forEach((code) => {
      pulse7(langsBox.querySelector(`.world-lang-pill[data-lang="${code}"] .wl-count`), "world-pulse-num-7");
    });
    const svg = svgEl();
    if (svg) grew.isos.forEach((iso) => pulse7(svg.querySelector(`.world-countries path[data-iso="${iso}"]`), "world-pulse-country-7"));
  }

  async function onVisitsHotspot() {
    if (!modal || modal.hidden) return;
    const seq = ++clickPulseSeq;
    const open = openSeq;
    // Timeline playing, paused or loading: end it and go back to the live view first.
    if (tl) {
      if (tl.loading) { tl = null; setPlayState("idle"); }
      else stopTimeline(true);
    }
    await updateNewWindow();
    if (seq !== clickPulseSeq || open !== openSeq || !modal || modal.hidden) return;
    if (tl) return;   // playback started meanwhile: leave it alone
    clearAllPulses();
    closeTips(null);
    if (detail.dataset.pinned) { delete detail.dataset.pinned; setActive(null); }
    pulseGrown7(grewInWindow(newWindow(newMode)));   // blinks the countries listed in the line
    showWhatsNew(CLICK_PULSE_MS);
  }

  // Safe test hook (console / headless checks only, never called by the page): simulates an hourly update
  // by applying mutate(cloneOfCurrentStats) as the freshly fetched snapshot, exactly like a real refresh.
  function simulateHourlyUpdate(mutate) {
    if (!modal || modal.hidden || !stats) return false;
    const next = JSON.parse(JSON.stringify(stats));
    if (typeof mutate === "function") mutate(next);
    const prev = stats;
    if (statsKey(next) === statsKey(prev)) return false;
    applyStatsUpdate(prev, next);
    return true;
  }

  return { init, open, close, simulateHourlyUpdate, replayLatestAdditions: onVisitsHotspot };
})();
