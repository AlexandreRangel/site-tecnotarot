// MYS-165 (02/01/2027): "New" appears only after a click on the visits and lists the last 24 hours. No browser: the block of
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
}

function setup({ lang = "en", stats = live(), now = END + 10 * 60000, entries = logUpTo(END) } = {}) {
  const d = dict(lang);
  const clock = { now };
  const requests = [];
  const timers = [];
  class FakeDate extends Date { static now() { return clock.now; } }
  const ctx = vm.createContext({
    Intl, Date: FakeDate, console,
    document: { createElement: (t) => new El(t) },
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
    const languages = [], statsRow = { querySelector: () => null }, pulses = [];
    let clickPulseSeq = 0;
    const applyHeatmap = () => {}, renderStats = () => {}, renderLangPills = () => {}, clearAllPulses = () => {}, closeTips = () => {};
    const setActive = () => restoreDetail();
    const pulseGrown = (g) => pulses.push(["hourly", g.isos]), pulseGrown7 = (g) => pulses.push(["click", g.isos]);
    const stopTimeline = () => { tl = null; };`, ctx);
  ctx.detail = new El("p"); ctx.detail.textContent = "hint";
  ctx.t = (k) => d.world[k.replace("world.", "")] ?? k;
  ctx.uiLang = () => lang;
  ctx.restoreDetail = () => { if (!vm.runInContext("renderWhatsNew()", ctx)) ctx.detail.textContent = "hint"; };
  const helpers = ["fmt", "num", "visitsOf", "regionNameShort", "listSeparator", "statsKey", "totalOf", "visitedCountOf", "langVisitsOf", "refreshStats", "applyStatsUpdate", "onVisitsHotspot"].map(fnSource).join("\n");
  vm.runInContext("const LANG_GEO = {}, CLICK_PULSE_MS = 7000;\n" + helpers + "\n" + block, ctx);
  ctx.incoming = stats; vm.runInContext("stats = incoming", ctx);
  return {
    ctx, clock, requests, timers, d, run: (code) => vm.runInContext(code, ctx),
    text: () => ctx.detail.textContent, pulses: () => JSON.parse(vm.runInContext("JSON.stringify(pulses)", ctx)),
    setLive(s) { ctx.incoming = s; vm.runInContext("nextLive = incoming", ctx); },
  };
}
const settle = async () => { for (let i = 0; i < 12; i++) await null; await new Promise((r) => setImmediate(r)); };
const DAY = "New Jan 1 01:00 – Jan 2 01:00 (GMT-3): Brazil: 33, Argentina: 20";
// Page open, the visits counter clicked, log answered.
async function clicked(options) {
  const m = setup(options);
  m.run("onVisitsHotspot()");
  m.requests[0]?.ok();
  await settle();
  return m;
}
const expire = (m) => { const t = m.timers.at(-1); assert.ok(!t.dead); t.f(); };

test("idle: the hint stays, also through automatic updates, which only blink the countries", async () => {
  const m = setup();
  assert.equal(m.text(), "hint");
  m.clock.now += H;
  m.setLive(live(END + H, { ...snapshot(0), BR: 1012 }));
  m.run("refreshStats()"); await settle();
  assert.equal(m.run("stats.countries.BR"), 1012, "update applied");
  assert.deepEqual(m.pulses(), [["hourly", ["BR"]]]);
  m.run("refreshStats()"); await settle();   // unchanged payload
  m.setLive(null); m.run("refreshStats()"); await settle();   // failed request
  assert.equal(m.text(), "hint");
  assert.ok(!m.ctx.detail.classList.contains("world-detail-whats-new"));
  assert.ok(!m.ctx.detail.classList.contains("world-lang-prompt-new"));
  assert.equal(m.timers.length, 0);
});

test("a click on the visits shows 24 hours with interval and every country for 7 s, then the hint returns", async () => {
  const m = await clicked();
  assert.equal(m.text(), DAY);
  assert.ok(m.ctx.detail.childNodes.every((c) => typeof c === "string" || c.tagName === "bdi"), "plain text, nothing to click");
  assert.deepEqual(m.pulses(), [["click", ["BR", "AR"]]]);
  assert.equal(m.timers.at(-1).ms, 7000);
  expire(m);
  assert.equal(m.text(), "hint");
  assert.ok(!m.ctx.detail.classList.contains("world-detail-whats-new"));
});

test("every click shows 24 hours and restarts the 7 s", async () => {
  const m = await clicked();
  m.run("onVisitsHotspot()"); await settle();
  assert.equal(m.text(), DAY);
  assert.equal(m.timers.length, 2);
  assert.ok(m.timers[0].dead, "first timer cancelled");
  expire(m);
  m.run("onVisitsHotspot()"); await settle();
  assert.equal(m.text(), DAY);
  assert.equal(m.requests.length, 1, "log reused");
});

test("quick clicks while the log loads: hint until it arrives, one request, one line", async () => {
  const m = setup();
  m.run("onVisitsHotspot(); onVisitsHotspot(); onVisitsHotspot()");
  assert.equal(m.text(), "hint");
  assert.equal(m.requests.length, 1);
  m.requests[0].ok(); await settle();
  assert.equal(m.text(), DAY);
  assert.equal(m.timers.length, 1);
});

test("closing the map while the log loads leaves no line behind", async () => {
  const m = setup();
  m.run("onVisitsHotspot(); openSeq++; clickPulseSeq++; modal.hidden = true");
  m.requests[0].ok(); await settle();
  assert.equal(m.text(), "hint");
  assert.equal(m.timers.length, 0);
});

test("automatic refresh while the line is open: still 24 hours, new reading, same end time", async () => {
  const m = await clicked();
  m.clock.now += H;
  m.setLive(live(END + H, { ...snapshot(0), BR: 1012 }));
  m.run("refreshStats()"); await settle();
  assert.equal(m.text(), "New Jan 1 02:00 – Jan 2 02:00 (GMT-3): Brazil: 35, Argentina: 20");
  assert.equal(m.timers.length, 1, "the 7 s are not extended");
  expire(m);
  assert.equal(m.text(), "hint");
});

test("a tab open for two days shows 24 hours, not two days", async () => {
  const m = await clicked({ stats: live(END - 48 * H, snapshot(48)), now: END - 48 * H, entries: logUpTo(END - 48 * H, 100) });
  expire(m);
  m.clock.now = END + 60000;
  m.setLive(live());
  m.run("refreshStats()"); await settle();
  assert.equal(m.text(), "hint");
  m.run("onVisitsHotspot()");
  m.requests[1].ok(logUpTo(END)); await settle();
  assert.equal(m.text(), DAY);
});

test("an hour absent from the log means no change: the record in force at the start is the baseline", () => {
  const m = setup();
  m.ctx.log = logUpTo(END).map((e) => ({ t: Date.parse(e.ts), stats: e }));
  m.ctx.live = live();
  const win = m.run(`computeWindow(3, live, log, ${END})`);   // starts at the absent hour: uses hour -4
  assert.equal(win.countries[0].delta, 13);
  assert.equal(win.start, END - 3 * H);
});

test("errors say so, never show cumulative numbers, and the next click recovers", async () => {
  const unavailable = "New: data unavailable right now";
  for (const how of ["http", "fail"]) {
    const m = setup();
    m.run("onVisitsHotspot()");
    m.requests[0][how](); await settle();
    assert.equal(m.text(), unavailable);
    expire(m);
    assert.equal(m.text(), "hint");
    m.run("onVisitsHotspot()");
    m.requests[1].ok(); await settle();
    assert.equal(m.text(), DAY);
  }
  const stale = await clicked({ now: END + 3 * H });
  assert.equal(stale.text(), unavailable);
  assert.equal(stale.requests.length, 0);
  assert.equal((await clicked({ entries: logUpTo(END, 2) })).text(), unavailable, "log younger than 24 h");
  assert.equal((await clicked({ entries: logUpTo(END - 48 * H, 100) })).text(), unavailable, "log stopped growing");
  const fallback = setup(); fallback.run("statsAreLive = false; onVisitsHotspot()"); await settle();
  assert.equal(fallback.text(), unavailable, "static fallback file");
});

test("no visits in 24 hours is said in words; negative corrections are ignored", async () => {
  const m = await clicked({ stats: live(END, { ...snapshot(24), CL: 5 }) });
  assert.equal(m.text(), "New Jan 1 01:00 – Jan 2 01:00 (GMT-3): no new visits");
});

test("a country pinned while the line is open replaces it and survives the timer", async () => {
  const m = await clicked();
  m.ctx.detail.classList.remove("world-lang-prompt-new", "world-detail-whats-new");   // as showCountryDetail does
  m.ctx.detail.textContent = "Brazil"; m.ctx.detail.dataset.pinned = "country:BR";
  assert.equal(m.run("renderWhatsNew()"), false);
  expire(m);
  assert.equal(m.text(), "Brazil");
  m.run("onVisitsHotspot()"); await settle();   // a click on the visits takes the line, as before
  assert.equal(m.text(), DAY);
  m.run("tl = {}"); assert.equal(m.run("renderWhatsNew()"), false);
});

test("32 languages: own texts, interval, time zone and no raw keys", async () => {
  assert.equal(languages.length, 32);
  const en = dict("en").world;
  for (const code of languages) {
    const m = await clicked({ lang: code });
    for (const k of ["whatsNewNone", "whatsNewUnavailable"]) {
      assert.ok(m.d.world[k], code + " " + k);
      if (code !== "en") assert.notEqual(m.d.world[k], en[k], code + " " + k);
    }
    for (const k of ["whatsNewShow24h", "whatsNewShow1h"]) assert.ok(!(k in m.d.world), code + " " + k + " is gone");
    assert.match(m.text(), /01:00 – .*01:00 \(.*3\u200e?\)\s?[:：]/, code + ": " + m.text());
    assert.ok(!m.text().includes("undefined"), code);
  }
  assert.match((await clicked({ lang: "pt-BR" })).text(), /^Novos 1 de jan\. 01:00 – 2 de jan\. 01:00 \(GMT-3\): Brasil: 33, Argentina: 20$/);
});
