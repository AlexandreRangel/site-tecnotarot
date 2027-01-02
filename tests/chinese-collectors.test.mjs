// MYS-173: "N collectors" in the Chinese deck bubble, its line break and "Available now!".
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const main = read("js/main.js");
const catalog = read("js/decks-catalog.js");
const languages = JSON.parse(read("i18n/languages.json"));
const chinese = JSON.parse(read("data/decks.json")).tiers.upcoming.find((d) => d.id === "chinese");

test("only a non-negative finite integer is published; anything else is 0", () => {
  const source = main.slice(main.indexOf("function publishCollectors("), main.indexOf("// Discreet per-platform download counts"));
  const window = { dispatchEvent: () => {} };
  const publish = vm.runInNewContext(`${source}; publishCollectors`, { window, Event });
  const of = (collectors) => { publish({ decks: { chinese: { collectors } } }); return window.TecnoChineseCollectors || 0; };
  for (const n of [1, 2, 5, 1000]) assert.equal(of(n), n);
  for (const bad of [-1, 1.5, "3", null, undefined, NaN, Infinity, -0, {}]) { of(7); assert.equal(of(bad), 0, String(bad)); }
  for (const data of [{}, { decks: null }, { decks: {} }, null, 5]) { of(7); publish(data); assert.equal(window.TecnoChineseCollectors, 0); }
});

test("the counter is worded and pluralised in all 32 languages", () => {
  const source = catalog.slice(catalog.indexOf("function collectorsLabel("), catalog.indexOf("function updateCollectors("));
  const window = {};
  const label = vm.runInNewContext(`${source}; collectorsLabel`, { window, Intl });
  const at = (code, n) => {
    window.TecnoChineseCollectors = n;
    return label(code, () => JSON.parse(read(`i18n/${code}.json`)).decks.collectors);
  };
  for (const { code } of languages) for (const n of [0, 1, 2, 5, 11, 21, 100, 1000000]) assert.ok(at(code, n) && !at(code, n).includes("{n}"), `${code} ${n}`);
  assert.deepEqual([0, 1, 2].map((n) => at("en", n)), ["0 collectors", "1 collector", "2 collectors"]);
  assert.deepEqual([0, 1, 2].map((n) => at("pt-BR", n)), ["0 colecionadores", "1 colecionador", "2 colecionadores"]);
  assert.deepEqual([1, 2, 5].map((n) => at("ru", n)), ["1 коллекционер", "2 коллекционера", "5 коллекционеров"]);
});

test("the optional-deck text starts on its own line and the label ends with an exclamation mark", () => {
  for (const { code } of languages) {
    assert.equal(chinese.tagline[code].split("\n").length, 2, code);
    const label = JSON.parse(read(`i18n/${code}.json`)).decks.chineseRelease;
    assert.match(label, /[!！]$/, code);
    assert.equal(chinese.releaseDateText[code], label, code);
  }
});
