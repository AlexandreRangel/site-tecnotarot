// MYS-165 (02/01/2027): "New" appears only after a click on the visits, for 10 s, in place of the language buttons. Clicks
// alternate: "New from the last hour", "New from the last 24 hours", the last hour again… No browser: the block of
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
const HOUR = "New from the last hour\nBrazil 10";
const DAY = "New from the last 24 hours\nBrazil 33, Argentina 20";
// One click on the visits counter; a log request it makes is answered.
async function click(m) {
  const asked = m.requests.length;
  m.run("onVisitsHotspot()");
  m.requests.slice(asked).forEach((r) => r.ok());
  await settle();
}
// Page open and clicked until that stage is on screen: 1 click = last hour, 2 clicks = last 24 hours.
async function clicked({ hours = 1, ...options } = {}) {
  const m = setup(options);
  await click(m);
  if (hours === 24) await click(m);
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

test("a click on the visits shows its stage and every country for 10 s instead of the language buttons, then the hint returns", async () => {
  for (const [hours, text, isos] of [[1, HOUR, ["BR"]], [24, DAY, ["BR", "AR"]]]) {
    const m = await clicked({ hours });
    assert.equal(m.text(), text);
    assert.ok(m.ctx.detail.childNodes.every((c) => typeof c === "string" || c.tagName === "br"), "plain text, nothing to click");
    assert.deepEqual(m.pulses().slice(-2), [["clear"], ["click", isos]], "only the countries listed blink");
    assert.equal(m.timers.at(-1).ms, 10000);
    assert.ok(m.langsHidden());
    assert.equal(m.ctx.row.style.height, "130.5px", "hint row + language buttons: nothing around the block moves");
    expire(m);
    assert.equal(m.text(), "hint");
    assert.ok(!m.langsHidden());
    assert.equal(m.ctx.row.style.height, "");
    assert.ok(!m.ctx.detail.classList.contains("world-detail-whats-new"));
  }
});

test("clicks alternate between the last hour and 24 hours, and each one restarts the 10 s", async () => {
  const m = setup();
  for (const [i, text] of [HOUR, DAY, HOUR, DAY, HOUR].entries()) {
    await click(m);
    assert.equal(m.text(), text, "click " + (i + 1));
    assert.equal(m.timers.length, i + 1);
    assert.equal(m.timers[i].ms, 10000);
    assert.ok(!m.timers[i].dead);
    if (i) assert.ok(m.timers[i - 1].dead, "previous timer cancelled");
    assert.ok(m.langsHidden());
  }
  assert.equal(m.requests.length, 1, "log reused");
});

test("the alternation goes on after the block has timed out", async () => {
  const m = setup();
  for (const text of [HOUR, DAY, HOUR, DAY]) {
    await click(m);
    assert.equal(m.text(), text);
    expire(m);
    assert.equal(m.text(), "hint");
    assert.ok(!m.langsHidden());
  }
});

test("quick clicks while the log loads: hint until it arrives, one request, one line, starting with the last hour", async () => {
  for (const clicks of [2, 3]) {
    const m = setup();
    m.run("onVisitsHotspot();".repeat(clicks));
    assert.equal(m.text(), "hint");
    assert.equal(m.requests.length, 1);
    m.requests[0].ok(); await settle();
    assert.equal(m.text(), HOUR);
    assert.equal(m.timers.length, 1);
    await click(m);
    assert.equal(m.text(), DAY);
  }
});

test("while the next stage loads, the one on screen keeps its own heading and numbers", async () => {
  const m = await clicked({ entries: logUpTo(END, 2) });   // enough for the last hour, not for 24 hours
  assert.equal(m.text(), HOUR);
  m.run("onVisitsHotspot()");
  assert.equal(m.requests.length, 2);
  m.run("setActive(null); renderWhatsNew(true)");   // anything that redraws meanwhile
  assert.equal(m.text(), HOUR);
  m.requests[1].ok(logUpTo(END)); await settle();
  assert.equal(m.text(), DAY);
});

test("closing the map while the log loads leaves no line behind", async () => {
  const m = setup();
  m.run("onVisitsHotspot(); openSeq++; clickPulseSeq++; modal.hidden = true");
  m.requests[0].ok(); await settle();
  assert.equal(m.text(), "hint");
  assert.equal(m.timers.length, 0);
});

test("automatic refresh while the line is open: same stage, new reading, same end time, and the next click still alternates", async () => {
  const later = { 1: "New from the last hour\nBrazil 3", 24: "New from the last 24 hours\nBrazil 35, Argentina 20" };
  for (const hours of [1, 24]) {
    const m = await clicked({ hours });
    const timers = m.timers.length;
    m.clock.now += H;
    m.setLive(live(END + H, { ...snapshot(0), BR: 1012 }));
    m.run("refreshStats()"); await settle();
    assert.equal(m.text(), later[hours]);
    assert.equal(m.timers.length, timers, "the 10 s are not extended");
    assert.ok(m.langsHidden());
    expire(m);
    assert.equal(m.text(), "hint");
    await click(m);
    assert.equal(m.text(), later[hours === 1 ? 24 : 1]);
  }
});

test("a refresh that needs a newer log keeps the last hour on screen until it arrives; a click meanwhile shows 24 hours and stays there", async () => {
  const newer = [...logUpTo(END), { ts: iso(END + H), total: 1, countries: { ...snapshot(0), BR: 1010 }, langs: {} }];
  for (const clickMeanwhile of [false, true]) {
    const m = await clicked();
    m.clock.now += 2 * H;
    m.setLive(live(END + 2 * H, { ...snapshot(0), BR: 1012 }));
    m.run("refreshStats()"); await settle();
    assert.equal(m.requests.length, 2);
    assert.equal(m.text(), HOUR, "previous reading of the same stage");
    const day = "New from the last 24 hours\nBrazil 34, Argentina 20";
    if (clickMeanwhile) { m.run("onVisitsHotspot()"); await settle(); assert.equal(m.text(), day); }
    m.requests[1].ok(newer); await settle();
    assert.equal(m.text(), clickMeanwhile ? day : "New from the last hour\nBrazil 2");
  }
});

test("a tab open for two days shows the last hour or 24 hours, not two days", async () => {
  for (const [hours, next] of [[1, DAY], [24, HOUR]]) {
    const m = await clicked({ hours, stats: live(END - 48 * H, snapshot(48)), now: END - 48 * H, entries: logUpTo(END - 48 * H, 100) });
    assert.doesNotMatch(m.text(), /unavailable/);
    expire(m);
    m.clock.now = END + 60000;
    m.setLive(live());
    m.run("refreshStats()"); await settle();
    assert.equal(m.text(), "hint");
    m.run("onVisitsHotspot()");
    m.requests[1].ok(logUpTo(END)); await settle();
    assert.equal(m.text(), next);
  }
});

test("last hour: readings a few seconds apart from the exact hour still count one hour, not two", async () => {
  for (const [logSeconds, liveSeconds] of [[31, 5], [5, 31]]) {
    const entries = logUpTo(END).map((e) => ({ ...e, ts: iso(Date.parse(e.ts) + logSeconds * 1000) }));
    const m = await clicked({ entries, stats: live(END + liveSeconds * 1000) });
    assert.equal(m.text(), HOUR);
    assert.equal(m.requests.length, 1);
  }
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
  const unavailable = { 1: "New from the last hour\nData unavailable right now", 24: "New from the last 24 hours\nData unavailable right now" };
  for (const how of ["http", "fail"]) {
    const m = setup();
    m.run("onVisitsHotspot()");
    m.requests[0][how](); await settle();
    assert.equal(m.text(), unavailable[1]);
    expire(m);
    assert.equal(m.text(), "hint");
    m.run("onVisitsHotspot()");
    m.requests[1].ok(); await settle();
    assert.equal(m.text(), DAY);
    await click(m);
    assert.equal(m.text(), HOUR);
  }
  for (const hours of [1, 24]) {
    const stale = await clicked({ hours, now: END + 3 * H });
    assert.equal(stale.text(), unavailable[hours]);
    assert.equal(stale.requests.length, 0);
    assert.equal((await clicked({ hours, entries: logUpTo(END, hours === 1 ? 0 : 2) })).text(), unavailable[hours], "log younger than the window");
    assert.equal((await clicked({ hours, entries: logUpTo(END - 48 * H, 100) })).text(), unavailable[hours], "log stopped growing");
    const fallback = setup(); fallback.run("statsAreLive = false"); await click(fallback);
    if (hours === 24) await click(fallback);
    assert.equal(fallback.text(), unavailable[hours], "static fallback file");
  }
});

test("no visits in the window is said in words; negative corrections are ignored", async () => {
  const day = await clicked({ hours: 24, stats: live(END, { ...snapshot(24), CL: 5 }) });
  assert.equal(day.text(), "New from the last 24 hours\nNo new visits");
  const m = await clicked({ stats: live(END, { ...snapshot(1), CL: 5 }) });
  assert.equal(m.text(), "New from the last hour\nNo new visits");
  assert.deepEqual(m.pulses().at(-1), ["click", []], "nothing blinks");
  assert.equal(m.timers.at(-1).ms, 10000);
  assert.ok(m.langsHidden());
  await click(m);
  assert.equal(m.text(), "New from the last 24 hours\nBrazil 23, Argentina 20", "24 hours still has its own list");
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
    assert.equal(m.text(), DAY, "the alternation goes on");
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
    assert.equal(m.text(), HOUR, "a new click works normally, and the dropped one did not use up the last hour");
  }
});

test("mouse moves do not redraw the list, hovering a country does not replace it", async () => {
  const m = await clicked({ hours: 24 });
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
  for (const [hours, text] of [[1, "Novos da última hora\nBrasil 10"], [24, "Novos das últimas 24 horas\nBrasil 33, Argentina 20"]]) {
    const m = await clicked({ hours });
    m.ctx.detail.textContent = "translated hint";   // js/i18n.js rewrites every [data-i18n] element first
    m.ctx.uiLang = () => "pt-BR"; m.ctx.t = (k) => dict("pt-BR").world[k.replace("world.", "")];
    m.run("setActive(null)");   // the langchange handler
    assert.equal(m.text(), text);
    assert.ok(m.langsHidden());
    expire(m);
    assert.ok(!m.langsHidden());
  }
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

test("32 languages: own headings and texts, no colon and no time range", async () => {
  assert.equal(languages.length, 32);
  const en = dict("en").world;
  for (const code of languages) {
    const m = await clicked({ lang: code });
    for (const k of ["whatsNewHeadingHour", "whatsNewHeading", "whatsNewNone", "whatsNewUnavailable"]) {
      assert.ok(m.d.world[k], code + " " + k);
      assert.doesNotMatch(m.d.world[k], /[:：﹕︰—]/, code + " " + k);
      if (code !== "en") assert.notEqual(m.d.world[k], en[k], code + " " + k);
    }
    assert.ok(!("whatsNewPrefix" in m.d.world), code);
    const [hourHeading, hourData, ...hourRest] = m.text().split("\n");
    assert.equal(hourRest.length, 0, code);
    assert.equal(hourHeading, m.d.world.whatsNewHeadingHour, code);
    assert.doesNotMatch(hourHeading, /24/, code);
    assert.match(hourData, /^\D+ 10$/, code + ": " + hourData);
    const empty = await clicked({ lang: code, stats: live(END, snapshot(1)) });
    assert.equal(empty.text(), m.d.world.whatsNewHeadingHour + "\n" + m.d.world.whatsNewNone, code);
    await click(m);
    const [heading, data, ...rest] = m.text().split("\n");
    assert.equal(rest.length, 0, code);
    assert.equal(heading, m.d.world.whatsNewHeading, code);
    assert.match(heading, /24/, code);
    assert.match(data, /^\D+ 33(, |، )\D+ 20$/, code + ": " + data);
    assert.doesNotMatch(m.text(), /[:：﹕︰]|undefined|GMT/, code);
  }
  assert.equal((await clicked({ lang: "pt-BR" })).text(), "Novos da última hora\nBrasil 10");
  assert.equal((await clicked({ lang: "pt-BR", hours: 24 })).text(), "Novos das últimas 24 horas\nBrasil 33, Argentina 20");
});
