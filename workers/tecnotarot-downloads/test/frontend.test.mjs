// Runs the MYS-119 block of js/main.js against a minimal fake DOM and a fake clock.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../../../", import.meta.url);
const main = readFileSync(new URL("js/main.js", root), "utf8");
const block = main.slice(main.indexOf("// MYS-119 download counts: start"), main.indexOf("// MYS-119 download counts: end"));
const dict = (code) => JSON.parse(readFileSync(new URL(`i18n/${code}.json`, root), "utf8"));
const HOUR = 3600000;

class El {
  constructor(tag = "span") { this.tag = tag; this.children = []; this.dataset = {}; this.textContent = ""; this.className = ""; this.offsetWidth = 1;
    const set = new Set();
    this.classList = { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) }; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
}
const flush = () => new Promise((r) => setImmediate(r));

async function setup({ now = "2027-01-02T12:30:00Z", responses, lang = "en", visibility = "visible" } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse(now) });
  const listeners = {};
  const on = (name, fn) => { listeners[name] = fn; };
  const fetches = [];
  const state = { lang, sparkles: 0 };
  const win = {
    setTimeout: (f, d) => setTimeout(f, d),
    clearTimeout: (t) => clearTimeout(t),
    addEventListener: on,
    async fetch(url) {
      fetches.push({ url, at: new Date().toISOString() });
      const next = responses.length > 1 ? responses.shift() : responses[0];
      if (next instanceof Error) throw next;
      return { ok: true, json: async () => next };
    },
  };
  const doc = { visibilityState: visibility, addEventListener: on, createElement: (t) => new El(t) };
  const buttons = ["ios", "android", "macos", "windows"].map((platform) => {
    const host = new El();
    return { dataset: { platform }, host, querySelector: () => host };
  });
  const create = vm.runInNewContext(`${block}; createDownloadCounts`, { Date, Intl, Map, Number });
  await create({
    win, doc, buttons,
    translate: (key) => key.split(".").reduce((o, k) => o?.[k], dict(state.lang)) ?? null,
    getLang: () => state.lang,
    addSparkles: (host) => { state.sparkles++; const w = new El(); host.appendChild(w); return w; },
  });
  await flush();
  const host = (p) => buttons.find((b) => b.dataset.platform === p).host;
  const label = (p) => host(p).children[0]?.children[0].textContent ?? null;
  const wraps = (p) => host(p).children[0]?.children.slice(1) ?? [];
  const tick = async (ms) => { mock.timers.tick(ms); await flush(); };
  return { fetches, state, doc, listeners, label, wraps, host, tick };
}
const data = (macos, extra = {}, released = true) => ({ released, platforms: { ios: 0, android: 0, windows: 0, macos, ...extra } });

test("shows nothing on failure, zero, unreleased or bad payload", async () => {
  for (const response of [new Error("offline"), data(0), data(5, {}, false), {}, data(-3), data("7")]) {
    const t = await setup({ responses: [response] });
    for (const p of ["ios", "android", "macos", "windows"]) assert.equal(t.host(p).children.length, 0);
  }
});

test("formats per language with plurals, and re-renders on language change without sparkles", async () => {
  const t = await setup({ responses: [data(1234, { ios: 1 })] });
  assert.equal(t.label("macos"), "1,234 downloads");
  assert.equal(t.label("ios"), "1 download");
  assert.equal(t.label("android"), null);
  t.state.lang = "pt-BR";
  t.listeners["tecnotarot:langchange"]();
  assert.equal(t.label("macos"), "1.234 downloads");
  t.state.lang = "ru";
  t.listeners["tecnotarot:langchange"]();
  assert.equal(t.label("ios"), "1 загрузка");
  assert.equal(t.state.sparkles, 0);
});

test("every language has a label for every plural category it uses", () => {
  for (const { code } of JSON.parse(readFileSync(new URL("i18n/languages.json", root), "utf8"))) {
    const forms = dict(code).hero.downloadCount;
    for (const category of new Intl.PluralRules(code).resolvedOptions().pluralCategories) {
      if (category !== "zero") assert.ok(forms[category], `${code} ${category}`);
    }
    assert.match(forms.other, /\{n\}/, code);
  }
});

test("hourly at HH:00:05, no short polling", async () => {
  const t = await setup({ responses: [data(1)] });
  await t.tick(29 * 60000); // 12:59:00
  assert.equal(t.fetches.length, 1);
  await t.tick(65000);
  assert.equal(t.fetches.at(-1).at, "2027-01-02T13:00:05.000Z");
  await t.tick(HOUR - 1000);
  assert.equal(t.fetches.length, 2);
  await t.tick(1000);
  assert.equal(t.fetches.at(-1).at, "2027-01-02T14:00:05.000Z");
});

test("before launch: one request, then launch + 5s, then hourly", async () => {
  const t = await setup({ now: "2026-12-28T10:00:00Z", responses: [data(0, {}, false), data(0)] });
  await t.tick(Date.parse("2027-01-01T03:00:04Z") - Date.now());
  assert.equal(t.fetches.length, 1);
  await t.tick(1000);
  assert.equal(t.fetches.length, 2);
  await t.tick(HOUR);
  assert.equal(t.fetches.length, 3);
});

test("hidden tab skips and checks once when visible again", async () => {
  const t = await setup({ responses: [data(1), data(2)] });
  t.doc.visibilityState = "hidden";
  await t.tick(3 * HOUR);
  assert.equal(t.fetches.length, 1);
  t.doc.visibilityState = "visible";
  t.listeners.visibilitychange();
  await flush();
  t.listeners.visibilitychange();
  await flush();
  assert.equal(t.fetches.length, 2);
  assert.equal(t.label("macos"), "2 downloads");
});

test("sparkles: only on change, 7s hold, fade, removal, clean restart", async () => {
  const t = await setup({ responses: [data(1), data(1), data(2), data(3)] });
  assert.equal(t.wraps("macos").length, 0); // initial load
  await t.tick(30 * 60000 + 5000); // same value
  assert.equal(t.wraps("macos").length, 0);
  await t.tick(HOUR);
  const [wrap] = t.wraps("macos");
  assert.ok(wrap.classList.contains("is-on"));
  await t.tick(6999);
  assert.ok(wrap.classList.contains("is-on"));
  await t.tick(1);
  assert.ok(!wrap.classList.contains("is-on"));
  await t.tick(599);
  assert.equal(t.wraps("macos").length, 1);
  await t.tick(1);
  assert.equal(t.wraps("macos").length, 0);
});

test("sparkles: a second change within 7s restarts the timer and reuses the node", async () => {
  // Catch-up on becoming visible at 13:59:59, then the hourly check at 14:00:05.
  const t = await setup({ responses: [data(1), data(2), data(3)] });
  t.doc.visibilityState = "hidden";
  await t.tick(Date.parse("2027-01-02T13:59:59Z") - Date.now());
  t.doc.visibilityState = "visible";
  t.listeners.visibilitychange();
  await flush();
  const [node] = t.wraps("macos");
  await t.tick(6000);
  assert.equal(t.label("macos"), "3 downloads");
  assert.deepEqual(t.wraps("macos"), [node]);
  assert.equal(t.state.sparkles, 1);
  await t.tick(6999); // well past the first burst's 7s
  assert.ok(node.classList.contains("is-on"));
  await t.tick(1);
  assert.ok(!node.classList.contains("is-on"));
  await t.tick(600);
  assert.equal(t.wraps("macos").length, 0);
});
