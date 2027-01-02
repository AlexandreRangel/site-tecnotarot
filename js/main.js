// MYS-119 download counts: start
// The single launch instant of the site: 01/01/2027 00:00:00 BRT (2027-01-01T03:00:00Z),
// the same as RELEASE_AT in the tecnotarot-downloads Worker.
const LAUNCH_AT = Date.UTC(2027, 0, 1, 3, 0, 0);
// MYS-146 (Alexandre, 31/12/2026 10:29-10:35): cascade launch by page language, at midnight in each
// language's reference country. PT-BR, EN and Latin American ES stay at LAUNCH_AT (00:00 BRT).
// A badge opens at max(language instant, store instant) and only if its store is released (macOS: not held).
const LANG_LAUNCH_AT = {
  ja: Date.UTC(2026, 11, 31, 15, 0, 0), ko: Date.UTC(2026, 11, 31, 15, 0, 0),
  "zh-hans": Date.UTC(2026, 11, 31, 16, 0, 0), "zh-hant": Date.UTC(2026, 11, 31, 16, 0, 0), ms: Date.UTC(2026, 11, 31, 16, 0, 0),
  id: Date.UTC(2026, 11, 31, 17, 0, 0), th: Date.UTC(2026, 11, 31, 17, 0, 0), vi: Date.UTC(2026, 11, 31, 17, 0, 0),
  hi: Date.UTC(2026, 11, 31, 18, 30, 0),
  ru: Date.UTC(2026, 11, 31, 21, 0, 0), tr: Date.UTC(2026, 11, 31, 21, 0, 0), ar: Date.UTC(2026, 11, 31, 21, 0, 0),
  el: Date.UTC(2026, 11, 31, 22, 0, 0), fi: Date.UTC(2026, 11, 31, 22, 0, 0), he: Date.UTC(2026, 11, 31, 22, 0, 0),
  ro: Date.UTC(2026, 11, 31, 22, 0, 0), uk: Date.UTC(2026, 11, 31, 22, 0, 0),
  cs: Date.UTC(2026, 11, 31, 23, 0, 0), da: Date.UTC(2026, 11, 31, 23, 0, 0), de: Date.UTC(2026, 11, 31, 23, 0, 0),
  "es-es": Date.UTC(2026, 11, 31, 23, 0, 0), fr: Date.UTC(2026, 11, 31, 23, 0, 0), hu: Date.UTC(2026, 11, 31, 23, 0, 0),
  it: Date.UTC(2026, 11, 31, 23, 0, 0), nb: Date.UTC(2026, 11, 31, 23, 0, 0), nl: Date.UTC(2026, 11, 31, 23, 0, 0),
  pl: Date.UTC(2026, 11, 31, 23, 0, 0), sv: Date.UTC(2026, 11, 31, 23, 0, 0),
  "pt-pt": Date.UTC(2027, 0, 1, 0, 0, 0),
};
// MYS-157 (Alexandre via Tarot App, 31/12/2026 17:09): Turkish and Arabic pages stay "coming soon" on every
// platform until the 1.0.1 (4508) is up, then open platform by platform (Android first, then Windows and Mac).
// The live list is /launch-hold.json (fetched with the store states, no cache), so a release needs no cache-bust:
// /home/box/equipe/_shared/tecnotarot-lang-hold.sh release <lang> <platform>. This default only applies
// until that file answers (or if it fails), so nothing opens early.
let langHold = { tr: ["android", "windows", "macos", "ios"], ar: ["android", "windows", "macos", "ios"] };
// MYS-158 (Alexandre, 01/01/2027 17:24): the public download numbers stay hidden until every store counter is
// receiving data. To show them again, set "showDownloadCounts": true in /launch-hold.json (no rebuild, no
// cache-bust). Anything else, or no answer, keeps them hidden, so no number ever flashes.
let showDownloadCounts = false;
function pageLang() {
  return (document.documentElement.getAttribute("lang") || "").toLowerCase();
}
function isLangHeld(btn) {
  const list = langHold[pageLang()];
  return Array.isArray(list) && list.includes(btn.getAttribute("data-platform"));
}
async function fetchLangHold() {
  try {
    const res = await window.fetch("/launch-hold.json", { cache: "no-store" });
    const data = res.ok ? await res.json() : null;
    if (data && data.hold && typeof data.hold === "object") langHold = data.hold;
    const show = data ? data.showDownloadCounts === true : showDownloadCounts;
    if (show !== showDownloadCounts) {
      showDownloadCounts = show;
      window.dispatchEvent(new Event("tecnotarot:downloadcounts"));
    }
  } catch {
    // keep the last known list
  }
}

function pageLaunchAt() {
  const lang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
  const at = LANG_LAUNCH_AT[lang];
  return Number.isFinite(at) ? Math.min(at, LAUNCH_AT) : LAUNCH_AT;
}

// MYS-173: Chinese deck collectors (sales across all stores), read from the public-totals answers the page already
// gets (store states and download counts): no extra request. Missing or invalid means 0. Shown even at 0 and
// independently of showDownloadCounts; js/decks-catalog.js writes the text.
function publishCollectors(data) {
  const n = data?.decks?.chinese?.collectors;
  const value = Number.isSafeInteger(n) && n > 0 ? n : 0;
  if (value === (window.TecnoChineseCollectors || 0)) return;
  window.TecnoChineseCollectors = value;
  window.dispatchEvent(new Event("tecnotarot:collectors"));
}

// Discreet per-platform download counts (downloads only, never sales). Fetched once on load, then
// just after each turn of the hour (the dashboard syncs at HH:58/HH:59). No short polling.
function createDownloadCounts({ win, doc, buttons, translate, getLang, addSparkles, isShown = () => true }) {
  const URL_TOTALS = "https://downloads.tecnotarot.com/api/public-totals";
  const HOUR = 3600000;
  const MARGIN = 5000; // HH:00:05
  const HOLD_MS = 7000;
  const FADE_MS = 600;
  const items = new Map(); // platform -> { el, text, count, wrap, hideTimer, removeTimer }
  let counts = null; // last good response: { released, platforms }
  let dueAt = 0;
  let timer = null;
  let inFlight = false;

  const stopSparkles = (item) => {
    win.clearTimeout(item.hideTimer);
    win.clearTimeout(item.removeTimer);
    if (item.wrap) item.wrap.remove();
    item.wrap = null;
  };

  // A new change during the 7 seconds reuses the same nodes and restarts the timer.
  const sparkle = (item) => {
    win.clearTimeout(item.hideTimer);
    win.clearTimeout(item.removeTimer);
    if (!item.wrap) {
      item.wrap = addSparkles(item.el);
      void item.wrap.offsetWidth; // start the fade-in from opacity 0
    }
    item.wrap.classList.add("is-on");
    item.hideTimer = win.setTimeout(() => {
      item.wrap.classList.remove("is-on");
      item.removeTimer = win.setTimeout(() => stopSparkles(item), FADE_MS);
    }, HOLD_MS);
  };

  const format = (n) => {
    const lang = getLang() || "en";
    let category = "other";
    let number = String(n);
    try {
      category = new Intl.PluralRules(lang).select(n);
      number = new Intl.NumberFormat(lang).format(n);
    } catch {}
    const template = translate("hero.downloadCount." + category) || translate("hero.downloadCount.other");
    return template ? template.replace("{n}", number) : null; // null until the dictionary is loaded
  };

  const render = () => {
    buttons.forEach((btn) => {
      const platform = btn.dataset.platform;
      // Alexandre 31/12 15:40: a badge that is not open (e.g. macOS held until 4508) shows no counter.
      const open = isShown() && btn.getAttribute("data-status") === "available-now";
      const n = open && counts && counts.released ? counts.platforms[platform] : 0;
      const label = n > 0 ? format(n) : null;
      let item = items.get(platform);
      if (!item) {
        item = { el: null, text: null, count: 0, wrap: null };
        items.set(platform, item);
      }
      item.count = n || 0;
      if (!label) {
        stopSparkles(item);
        if (item.el) item.el.remove();
        item.el = null;
        return;
      }
      if (!item.el) {
        const host = btn.querySelector(".dl-tx");
        if (!host) return;
        item.el = doc.createElement("span");
        item.el.className = "dl-count";
        item.text = doc.createElement("span");
        item.el.appendChild(item.text);
        host.appendChild(item.el);
      }
      if (item.text.textContent !== label) item.text.textContent = label;
    });
  };

  const apply = (data) => {
    const platforms = data && data.platforms;
    if (!platforms || typeof data.released !== "boolean") return;
    const initial = counts === null;
    const previous = new Map([...items].map(([platform, item]) => [platform, item.count]));
    counts = { released: data.released, platforms: {} };
    buttons.forEach((btn) => {
      const n = platforms[btn.dataset.platform];
      counts.platforms[btn.dataset.platform] = Number.isSafeInteger(n) && n > 0 ? n : 0;
    });
    render();
    if (initial) return;
    items.forEach((item, platform) => {
      if (item.el && item.count !== previous.get(platform)) sparkle(item);
    });
  };

  const nextCheck = (now) => {
    const nextHour = Math.floor((now - MARGIN) / HOUR) * HOUR + HOUR + MARGIN;
    // Before launch there is nothing to show: wait for the launch moment.
    return now < pageLaunchAt() && !(counts && counts.released) ? Math.max(nextHour, pageLaunchAt() + MARGIN) : nextHour;
  };

  const schedule = () => {
    win.clearTimeout(timer);
    dueAt = nextCheck(Date.now());
    timer = win.setTimeout(onTimer, Math.min(dueAt - Date.now(), 2147483647));
  };

  const refresh = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      const res = await win.fetch(URL_TOTALS, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        publishCollectors(data);
        apply(data);
      }
    } catch {
      // Silent: keep whatever is on screen (nothing, if no request ever succeeded).
    } finally {
      inFlight = false;
      schedule();
    }
  };

  function onTimer() {
    if (doc.visibilityState === "hidden") return; // checked once when visible again
    if (Date.now() < dueAt) schedule();
    else refresh();
  }

  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState !== "hidden" && dueAt && Date.now() >= dueAt) refresh();
  });
  win.addEventListener("tecnotarot:langchange", render);
  win.addEventListener("tecnotarot:downloadcounts", render); // MYS-158: the switch changed on an open page
  if (win.MutationObserver) {
    const statusWatch = new win.MutationObserver(render);
    buttons.forEach((btn) => statusWatch.observe(btn, { attributes: true, attributeFilter: ["data-status"] }));
  }
  return refresh();
}
// MYS-119 download counts: end

// Launch gate. Until the launch (isLaunched), download buttons and the post-draw call lead to the email signup;
// from it, they lead to the app download (data-release-href on the badge, when it has one).
function launchTranslation(key) {
  const i18n = window.TecnoI18n;
  if (!i18n) return null;
  const lang = (document.documentElement.getAttribute("lang") || "").toLowerCase();
  if (lang && lang !== "en" && i18n.hasLoaded && !i18n.hasLoaded()) return null;
  return i18n.t(key);
}

function setLaunchText(el, key) {
  el.setAttribute("data-i18n", key);
  const v = launchTranslation(key);
  if (typeof v === "string" && v !== key && el.textContent !== v) el.textContent = v;
}

// MYS-143 / MYS-153: no launch date is shown. A closed badge reads "Coming soon!" in every language.
function pendingDownloadKey(btn) {
  const platform = btn.getAttribute("data-platform");
  return ["android", "macos", "windows", "ios"].includes(platform) ? "hero.comingJanuary2027" : "hero.comingSoon";
}

// MYS-152 (Alexandre 01/01/2027): an open badge shows no status text; its empty label only anchors the sparkles.
function clearAvailableLabel(label) {
  label.classList.toggle("is-available-now", true);
  label.removeAttribute("data-i18n");
  if (label.textContent !== "") label.textContent = "";
}

// A badge with a release link turns "available-now" when it is released (isReleased): status, label and style together.
function setReleaseStatus(btn, available) {
  const status = available ? "available-now" : "coming-soon";
  if (btn.getAttribute("data-status") !== status) btn.setAttribute("data-status", status);
  const label = btn.querySelector(".dl-status");
  if (label && available) { clearAvailableLabel(label); return; }
  const key = pendingDownloadKey(btn);
  // Until the dictionary loads, keep the pre-rendered label; "tecnotarot:langchange" runs this again.
  if (!label || !window.TecnoI18n || launchTranslation(key) === null || launchTranslation(key) === key) return;
  label.classList.toggle("is-available-now", available);
  setLaunchText(label, key);
}

// MYS-122: a badge may open earlier than the global launch (data-release-at on the badge).
// Only the Android / RuStore badge of the Russian homepage does: 01/01/2027 00:00:00 Moscow
// (2026-12-31T21:00:00Z). Every other badge and language keeps LAUNCH_AT. MYS-140: the instant alone
// does not open a store badge; see isReleased.
function buttonReleaseAt(btn) {
  // MYS-143: the Worker may set another instant for a store (storeReleaseAt in public-totals).
  const fromWorker = Date.parse(storeReleaseAt[storeOf(btn)] || "");
  const own = Date.parse(btn.getAttribute("data-release-at") || "");
  const store = Number.isFinite(fromWorker) ? fromWorker : Number.isFinite(own) ? own : LAUNCH_AT;
  return Math.max(store, pageLaunchAt()); // MYS-146: never before the page language's instant
}

// Store pages on another site open in a new tab; downloads.tecnotarot.com keeps the same tab.
function isExternalStore(href) {
  return /^https:\/\//i.test(href) && !/^https:\/\/([a-z0-9-]+\.)*tecnotarot\.com(\/|$)/i.test(href);
}

// iOS / Apple App Store: aguardando a aprovação da Apple. O iOS não abre automaticamente
// e continua em "Coming soon!" com a lista de espera.
// Para ativar depois da aprovação: mude IOS_APP_STORE_ENABLED para true, atualize o cache de js/main.js
// e libere a loja "ios" no Worker (MYS-143). O botão abre esta URL quando as duas condições valem.
const IOS_APP_STORE_URL = "https://apps.apple.com/app/id6829056214";
const IOS_APP_STORE_ENABLED = false;

const iosDisabled = (btn) => btn.getAttribute("data-platform") === "ios" && !IOS_APP_STORE_ENABLED;

// MYS-140 / MYS-143: Android, Windows, RuStore and iOS badges open only when their instant has passed AND the
// tecnotarot-downloads Worker reports the store as released. Held, pending or unknown (no answer) never opens.
// Correction (Alexandre, 31/12 00:59): the macOS badge is the only one that opens by the clock, unless its store
// is "held". An unknown macOS state (no answer yet) does not open.
const STORE_STATES_URL = "https://downloads.tecnotarot.com/api/public-totals";
const STORE_POLL_MS = 60000;
let storeStates = {}; // store -> "pending" | "released" | "held"; the last good answer is kept on failure
let storeReleaseAt = {}; // store -> ISO instant set in the Worker (MYS-143); empty until the first good answer

function storeOf(btn) {
  const platform = btn.getAttribute("data-platform");
  const ruStore = /^https:\/\/www\.rustore\.ru\//.test(btn.getAttribute("data-release-href") || "");
  return platform === "android" && ruStore ? "rustore" : platform;
}

function isReleased(btn, now) {
  if (now < buttonReleaseAt(btn)) return false;
  if (isLangHeld(btn)) return false; // MYS-157
  const store = storeOf(btn);
  const state = storeStates[store];
  if (store === "macos") return state === "pending" || state === "released";
  return state === "released";
}

// MYS-153: the pages ship in their post-launch state (scripts/build-i18n-pages.mjs), so until a badge's state
// is known the script keeps what the HTML shows instead of writing "Coming soon!" over it. Only the visible text
// follows the HTML: links still open only when isReleased says so.
let statesAnswered = false; // the Worker has sent storeStates at least once
let holdAnswered = false; // the first /launch-hold.json request has finished

function showsOpen(btn, now) {
  if (iosDisabled(btn)) return false;
  const closedForSure = now < buttonReleaseAt(btn) || (holdAnswered && isLangHeld(btn));
  if (closedForSure || statesAnswered) return isReleased(btn, now);
  return btn.getAttribute("data-status") === "available-now";
}

// MYS-143: the site is launched from LAUNCH_AT on, once at least one badge of the page is open.
function isLaunched(now) {
  return now >= pageLaunchAt() && Array.from(document.querySelectorAll(".dl-platform[data-platform]"))
    .some((btn) => !iosDisabled(btn) && isReleased(btn, now));
}

async function fetchStoreStates() {
  try {
    const res = await window.fetch(STORE_STATES_URL, { cache: "no-store" });
    const data = res.ok ? await res.json() : null;
    if (data) publishCollectors(data);
    if (!data || !data.storeStates || typeof data.storeStates !== "object") return null;
    const at = data.storeReleaseAt && typeof data.storeReleaseAt === "object" ? data.storeReleaseAt : {};
    return { states: data.storeStates, releaseAt: at };
  } catch {
    return null;
  }
}

// Alexandre (31/12/2026 14:15): the platform banner always follows the stores open on this page
// ("Disponível para Android e Mac. Em breve para Windows e iOS."), so it never goes out of date.
const BANNER_ORDER = ["macos", "windows", "android", "ios"];
const BANNER_NAMES = { macos: "Mac", windows: "Windows", android: "Android", ios: "iOS" };
function bannerList(names, lang) {
  if (lang.toLowerCase() === "ja") names = names.map((n) => n + "版");
  try {
    return new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(names);
  } catch {
    return names.join(", ");
  }
}
function updatePlatformBanner(now) {
  const banner = document.getElementById("app-coming-note");
  const i18n = window.TecnoI18n;
  if (!banner || !i18n) return;
  const open = [];
  const soon = [];
  BANNER_ORDER.forEach((platform) => {
    const btn = document.querySelector(`.dl-platform[data-platform="${platform}"]`);
    if (!btn) return;
    let name = BANNER_NAMES[platform];
    if (platform === "android" && storeOf(btn) === "rustore") name = "Android (RuStore)";
    (showsOpen(btn, now) ? open : soon).push(name);
  });
  if (!open.length) {
    banner.setAttribute("href", "#waitlist");
    banner.setAttribute("data-open-waitlist", "");
    if (!banner.hasAttribute("data-i18n")) {
      banner.setAttribute("data-i18n", "advantages.comingSoonBanner");
      setLaunchText(banner, "advantages.comingSoonBanner");
    }
    return;
  }
  const lang = document.documentElement.getAttribute("lang") || "en";
  const available = launchTranslation("advantages.bannerAvailable");
  const coming = launchTranslation("advantages.bannerComing");
  if (typeof available !== "string" || available === "advantages.bannerAvailable" || typeof coming !== "string") return;
  const parts = [available.replace("{list}", bannerList(open, lang))];
  if (soon.length) parts.push(coming.replace("{list}", bannerList(soon, lang)));
  const text = parts.join(" ");
  banner.removeAttribute("data-i18n");
  if (banner.textContent !== text) banner.textContent = text;
  banner.setAttribute("href", "#downloads");
  banner.removeAttribute("data-open-waitlist");
}

function applyLaunchMode() {
  const now = Date.now();
  const before = !isLaunched(now);
  // MYS-153: texts follow what the badges show; links and the classes below follow what is really open.
  const beforeText = now < pageLaunchAt() || !Array.from(document.querySelectorAll(".dl-platform[data-platform]"))
    .some((btn) => showsOpen(btn, now));
  document.documentElement.classList.toggle("is-before-launch", before);
  document.documentElement.classList.toggle("is-launched", !before);
  document.querySelectorAll(".dl-platform[data-platform]").forEach((btn) => {
    const ios = btn.getAttribute("data-platform") === "ios";
    if (iosDisabled(btn)) {
      btn.setAttribute("href", "#waitlist");
      btn.setAttribute("data-open-waitlist", "");
      btn.removeAttribute("target");
      btn.removeAttribute("rel");
      return;
    }
    const release = ios ? IOS_APP_STORE_URL : btn.getAttribute("data-release-href");
    const locked = !isReleased(btn, now);
    if (release) setReleaseStatus(btn, showsOpen(btn, now));
    if (locked) {
      btn.setAttribute("href", "#waitlist");
      btn.setAttribute("data-open-waitlist", "");
      btn.removeAttribute("target");
      btn.removeAttribute("rel");
    } else {
      btn.removeAttribute("data-open-waitlist");
      // Until a badge has its release link, keep the visitor on the download panel.
      if (release) {
        btn.setAttribute("href", release);
        if (isExternalStore(release)) {
          btn.setAttribute("target", "_blank");
          btn.setAttribute("rel", "noopener");
        }
      } else if ((btn.getAttribute("href") || "") === "#waitlist") btn.setAttribute("href", "#downloads");
    }
  });
  // MYS-147 (Alexandre, 31/12/2026 10:56): after the page's launch, the signup is for news and additional decks.
  document.querySelectorAll('#dl-panel-title [data-i18n^="hero.dlPanelTitle"]').forEach((el) => setLaunchText(el, beforeText ? "hero.dlPanelTitle" : "hero.dlPanelTitleLaunched"));
  document.querySelectorAll(".waitlist-title").forEach((el) => setLaunchText(el, beforeText ? "waitlist.title" : "waitlist.titleLaunched"));
  document.querySelectorAll('.waitlist-note [data-i18n^="waitlist.consent"]').forEach((el) => setLaunchText(el, beforeText ? "waitlist.consent" : "waitlist.consentLaunched"));
  updatePlatformBanner(now);
  const cta = document.getElementById("daily-download-cta");
  if (cta) {
    // MYS-154: label and link together, following what the badges show (the link only scrolls to them).
    if (beforeText) {
      cta.setAttribute("href", "#waitlist");
      cta.setAttribute("data-open-waitlist", "");
    } else {
      cta.removeAttribute("data-open-waitlist");
      cta.setAttribute("href", "#downloads");
    }
    setLaunchText(cta, beforeText ? "daily.signupCtaButton" : "daily.teaserCtaButton");
  }
}

// Unlocks an open page at the launch moment, without a reload. MYS-140: from a badge's release instant on,
// it also asks the Worker for the store states, every 60 s while a badge is still waiting for its store.
function watchLaunch() {
  let timer = null;
  let askedAt = -Infinity;
  let askedFor = 0; // how many badges were past their instant in the last request
  let lastRequest = 0;
  let lastAnswer = 0;

  const ask = async () => {
    const request = ++lastRequest;
    const hold = fetchLangHold().then(() => {
      holdAnswered = true;
      applyLaunchMode(); // a held badge says so even when the Worker does not answer
    });
    const [states] = await Promise.all([fetchStoreStates(), hold]);
    if (!states || request < lastAnswer) return; // failed, or a newer answer already arrived
    lastAnswer = request;
    statesAnswered = true;
    storeStates = states.states;
    storeReleaseAt = states.releaseAt;
    check();
  };

  function check(returning = false) {
    clearTimeout(timer);
    applyLaunchMode();
    const now = Date.now();
    const buttons = Array.from(document.querySelectorAll(".dl-platform[data-platform]")).filter((btn) => !iosDisabled(btn));
    // Next unlock by the clock: the global launch or an earlier per-badge release still ahead.
    const ahead = [pageLaunchAt(), ...buttons.map(buttonReleaseAt)].filter((at) => at > now);
    // Short steps: a single long timer can drift while the device sleeps.
    let delay = ahead.length ? Math.min(Math.min(...ahead) - now, 30000) : Infinity;

    // MYS-146 fix (31/12 12:03): the store instants come from the Worker, so from the page language's instant on
    // every badge counts as due and the page asks for them; before the first answer only the HTML instants are known.
    const past = now >= pageLaunchAt() ? buttons : buttons.filter((btn) => now >= buttonReleaseAt(btn));
    const waiting = past.some((btn) => !isReleased(btn, now));
    // A hidden tab does not ask; it checks once when it is visible again.
    if (past.length && document.visibilityState !== "hidden") {
      // Coming back to a page that is waiting asks right away (focus and visibilitychange arrive together).
      const minAge = returning && waiting ? 5000 : STORE_POLL_MS;
      const due = past.length > askedFor || Math.abs(now - askedAt) >= minAge;
      // Nothing left to wait for: ask again only when the visitor returns, in case of a manual hold.
      if (due && (waiting || returning || past.length > askedFor)) {
        askedAt = now;
        askedFor = past.length;
        ask();
      }
      if (waiting) delay = Math.min(delay, Math.max(askedAt + STORE_POLL_MS - now, 1000));
    }
    if (delay !== Infinity) timer = setTimeout(() => check(), delay);
  }
  check();
  const onReturn = () => {
    if (document.visibilityState !== "hidden") check(true);
  };
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("pageshow", onReturn);
  window.addEventListener("focus", onReturn);
  window.addEventListener("tecnotarot:langchange", applyLaunchMode);
  // Capture phase: the link is brought up to date before it is followed or copied.
  ["click", "auxclick", "contextmenu"].forEach((type) => document.addEventListener(type, applyLaunchMode, true));
}
watchLaunch(); // deferred script: the DOM is ready, and this must not wait for any fetch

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

  // Hero download panel: detect the visitor's platform without highlighting it; track platform clicks (no personal data)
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
      return null; // Linux or unknown
    };
    const detected = detectPlatform();
    if (detected) {
      const panel = document.getElementById("downloads");
      if (panel) panel.dataset.detectedPlatform = detected;
    }

    // MYS-153: the pages ship with the data-status expected after launch; the launch gate (setReleaseStatus)
    // corrects a badge when its store or the language hold says otherwise.
    // MYS-105c: 12 sparkles (3 aquamarine, 3 blue, 3 green, 3 gold) that move to a new spot on the
    // tight perimeter of the status text whenever their cycle ends while invisible.
    const sparkleTones = ["aqua", "blue", "green", "yellow", "aqua", "green", "blue", "aqua", "yellow", "green", "yellow", "blue"];
    // MYS-121: download bubbles only — 9 sparkles, 3 yellow, 2 aquamarine, 2 blue, 2 green,
    // interleaved so the colours stay balanced around the text. Other sparkle sets keep 12.
    const downloadSparkleTones = ["yellow", "aqua", "yellow", "blue", "yellow", "green", "aqua", "blue", "green"];
    const sparkleReduceMotion = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    const sparkleRand = (min, max) => min + Math.random() * (max - min);
    const sparkleCandidate = (w, h) => {
      const r = Math.random();
      if (r < 0.42) return { x: sparkleRand(0.02, 0.98) * w, y: sparkleRand(-2, 1) };
      if (r < 0.84) return { x: sparkleRand(0.02, 0.98) * w, y: h + sparkleRand(-1, 2) };
      const left = Math.random() < 0.5;
      return { x: left ? sparkleRand(-4, -1) : w + sparkleRand(1, 4), y: sparkleRand(0.15, 0.85) * h };
    };
    // MYS-161: sparkles inside the download bubbles are 15% smaller, so the text stays readable.
    const DOWNLOAD_SPARKLE_SCALE = 0.85;
    const placeSparkle = (svg, wrap, scale = 1) => {
      const w = wrap.clientWidth || 100;
      const h = wrap.clientHeight || 14;
      const others = [...wrap.children].filter((el) => el !== svg && el.dataset.sx !== undefined)
        .map((el) => ({ x: parseFloat(el.dataset.sx), y: parseFloat(el.dataset.sy) }));
      const nearest = (c) => others.reduce((m, o) => Math.min(m, Math.hypot(c.x - o.x, c.y - o.y)), Infinity);
      const minDist = Math.max(9, Math.min(16, w * 0.12));
      let best = null;
      let bestD = -1;
      for (let t = 0; t < 30; t++) {
        const c = sparkleCandidate(w, h);
        const d = nearest(c);
        if (d >= minDist) { best = c; break; }
        if (d > bestD) { bestD = d; best = c; }
      }
      // MYS-113: spread all sparkles 15% wider and 10% taller around the text.
      const x = w / 2 + (best.x - w / 2) * 1.15;
      const y = h / 2 + (best.y - h / 2) * 1.10;
      svg.dataset.sx = x.toFixed(2);
      svg.dataset.sy = y.toFixed(2);
      svg.style.left = x.toFixed(2) + "px";
      svg.style.top = y.toFixed(2) + "px";
      styleSparkle(svg, scale);
    };
    const styleSparkle = (svg, scale) => {
      const size = (sparkleRand(4, 6.5) * scale).toFixed(2) + "px";
      svg.style.width = size;
      svg.style.height = size;
      // Set once: a new duration on a running animation makes it skip to another cycle, which fires
      // "animationiteration" again and turns the slow sparkle into a fast flicker.
      if (!svg.style.getPropertyValue("--sparkle-duration")) {
        svg.style.setProperty("--sparkle-duration", sparkleRand(3.2, 5.2).toFixed(2) + "s");
      }
    };
    // MYS-166: the sparkles of an open download bubble use its whole area, icon included (css/style.css draws them
    // behind the icon and the text). Uniform spots inside the rounded border, kept apart from each other. They are
    // stored as fractions of the area, so a resize keeps the same distribution.
    const BUBBLE_INSET = 6; // px from the border to the centre of a sparkle
    const BUBBLE_CORNER = 6; // px, corner radius of the area left by that inset (the border radius is 12.8px)
    const placeBubbleSparkle = (svg, wrap) => {
      const w = Math.max(1, (wrap.clientWidth || 130) - 2 * BUBBLE_INSET);
      const h = Math.max(1, (wrap.clientHeight || 92) - 2 * BUBBLE_INSET);
      const others = [...wrap.children].filter((el) => el !== svg && el.dataset.sx !== undefined)
        .map((el) => ({ x: parseFloat(el.dataset.sx) * w, y: parseFloat(el.dataset.sy) * h }));
      const inCorner = (x, y) => Math.hypot(
        Math.max(0, BUBBLE_CORNER - Math.min(x, w - x)),
        Math.max(0, BUBBLE_CORNER - Math.min(y, h - y))
      ) > BUBBLE_CORNER;
      // Distances wrap around the area; plain ones would push the sparkles to the edges, away from the icon.
      const gap = (a, b, size) => Math.min(Math.abs(a - b), size - Math.abs(a - b));
      const minDist = 0.6 * Math.sqrt((w * h) / downloadSparkleTones.length);
      let best = { x: w / 2, y: h / 2 };
      let bestD = -1;
      for (let t = 0; t < 40 && bestD < minDist; t++) {
        const x = Math.random() * w;
        const y = Math.random() * h;
        if (inCorner(x, y)) continue;
        const d = others.reduce((m, o) => Math.min(m, Math.hypot(gap(x, o.x, w), gap(y, o.y, h))), Infinity);
        if (d > bestD) { bestD = d; best = { x, y }; }
      }
      const place = (side, key, f) => {
        svg.dataset[key] = f.toFixed(4);
        svg.style[side] = "calc(" + BUBBLE_INSET + "px + (100% - " + 2 * BUBBLE_INSET + "px) * " + f.toFixed(4) + ")";
      };
      place("left", "sx", best.x / w);
      place("top", "sy", best.y / h);
      styleSparkle(svg, DOWNLOAD_SPARKLE_SCALE);
    };
    // MYS-149: every .dl-sparkles set of this file (downloads, daily draw, music buttons, counts) pauses while off
    // screen and goes on from the same point just before it shows again (the margin covers the sparkles drawn
    // outside the text). Without the observer they always run. A removed set is released, never left paused.
    const sparkleView = window.IntersectionObserver ? new window.IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => {
        const state = isIntersecting || !target.isConnected ? "running" : "paused";
        [...target.children].forEach((svg) => { svg.style.animationPlayState = state; });
        if (!target.isConnected) sparkleView.unobserve(target);
      });
    }, { rootMargin: "80px" }) : null;
    const decorateDownloadStatus = (status) => {
      const available = status.classList.contains("is-available-now");
      const existing = status.querySelector(":scope > .dl-sparkles");
      if (!available) {
        if (existing) existing.remove();
        return;
      }
      if (existing) return;
      const ns = "http://www.w3.org/2000/svg";
      const wrap = document.createElement("span");
      wrap.className = "dl-sparkles";
      wrap.setAttribute("aria-hidden", "true");
      for (let i = 0; i < downloadSparkleTones.length; i++) {
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 12 12");
        svg.setAttribute("focusable", "false");
        svg.setAttribute("class", "dl-sparkle dl-sparkle--" + (i + 1) + " dl-sparkle--" + downloadSparkleTones[i]);
        svg.style.setProperty("--sparkle-delay", (-sparkleRand(0, 5.2)).toFixed(2) + "s");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M6 0C6.6 4.1 7.9 5.4 12 6C7.9 6.6 6.6 7.9 6 12C5.4 7.9 4.1 6.6 0 6C4.1 5.4 5.4 4.1 6 0Z");
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        wrap.appendChild(svg);
      }
      status.appendChild(wrap);
      [...wrap.children].forEach((svg) => placeBubbleSparkle(svg, wrap));
      wrap.addEventListener("animationiteration", (event) => {
        if (sparkleReduceMotion && sparkleReduceMotion.matches) return;
        const svg = event.target;
        if (!svg || !svg.classList || !svg.classList.contains("dl-sparkle")) return;
        if (event.animationName && event.animationName !== "dl-available-sparkle") return;
        placeBubbleSparkle(svg, wrap);
      });
      if (sparkleView) sparkleView.observe(wrap);
    };
    const applyDownloadStatus = () => {
      dlButtons.forEach((btn) => {
        const status = btn.querySelector(".dl-status");
        if (!status) return;
        const available = btn.dataset.status === "available-now";
        if (available) {
          clearAvailableLabel(status);
        } else {
          const key = pendingDownloadKey(btn);
          const fallback = key === "hero.comingSoon" ? "Coming soon" : "Coming soon!";
          const value = tr(key, fallback);
          status.classList.toggle("is-available-now", false);
          status.setAttribute("data-i18n", key);
          if (status.textContent !== value) status.textContent = value;
        }
        decorateDownloadStatus(status);
      });
    };
    applyDownloadStatus();
    window.addEventListener("tecnotarot:langchange", applyDownloadStatus);
    if (window.MutationObserver) {
      const statusObserver = new MutationObserver(applyDownloadStatus);
      dlButtons.forEach((btn) => {
        statusObserver.observe(btn, { attributes: true, attributeFilter: ["data-status"] });
        const status = btn.querySelector(".dl-status");
        if (status) {
          new MutationObserver(() => decorateDownloadStatus(status)).observe(status, { childList: true });
        }
      });
    }
    // MYS-108 / MYS-113: the same 12 dynamic sparkles (4 tones) around the daily draw label,
    // kept inside the button. The label is wrapped in JS so data-i18n moves to the inner
    // text span and language changes never wipe the sparkles.
    const drawBtn = document.getElementById("daily-draw-btn");
    const decorateDrawButton = () => {
      if (!drawBtn) return;
      let label = drawBtn.querySelector(":scope > .draw-cta-label");
      if (!label) {
        label = document.createElement("span");
        label.className = "draw-cta-label";
        const text = document.createElement("span");
        text.className = "draw-cta-text";
        const key = drawBtn.getAttribute("data-i18n");
        if (key) {
          text.setAttribute("data-i18n", key);
          drawBtn.removeAttribute("data-i18n");
        }
        while (drawBtn.firstChild) text.appendChild(drawBtn.firstChild);
        label.appendChild(text);
        drawBtn.appendChild(label);
      }
      if (label.querySelector(":scope > .dl-sparkles")) return;
      const ns = "http://www.w3.org/2000/svg";
      const wrap = document.createElement("span");
      wrap.className = "dl-sparkles draw-sparkles";
      wrap.setAttribute("aria-hidden", "true");
      for (let i = 0; i < 12; i++) {
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 12 12");
        svg.setAttribute("focusable", "false");
        svg.setAttribute("class", "dl-sparkle dl-sparkle--" + (i + 1) + " dl-sparkle--" + sparkleTones[i]);
        svg.style.setProperty("--sparkle-delay", (-sparkleRand(0, 5.2)).toFixed(2) + "s");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M6 0C6.6 4.1 7.9 5.4 12 6C7.9 6.6 6.6 7.9 6 12C5.4 7.9 4.1 6.6 0 6C4.1 5.4 5.4 4.1 6 0Z");
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        wrap.appendChild(svg);
      }
      label.appendChild(wrap);
      [...wrap.children].forEach((svg) => placeSparkle(svg, wrap));
      wrap.addEventListener("animationiteration", (event) => {
        if (sparkleReduceMotion && sparkleReduceMotion.matches) return;
        const svg = event.target;
        if (!svg || !svg.classList || !svg.classList.contains("dl-sparkle")) return;
        if (event.animationName && event.animationName !== "dl-available-sparkle") return;
        placeSparkle(svg, wrap);
      });
      if (sparkleView) sparkleView.observe(wrap);
    };
    decorateDrawButton();
    window.addEventListener("tecnotarot:langchange", () => {
      decorateDrawButton();
      const wrap = drawBtn && drawBtn.querySelector(".draw-sparkles");
      if (wrap) [...wrap.children].forEach((svg) => placeSparkle(svg, wrap));
    });
    if (drawBtn && window.ResizeObserver) {
      const label = drawBtn.querySelector(".draw-cta-label");
      if (label) {
        new ResizeObserver(() => {
          const wrap = label.querySelector(":scope > .draw-sparkles");
          if (wrap) [...wrap.children].forEach((svg) => placeSparkle(svg, wrap));
        }).observe(label);
      }
    }

    // The 12 four-tone sparkles of the music buttons.
    const musicSparkles = (className) => {
      const ns = "http://www.w3.org/2000/svg";
      const wrap = document.createElement("span");
      wrap.className = "dl-sparkles " + className;
      wrap.setAttribute("aria-hidden", "true");
      sparkleTones.forEach((tone, i) => {
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 12 12");
        svg.setAttribute("focusable", "false");
        svg.setAttribute("class", "dl-sparkle dl-sparkle--" + (i + 1) + " dl-sparkle--" + tone);
        svg.style.setProperty("--sparkle-delay", (-sparkleRand(0, 5.2)).toFixed(2) + "s");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M6 0C6.6 4.1 7.9 5.4 12 6C7.9 6.6 6.6 7.9 6 12C5.4 7.9 4.1 6.6 0 6C4.1 5.4 5.4 4.1 6 0Z");
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        wrap.appendChild(svg);
      });
      wrap.addEventListener("animationiteration", (event) => {
        if (sparkleReduceMotion && sparkleReduceMotion.matches) return;
        const svg = event.target;
        if (!svg || !svg.classList || !svg.classList.contains("dl-sparkle")) return;
        if (event.animationName && event.animationName !== "dl-available-sparkle") return;
        placeSparkle(svg, wrap);
      });
      if (sparkleView) sparkleView.observe(wrap);
      return wrap;
    };
    const addSparkleOverlay = (host, className) => {
      const wrap = musicSparkles(className);
      host.appendChild(wrap);
      const placeAll = () => [...wrap.children].forEach((svg) => placeSparkle(svg, wrap));
      placeAll();
      if (window.ResizeObserver) new ResizeObserver(placeAll).observe(wrap);
    };

    // MYS-111b: the same 12 dynamic sparkles around the Play / Pause Music label.
    const musicBtn = document.getElementById("gen-play-btn");
    // MYS-113: keep the larger music label on two balanced lines in every language.
    const fitMusicLabel = () => {
      if (!musicBtn) return;
      const label = musicBtn.querySelector(":scope > .gen-play-label");
      const text = label && label.querySelector(":scope > .gen-play-text");
      const icon = musicBtn.querySelector(":scope > .gen-play-icon");
      if (!label || !text || !icon) return;
      label.style.removeProperty("font-size");
      const cs = getComputedStyle(musicBtn);
      const row = musicBtn.parentElement;
      const viz = document.getElementById("gen-music-viz-btn");
      const container = row.parentElement.parentElement;
      const rowGap = parseFloat(getComputedStyle(row).columnGap) || 0;
      const buttonWidth = viz
        ? container.clientWidth - viz.getBoundingClientRect().width - rowGap
        : (container.clientWidth - rowGap) * 0.75;
      const borders = (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.borderRightWidth) || 0);
      const available = buttonWidth - borders - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
        - icon.getBoundingClientRect().width - (parseFloat(cs.columnGap) || 0);
      if (available <= 0) return;

      const previousWidth = label.style.width;
      const countLines = () => {
        const range = document.createRange();
        range.selectNodeContents(text);
        const tops = [];
        for (const r of range.getClientRects()) {
          if (r.width > 0 && !tops.some((top) => Math.abs(top - r.top) < 5)) tops.push(r.top);
        }
        return tops.length;
      };
      label.style.width = "max-content";
      const natural = label.getBoundingClientRect().width;
      let lo = 1;
      let hi = Math.ceil(natural) + 1;
      for (let i = 0; i < 14 && hi - lo > 1; i++) {
        const mid = (lo + hi) / 2;
        label.style.width = mid + "px";
        if (countLines() <= 2) hi = mid;
        else lo = mid;
      }
      let width = Math.ceil(hi) + 1;
      label.style.width = width + "px";
      // Very short labels that cannot split into two lines keep their natural width.
      if (countLines() < 2 && natural <= available) width = Math.ceil(natural) + 1;
      width = Math.min(width, Math.floor(available));
      label.style.width = previousWidth;
      const value = width + "px";
      if (previousWidth !== value) label.style.width = value;
    };
    const decorateMusicButton = () => {
      if (!musicBtn) return;
      const label = musicBtn.querySelector(":scope > .gen-play-label");
      if (!label) return;
      fitMusicLabel();
      let wrap = label.querySelector(":scope > .music-sparkles");
      if (!wrap) label.appendChild(wrap = musicSparkles("music-sparkles"));
      [...wrap.children].forEach((svg) => placeSparkle(svg, wrap));
    };
    decorateMusicButton();
    if (musicBtn) {
      musicBtn.addEventListener("tecnotarot:musiclabel", decorateMusicButton);
      window.addEventListener("tecnotarot:langchange", decorateMusicButton);
      const musicLabel = musicBtn.querySelector(":scope > .gen-play-label");
      if (musicLabel && window.ResizeObserver) {
        new ResizeObserver(decorateMusicButton).observe(musicLabel);
      }
      window.addEventListener("resize", decorateMusicButton);
      if (document.fonts && document.fonts.ready) document.fonts.ready.then(decorateMusicButton);
    }

    // Deck cards: the same sparkles around each button label (the FFTs draw their own sparks, js/audio.js).
    // The catalog is rendered again on language changes, so this runs after every render.
    const decorateDeckMusic = () => {
      document.querySelectorAll(".deck-music").forEach((box) => {
        addSparkleOverlay(box.querySelector(".gen-play-label"), "music-sparkles");
      });
    };
    decorateDeckMusic();
    window.addEventListener("tecnotarot:decksrendered", decorateDeckMusic);

    // MYS-119: download counts, with sparkles when a number changes. MYS-121: 9 sparkles.
    const addCountSparkles = (host) => {
      const ns = "http://www.w3.org/2000/svg";
      const wrap = document.createElement("span");
      wrap.className = "dl-sparkles count-sparkles";
      wrap.setAttribute("aria-hidden", "true");
      for (let i = 0; i < downloadSparkleTones.length; i++) {
        const svg = document.createElementNS(ns, "svg");
        svg.setAttribute("viewBox", "0 0 12 12");
        svg.setAttribute("focusable", "false");
        svg.setAttribute("class", "dl-sparkle dl-sparkle--" + (i + 1) + " dl-sparkle--" + downloadSparkleTones[i]);
        svg.style.setProperty("--sparkle-delay", (-sparkleRand(0, 5.2)).toFixed(2) + "s");
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", "M6 0C6.6 4.1 7.9 5.4 12 6C7.9 6.6 6.6 7.9 6 12C5.4 7.9 4.1 6.6 0 6C4.1 5.4 5.4 4.1 6 0Z");
        path.setAttribute("fill", "currentColor");
        svg.appendChild(path);
        wrap.appendChild(svg);
      }
      host.appendChild(wrap);
      [...wrap.children].forEach((svg) => placeSparkle(svg, wrap, DOWNLOAD_SPARKLE_SCALE));
      wrap.addEventListener("animationiteration", (event) => {
        if (sparkleReduceMotion && sparkleReduceMotion.matches) return;
        const svg = event.target;
        if (!svg || !svg.classList || !svg.classList.contains("dl-sparkle")) return;
        if (event.animationName && event.animationName !== "dl-available-sparkle") return;
        placeSparkle(svg, wrap, DOWNLOAD_SPARKLE_SCALE);
      });
      if (sparkleView) sparkleView.observe(wrap);
      return wrap;
    };
    // MYS-158: they only start once /launch-hold.json says "showDownloadCounts": true.
    let countsStarted = false;
    const startDownloadCounts = () => {
      if (countsStarted || !showDownloadCounts) return;
      countsStarted = true;
      createDownloadCounts({
        win: window,
        doc: document,
        buttons: dlButtons,
        translate: (key) => tr(key, null),
        getLang: () => (window.TecnoI18n ? window.TecnoI18n.getLang() : document.documentElement.lang),
        addSparkles: addCountSparkles,
        isShown: () => showDownloadCounts,
      });
    };
    startDownloadCounts();
    window.addEventListener("tecnotarot:downloadcounts", startDownloadCounts);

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
          // Only count a store click when the badge really leads to a store (B2:
          // until launch the badges open the email signup instead).
          const isStoreLink = /^https?:\/\//i.test(btn.getAttribute("href") || "");
          if (store && isStoreLink) {
            const lang = (window.TecnoI18n && typeof window.TecnoI18n.getLang === "function"
              ? window.TecnoI18n.getLang()
              : document.documentElement.lang) || "en";
            gtag("event", "store_click", { store, lang });
          }
        }
        // Until launch the badges point to #waitlist: the shared handler below opens
        // the signup. If a badge ever points elsewhere, keep moving focus there.
        if (btn.hasAttribute("data-open-waitlist")) return;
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

function scrollToSignup() {
  const section = document.getElementById("waitlist");
  if (!section) return;
  if (window.TecnoWaitlist && typeof window.TecnoWaitlist.open === "function") {
    window.TecnoWaitlist.open(true);
  } else {
    const toggle = document.getElementById("waitlist-toggle");
    if (toggle && toggle.getAttribute("aria-expanded") !== "true") toggle.click();
    const email = document.getElementById("waitlist-email");
    if (email) email.focus({ preventScroll: true });
  }
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  section.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  // Focus again after the panel finishes opening, so mobile keyboards land on the email field.
  const email = document.getElementById("waitlist-email");
  if (email) {
    const focusEmail = () => { try { email.focus({ preventScroll: true }); } catch (err) { email.focus(); } };
    focusEmail();
    setTimeout(focusEmail, 380);
  }
  if (history.replaceState) history.replaceState(null, "", "#waitlist");
}

function scrollToDownloadPanel() {
  const target = document.getElementById("downloads");
  if (!target) return;
  const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
  const first = target.querySelector("a, button");
  if (first) setTimeout(() => first.focus({ preventScroll: true }), reduce ? 0 : 450);
}

// B2 (until launch): store badges, the final banner and the
// post-draw button link to #waitlist. A click opens the email signup panel and
// focuses the email field (js/waitlist.js exposes window.TecnoWaitlist.open).
document.addEventListener("click", (e) => {
  const link = e.target instanceof Element ? e.target.closest('a[data-open-waitlist][href="#waitlist"]') : null;
  if (!link) return;
  // After launch, a store badge that still has the waitlist link is not published yet: it opens the signup.
  if (link.id === "daily-download-cta" && isLaunched(Date.now())) {
    e.preventDefault();
    scrollToDownloadPanel();
    return;
  }
  const section = document.getElementById("waitlist");
  if (!section) return;
  e.preventDefault();
  scrollToSignup();
});

// From the launch on, the post-draw call scrolls to the download panel.
document.addEventListener("click", (e) => {
  if (!isLaunched(Date.now())) return;
  const link = e.target instanceof Element ? e.target.closest("#daily-download-cta") : null;
  if (!link || link.hasAttribute("data-open-waitlist")) return;
  const href = link.getAttribute("href") || "";
  if (href !== "#download" && href !== "#downloads") return;
  e.preventDefault();
  scrollToDownloadPanel();
});

// Download explanations and regional Android store.
document.addEventListener("DOMContentLoaded", () => {
  const cards = Array.from(document.querySelectorAll(".dl-card"));
  if (!cards.length) return;

  const syncStore = () => {
    if (window.TecnoI18n && typeof window.TecnoI18n.applyAndroidStore === "function") {
      window.TecnoI18n.applyAndroidStore();
    }
  };
  syncStore();

  let active = null;
  let pinned = false;
  let closeTimer = null;
  let dismissedHover = null;
  let frame = 0;

  const items = cards.map((card) => ({
    card,
    button: card.querySelector(".dl-info-btn"),
    tip: card.querySelector(".dl-tooltip")
  })).filter((item) => item.button && item.tip);

  const clamp = (v, min, max) => Math.max(min, Math.min(v, max));

  function position(item) {
    const { card, tip } = item;
    const margin = 8;
    const gap = 10;
    const vw = document.documentElement.clientWidth || window.innerWidth;

    tip.style.maxWidth = Math.max(0, Math.min(280, vw - margin * 2)) + "px";
    tip.style.left = "0px";
    tip.style.top = "0px";
    const origin = tip.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    const w = origin.width;
    const center = rect.left + rect.width / 2;

    const left = clamp(center - w / 2, margin, Math.max(margin, vw - margin - w));
    const top = rect.bottom + gap;
    const arrow = clamp(center - left, 16, Math.max(16, w - 16));

    tip.style.left = (left - origin.left) + "px";
    tip.style.top = (top - origin.top) + "px";
    tip.style.setProperty("--dl-arrow-x", arrow + "px");
  }

  function cancelClose() {
    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = null;
  }

  function close() {
    cancelClose();
    if (active) {
      active.tip.hidden = true;
      active.button.setAttribute("aria-expanded", "false");
      active.card.classList.remove("dl-card--tip-open");
    }
    active = null;
    pinned = false;
  }

  // MYS-171: no info tooltip while the bubble is coming soon, and an open one closes if its bubble closes.
  const closedBubble = (item) => !!item.card.querySelector('.dl-platform[data-status="coming-soon"]');
  if (window.MutationObserver) {
    const watch = new MutationObserver(() => { if (active && closedBubble(active)) close(); });
    cards.forEach((card) => {
      const link = card.querySelector(".dl-platform");
      if (link) watch.observe(link, { attributes: true, attributeFilter: ["data-status"] });
    });
  }

  function open(item, pin) {
    cancelClose();
    if (closedBubble(item)) return;
    if (active !== item) {
      close();
      active = item;
      item.tip.hidden = false;
      item.button.setAttribute("aria-expanded", "true");
      item.card.classList.add("dl-card--tip-open");
    }
    pinned = !!pin || pinned;
    position(item);
  }

  items.forEach((item) => {
    const { card, button, tip } = item;
    card.addEventListener("pointerenter", (e) => {
      if (e.pointerType !== "mouse") return;
      cancelClose();
      if (dismissedHover === item) return;
      if (pinned && active !== item) return;
      open(item, false);
    });
    card.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse" || dismissedHover === item) return;
      if (active !== item && !pinned) open(item, false);
    });
    card.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "mouse") return;
      if (dismissedHover === item) dismissedHover = null;
      cancelClose();
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (active === item && !pinned && document.activeElement !== button) close();
      }, 120);
    });
    button.addEventListener("focus", () => {
      let keyboard = true;
      try { keyboard = button.matches(":focus-visible"); } catch {}
      if (keyboard) open(item, false);
    });
    card.addEventListener("focusout", (e) => {
      if (active === item && !card.contains(e.relatedTarget)) {
        if (!pinned || e.relatedTarget) close();
      }
    });
    button.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (active === item && pinned) {
        dismissedHover = item;
        close();
      } else if (active === item && e.detail > 0 && e.pointerType === "mouse") {
        // The pointer already opened it by hovering; a click keeps it open until toggled again.
        open(item, true);
      } else {
        dismissedHover = null;
        open(item, true);
      }
    });
    tip.addEventListener("click", (e) => {
      e.stopPropagation();
    });
  });

  document.addEventListener("click", (e) => {
    if (!active) return;
    const target = e.target;
    if (target instanceof Node && (active.button.contains(target) || active.tip.contains(target))) return;
    if (active.card.contains(target)) dismissedHover = active;
    close();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && active) {
      dismissedHover = active;
      close();
    }
  });

  const reposition = () => {
    if (!active || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!active) return;
      const rect = active.card.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) close();
      else position(active);
    });
  };
  window.addEventListener("scroll", reposition, { passive: true, capture: true });
  window.addEventListener("resize", reposition);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", reposition);

  window.addEventListener("tecnotarot:langchange", () => {
    syncStore();
    if (active) position(active);
  });
});
