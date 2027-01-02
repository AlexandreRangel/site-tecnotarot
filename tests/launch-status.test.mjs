// Runs the real js/main.js against the store badges of the 32 built homepages, with a fake clock,
// and checks the visible status of each badge (label, data-status, style and sparkles).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const main = read("js/main.js");
const languages = JSON.parse(read("i18n/languages.json"));

const BEFORE = "2027-01-01T02:59:59Z";
const LAUNCH = "2027-01-01T03:00:00Z";
const MACOS = "https://downloads.tecnotarot.com/macos";
const OTHERS = ["ios", "android", "windows"];
const PLAY = "https://play.google.com/store/apps/details?id=org.quasecinema.tarot";
const MICROSOFT = "https://apps.microsoft.com/detail/9NRX3ZPSVCS2";
const AVAILABLE = {
  ar: "متاح الآن!", cs: "Dostupné nyní!", da: "Tilgængelig nu!", de: "Jetzt verfügbar!",
  el: "Διαθέσιμο τώρα!", en: "Available Now!", es: "¡Disponible ahora!", "es-ES": "¡Ya disponible!", fi: "Saatavilla nyt!",
  fr: "Disponible dès maintenant !", he: "זמין עכשיו!", hi: "अब उपलब्ध है!", hu: "Már elérhető!",
  id: "Tersedia sekarang!", it: "Disponibile ora!", ja: "今すぐ利用できます！", ko: "지금 이용 가능!",
  ms: "Tersedia sekarang!", nb: "Tilgjengelig nå!", nl: "Nu beschikbaar!", pl: "Dostępne już teraz!",
  "pt-BR": "Disponível agora!", "pt-PT": "Já disponível!", ro: "Disponibil acum!", ru: "Уже доступно!", sv: "Tillgänglig nu!",
  th: "พร้อมใช้งานแล้ว!", tr: "Şimdi kullanılabilir!", uk: "Уже доступно!", vi: "Có sẵn ngay bây giờ!",
  "zh-Hans": "现已推出！", "zh-Hant": "現已推出！",
};

// Just enough DOM for the badges: attributes, classes, text, children and mutation observers.
class Element {
  constructor(attrs = {}, text = "") {
    this.attrs = new Map(Object.entries(attrs));
    this.children = [];
    this.listeners = {};
    this.observers = [];
    this.dataset = {};
    for (const [name, value] of this.attrs) if (name.startsWith("data-")) this.dataset[name.slice(5)] = value;
    this.text = text;
    const style = new Map();
    this.style = { setProperty: (k, v) => style.set(k, v), getPropertyValue: (k) => style.get(k) || "" };
  }
  get id() { return this.attrs.get("id") || ""; }
  get className() { return this.attrs.get("class") || ""; }
  set className(v) { this.attrs.set("class", v); }
  get textContent() { return this.text; }
  set textContent(v) { this.text = v; this.children = []; this.notify("childList"); }
  get classList() {
    const names = () => new Set(this.className.split(" ").filter(Boolean));
    return {
      contains: (c) => names().has(c),
      add: (c) => { this.className = [...names().add(c)].join(" "); },
      remove: (c) => { const s = names(); s.delete(c); this.className = [...s].join(" "); },
      toggle: (c, on) => { const s = names(); if (on) s.add(c); else s.delete(c); this.className = [...s].join(" "); },
    };
  }
  notify(type, attribute) {
    for (const o of this.observers) {
      if (o.options[type === "attributes" ? "attributes" : "childList"]
        && (!attribute || o.options.attributeFilter.includes(attribute))) queueMicrotask(o.callback);
    }
  }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) {
    this.attrs.set(n, String(v));
    if (n.startsWith("data-")) this.dataset[n.slice(5)] = String(v);
    this.notify("attributes", n);
  }
  removeAttribute(n) { this.attrs.delete(n); }
  hasAttribute(n) { return this.attrs.has(n); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  appendChild(child) { child.parent = this; this.children.push(child); this.notify("childList"); return child; }
  remove() { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent.notify("childList"); }
  querySelector(selector) {
    if (selector === ".dl-status") return this.status || null;
    if (selector === ":scope > .dl-sparkles") return this.children.find((c) => c.classList.contains("dl-sparkles")) || null;
    return null;
  }
  closest() { return null; }
}

function badges(code) {
  const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);
  return (html.match(/<a\b[^>]*\bclass="dl-platform"[^>]*>[\s\S]*?<\/a>/g) || []).map((block) => {
    const tag = block.slice(0, block.indexOf(">") + 1);
    const button = new Element(Object.fromEntries(
      [...tag.slice(2, -1).matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ""])));
    const [, cls, key, text] = block.match(/<span class="(dl-status[^"]*)"(?: data-i18n="([^"]+)")?>([^<]*)<\/span>/);
    button.status = new Element(key ? { class: cls, "data-i18n": key } : { class: cls }, text);
    return button;
  });
}

const flush = () => new Promise((r) => setImmediate(r));

// worker.states: what the Worker answers in public-totals "storeStates"; null when it does not answer.
// MYS-143: macOS needs its store released too, so it is released here unless a test says otherwise.
async function load({ now, code = "en", dictionaryReady = true, states = { macos: "released" }, hold = {}, pageLang = false }) {
  const worker = { states };
  const requests = [];
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse(now) });
  const buttons = badges(code);
  const doc = new Element();
  const win = new Element();
  const emit = (target, type, event = {}) => (target.listeners[type] || []).forEach((fn) => fn(event));
  let lang = code;
  let ready = dictionaryReady;
  const t = (key) => {
    if (!ready) return key;
    return key.split(".").reduce((o, k) => o?.[k], JSON.parse(read(`i18n/${lang}.json`))) ?? key;
  };
  // What js/i18n.js does on load and on a language change.
  const setLanguage = async (next) => {
    lang = next;
    ready = true;
    for (const { status } of buttons) { const key = status.getAttribute("data-i18n"); if (key) status.textContent = t(key); }
    emit(win, "tecnotarot:langchange");
    await flush();
  };
  // Without the attribute the script treats the page as having no language: no hold, LAUNCH_AT.
  const root = new Element(pageLang ? { lang: code } : {});
  Object.assign(doc, {
    visibilityState: "visible",
    documentElement: root,
    getElementById: () => null,
    querySelectorAll: (s) => (s === ".dl-platform[data-platform]" ? buttons : []),
    createElement: () => new Element(),
    createElementNS: () => new Element(),
  });
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(target, options) { target.observers.push({ callback: this.callback, options }); }
  }
  Object.assign(win, {
    setTimeout: (f, d) => setTimeout(f, d),
    clearTimeout: (id) => clearTimeout(id),
    fetch: async (url) => {
      if (url === "/launch-hold.json") return { ok: true, json: async () => ({ hold }) }; // MYS-157
      requests.push({ url, at: new Date().toISOString() });
      return worker.states ? { ok: true, json: async () => ({ storeStates: { ...worker.states } }) } : { ok: false };
    },
    MutationObserver,
    TecnoI18n: { init: async () => { if (!ready) await setLanguage(lang); }, t, getLang: () => lang },
  });
  vm.runInNewContext(main, {
    window: win, document: doc, Element, Date, Intl, MutationObserver, navigator: { userAgent: "Macintosh" },
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout, history: {},
  });
  const start = async () => {
    for (const fn of doc.listeners.DOMContentLoaded) await fn();
    await flush();
  };
  const badge = (platform) => buttons.find((b) => b.dataset.platform === platform);
  const state = (platform) => {
    const b = badge(platform);
    return {
      href: b.getAttribute("href"),
      status: b.getAttribute("data-status"),
      label: b.status.textContent,
      styled: b.status.classList.contains("is-available-now"),
      sparkles: b.status.children.map((wrap) => wrap.children.length),
    };
  };
  // The store state requests of the launch gate (the download counts ask the same URL once per load).
  return { start, state, win, doc, emit, setLanguage, badge, worker, requests };
}

const locked = (label) => ({ href: "#waitlist", status: "coming-soon", label, styled: false, sparkles: [] });
const launched = (label) => ({ href: MACOS, status: "available-now", label, styled: true, sparkles: [9] });

function assertOthersComingSoon(site, code) {
  const { hero } = JSON.parse(read(`i18n/${code}.json`));
  for (const platform of OTHERS) {
    // MYS-140: the Worker reports only macOS as released here, so nothing else opens.
    const ios = platform === "ios";
    assert.deepEqual(site.state(platform),
      { href: "#waitlist", status: "coming-soon", label: ios ? hero.comingJanuary2027 : hero.releaseJanuary1, styled: false, sparkles: [] }, `${code} ${platform}`);
  }
}

test("the expected labels cover the 32 languages and match i18n/", () => {
  assert.deepEqual(Object.keys(AVAILABLE).sort(), languages.map((l) => l.code).sort());
  for (const { code } of languages) assert.equal(JSON.parse(read(`i18n/${code}.json`)).hero.availableNow, AVAILABLE[code], code);
  // MYS-143: both pending labels read "Coming soon!" while no launch date is announced.
  for (const { code } of languages) {
    const { hero } = JSON.parse(read(`i18n/${code}.json`));
    assert.equal(hero.releaseJanuary1, hero.comingJanuary2027, code);
    assert.match(hero.releaseJanuary1, /^\D+[!！]$/, code);
  }
  for (const [code, label] of [["en", "Coming soon!"], ["pt-BR", "Em breve!"], ["pt-PT", "Brevemente!"], ["ru", "Скоро!"]]) {
    assert.equal(JSON.parse(read(`i18n/${code}.json`)).hero.releaseJanuary1, label);
  }
});

test("MYS-143: no launch date is announced in any language, in llms.txt or on the Chinese deck", () => {
  const months = /january|janeiro|enero|janvier|januar|gennaio|январ|1\s?月|1월|يناير|ocak|styczni|ledna|leden|Ιανουαρ|tammiku|ינואר|जनवरी|január|ianuarie|มกราคม|січ(ень|н)|tháng 1(?!\d)/i;
  const chinese = JSON.parse(read("data/decks.json")).tiers.upcoming.find((d) => d.id === "chinese").releaseDateText;
  for (const { code } of languages) {
    const { _disabled_ios_aptoide, pamelaHistory, ...dict } = JSON.parse(read(`i18n/${code}.json`));
    const { releaseJanuary1, comingJanuary2027, ...hero } = dict.hero; // the key names, not the texts
    const texts = JSON.stringify({ ...dict, hero, pending: [releaseJanuary1, comingJanuary2027] });
    assert.doesNotMatch(texts, months, code);
    assert.doesNotMatch(texts, /2027/, code);
    for (const text of [dict.hero.dlPanelTitle, dict.advantages.comingSoonBanner, dict.decks.chineseRelease]) assert.doesNotMatch(text, /\d/, code);
    assert.equal(chinese[code], dict.decks.chineseRelease, code);
    assert.equal(/RuStore/.test(dict.advantages.comingSoonBanner), code === "ru", code);
    const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`).replaceAll("hero.comingJanuary2027", "").replaceAll("hero.releaseJanuary1", "");
    // Asset cache-busting versions are not public launch dates.
    assert.doesNotMatch(html.replace(/\?v=\d{8}-mys[\w-]+/g, "?v="), /2027/, code);
  }
  assert.doesNotMatch(read("llms.txt"), /2027|January|Thursday/i);
});

test("at 02:59:59Z macOS still says coming soon in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: BEFORE, code });
    await site.start();
    assert.deepEqual(site.state("macos"), locked(JSON.parse(read(`i18n/${code}.json`)).hero.releaseJanuary1), code);
    assertOthersComingSoon(site, code);
  }
});

test("an open page switches macOS link, label, style and sparkles exactly at 03:00:00Z", async () => {
  for (const { code } of languages) {
    const site = await load({ now: BEFORE, code });
    await site.start();
    mock.timers.tick(999);
    assert.deepEqual(site.state("macos"), locked(JSON.parse(read(`i18n/${code}.json`)).hero.releaseJanuary1), code);
    mock.timers.tick(1);
    await flush();
    assert.deepEqual(site.state("macos"), launched(""), code);
    assertOthersComingSoon(site, code);
  }
});

test("a page loaded at launch shows available now in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code });
    await site.start();
    assert.deepEqual(site.state("macos"), launched(""), code);
    assertOthersComingSoon(site, code);
  }
});

test("a dictionary that loads after the launch gate still ends with the right label", async () => {
  const site = await load({ now: LAUNCH, code: "pt-BR", dictionaryReady: false });
  // MYS-153: the page ships open, and stays so while nothing is known.
  assert.equal(site.state("macos").label, "");
  await site.start();
  assert.deepEqual(site.state("macos"), launched(""));
});

test("language changes and focus or click checks never duplicate the sparkles", async () => {
  const site = await load({ now: LAUNCH });
  await site.start();
  for (const code of ["pt-BR", "ja", "en"]) {
    await site.setLanguage(code);
    site.emit(site.win, "focus");
    site.emit(site.doc, "click", { target: null });
    await flush();
    assert.deepEqual(site.state("macos"), launched(""), code);
  }
});

test("a clock moved back before launch restores coming soon", async () => {
  const site = await load({ now: LAUNCH });
  await site.start();
  mock.timers.setTime(Date.parse(BEFORE));
  site.emit(site.win, "focus");
  await flush();
  assert.deepEqual(site.state("macos"), locked("Coming soon!"));
});

test("download status sparkles are 9, with 3 yellow, 2 aquamarine, 2 blue and 2 green", async () => {
  const site = await load({ now: LAUNCH });
  await site.start();
  const tones = (platform) => {
    const wrap = site.badge(platform).status.children.find((c) => c.classList.contains("dl-sparkles"));
    return wrap ? wrap.children.map((svg) => (svg.className.match(/dl-sparkle--(aqua|blue|green|yellow)\b/) || [])[1]) : [];
  };
  const macos = tones("macos");
  assert.equal(macos.length, 9);
  const count = (tone) => macos.filter((t) => t === tone).length;
  assert.equal(count("yellow"), 3);
  assert.equal(count("aqua"), 2);
  assert.equal(count("blue"), 2);
  assert.equal(count("green"), 2);
  // Interleaved: no two neighbours share a colour, and the ends differ too.
  for (let i = 0; i < macos.length; i++) assert.notEqual(macos[i], macos[(i + 1) % macos.length]);
});

test("download count sparkles use the same 9-colour set; music and daily-draw sparkles stay at 12", () => {
  const tones = main.match(/const downloadSparkleTones = (\[[^\]]+\])/);
  assert.ok(tones);
  const list = JSON.parse(tones[1]);
  assert.equal(list.length, 9);
  assert.deepEqual(
    Object.fromEntries(["yellow", "aqua", "blue", "green"].map((t) => [t, list.filter((x) => x === t).length])),
    { yellow: 3, aqua: 2, blue: 2, green: 2 },
  );
  const countBlock = main.slice(main.indexOf('wrap.className = "dl-sparkles count-sparkles"'));
  assert.match(countBlock.slice(0, 600), /downloadSparkleTones\[i\]/);
  // Music buttons share one helper that draws one sparkle per entry of the 12-tone list; daily draw has its own loop
  const musicTones = JSON.parse(main.match(/const sparkleTones = (\[[^\]]+\])/)[1]);
  assert.equal(musicTones.length, 12);
  const musicHelper = main.slice(main.indexOf("const musicSparkles = "));
  assert.match(musicHelper.slice(0, 400), /sparkleTones\.forEach\(\(tone, i\)/);
  assert.match(main, /musicSparkles\("music-sparkles"\)/);
  assert.match(main, /addSparkleOverlay\(box\.querySelector\("\.gen-play-label"\), "music-sparkles"\)/);
  assert.doesNotMatch(main, /viz-sparkles/); // the FFTs draw their own sparks (js/audio.js)
  assert.equal((main.match(/for \(let i = 0; i < 12; i\+\+\)/g) || []).length, 1);
});

/* ---- MYS-140: a store badge opens only after its instant AND when the Worker reports it released ---- */

const PENDING = { android: "pending", windows: "pending", rustore: "pending", ios: "pending", macos: "pending" };
const open = (href, code = "en") => ({ href, status: "available-now", label: "", styled: true, sparkles: [9] });
const waiting = locked("Coming soon!");
const tick = async (ms) => { mock.timers.tick(ms); await flush(); };

test("released in the Worker before the instant: nothing opens and nothing is asked until 03:00:00Z", async () => {
  const site = await load({ now: "2027-01-01T02:50:00Z", states: { ...PENDING, android: "released", windows: "released", macos: "released" } });
  await flush();
  assert.deepEqual(site.requests, []); // before start(), so without the request of the download counts
  await site.start();
  site.requests.length = 0;
  for (let i = 0; i < 10; i++) site.emit(site.win, "focus");
  await tick(10 * 60000 - 1);
  assert.deepEqual(site.requests, []);
  for (const p of ["android", "windows", "macos"]) assert.deepEqual(site.state(p), waiting, p);
  await tick(1);
  assert.equal(site.requests[0].at, "2027-01-01T03:00:00.000Z");
  assert.deepEqual(site.state("android"), open(PLAY));
  assert.deepEqual(site.state("windows"), open(MICROSOFT));
  assert.equal(site.badge("android").getAttribute("target"), "_blank");
  assert.deepEqual(site.state("macos"), launched(""));
  assert.equal(site.state("ios").href, "#waitlist");
});

test("a page loaded after launch opens the released stores in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code, states: { ...PENDING, android: "released", windows: "released", ios: "released" } });
    await site.start();
    assert.deepEqual(site.state("windows"), open(MICROSOFT, code), code);
    // Google Play released does not open the RuStore badge of /ru/.
    if (code === "ru") assert.deepEqual(site.state("android"), locked(JSON.parse(read("i18n/ru.json")).hero.releaseJanuary1));
    else assert.deepEqual(site.state("android"), open(PLAY, code), code);
    assert.equal(site.state("ios").href, "#waitlist", code);
  }
});

test("after the instant a pending badge asks every 60 s, opens when released, and then stops asking", async () => {
  const site = await load({ now: LAUNCH, states: { ...PENDING, macos: "released" } });
  await flush();
  const times = () => site.requests.map((r) => r.at.slice(11, 19));
  assert.deepEqual(times(), ["03:00:00"]);
  await tick(59999);
  assert.equal(site.requests.length, 1);
  await tick(1);
  site.worker.states.windows = "released";
  await tick(60000);
  assert.deepEqual(times(), ["03:00:00", "03:01:00", "03:02:00"]);
  assert.equal(site.state("windows").href, MICROSOFT);
  assert.equal(site.state("android").href, "#waitlist");
  site.worker.states.android = "released";
  await tick(60000);
  assert.equal(site.state("android").href, PLAY);
  await tick(3600000);
  assert.equal(site.requests.length, 4);
});

test("failures and answers without storeStates keep the badges pending, and never undo a release", async () => {
  const site = await load({ now: LAUNCH, states: null });
  await site.start();
  // MYS-153: with no answer at all the text stays as shipped, and the link stays locked.
  assert.deepEqual(site.state("windows"), unanswered);
  site.worker.states = {};
  await tick(60000);
  assert.deepEqual(site.state("windows"), waiting);
  assert.deepEqual(site.state("macos"), waiting); // MYS-143: an unknown state never opens macOS
  site.worker.states = { windows: "released" };
  await tick(60000);
  assert.deepEqual(site.state("windows"), open(MICROSOFT));
  site.worker.states = null;
  await tick(120000);
  assert.deepEqual(site.state("windows"), open(MICROSOFT));
});

test("a hidden tab does not ask; coming back asks once, right away", async () => {
  const site = await load({ now: LAUNCH, states: { ...PENDING } });
  await flush();
  site.doc.visibilityState = "hidden";
  await tick(10 * 60000);
  assert.equal(site.requests.length, 1);
  site.worker.states.windows = "released";
  site.doc.visibilityState = "visible";
  site.emit(site.doc, "visibilitychange");
  site.emit(site.win, "focus");
  await flush();
  assert.equal(site.requests.length, 2);
  assert.equal(site.state("windows").href, MICROSOFT);
});

test("a manual hold closes macOS or an open store badge, and only a release opens them again", async () => {
  const site = await load({ now: LAUNCH, states: { ...PENDING, android: "released", windows: "released", macos: "held" } });
  await site.start();
  assert.deepEqual(site.state("macos"), waiting);
  site.worker.states.macos = "pending";
  site.worker.states.windows = "held";
  await tick(60000);
  assert.deepEqual(site.state("macos"), launched("")); // correction 31/12 00:59: macOS opens by the clock unless held
  assert.deepEqual(site.state("windows"), waiting);
  site.worker.states.macos = "released";
  site.worker.states.windows = "released";
  await tick(60000);
  assert.deepEqual(site.state("macos"), launched(""));
  assert.deepEqual(site.state("windows"), open(MICROSOFT));
});

test("RuStore is named only on /ru/, by the link of the badge and not by the browser language", () => {
  for (const { code } of languages) {
    const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);
    assert.equal(/rustore/i.test(html), code === "ru", code);
  }
  const i18n = read("js/i18n.js");
  const source = i18n.slice(i18n.indexOf("  function applyAndroidStore()"), i18n.indexOf("  function applyDomTranslations()"));
  for (const [href, name, key] of [[PLAY, "Google Play", "hero.dlTip_android"], ["https://www.rustore.ru/catalog/app/org.quasecinema.tarot", "RuStore", "hero.dlTip_androidRuStore"]]) {
    const store = new Element();
    const tip = new Element();
    const android = new Element({ "data-release-href": href });
    android.querySelector = () => store;
    vm.runInNewContext(`${source}; applyAndroidStore();`, {
      document: { querySelector: () => android, getElementById: () => tip }, t: (k) => k, navigator: { languages: ["ru-RU"] },
    });
    assert.deepEqual([store.textContent, tip.getAttribute("data-i18n"), android.getAttribute("data-store")], [name, key, name === "RuStore" ? "rustore" : null]);
  }
});

/* ---- MYS-153: the pages ship in their post-launch state, so nothing flashes ---- */

const unanswered = { href: "#waitlist", status: "available-now", label: "", styled: true, sparkles: [9] };
const hold = JSON.parse(read("launch-hold.json")).hold;
const shipped = (code, platform) => platform !== "ios" && !(hold[code.toLowerCase()] || []).includes(platform)
  && !(code === "ru" && platform === "android");

test("MYS-153: the static badges of all 32 pages already show their post-launch state", () => {
  for (const { code } of languages) {
    const { hero } = JSON.parse(read(`i18n/${code}.json`));
    for (const b of badges(code)) {
      const platform = b.dataset.platform;
      const open = shipped(code, platform);
      assert.equal(b.getAttribute("data-status"), open ? "available-now" : "coming-soon", `${code} ${platform}`);
      assert.equal(b.status.textContent, open ? "" : hero.comingJanuary2027, `${code} ${platform}`);
      assert.equal(b.status.getAttribute("data-i18n"), open ? null : "hero.comingJanuary2027", `${code} ${platform}`);
      assert.equal(b.status.classList.contains("is-available-now"), open, `${code} ${platform}`);
      assert.equal(b.getAttribute("href"), "#waitlist", `${code} ${platform}`);
    }
    const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);
    for (const key of ["hero.dlPanelTitle", "waitlist.title", "waitlist.consent"]) {
      assert.ok(html.includes(`data-i18n="${key}Launched"`), `${code} ${key}`);
      assert.ok(!html.includes(`data-i18n="${key}"`), `${code} ${key}`);
    }
    assert.match(html, /<a class="coming-banner" id="app-coming-note" href="#downloads">/, code);
    assert.doesNotMatch(html, /1\/JAN/, code);
  }
});

test("MYS-153: no badge text changes while the Worker does not answer, in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code, states: null, hold, pageLang: true });
    const before = ["ios", "android", "macos", "windows"].map((p) => site.state(p).label);
    await site.start();
    assert.deepEqual(["ios", "android", "macos", "windows"].map((p) => site.state(p).label), before, code);
  }
});

test("MYS-153: a hold added to launch-hold.json closes the badge, with or without the Worker", async () => {
  const added = { "pt-br": ["android", "windows"] };
  for (const states of [{ android: "released", windows: "released", macos: "released" }, null]) {
    const site = await load({ now: LAUNCH, code: "pt-BR", states, hold: added, pageLang: true });
    await site.start();
    for (const platform of added["pt-br"]) assert.deepEqual(site.state(platform), locked("Em breve!"), platform);
    assert.equal(site.state("macos").label, "");
  }
});

test("MYS-153: the /ru/ RuStore badge stays closed while the Worker holds it", async () => {
  for (const rustore of ["held", "pending"]) {
    const site = await load({ now: LAUNCH, code: "ru", states: { rustore, android: "released", macos: "released" }, pageLang: true });
    assert.deepEqual(site.state("android"), locked("Скоро!"));
    await site.start();
    assert.deepEqual(site.state("android"), locked("Скоро!"));
  }
});

test("MYS-157: the bubbles are Android, Windows, macOS, iOS in DOM order, styled by data-status only", () => {
  for (const { code } of languages) {
    assert.deepEqual(badges(code).map((b) => b.dataset.platform), ["android", "windows", "macos", "ios"], code);
  }
  const css = read("css/style.css");
  assert.match(css, /\.dl-platform\[data-status="available-now"\] \{\s*border-color: var\(--gold\);\s*box-shadow: inset 0 0 0 1px var\(--gold\);/);
  assert.match(css, /\.dl-platform\[data-status="coming-soon"\] \{/);
  assert.doesNotMatch(css, /\.(dl-card|dl-platform)[^{}]*\{[^}]*[\s;{](order|grid-area|grid-row|grid-column|direction)\s*:/);
});

test("MYS-171: no lift; a coming-soon bubble stays a signup link without info button or tooltip", () => {
  const css = read("css/style.css");
  const rules = [...css.matchAll(/([^{}]*\.dl-platform[^{}]*):hover[^{}]*\{([^}]*)\}/g)];
  assert.ok(rules.length);
  for (const [, , body] of rules) assert.doesNotMatch(body, /transform|translate/);
  assert.doesNotMatch(css, /\.dl-platform\[data-status="coming-soon"\]:hover/);
  assert.match(css, /\.dl-platform\[data-status="coming-soon"\] ~ \.dl-info-btn,\s*\.dl-platform\[data-status="coming-soon"\] ~ \.dl-tooltip \{\s*display: none;/);
  assert.match(css, /\.dl-count \{[^}]*font-size: calc\(0\.625rem \+ 1px\);[^}]*color: #808080;/);
  assert.match(css, /\.dl-status \{[^}]*font-size: calc\(0\.625rem \+ 1px\);/);
  for (const { code } of languages) {
    const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);
    for (const [tag] of html.matchAll(/<a\b[^>]*\bclass="dl-platform"[^>]*>/g)) {
      assert.ok(tag.includes('href="#waitlist"') && tag.includes("data-open-waitlist"), code);
      assert.doesNotMatch(tag, /tabindex|aria-disabled/, code);
    }
    // Author card, then the email signup, then the PressKit and world map buttons.
    const at = ['class="author-card"', 'id="waitlist"', 'id="presskit-btn"', 'id="world-globe-btn"', "</main>"].map((m) => html.indexOf(m));
    assert.ok(at.every((i, n) => i > 0 && (!n || i > at[n - 1])), `${code}: ${at}`);
  }
});
