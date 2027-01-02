// MYS-165 (02/01/2027): "New" = last hour by default, last 24 hours on click. No browser: the block of
// js/world-map.js between the NEW-WINDOW markers runs in a small sandbox with a fake log and fake elements.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

process.env.TZ = "America/Sao_Paulo";
const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const source = read("js/world-map.js");
const block = source.slice(source.indexOf("// --- NEW-WINDOW START"), source.indexOf("// --- NEW-WINDOW END"));
const fnSource = (name) => {
  const start = source.search(new RegExp("\\n  (async )?function " + name + "\\("));
  assert.notEqual(start, -1, name);
  return source.slice(start, source.indexOf("\n  }\n", start) + 5);
};
const languages = JSON.parse(read("i18n/languages.json")).map((l) => l.code);
const dict = (code) => JSON.parse(read(`i18n/${code}.json`));

const H = 3600000;
const END = Date.parse("2027-01-02T04:00:00Z");   // 01:00 in Sao Paulo
const iso = (t) => new Date(t).toISOString().replace(".000Z", "Z");
// Cumulative log: BR +1 per hour and +10 in the last one; AR only grew 5 hours ago. Hour -3 is absent (nothing changed).
const snapshot = (h) => ({ BR: 1000 - h + (h <= 0 ? 9 : 0), AR: h <= 5 ? 50 : 30, CL: 7 });
const logUpTo = (end, hours = 60) => Array.from({ length: hours + 1 }, (_, i) => hours - i)
  .filter((h) => h !== 3).map((h) => ({ ts: iso(END - h * H), total: 1, countries: snapshot(h), langs: {} })).filter((e) => Date.parse(e.ts) <= end);
const live = (end = END, countries = snapshot(0)) => ({ updatedAtIso: iso(end), totalVisits: 2000, countries });

class El {
  constructor(tag) {
    this.tagName = tag; this.childNodes = []; this.dataset = {}; this.parentNode = null; this.own = "";
    const set = new Set();
    this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), toggle: (c, on) => (on ? set.add(c) : set.delete(c)) };
  }
  get textContent() { return this.own + this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v) { this.replaceChildren(); this.own = v; }
  get lastChild() { return this.childNodes.at(-1); }
  replaceChildren(...kids) {
    this.childNodes.forEach((c) => { if (c.parentNode) c.parentNode = null; });
    this.own = ""; this.childNodes = kids; kids.forEach((k) => { if (k instanceof El) k.parentNode = this; });
  }
  matches() { return !!this.hovered; }
}

function setup({ lang = "en", pwa = true, stats = live(), now = END + 10 * 60000, entries = logUpTo(END) } = {}) {
  const d = dict(lang);
  const clock = { now };
  const requests = [];
  const timers = [];
  class FakeDate extends Date { static now() { return clock.now; } }
  const ctx = vm.createContext({
    Intl, Date: FakeDate, console,
    document: { body: { classList: { contains: (c) => pwa && c === "world-pwa" } }, createElement: (t) => new El(t) },
    window: { matchMedia: () => ({ matches: true }) },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].dead = true; },
    fetch: () => new Promise((resolve, reject) => requests.push({
      ok: (e = entries) => resolve({ ok: true, json: async () => ({ entries: e }) }),
      http: () => resolve({ ok: false }), fail: () => reject(new Error("offline")),
    })),
  });
  vm.runInContext(`
    const LOG_URL = "x"; let tl = null, openSeq = 0, stats = null, statsAreLive = true, refreshInFlight = false, statsFetchedAt = 0;
    const STATS_LIVE_URL = "live"; let nextLive = null; const fetchStatsJson = async () => nextLive;
    const modal = { hidden: false };
    const applyStatsUpdate = (prev, next) => { stats = next; updateNewWindow(); };`, ctx);
  ctx.detail = new El("p"); ctx.detail.textContent = "hint";
  ctx.t = (k) => d.world[k.replace("world.", "")] ?? k;
  ctx.uiLang = () => lang;
  ctx.restoreDetail = () => { if (!vm.runInContext("renderWhatsNew()", ctx)) ctx.detail.textContent = "hint"; };
  const helpers = ["fmt", "num", "visitsOf", "regionNameShort", "listSeparator", "statsKey", "refreshStats"].map(fnSource).join("\n");
  vm.runInContext(helpers + "\n" + block, ctx);
  ctx.incoming = stats; vm.runInContext("stats = incoming", ctx);
  return {
    ctx, clock, requests, timers, d, run: (code) => vm.runInContext(code, ctx),
    text: () => ctx.detail.textContent, button: () => ctx.detail.childNodes[0],
    setLive(s) { ctx.incoming = s; vm.runInContext("nextLive = incoming", ctx); },
  };
}
const settle = async () => { for (let i = 0; i < 12; i++) await null; await new Promise((r) => setImmediate(r)); };
async function ready(options) {
  const m = setup(options);
  m.run("updateNewWindow()");
  m.requests[0].ok();
  await settle();
  return m;
}

test("default is the last hour, with the local interval and time zone", async () => {
  const m = await ready();
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10");
  assert.equal(m.button().tagName, "button");
  assert.equal(m.button().title, "Show the last 24 hours");
});

test("click switches to 24 hours with dates and the full list, and back, without another request", async () => {
  const m = await ready();
  m.run("toggleNewWindow()");
  assert.equal(m.text(), "New Jan 1 01:00 – Jan 2 01:00 (GMT-3): Brazil: 33, Argentina: 20");
  assert.equal(m.button().title, "Show the last hour");
  m.run("toggleNewWindow()");
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10");
  assert.equal(m.requests.length, 1);
});

test("an hour absent from the log means no change: the record in force at the start is the baseline", () => {
  const m = setup();
  m.ctx.log = logUpTo(END).map((e) => ({ t: Date.parse(e.ts), stats: e }));
  m.ctx.live = live();
  const win = m.run(`computeWindow(3, live, log, ${END})`);   // starts at the absent hour: uses hour -4
  assert.equal(win.countries[0].delta, 13);
  assert.equal(win.start, END - 3 * H);
});

test("a tab open for two days still shows one hour, and keeps the chosen window across refreshes", async () => {
  const m = await ready({ stats: live(END - 48 * H, snapshot(48)), now: END - 48 * H, entries: logUpTo(END - 48 * H) });
  const before = m.button();
  m.clock.now = END + 60000;
  m.setLive(live());
  m.run("refreshStats()"); await settle();
  m.requests[1].ok(logUpTo(END)); await settle();
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10");
  assert.equal(m.button(), before, "same button, so keyboard focus is kept");
  m.run("toggleNewWindow()");
  m.clock.now += H;
  m.setLive(live(END + H, { ...snapshot(0), BR: 1012 }));
  m.run("refreshStats()"); await settle();
  assert.equal(m.run("newMode"), "24h");
  assert.match(m.text(), /^New Jan 1 02:00 – Jan 2 02:00 \(GMT-3\): Brazil: 35, /);
});

test("toggling while the log is loading ends in the last chosen window", async () => {
  const m = setup();
  m.run("updateNewWindow()");
  assert.equal(m.text(), "New: …");
  m.run("toggleNewWindow()"); m.run("toggleNewWindow()"); m.run("toggleNewWindow()");
  assert.equal(m.requests.length, 1, "one shared request");
  m.requests[0].ok(); await settle();
  assert.match(m.text(), /^New Jan 1 01:00/);
});

test("errors say so, never show cumulative numbers, and recover on the next check", async () => {
  for (const how of ["http", "fail"]) {
    const m = setup();
    m.run("updateNewWindow()");
    m.requests[0][how](); await settle();
    assert.equal(m.text(), "New: data unavailable right now");
    m.setLive(live());
    m.run("refreshStats()"); await settle();   // unchanged live file still retries the log
    m.requests[1].ok(); await settle();
    assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10");
  }
  const stale = setup({ now: END + 3 * H }); stale.run("updateNewWindow()"); await settle();
  assert.equal(stale.requests.length, 0);
  assert.equal(stale.text(), "New: data unavailable right now");
  const short = await ready({ entries: logUpTo(END, 2) });
  short.run("toggleNewWindow()");
  short.requests[1]?.http(); await settle();
  assert.equal(short.text(), "New: data unavailable right now", "log younger than 24 h");
  const fallback = setup(); fallback.run("statsAreLive = false; updateNewWindow()"); await settle();
  assert.equal(fallback.text(), "New: data unavailable right now", "static fallback file");
  assert.equal(fallback.requests.length, 0);
});

test("a failed log refresh flags the hour it cannot prove but keeps the 24 hours", async () => {
  const m = await ready();
  m.clock.now += 2 * H;   // the log in memory ends at END, one hour before the new window starts
  m.setLive(live(END + 2 * H, { ...snapshot(0), BR: 1012 }));
  m.run("refreshStats()"); await settle();
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10", "previous interval stays, correctly labelled, while loading");
  m.requests[1].fail(); await settle();
  assert.equal(m.text(), "New: data unavailable right now");
  m.run("toggleNewWindow()");
  assert.match(m.text(), /^New Jan 1 03:00 – Jan 2 03:00 \(GMT-3\): Brazil: 34/);
});

test("a log that stopped growing is an error, not two days of visits; a quiet hour is not an error", async () => {
  const m = await ready({ entries: logUpTo(END - 48 * H) });
  assert.equal(m.text(), "New: data unavailable right now");
  m.setLive(live()); m.run("refreshStats()"); await settle();
  m.requests[1].ok(logUpTo(END)); await settle();
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): Brazil: 10", "recovers");
  const quiet = await ready({ stats: live(END, snapshot(4)), entries: logUpTo(END - 4 * H) });
  assert.equal(quiet.text(), "New 00:00–01:00 (GMT-3): no new visits");
  assert.equal(quiet.requests.length, 1);
});

test("no visits in the window is said in words; negative corrections are ignored", async () => {
  const m = await ready({ stats: live(END, { ...snapshot(1), CL: 5 }) });
  assert.equal(m.text(), "New 00:00–01:00 (GMT-3): no new visits");
});

test("pinned selections and the timeline are not overwritten", async () => {
  const m = await ready();
  m.ctx.detail.textContent = "Brazil"; m.ctx.detail.dataset.pinned = "country:BR";
  m.run("toggleNewWindow(); renderWhatsNew()");
  assert.equal(m.text(), "Brazil");
  delete m.ctx.detail.dataset.pinned;
  m.run("tl = {}"); assert.equal(m.run("renderWhatsNew()"), false);
});

test("home modal: temporary as before, longer after a click, and not removed while in use", async () => {
  const m = await ready({ pwa: false });
  assert.equal(m.text(), "hint");
  m.run("showWhatsNew(WHATS_NEW_MS)");
  assert.equal(m.timers.at(-1).ms, 9000);
  m.run("toggleNewWindow()");
  assert.equal(m.timers.at(-1).ms, 20000);
  m.button().hovered = true;
  m.timers.at(-1).f();
  assert.match(m.text(), /^New /);
  m.button().hovered = false;
  m.timers.at(-1).f();
  assert.equal(m.text(), "hint");
});

test("32 languages: own texts, interval, time zone and no raw keys", async () => {
  assert.equal(languages.length, 32);
  const keys = ["whatsNewNone", "whatsNewUnavailable", "whatsNewShow24h", "whatsNewShow1h"];
  const en = dict("en").world;
  for (const code of languages) {
    const m = await ready({ lang: code });
    for (const k of keys) {
      assert.ok(m.d.world[k], code + " " + k);
      if (code !== "en") assert.notEqual(m.d.world[k], en[k], code + " " + k);
    }
    assert.ok(m.d.world.whatsNewShow24h.includes("24"), code);
    assert.match(m.text(), /00:00–01:00 \(.*3\u200e?\)\s?[:：]/, code + ": " + m.text());
    m.run("toggleNewWindow()");
    assert.match(m.text(), /01:00 – .*01:00 \(/, code + ": " + m.text());
    assert.ok(!m.text().includes("undefined"), code);
  }
  assert.equal((await ready({ lang: "pt-BR" })).text(), "Novos 00:00–01:00 (GMT-3): Brasil: 10");
});
