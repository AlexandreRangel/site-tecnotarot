// Runs the real js/main.js against the download links of the 30 built homepages, with a fake clock.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { RELEASE_AT } from "../workers/tecnotarot-downloads/worker.js";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const main = read("js/main.js");
const languages = JSON.parse(read("i18n/languages.json"));
const page = (code) => read(code === "en" ? "index.html" : `${code.toLowerCase()}/index.html`);

const BEFORE = "2027-01-01T02:59:59Z";
const LAUNCH = "2027-01-01T03:00:00Z";
const MACOS = "https://downloads.tecnotarot.com/macos";
// MYS-122: the Russian Android / RuStore badge opens at Moscow New Year.
const RUSTORE = "https://www.rustore.ru/catalog/app/org.quasecinema.tarot";
const earlyRuStore = (code, link) => code === "ru" && link.dataset.platform === "android";

class Element {
  constructor(attrs = {}) {
    this.attrs = new Map(Object.entries(attrs));
    this.textContent = "";
    this.listeners = {};
  }
  get id() { return this.attrs.get("id") || ""; }
  get dataset() { return { platform: this.attrs.get("data-platform"), status: this.attrs.get("data-status") }; }
  get classList() {
    const names = () => new Set((this.attrs.get("class") || "").split(" ").filter(Boolean));
    return {
      contains: (c) => names().has(c),
      toggle: (c, on) => { const s = names(); if (on) s.add(c); else s.delete(c); this.attrs.set("class", [...s].join(" ")); },
    };
  }
  getAttribute(n) { return this.attrs.has(n) ? this.attrs.get(n) : null; }
  setAttribute(n, v) { this.attrs.set(n, String(v)); }
  removeAttribute(n) { this.attrs.delete(n); }
  hasAttribute(n) { return this.attrs.has(n); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  querySelector() { return null; }
  closest(selector) {
    if (selector === "#daily-download-cta") return this.id === "daily-download-cta" ? this : null;
    assert.equal(selector, 'a[data-open-waitlist][href="#waitlist"]');
    return this.hasAttribute("data-open-waitlist") && this.getAttribute("href") === "#waitlist" ? this : null;
  }
}

// The opening <a> tags of the download links, exactly as written in the page.
function links(html) {
  const parse = (tag) => new Element(Object.fromEntries(
    [...tag.slice(2, -1).matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((m) => [m[1], m[2] ?? ""])));
  const buttons = (html.match(/<a\b[^>]*\bclass="dl-platform"[^>]*>/g) || []).map(parse);
  const cta = parse(html.match(/<a\b[^>]*\bid="daily-download-cta"[^>]*>/)[0]);
  return { buttons, cta, macos: buttons.find((b) => b.dataset.platform === "macos") };
}

const flush = () => new Promise((r) => setImmediate(r));

async function load({ now, code = "en", visibility = "visible" }) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse(now) });
  const { buttons, cta, macos } = links(page(code));
  const doc = new Element();
  const win = new Element();
  Object.assign(doc, {
    visibilityState: visibility,
    documentElement: new Element(),
    getElementById: (id) => (id === "daily-download-cta" ? cta : null),
    querySelectorAll: (s) => (s === ".dl-platform[data-platform]" ? buttons : []),
  });
  Object.assign(win, {
    setTimeout: (f, d) => setTimeout(f, d),
    clearTimeout: (t) => clearTimeout(t),
    fetch: async () => ({ ok: false }),
  });
  vm.runInNewContext(main, {
    window: win, document: doc, Element, Date, Intl, navigator: { userAgent: "Macintosh" },
    setTimeout: win.setTimeout, clearTimeout: win.clearTimeout, history: {},
  });
  for (const fn of doc.listeners.DOMContentLoaded) await fn();
  await flush();

  const emit = (target, type, event) => (target.listeners[type] || []).forEach((fn) => fn(event));
  // Capture listener, link listeners, then the delegated ones; returns where the browser would go.
  const click = (link) => {
    let prevented = false;
    const event = { target: link, preventDefault: () => { prevented = true; } };
    emit(doc, "click", event);
    if (link !== cta) emit(link, "click", event);
    return prevented ? null : link.getAttribute("href");
  };
  return { buttons, cta, macos, doc, win, emit, click };
}

function assertLocked({ buttons, cta, doc }) {
  for (const link of [...buttons, cta]) {
    assert.equal(link.getAttribute("href"), "#waitlist", link.dataset.platform || link.id);
    assert.ok(link.hasAttribute("data-open-waitlist"));
  }
  assert.ok(doc.documentElement.classList.contains("is-before-launch"));
}

function assertLaunched({ buttons, cta, macos, doc }, code = "en") {
  assert.equal(macos.getAttribute("href"), MACOS);
  for (const link of [...buttons, cta]) {
    // MYS-125: iOS stays on the waitlist until Apple approves the app.
    if (link.dataset.platform === "ios") {
      assert.ok(link.hasAttribute("data-open-waitlist"));
      assert.equal(link.getAttribute("href"), "#waitlist");
      continue;
    }
    assert.ok(!link.hasAttribute("data-open-waitlist"));
    if (link === macos) continue;
    assert.equal(link.getAttribute("href"), earlyRuStore(code, link) ? RUSTORE : "#downloads");
  }
  assert.ok(doc.documentElement.classList.contains("is-launched"));
}

test("the site and the Worker share the launch instant", () => {
  assert.equal(RELEASE_AT, LAUNCH);
  assert.equal(vm.runInNewContext(`${main.match(/^const LAUNCH_AT = .*$/m)[0]} LAUNCH_AT`), Date.parse(LAUNCH));
  assert.equal(main.match(/Date\.UTC\(2027/g).length, 1);
});

test("all 30 pages ship locked, with the macOS release link and the new main.js", () => {
  assert.equal(languages.length, 30);
  for (const { code } of languages) {
    const { buttons, cta, macos } = links(page(code));
    assert.equal(buttons.length, 4, code);
    for (const link of [...buttons, cta]) assert.equal(link.getAttribute("href"), "#waitlist", code);
    assert.equal(macos.getAttribute("data-release-href"), MACOS, code);
    assert.equal(buttons.filter((b) => b.hasAttribute("data-release-href")).length, code === "ru" ? 2 : 1, code);
    assert.ok(page(code).includes("/js/main.js?v=20261229-mys129"), code);
  }
});

test("at 02:59:59Z every language is locked and a click cannot reach the download", async () => {
  for (const { code } of languages) {
    const site = await load({ now: BEFORE, code });
    if (code !== "ru") assertLocked(site);
    else {
      // Moscow New Year already passed: only the Russian Android badge is open.
      for (const link of [...site.buttons, site.cta]) {
        if (earlyRuStore(code, link)) continue;
        assert.equal(link.getAttribute("href"), "#waitlist", link.dataset.platform || link.id);
        assert.ok(link.hasAttribute("data-open-waitlist"));
      }
    }
    assert.equal(site.click(site.macos), "#waitlist", code);
    assert.equal(site.click(site.cta), "#waitlist", code);
    if (code !== "ru") assertLocked(site);
  }
});

test("at 03:00:00Z every language unlocks with the macOS link", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code });
    assertLaunched(site, code);
    assert.equal(site.click(site.macos), MACOS, code);
  }
});

test("a page left open unlocks exactly at launch, without a reload", async () => {
  const site = await load({ now: "2027-01-01T02:58:45Z" });
  mock.timers.tick(74999);
  assertLocked(site);
  mock.timers.tick(1);
  assertLaunched(site);
});

test("returning to a background tab unlocks it", async () => {
  for (const [target, type] of [["doc", "visibilitychange"], ["win", "pageshow"], ["win", "focus"]]) {
    const site = await load({ now: BEFORE });
    mock.timers.setTime(Date.parse("2027-01-01T05:00:00Z")); // timers did not run
    assertLocked(site);
    site.emit(site[target], type, {});
    assertLaunched(site);
  }
});

test("the first click after launch already follows the macOS link", async () => {
  const site = await load({ now: BEFORE });
  mock.timers.setTime(Date.parse(LAUNCH));
  assert.equal(site.click(site.macos), MACOS);
});

test("a clock moved back before launch locks the link again on click", async () => {
  const site = await load({ now: LAUNCH });
  mock.timers.setTime(Date.parse(BEFORE));
  assert.equal(site.click(site.macos), "#waitlist");
});
