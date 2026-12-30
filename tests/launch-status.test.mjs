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
const RUSTORE = "https://www.rustore.ru/catalog/app/org.quasecinema.tarot";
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
    const [, cls, key, text] = block.match(/<span class="(dl-status[^"]*)" data-i18n="([^"]+)">([^<]*)<\/span>/);
    button.status = new Element({ class: cls, "data-i18n": key }, text);
    return button;
  });
}

const flush = () => new Promise((r) => setImmediate(r));

async function load({ now, code = "en", dictionaryReady = true }) {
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
    for (const { status } of buttons) status.textContent = t(status.getAttribute("data-i18n"));
    emit(win, "tecnotarot:langchange");
    await flush();
  };
  Object.assign(doc, {
    visibilityState: "visible",
    documentElement: new Element(),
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
    fetch: async () => ({ ok: false }),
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
  return { start, state, win, doc, emit, setLanguage, badge };
}

const locked = (label) => ({ href: "#waitlist", status: "coming-soon", label, styled: false, sparkles: [] });
const launched = (label) => ({ href: MACOS, status: "available-now", label, styled: true, sparkles: [9] });

function assertOthersComingSoon(site, code, href) {
  for (const platform of OTHERS) {
    // MYS-122: on /ru/ the Android / RuStore badge is already available after Moscow New Year.
    if (code === "ru" && platform === "android") {
      assert.deepEqual(site.state(platform),
        { href: RUSTORE, status: "available-now", label: AVAILABLE.ru, styled: true, sparkles: [9] }, `${code} ${platform}`);
      continue;
    }
    assert.deepEqual(site.state(platform),
      { href: platform === "ios" ? "#waitlist" : href, status: null, label: (code === "ru" && platform === "android" || platform === "windows" ? JSON.parse(read('i18n/' + code + '.json')).hero.releaseJanuary1 : JSON.parse(read('i18n/' + code + '.json')).hero.comingJanuary2027), styled: false, sparkles: [] }, `${code} ${platform}`);
  }
}

test("the expected labels cover the 32 languages and match i18n/", () => {
  assert.deepEqual(Object.keys(AVAILABLE).sort(), languages.map((l) => l.code).sort());
  for (const { code } of languages) assert.equal(JSON.parse(read(`i18n/${code}.json`)).hero.availableNow, AVAILABLE[code], code);
  assert.equal(JSON.parse(read("i18n/en.json")).hero.releaseJanuary1, "Release on January 1st!");
  assert.equal(JSON.parse(read("i18n/en.json")).hero.comingJanuary2027, "Coming in January 2027");
  assert.equal(JSON.parse(read("i18n/pt-BR.json")).hero.releaseJanuary1, "Lançamento em 1º de janeiro!");
  assert.equal(JSON.parse(read("i18n/pt-PT.json")).hero.releaseJanuary1, "Lançamento a 1 de janeiro!");
  for (const code of ["pt-BR", "pt-PT"]) assert.equal(JSON.parse(read("i18n/" + code + ".json")).hero.comingJanuary2027, "Chega em janeiro de 2027");
});

test("at 02:59:59Z macOS still says coming soon in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: BEFORE, code });
    await site.start();
    assert.deepEqual(site.state("macos"), locked(JSON.parse(read(`i18n/${code}.json`)).hero.releaseJanuary1), code);
    assertOthersComingSoon(site, code, "#waitlist");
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
    assert.deepEqual(site.state("macos"), launched(AVAILABLE[code]), code);
    assertOthersComingSoon(site, code, "#downloads");
  }
});

test("a page loaded at launch shows available now in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code });
    await site.start();
    assert.deepEqual(site.state("macos"), launched(AVAILABLE[code]), code);
    assertOthersComingSoon(site, code, "#downloads");
  }
});

test("a dictionary that loads after the launch gate still ends with the right label", async () => {
  const site = await load({ now: LAUNCH, code: "pt-BR", dictionaryReady: false });
  // No aqua style on a label that still reads "Em breve".
  assert.equal(site.state("macos").styled, false);
  await site.start();
  assert.deepEqual(site.state("macos"), launched("Disponível agora!"));
});

test("language changes and focus or click checks never duplicate the sparkles", async () => {
  const site = await load({ now: LAUNCH });
  await site.start();
  for (const code of ["pt-BR", "ja", "en"]) {
    await site.setLanguage(code);
    site.emit(site.win, "focus");
    site.emit(site.doc, "click", { target: null });
    await flush();
    assert.deepEqual(site.state("macos"), launched(AVAILABLE[code]), code);
  }
});

test("a clock moved back before launch restores coming soon", async () => {
  const site = await load({ now: LAUNCH });
  await site.start();
  mock.timers.setTime(Date.parse(BEFORE));
  site.emit(site.win, "focus");
  await flush();
  assert.deepEqual(site.state("macos"), locked("Release on January 1st!"));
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

test("download count sparkles use the same 9-colour set; music, FFT and daily-draw sparkles stay at 12", () => {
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
  // Music buttons and FFTs share one helper that draws one sparkle per entry of the 12-tone list; daily draw has its own loop
  const musicTones = JSON.parse(main.match(/const sparkleTones = (\[[^\]]+\])/)[1]);
  assert.equal(musicTones.length, 12);
  const musicHelper = main.slice(main.indexOf("const musicSparkles = "));
  assert.match(musicHelper.slice(0, 400), /sparkleTones\.forEach\(\(tone, i\)/);
  assert.match(main, /musicSparkles\("music-sparkles"\)/);
  assert.match(main, /addSparkleOverlay\(vizBtn, "viz-sparkles"\)/);
  assert.equal((main.match(/for \(let i = 0; i < 12; i\+\+\)/g) || []).length, 1);
});
