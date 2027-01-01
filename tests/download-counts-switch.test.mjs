// MYS-158: the public download numbers follow "showDownloadCounts" in /launch-hold.json (false = hidden).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const main = read("js/main.js");
const block = main.slice(main.indexOf("// MYS-119 download counts: start"), main.indexOf("// MYS-119 download counts: end"));
const languages = JSON.parse(read("i18n/languages.json"));
const flush = () => new Promise((r) => setImmediate(r));

class El {
  constructor() { this.children = []; this.textContent = ""; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  remove() { this.parent.children = this.parent.children.filter((c) => c !== this); }
}

// The block of js/main.js with a fake page; answer.file is what /launch-hold.json returns (an Error = no answer).
function page(file, lang = "en") {
  const answer = { file };
  const listeners = {};
  const win = {
    setTimeout: () => 0,
    clearTimeout: () => {},
    addEventListener: (name, fn) => (listeners[name] ||= []).push(fn),
    dispatchEvent: (event) => (listeners[event.type] || []).forEach((fn) => fn()),
    fetch: async (url) => {
      if (url !== "/launch-hold.json") return { ok: true, json: async () => ({ released: true, platforms: { macos: 2, android: 1 } }) };
      if (answer.file instanceof Error) throw answer.file;
      return { ok: true, json: async () => answer.file };
    },
  };
  const document = { documentElement: { getAttribute: () => lang }, visibilityState: "visible", addEventListener: () => {}, createElement: () => new El() };
  const api = vm.runInNewContext(`${block}; ({ createDownloadCounts, fetchLangHold, shown: () => showDownloadCounts, hold: () => langHold })`,
    { window: win, document, Event });
  const buttons = ["android", "windows", "macos", "ios"].map((platform) => {
    const host = new El();
    return { dataset: { platform }, host, querySelector: () => host, getAttribute: () => (platform === "ios" ? "coming-soon" : "available-now") };
  });
  const dict = JSON.parse(read(`i18n/${lang}.json`));
  const create = () => api.createDownloadCounts({
    win, doc: document, buttons, getLang: () => lang, isShown: api.shown, addSparkles: () => new El(),
    translate: (key) => key.split(".").reduce((o, k) => o?.[k], dict) ?? null,
  });
  const labels = () => buttons.flatMap((b) => b.host.children.map((c) => c.children[0].textContent));
  return { ...api, answer, create, labels };
}

test("only an explicit true shows the numbers; the language hold is read from the same file as before", async () => {
  const hold = { tr: ["ios"] };
  for (const file of [{ hold }, { hold, showDownloadCounts: false }, { hold, showDownloadCounts: "true" }, { hold, showDownloadCounts: 1 }, {}, null, new Error("offline")]) {
    const site = page(file);
    assert.equal(site.shown(), false);
    await site.fetchLangHold();
    assert.equal(site.shown(), false, JSON.stringify(file));
    if (file && file.hold) assert.equal(site.hold(), hold);
  }
  const site = page({ hold, showDownloadCounts: true });
  await site.fetchLangHold();
  assert.equal(site.shown(), true);
  assert.equal(site.hold(), hold);
  site.answer.file = new Error("offline"); // a failed request keeps the last known answer
  await site.fetchLangHold();
  assert.equal(site.shown(), true);
});

test("the switch hides and restores the numbers on an open page, in all 32 languages", async () => {
  for (const { code } of languages) {
    const site = page({ showDownloadCounts: false }, code);
    await site.fetchLangHold();
    await site.create();
    await flush();
    assert.deepEqual(site.labels(), [], code);
    site.answer.file = { showDownloadCounts: true };
    await site.fetchLangHold();
    assert.equal(site.labels().length, 2, code);
    assert.ok(site.labels().every(Boolean), code);
    if (code === "en") assert.deepEqual(site.labels(), ["1 download", "2 downloads"]);
    site.answer.file = { showDownloadCounts: false };
    await site.fetchLangHold();
    assert.deepEqual(site.labels(), [], code);
  }
});

test("the page starts the counts only through the switch", () => {
  assert.equal(typeof JSON.parse(read("launch-hold.json")).showDownloadCounts, "boolean");
  assert.equal(main.match(/createDownloadCounts\(\{/g).length, 2); // the definition and one call
  assert.match(main, /if \(countsStarted \|\| !showDownloadCounts\) return;\s+countsStarted = true;\s+createDownloadCounts\(\{/);
});

test("no page ships a download number in its HTML or metadata", () => {
  for (const { code } of languages) {
    const slug = code === "en" ? "" : `${code.toLowerCase()}/`;
    for (const path of ["", "privacy/", "support/"]) {
      const html = read(`${slug}${path}index.html`);
      assert.doesNotMatch(html, /dl-count|interactionStatistic|InteractionCounter|DownloadAction|userInteractionCount/i, `${code} ${path}`);
    }
  }
  assert.doesNotMatch(read("world/index.html"), /dl-count|interactionStatistic|downloads\.tecnotarot\.com/i);
});
