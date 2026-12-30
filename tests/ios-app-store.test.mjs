// Runs the real js/main.js against the store badges of the 32 built homepages, with a fake clock,
// and checks the visible status of each badge (label, data-status, style and sparkles).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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

async function load({ now, code = "en", dictionaryReady = true, source = main }) {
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
  vm.runInNewContext(source, {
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
const comingSoon = (code) => JSON.parse(read(`i18n/${code}.json`)).hero.comingJanuary2027;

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

// MYS-125: iOS uses the Apple App Store, disabled until Apple approves the app.
test("iOS shows App Store and only the localized download text in all 32 languages", () => {
  assert.equal(languages.length, 32);
  const expected = {
  "ar": "تنزيل من App Store",
  "cs": "Stáhnout v App Store",
  "da": "Hent i App Store",
  "de": "Laden im App Store",
  "el": "Λήψη στο App Store",
  "en": "Download on the App Store",
  "es": "Descargar en el App Store",
  "es-ES": "Descargar en el App Store",
  "fi": "Lataa App Storesta",
  "fr": "Télécharger dans l'App Store",
  "he": "להורדה ב-App Store",
  "hi": "App Store पर डाउनलोड करें",
  "hu": "Letölthető az App Store-ból",
  "id": "Download di App Store",
  "it": "Scarica su App Store",
  "ja": "App Store からダウンロード",
  "ko": "App Store에서 다운로드 하기",
  "ms": "Muat turun pada App Store",
  "nb": "Last ned fra App Store",
  "nl": "Download in de App Store",
  "pl": "Pobierz w App Store",
  "pt-BR": "Baixar na App Store",
  "pt-PT": "Descarregar na App Store",
  "ro": "Descărcați de pe App Store",
  "ru": "Загрузите в App Store",
  "sv": "Hämta i App Store",
  "th": "ดาวน์โหลดได้ที่ App Store",
  "tr": "App Store'dan indirin",
  "uk": "Завантажити в App Store",
  "vi": "Tải về trên App Store",
  "zh-Hans": "从 App Store 下载",
  "zh-Hant": "從 App Store 下載"
};
  for (const { code } of languages) {
    const html = read(code === "en" ? "index.html" : code.toLowerCase() + "/index.html");
    const active = html.replace(/<!--[\s\S]*?-->/g, "");
    const dict = JSON.parse(read("i18n/" + code + ".json"));
    const button = [...active.matchAll(/<a\b[^>]*\bclass="dl-platform"[^>]*>[\s\S]*?<\/a>/g)]
      .map((m) => m[0]).filter((b) => /data-platform="ios"/.test(b));
    assert.equal(button.length, 1, code);
    assert.match(button[0], /<span class="dl-store">App Store<\/span>/, code);
    assert.ok(button[0].includes('href="#waitlist"'), code);
    assert.doesNotMatch(button[0], /apps\.apple\.com|data-release-href/, code);
    const tips = [...active.matchAll(/<span class="dl-tooltip" id="dl-tip-ios"[^>]*>([\s\S]*?)<\/span>/g)];
    assert.equal(tips.length, 1, code);
    const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
    assert.equal(dict.hero.dlTip_ios, expected[code], code);
    assert.equal(decode(tips[0][1]), expected[code], code);
    if (code !== "en") assert.notEqual(dict.hero.dlTip_ios, expected.en, code);
    if (code !== "pt-BR") assert.notEqual(dict.hero.dlTip_ios, expected["pt-BR"], code);
    assert.doesNotMatch(active, /aptoide/i, code);

    const saved = dict._disabled_ios_aptoide;
    assert.equal(saved._comment, "desativado em 29/12/2026 a pedido do Alexandre, pode voltar", code);
    assert.equal(saved.dlStore_ios, "Aptoide Store", code);
    assert.match(saved.dlTip_ios, /Aptoide/, code);
    const { _disabled_ios_aptoide, ...activeDict } = dict;
    assert.doesNotMatch(JSON.stringify(activeDict), /aptoide/i, code);
    const comments = (html.match(/<!--[\s\S]*?-->/g) || []).filter((c) => /aptoide/i.test(c));
    assert.equal(comments.length, 1, code);
    assert.ok(comments[0].includes(saved._comment), code);
    const savedTip = comments[0].match(/data-i18n="_disabled_ios_aptoide\.dlTip_ios" hidden>([^<]*)<\/span>/);
    assert.ok(savedTip, code);
    assert.equal(decode(savedTip[1]), saved.dlTip_ios, code);
  }
});

test("only privacy policies expose Aptoide outside disabled content", () => {
  const walk = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".git" || entry.name === "node_modules") return [];
    const path = dir + entry.name;
    return entry.isDirectory() ? walk(path + "/") : [path];
  });
  for (const path of walk("")) {
    if (!/\.(html|json|js|css|txt|xml|webmanifest|svg)$/i.test(path)) continue;
    const content = read(path);
    if (!/aptoide/i.test(content)) continue;
    if (path.endsWith(".html")) {
      const privacyLang = languages.find((l) => path === (l.code === "en" ? "" : l.code.toLowerCase() + "/") + "privacy/index.html");
      const privacyBlock = privacyLang ? JSON.parse(read("i18n/legal/" + privacyLang.code + ".json")).aptoide_section : null;
      const privacyEnabled = privacyLang && (/^const APTOIDE_PRIVACY_ENABLED = true;$/m.test(read("scripts/build-legal-pages.mjs")) || privacyBlock?.enabled === true);
      if (!privacyEnabled) assert.doesNotMatch(content.replace(/<!--[\s\S]*?-->/g, ""), /aptoide/i, path);
    } else if (/^i18n\/[^/]+\.json$/.test(path)) {
      const { _disabled_ios_aptoide, ...active } = JSON.parse(content);
      assert.doesNotMatch(JSON.stringify(active), /aptoide/i, path);
    } else if (languages.some((l) => path === "i18n/legal/" + l.code + ".json")) {
      // MYS-126: the published privacy section is kept in this dedicated legal block.
      const { aptoide_section, ...active } = JSON.parse(content);
      assert.equal(typeof aptoide_section?.enabled, "boolean", path);
      assert.doesNotMatch(JSON.stringify(active), /aptoide/i, path);
    } else {
      assert.fail("Aptoide found in " + path);
    }
  }
});

test("iOS stays coming soon with the waitlist at and after 2027-01-01T03:00:00Z in all 32 languages", async () => {
  for (const { code } of languages) {
    for (const now of ["2026-12-29T12:00:00Z", "2026-12-31T21:00:00Z", "2027-01-01T02:59:59Z", "2027-01-01T03:00:00Z", "2027-01-01T03:00:01Z", "2027-06-01T00:00:00Z"]) {
      const site = await load({ now, code });
      await site.start();
      site.emit(site.doc, "click", { target: null });
      await flush();
      assert.deepEqual(site.state("ios"), {
        href: "#waitlist", status: null, label: comingSoon(code), styled: false, sparkles: [],
      }, code + " " + now);
      const ios = site.badge("ios");
      assert.ok(ios.hasAttribute("data-open-waitlist"), code);
      assert.equal(ios.getAttribute("target"), null, code);
    }
    const open = await load({ now: "2027-01-01T02:59:59Z", code });
    await open.start();
    mock.timers.tick(2000);
    await open.setLanguage(code);
    assert.equal(open.state("ios").href, "#waitlist", code);
    assert.equal(open.state("ios").label, comingSoon(code), code);
    assert.equal(open.state("macos").href, MACOS, code);
  }
});

test("the App Store URL is prepared and only an explicit switch enables it", async () => {
  assert.match(main, /^const IOS_APP_STORE_URL = "https:\/\/apps\.apple\.com\/app\/id6829056214";$/m);
  assert.match(main, /^const IOS_APP_STORE_ENABLED = false;$/m);
  const enabled = main.replace("const IOS_APP_STORE_ENABLED = false;", "const IOS_APP_STORE_ENABLED = true;");
  const before = await load({ now: "2027-01-01T02:59:59Z", source: enabled });
  await before.start();
  assert.equal(before.state("ios").href, "#waitlist");
  const after = await load({ now: "2027-01-01T03:00:01Z", source: enabled });
  await after.start();
  assert.equal(after.state("ios").href, "https://apps.apple.com/app/id6829056214");
  assert.equal(after.badge("ios").getAttribute("target"), "_blank");
  assert.equal(after.state("ios").status, "available-now");
});

test.after(() => mock.timers.reset());
