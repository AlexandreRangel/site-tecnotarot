// MYS-165 (02/01/2027): "New from the last 24 hours" appears only after a click on the visits, for 10 s, in place of the language
// buttons. No browser: the block of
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
    this.tagName = tag; this.childNodes = []; this.dataset = {}; this.parentNode = null; this.own = ""; this.style = {};
    const set = new Set();
    this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), toggle: (c, on) => (on ? set.add(c) : set.delete(c)) };
  }
  get textContent() { return this.tagName === "br" ? "\n" : this.own + this.childNodes.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v) { this.replaceChildren(); this.own = v; }
  set innerHTML(v) { assert.equal(v, ""); this.replaceChildren(); }
  get parentElement() { return this.parentNode; }
  appendChild(k) { this.childNodes.push(k); if (k instanceof El) k.parentNode = this; return k; }
  contains(x) { return !!x && (x === this || this.childNodes.some((c) => c instanceof El && c.contains(x))); }
  getBoundingClientRect() { return this.rect || { top: 0, bottom: 0, height: 0 }; }
  setAttribute() {}
  querySelectorAll() { return []; }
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
    document: { createElement: (t) => new El(t), createTextNode: (x) => x, activeElement: null },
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
    const languages = [], pulses = [];
    let clickPulseSeq = 0;
    const applyHeatmap = () => {}, renderStats = () => {}, renderLangPills = () => {}, clearAllPulses = () => pulses.push(['clear']), closeTips = () => {};
    let pinnedCountry = null, activeLang = null;
    const svgEl = () => null, scheduleLabels = () => {}, unit = (n, k) => k, langMeta = () => null, makeFlagEl = () => null;
    const langName = (c) => c, langVisits = () => 5, countryVisits = () => 7, langsForCountry = () => [], clearPinnedCountry = () => {};
    const pulseGrown = (g) => pulses.push(["hourly", g.isos]), pulseGrown7 = (g) => pulses.push(["click", g.isos]);
    const stopTimeline = () => { tl = null; };`, ctx);
  ctx.detail = new El("p"); ctx.detail.textContent = d.world.hint;
  ctx.row = new El("div"); ctx.row.appendChild(ctx.detail); ctx.row.rect = { top: 600, bottom: 624, height: 24 };
  ctx.modal = new El("div"); ctx.modal.hidden = false;
  ctx.langsBox = new El("div"); ctx.langsBox.rect = { top: 630, bottom: 730.5, height: 100.5 };
  ctx.pill = new El("button"); ctx.langsBox.appendChild(ctx.pill);
  ctx.visits = new El("span"); ctx.visits.focus = () => { ctx.document.activeElement = ctx.visits; };
  ctx.statsRow = { querySelector: (q) => (q === ".world-stat-total" ? ctx.visits : null) };
  ctx.t = (k) => d.world[k.replace("world.", "")] ?? k;
  ctx.uiLang = () => lang;
  const helpers = ["fmt", "num", "visitsOf", "regionNameShort", "listSeparator", "statsKey", "totalOf", "visitedCountOf", "langVisitsOf", "refreshStats", "applyStatsUpdate", "onVisitsHotspot", "setActive", "restoreDetail", "showCountryDetail"].map(fnSource).join("\n");
  vm.runInContext("const LANG_GEO = {}, WHATS_NEW_MS = " + source.match(/const WHATS_NEW_MS = (\d+);/)[1] + ";\n" + helpers + "\n" + block, ctx);
  ctx.incoming = stats; vm.runInContext("stats = incoming", ctx);
  return {
    ctx, clock, requests, timers, d, run: (code) => vm.runInContext(code, ctx),
    text: () => (ctx.detail.textContent === d.world.hint ? "hint" : ctx.detail.textContent.replaceAll("\u00a0", " ")),
    langsHidden: () => ctx.modal.classList.contains("world-new-open"), pulses: () => JSON.parse(vm.runInContext("JSON.stringify(pulses)", ctx)),
    setLive(s) { ctx.incoming = s; vm.runInContext("nextLive = incoming", ctx); },
  };
}
const settle = async () => { for (let i = 0; i < 12; i++) await null; await new Promise((r) => setImmediate(r)); };
const DAY = "New from the last 24 hours\nBrazil 33, Argentina 20";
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

test("a click on the visits shows 24 hours and every country for 10 s instead of the language buttons, then the hint returns", async () => {
  const m = await clicked();
  assert.equal(m.text(), DAY);
  assert.ok(m.ctx.detail.childNodes.every((c) => typeof c === "string" || c.tagName === "br"), "plain text, nothing to click");
  assert.deepEqual(m.pulses(), [["clear"], ["click", ["BR", "AR"]]]);
  assert.equal(m.timers.at(-1).ms, 10000);
  assert.ok(m.langsHidden());
  assert.equal(m.ctx.row.style.height, "130.5px", "hint row + language buttons: nothing around the block moves");
  expire(m);
  assert.equal(m.text(), "hint");
  assert.ok(!m.langsHidden());
  assert.equal(m.ctx.row.style.height, "");
  assert.ok(!m.ctx.detail.classList.contains("world-detail-whats-new"));
});

test("every click shows 24 hours and restarts the 10 s", async () => {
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
  assert.equal(m.text(), "New from the last 24 hours\nBrazil 35, Argentina 20");
  assert.equal(m.timers.length, 1, "the 10 s are not extended");
  assert.ok(m.langsHidden());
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
  const unavailable = "New from the last 24 hours\nData unavailable right now";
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
  assert.equal(m.text(), "New from the last 24 hours\nNo new visits");
});

test("choosing a country or a language ends the block for good and brings the language buttons back", async () => {
  for (const choose of [`detail.dataset.pinned = "country:BR"; showCountryDetail({ getAttribute: (k) => (k === "data-iso" ? "BR" : "Brazil") })`, `setActive("pt-BR", true)`]) {
    const m = await clicked();
    m.run(choose);
    assert.ok(!m.langsHidden());
    assert.equal(m.ctx.row.style.height, "");
    assert.ok(m.timers.at(-1).dead, "timer cancelled");
    assert.match(m.text(), /^(Brazil|pt-BR) · /);
    m.run("delete detail.dataset.pinned; setActive(null)");
    assert.equal(m.text(), "hint", "it does not come back when the choice is cleared");
    m.run("onVisitsHotspot()"); await settle();
    assert.equal(m.text(), DAY);
    assert.ok(m.langsHidden());
  }
});

test("closing the map ends the block; reopening starts with the hint and the language buttons", async () => {
  const m = await clicked();
  m.run("endWhatsNew(); modal.hidden = true");   // as close() does
  assert.ok(!m.langsHidden());
  m.run("modal.hidden = false; setActive(null)");
  assert.equal(m.text(), "hint");
  const close = fnSource("close");
  assert.ok(close.includes("endWhatsNew();") && close.indexOf("endWhatsNew();") < close.indexOf("modal.hidden = true"));
});

const PLAY = `let lastPlayClickAt = -1e9, lastPlayStartAt = 0, wantSlow = false; const performance = { now: () => 1e6 }, DBL_CLICK_MS = 380;
    const playBtn = {}, setPlayState = () => {}; let answer; const fetchLog = () => new Promise((r) => { answer = r; });
    ${fnSource("onPlayClick")}; onPlayClick()`;
test("Play ends the block and its blinking at once, also when the log fails to load", async () => {
  const m = await clicked();
  m.run(PLAY);
  assert.deepEqual(m.pulses().at(-1), ["clear"], "blinking stopped");
  assert.ok(m.timers.at(-1).dead);
  assert.equal(m.text(), "hint");
  assert.ok(!m.langsHidden(), "before the log arrives");
  m.run("answer(null)"); await settle();
  assert.equal(m.text(), "hint");
});

test("Play while a click on the visits waits for its data: the list and the blinking never appear", async () => {
  for (const arrives of ["during playback", "after playback ended"]) {
    const m = setup();
    m.run("onVisitsHotspot()");
    m.run(PLAY);
    if (arrives === "after playback ended") { m.run("answer(null)"); await settle(); assert.equal(m.run("tl"), null); }
    m.requests[0].ok(); await settle();
    assert.equal(m.text(), "hint", arrives);
    assert.ok(!m.langsHidden(), arrives);
    assert.equal(m.timers.length, 0, arrives);
    assert.ok(!m.pulses().some(([kind]) => kind === "click"), arrives);
    m.run("tl = null; onVisitsHotspot()"); await settle();
    assert.equal(m.text(), DAY, "a new click works normally");
  }
});

test("mouse moves do not redraw the list, hovering a country does not replace it", async () => {
  const m = await clicked();
  const br = m.ctx.detail.childNodes[1];
  m.ctx.detail.scrollTop = 40;
  m.run("restoreDetail(); restoreDetail()");
  assert.equal(m.ctx.detail.childNodes[1], br);
  m.run("renderWhatsNew(true)");   // resize: measured again, scroll kept
  assert.equal(m.ctx.detail.scrollTop, 40);
  assert.equal(m.text(), DAY);
  assert.match(source, /if \(p\) \{ if \(!whatsNewIdle\(\)\) showCountryDetail\(p\); moveHoverTip\(e, p\); \}/);
});

test("changing language with the block open rewrites it and keeps the buttons hidden", async () => {
  const m = await clicked();
  m.ctx.detail.textContent = "translated hint";   // js/i18n.js rewrites every [data-i18n] element first
  m.ctx.uiLang = () => "pt-BR"; m.ctx.t = (k) => dict("pt-BR").world[k.replace("world.", "")];
  m.run("setActive(null)");   // the langchange handler
  assert.equal(m.text(), "Novos das últimas 24 horas\nBrasil 33, Argentina 20");
  assert.ok(m.langsHidden());
  expire(m);
  assert.ok(!m.langsHidden());
});

test("keyboard focus on a language button moves to the visits counter; other focus is left alone", async () => {
  const m = setup();
  m.ctx.document.activeElement = m.ctx.pill;
  m.run("onVisitsHotspot()"); m.requests[0].ok(); await settle();
  assert.equal(m.ctx.document.activeElement, m.ctx.visits);
  const other = setup(), play = new El("button");
  other.ctx.document.activeElement = play;
  other.run("onVisitsHotspot()"); other.requests[0].ok(); await settle();
  assert.equal(other.ctx.document.activeElement, play);
});

test("countries popup: to the bottom of the map on desktop, above the language buttons on phones", () => {
  const size = (phone, { langs = 630, map = 600, view = 900 } = {}) => {
    const box = (r) => ({ getBoundingClientRect: () => r });
    const ctx = vm.createContext({ tip: { style: {} }, statsRow: box({ bottom: 94 }), mapWrap: box({ bottom: map }), langsBox: box({ top: langs, height: langs ? 100 : 0 }), window: { innerHeight: view, matchMedia: () => ({ matches: phone }) } });
    vm.runInContext(fnSource("sizeCountriesTip") + "; sizeCountriesTip(tip)", ctx);
    return ctx.tip.style.maxHeight;
  };
  assert.equal(size(false), "500px");
  assert.equal(size(false, { view: 400 }), "292px", "never below the screen");
  assert.equal(size(true), "524px");
  assert.equal(size(true, { langs: 0 }), "500px", "language buttons hidden by the 24-hour block");
  assert.equal(size(true, { langs: 280 }), "220px", "never shorter than before");
});

test("the visits counter has the underline of the countries counter", () => {
  const css = read("css/style.css");
  const rule = (sel) => css.slice(css.indexOf("\n" + sel + " {")).split("}")[0];
  const deco = (r) => ["text-decoration", "text-underline-offset", "text-decoration-thickness", "cursor", "align-items", "display"].map((k) => r.match(new RegExp("\\n  " + k + ": ([^;]+);"))?.[1]);
  const countries = deco(rule(".world-countries-btn"));
  assert.ok(countries.every(Boolean));
  assert.deepEqual(deco(rule(".world-stats-row.world-stats-locked .world-stat-total")), countries);
  assert.ok(!/world-stat-total[^}]*text-decoration(-line)?: none/.test(css));
});

test("32 languages: own heading and texts, no colon and no time range", async () => {
  assert.equal(languages.length, 32);
  const en = dict("en").world;
  for (const code of languages) {
    const m = await clicked({ lang: code });
    for (const k of ["whatsNewHeading", "whatsNewNone", "whatsNewUnavailable"]) {
      assert.ok(m.d.world[k], code + " " + k);
      assert.doesNotMatch(m.d.world[k], /[:：﹕︰]/, code + " " + k);
      if (code !== "en") assert.notEqual(m.d.world[k], en[k], code + " " + k);
    }
    assert.ok(!("whatsNewPrefix" in m.d.world), code);
    const [heading, data, ...rest] = m.text().split("\n");
    assert.equal(rest.length, 0, code);
    assert.equal(heading, m.d.world.whatsNewHeading, code);
    assert.match(heading, /24/, code);
    assert.match(data, /^\D+ 33(, |، )\D+ 20$/, code + ": " + data);
    assert.doesNotMatch(m.text(), /[:：﹕︰]|undefined|GMT/, code);
  }
  assert.equal((await clicked({ lang: "pt-BR" })).text(), "Novos das últimas 24 horas\nBrasil 33, Argentina 20");
});
