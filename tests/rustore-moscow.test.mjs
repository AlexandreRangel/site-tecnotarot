// MYS-122: on /ru/ the Android / RuStore badge opens at Moscow New Year, 01/01/2027 00:00:00 UTC+3
// (2026-12-31T21:00:00Z) once the Worker reports RuStore as released (MYS-140), 6 h before the global launch at 01/01/2027 00:00:00 BRT (2027-01-01T03:00:00Z).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const main = read("js/main.js");
const languages = JSON.parse(read("i18n/languages.json"));

const MOSCOW_BEFORE = "2026-12-31T20:59:59Z";
const MOSCOW = "2026-12-31T21:00:00Z";
const LAUNCH = "2027-01-01T03:00:00Z";
const MACOS = "https://downloads.tecnotarot.com/macos";
const RUSTORE = "https://www.rustore.ru/catalog/app/org.quasecinema.tarot";
const dict = (code) => JSON.parse(read(`i18n/${code}.json`));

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
  closest(selector) {
    if (selector === "#daily-download-cta") return this.id === "daily-download-cta" ? this : null;
    return this.hasAttribute("data-open-waitlist") && this.getAttribute("href") === "#waitlist" ? this : null;
  }
}

function parseTag(tag) {
  return new Element(Object.fromEntries(
    [...tag.slice(2, -1).matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ""])));
}

function pageParts(code) {
  const html = read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);
  const buttons = (html.match(/<a\b[^>]*\bclass="dl-platform"[^>]*>[\s\S]*?<\/a>/g) || []).map((block) => {
    const button = parseTag(block.slice(0, block.indexOf(">") + 1));
    const [, cls, key, text] = block.match(/<span class="(dl-status[^"]*)" data-i18n="([^"]+)">([^<]*)<\/span>/);
    button.status = new Element({ class: cls, "data-i18n": key }, text);
    return button;
  });
  const cta = parseTag(html.match(/<a\b[^>]*\bid="daily-download-cta"[^>]*>/)[0]);
  return { buttons, cta };
}

const flush = () => new Promise((r) => setImmediate(r));

// The Worker already reports RuStore and macOS as released, unless a test says otherwise.
async function load({ now, code = "en", states = { rustore: "released", macos: "released" } }) {
  const worker = { states };
  const requests = [];
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse(now) });
  const { buttons, cta } = pageParts(code);
  const doc = new Element();
  const win = new Element();
  const t = (key) => key.split(".").reduce((o, k) => o?.[k], dict(code)) ?? key;
  class MutationObserver {
    constructor(callback) { this.callback = callback; }
    observe(target, options) { target.observers.push({ callback: this.callback, options }); }
  }
  Object.assign(doc, {
    visibilityState: "visible",
    documentElement: new Element(),
    getElementById: (id) => (id === "daily-download-cta" ? cta : null),
    querySelectorAll: (s) => (s === ".dl-platform[data-platform]" ? buttons : []),
    createElement: () => new Element(),
    createElementNS: () => new Element(),
  });
  Object.assign(win, {
    setTimeout: (f, d) => setTimeout(f, d),
    clearTimeout: (id) => clearTimeout(id),
    fetch: async (url) => {
      requests.push({ url, at: new Date().toISOString() });
      return worker.states ? { ok: true, json: async () => ({ storeStates: { ...worker.states } }) } : { ok: false };
    },
    MutationObserver,
    TecnoI18n: { init: async () => {}, t, getLang: () => code },
  });
  vm.runInNewContext(main, {
    window: win, document: doc, Element, Date, Intl, MutationObserver, navigator: { userAgent: "Macintosh" },
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout, history: {},
  });
  for (const fn of doc.listeners.DOMContentLoaded) await fn();
  await flush();
  const emit = (target, type, event) => (target.listeners[type] || []).forEach((fn) => fn(event));
  const click = (link) => {
    let prevented = false;
    const event = { target: link, preventDefault: () => { prevented = true; } };
    emit(doc, "click", event);
    if (link !== cta) emit(link, "click", event);
    return prevented ? null : link.getAttribute("href");
  };
  const badge = (platform) => buttons.find((b) => b.dataset.platform === platform);
  const state = (platform) => {
    const b = badge(platform);
    return {
      href: b.getAttribute("href"),
      waitlist: b.hasAttribute("data-open-waitlist"),
      target: b.getAttribute("target"),
      rel: b.getAttribute("rel"),
      status: b.getAttribute("data-status"),
      label: b.status.textContent,
      styled: b.status.classList.contains("is-available-now"),
      sparkles: b.status.children.map((wrap) => wrap.children.length),
    };
  };
  return { buttons, cta, doc, win, emit, click, badge, state, worker, requests };
}

const lockedBadge = (label, status) => ({ href: "#waitlist", waitlist: true, target: null, rel: null, status, label, styled: false, sparkles: [] });
const ruStoreOpen = () => ({ href: RUSTORE, waitlist: false, target: "_blank", rel: "noopener", status: "available-now", label: dict("ru").hero.availableNow, styled: true, sparkles: [9] });
const macLocked = (code) => lockedBadge(dict(code).hero.releaseJanuary1, "coming-soon");
const macOpen = (code) => ({ href: MACOS, waitlist: false, target: null, rel: null, status: "available-now", label: dict(code).hero.availableNow, styled: true, sparkles: [9] });

function assertLockedSite(site, code) {
  for (const platform of ["ios", "android", "windows"]) {
    assert.deepEqual(site.state(platform), platform === "ios" ? lockedBadge(dict(code).hero.comingJanuary2027, null) : lockedBadge(dict(code).hero.releaseJanuary1, "coming-soon"), `${code} ${platform}`);
  }
  assert.deepEqual(site.state("macos"), macLocked(code), `${code} macos`);
  assert.equal(site.cta.getAttribute("href"), "#waitlist", code);
}

test("only the Android badge of /ru/ carries the Moscow release time and the RuStore link", () => {
  assert.equal(languages.length, 32);
  for (const { code } of languages) {
    const { buttons } = pageParts(code);
    for (const b of buttons) {
      const ruAndroid = code === "ru" && b.dataset.platform === "android";
      assert.equal(b.getAttribute("data-release-at"), ruAndroid ? MOSCOW : null, `${code} ${b.dataset.platform}`);
      if (ruAndroid) {
        assert.equal(b.getAttribute("data-release-href"), RUSTORE);
        assert.equal(b.getAttribute("data-store"), "rustore");
      }
    }
  }
  assert.equal(Date.parse(MOSCOW), Date.UTC(2026, 11, 31, 21, 0, 0));
  assert.equal(Date.parse(LAUNCH) - Date.parse(MOSCOW), 6 * 3600000);
});

test("/ru/ at 2026-12-31T20:59:59Z: Android / RuStore still locked on the waitlist, coming soon in Russian", async () => {
  const site = await load({ now: MOSCOW_BEFORE, code: "ru" });
  assertLockedSite(site, "ru");
  assert.equal(dict("ru").hero.releaseJanuary1, "Скоро!");
  assert.equal(site.click(site.badge("android")), "#waitlist");
  for (const code of ["en", "pt-BR"]) assertLockedSite(await load({ now: MOSCOW_BEFORE, code }), code);
});

test("/ru/ at 2026-12-31T21:00:00Z: Android / RuStore opens with the RuStore link, Russian available label and 9 sparkles", async () => {
  const site = await load({ now: MOSCOW, code: "ru" });
  assert.deepEqual(site.state("android"), ruStoreOpen());
  assert.equal(dict("ru").hero.availableNow, "Уже доступно!");
  assert.equal(site.click(site.badge("android")), RUSTORE);
  assert.deepEqual(site.state("ios"), lockedBadge(dict("ru").hero.comingJanuary2027, null));
  assert.deepEqual(site.state("windows"), lockedBadge(dict("ru").hero.releaseJanuary1, "coming-soon"));
  assert.deepEqual(site.state("macos"), macLocked("ru"));
  assert.equal(site.click(site.badge("macos")), "#waitlist");
  assert.equal(site.cta.getAttribute("href"), "#waitlist");
  for (const { code } of languages) {
    if (code === "ru") continue;
    assertLockedSite(await load({ now: MOSCOW, code }), code);
  }
  for (const code of ["en", "pt-BR"]) {
    const other = await load({ now: MOSCOW, code });
    assert.equal(other.click(other.badge("android")), "#waitlist", code);
  }
});

test("a /ru/ page left open unlocks Android / RuStore exactly at 21:00:00Z, then macOS at 03:00:00Z", async () => {
  const site = await load({ now: "2026-12-31T20:58:00Z", code: "ru" });
  mock.timers.tick(119999);
  await flush();
  assert.deepEqual(site.state("android"), lockedBadge(dict("ru").hero.releaseJanuary1, "coming-soon"));
  mock.timers.tick(1);
  await flush();
  assert.deepEqual(site.state("android"), ruStoreOpen());
  assert.deepEqual(site.state("macos"), macLocked("ru"));
  mock.timers.tick(6 * 3600000 - 1);
  await flush();
  assert.deepEqual(site.state("macos"), macLocked("ru"));
  mock.timers.tick(1);
  await flush();
  assert.deepEqual(site.state("macos"), macOpen("ru"));
  assert.deepEqual(site.state("android"), ruStoreOpen());
  assert.equal(site.state("ios").href, "#waitlist");
  assert.equal(site.state("windows").href, "#waitlist");
});

test("/ru/ Android stays pending after 21:00:00Z while RuStore is in moderation, and opens when it is released", async () => {
  const pending = lockedBadge(dict("ru").hero.releaseJanuary1, "coming-soon");
  const site = await load({ now: MOSCOW, code: "ru", states: { android: "released", rustore: "pending" } });
  assert.deepEqual(site.state("android"), pending); // Google Play does not open the RuStore badge
  assert.equal(site.click(site.badge("android")), "#waitlist");
  mock.timers.tick(60000);
  await flush();
  assert.deepEqual(site.state("android"), pending);
  site.worker.states.rustore = "released";
  mock.timers.tick(60000);
  await flush();
  assert.deepEqual(site.state("android"), ruStoreOpen());
  assert.deepEqual(site.state("macos"), macLocked("ru"));
  const offline = await load({ now: MOSCOW, code: "ru", states: null });
  assert.deepEqual(offline.state("android"), pending);
});

test("the first click on /ru/ Android after 21:00:00Z already follows the RuStore link", async () => {
  const site = await load({ now: MOSCOW_BEFORE, code: "ru" });
  mock.timers.setTime(Date.parse(MOSCOW));
  site.emit(site.win, "focus", {});
  await flush();
  assert.equal(site.click(site.badge("android")), RUSTORE);
  assert.equal(site.badge("android").getAttribute("target"), "_blank");
  assert.equal(site.click(site.badge("macos")), "#waitlist");
});

test("/ru/ at 2027-01-01T03:00:00Z: macOS opens too, Android / RuStore stays on the RuStore link", async () => {
  const site = await load({ now: LAUNCH, code: "ru" });
  assert.deepEqual(site.state("android"), ruStoreOpen());
  assert.deepEqual(site.state("macos"), macOpen("ru"));
  assert.equal(site.click(site.badge("macos")), MACOS);
  assert.equal(site.badge("macos").getAttribute("target"), null);
  for (const code of ["en", "pt-BR"]) {
    const other = await load({ now: LAUNCH, code });
    assert.deepEqual(other.state("macos"), macOpen(code), code);
    assert.equal(other.state("android").href, "#waitlist", code); // Google Play is not released yet
    assert.equal(other.state("android").status, "coming-soon", code);
  }
});

test("a clock moved back before Moscow New Year locks the /ru/ Android badge again", async () => {
  const site = await load({ now: MOSCOW, code: "ru" });
  mock.timers.setTime(Date.parse(MOSCOW_BEFORE));
  assert.equal(site.click(site.badge("android")), "#waitlist");
  await flush();
  assert.deepEqual(site.state("android"), lockedBadge(dict("ru").hero.releaseJanuary1, "coming-soon"));
});
