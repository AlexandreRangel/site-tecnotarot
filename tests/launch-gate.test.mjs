// Runs the real js/main.js against the download links of the 32 built homepages, with a fake clock.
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
// MYS-140 / MYS-143: every badge stays on the waitlist until the Worker reports its store as released
// (only macOS is released here, unless a test says otherwise; see launch-status.test.mjs and rustore-moscow.test.mjs).
const releaseLink = (code, platform) => ({
  android: code === "ru" ? "https://www.rustore.ru/catalog/app/org.quasecinema.tarot" : "https://play.google.com/store/apps/details?id=org.quasecinema.tarot",
  windows: "https://apps.microsoft.com/detail/9NRX3ZPSVCS2",
  macos: MACOS,
  ios: null, // MYS-125: iOS stays on the waitlist until Apple approves the app
}[platform]);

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

// states: what the Worker answers in public-totals "storeStates"; null when it does not answer.
async function load({ now, code = "en", visibility = "visible", states = { macos: "released" } }) {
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
    fetch: async () => (states ? { ok: true, json: async () => ({ storeStates: { ...states } }) } : { ok: false }),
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

// withCta false: with no Worker answer the post-draw button follows the open badges (MYS-154).
function assertLocked({ buttons, cta, doc }, withCta = true) {
  for (const link of withCta ? [...buttons, cta] : buttons) {
    assert.equal(link.getAttribute("href"), "#waitlist", link.dataset.platform || link.id);
    assert.ok(link.hasAttribute("data-open-waitlist"));
  }
  assert.ok(doc.documentElement.classList.contains("is-before-launch"));
}

function assertLaunched({ buttons, cta, macos, doc }) {
  assert.equal(macos.getAttribute("href"), MACOS);
  assert.ok(!macos.hasAttribute("data-open-waitlist"));
  for (const link of buttons) {
    if (link === macos) continue;
    assert.ok(link.hasAttribute("data-open-waitlist"), link.dataset.platform);
    assert.equal(link.getAttribute("href"), "#waitlist", link.dataset.platform);
  }
  assert.ok(!cta.hasAttribute("data-open-waitlist"));
  assert.equal(cta.getAttribute("href"), "#downloads");
  assert.ok(doc.documentElement.classList.contains("is-launched"));
}

test("the site and the Worker share the launch instant", () => {
  assert.equal(RELEASE_AT, LAUNCH);
  assert.equal(vm.runInNewContext(`${main.match(/^const LAUNCH_AT = .*$/m)[0]} LAUNCH_AT`), Date.parse(LAUNCH));
  assert.equal(main.match(/Date\.UTC\(2027/g).length, 1);
});

test("all 32 pages ship with locked badges, the download call and the new main.js", () => {
  assert.equal(languages.length, 32);
  for (const { code } of languages) {
    const { buttons, cta, macos } = links(page(code));
    assert.equal(buttons.length, 4, code);
    for (const link of buttons) assert.equal(link.getAttribute("href"), "#waitlist", code);
    assert.equal(cta.getAttribute("href"), "#downloads", code);
    assert.equal(macos.getAttribute("data-release-href"), MACOS, code);
    for (const b of buttons) assert.equal(b.getAttribute("data-release-href"), releaseLink(code, b.dataset.platform), `${code} ${b.dataset.platform}`);
    assert.ok(page(code).includes("/js/main.js?v=20270102-mys173r"), code);
  }
});

test("at 02:59:59Z every language is locked and a click cannot reach the download", async () => {
  for (const { code } of languages) {
    const site = await load({ now: BEFORE, code });
    assertLocked(site);
    assert.equal(site.click(site.macos), "#waitlist", code);
    assert.equal(site.click(site.cta), "#waitlist", code);
    assertLocked(site);
  }
});

test("at 03:00:00Z every language unlocks with the macOS link", async () => {
  for (const { code } of languages) {
    const site = await load({ now: LAUNCH, code });
    assertLaunched(site);
    assert.equal(site.click(site.macos), MACOS, code);
  }
});

test("a page left open unlocks exactly at launch, without a reload", async () => {
  const site = await load({ now: "2027-01-01T02:58:45Z" });
  mock.timers.tick(74999);
  assertLocked(site);
  mock.timers.tick(1);
  await flush();
  assertLaunched(site);
});

test("MYS-143: the clock alone never opens a badge or the post-draw call while held, unknown or with no answer", async () => {
  const all = (state) => Object.fromEntries(["android", "windows", "rustore", "ios", "macos"].map((s) => [s, state]));
  for (const { code } of languages) {
    for (const states of [all("held"), {}, null]) {
      for (const now of ["2026-12-31T21:00:00Z", LAUNCH, "2027-06-01T00:00:00Z"]) {
        const site = await load({ now, code, states });
        const withCta = states !== null;
        assertLocked(site, withCta);
        for (const link of withCta ? [...site.buttons, site.cta] : site.buttons) assert.equal(site.click(link), "#waitlist", `${code} ${now}`);
        assertLocked(site, withCta);
      }
    }
  }
  const open = await load({ now: BEFORE, states: all("held") }); // a page left open across the instant
  mock.timers.tick(3600000);
  await flush();
  assertLocked(open);
});

test("returning to a background tab unlocks it", async () => {
  for (const [target, type] of [["doc", "visibilitychange"], ["win", "pageshow"], ["win", "focus"]]) {
    const site = await load({ now: BEFORE });
    mock.timers.setTime(Date.parse("2027-01-01T05:00:00Z")); // timers did not run
    assertLocked(site);
    site.emit(site[target], type, {});
    await flush();
    assertLaunched(site);
  }
});

test("a click after launch follows the macOS link only once the Worker has answered", async () => {
  const site = await load({ now: BEFORE });
  mock.timers.setTime(Date.parse(LAUNCH));
  assert.equal(site.click(site.macos), "#waitlist"); // the store state is still unknown
  site.emit(site.win, "focus", {});
  await flush();
  assert.equal(site.click(site.macos), MACOS);
});

test("a clock moved back before launch locks the link again on click", async () => {
  const site = await load({ now: LAUNCH });
  mock.timers.setTime(Date.parse(BEFORE));
  assert.equal(site.click(site.macos), "#waitlist");
});

test("MYS-154: the post-draw button label and link always agree", async () => {
  const all = (state) => Object.fromEntries(["android", "windows", "rustore", "ios", "macos"].map((s) => [s, state]));
  const pair = (cta) => [cta.getAttribute("href"), cta.hasAttribute("data-open-waitlist"), cta.getAttribute("data-i18n")];
  const download = ["#downloads", false, "daily.teaserCtaButton"];
  const signup = ["#waitlist", true, "daily.signupCtaButton"];
  for (const { code } of languages) {
    const dict = JSON.parse(read(`i18n/${code}.json`));
    assert.ok(page(code).includes(`id="daily-download-cta" href="#downloads" data-i18n="daily.teaserCtaButton">${dict.daily.teaserCtaButton}</a>`), code);
    assert.deepEqual(pair((await load({ now: LAUNCH, code })).cta), download, code);
    assert.deepEqual(pair((await load({ now: BEFORE, code })).cta), signup, code);
    assert.deepEqual(pair((await load({ now: LAUNCH, code, states: all("held") })).cta), signup, code);
    // No answer from the Worker: the badges keep their prerendered open state, and so does the button.
    assert.deepEqual(pair((await load({ now: LAUNCH, code, states: null })).cta), download, code);
  }
});
