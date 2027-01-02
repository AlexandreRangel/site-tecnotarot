// World map hover tooltip: country name and localized visit count.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const source = read("js/world-map.js");
const languages = JSON.parse(read("i18n/languages.json"));

function fn(name) {
  const start = source.indexOf("\n  function " + name + "(");
  assert.notEqual(start, -1, name);
  const end = source.indexOf("\n  }\n", start);
  assert.notEqual(end, -1, name);
  return source.slice(start, end + 5);
}

function element(attrs = {}) {
  const map = new Map(Object.entries(attrs));
  const el = {
    children: [], listeners: {}, dataset: {}, hidden: false, isConnected: true,
    textContent: "", innerHTML: "", clientWidth: 1000,
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {}, toggle() {} },
    getAttribute: (k) => map.has(k) ? map.get(k) : null,
    setAttribute: (k, v) => map.set(k, String(v)),
    removeAttribute: (k) => map.delete(k),
    hasAttribute: (k) => map.has(k),
    addEventListener(type, f) { this.listeners[type] = f; },
    appendChild(child) { this.children.push(child); return child; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 500 }),
    get offsetWidth() { return this.textContent.length * 7; },
    offsetHeight: 22,
    closest() { return this.isCountry ? this : null; },
  };
  return el;
}

function setup(lang = "en") {
  const countries = [
    ["BR", "Brazil"], ["PT", "Portugal"], ["FJ", "Fiji"], ["AQ", "Antarctica"],
  ].map(([iso, name]) => {
    const p = element({ "data-iso": iso, "data-name": name });
    p.isCountry = true;
    return p;
  });
  const byIso = Object.fromEntries(countries.map((p) => [p.getAttribute("data-iso"), p]));
  const svg = element();
  svg.group = svg;
  svg.querySelectorAll = (s) => s === ".world-countries path" ? countries : [];
  svg.querySelector = (s) => {
    const m = s.match(/data-iso="([^"]+)"/);
    return m ? byIso[m[1]] || null : null;
  };
  const identity = { inverse() { return this; } };
  svg.getScreenCTM = () => identity;
  countries.forEach((p) => { p.getScreenCTM = () => identity; });
  const mapWrap = element();
  const hoverTip = element();
  hoverTip.hidden = true;
  const labelsLayer = element();
  let labelChildren = [];
  Object.defineProperty(labelsLayer, "innerHTML", {
    get: () => "",
    set: () => { labelChildren = []; },
  });
  labelsLayer.appendChild = (child) => { labelChildren.push(child); };
  labelsLayer.querySelector = (s) => {
    const m = s.match(/data-iso="([^"]+)"/);
    return m ? labelChildren.find((l) => l.dataset.iso === m[1]) || null : null;
  };
  const leadersSvg = element();
  const detail = element();
  const ctx = vm.createContext({
    Intl, performance, window: { TecnoI18n: { getLang: () => lang, t: (k) => k } },
    document: { createElement: () => element(), addEventListener() {} },
    DOMPoint: class { constructor(x, y) { this.x = x; this.y = y; } matrixTransform() { return this; } },
    stats: { countries: { BR: 1475, PT: { visits: 0 }, FJ: { visits: 12 } } },
    svgEl: () => svg, mapWrap, hoverTip, labelsLayer, leadersSvg, detail, SVG_NS: "http://www.w3.org/2000/svg",
    hoverIso: null, hoverLast: null, pinnedCountry: null, showingPinnedTip: false, TIP_DX: 14, TIP_DY: 16,
    heatRefOverride: null, HEAT_LOW: [92, 66, 34], HEAT_HIGH: [255, 200, 96],
    LANG_GEO: { "pt-BR": { iso: ["BR", "PT"] } },
    langName: (c) => c, unit: () => "visits", restoreDetail() {}, setActive() {}, scheduleLabels() {},
    tl: null, ensureMapOverlays() {},
    cancelWhatsNew() {}, whatsNewIdle: () => false,
    suppressClick: false, dragState: null, pinchState: null, view: { k: 1, tx: 0, ty: 0 },
    pathAnchor: (p) => ({ x: 100 + countries.indexOf(p) * 150, y: 150 }),
  });
  // leaders are created in the SVG namespace; these anchors do not normally need one.
  ctx.document.createElementNS = () => element();
  const locale = source.match(/^\s*const t = .*$/m);
  assert.ok(locale);
  const ui = source.match(/^\s*const uiLang = .*$/m);
  assert.ok(ui);
  vm.runInContext([
    locale[0], ui[0],
    ...["fmt", "num", "countryVisits", "langsForCountry", "showCountryDetail", "heatColor",
      "applyHeatmap", "countryTipName", "clearTip", "hideHoverTip", "renderTip", "moveHoverTip", "syncCountryHatch", "pinCountry", "showPinnedTip", "clearPinnedCountry", "dismissCountrySelection", "refreshHoverTip",
      "pinnedIsos", "clearCountryLabels", "updateCountryLabels", "bindMap"].map(fn),
    "bindMap(); function setStats(next) { stats = next; applyHeatmap(); }",
  ].join("\n"), ctx);
  return {
    ctx, byIso, hoverTip, detail, svg, labels: () => labelChildren,
    move(iso, x = 300, y = 200, pointerType = "mouse") {
      svg.listeners.pointermove({ target: iso ? byIso[iso] : element(), clientX: x, clientY: y, pointerType });
    },
  };
}

test("hover tooltip shows the country name and localized visits", () => {
  const en = setup("en");
  en.move("BR");
  assert.equal(en.hoverTip.hidden, false);
  assert.equal(en.hoverTip.textContent, "Brazil: 1,475");
  en.move("FJ");
  assert.equal(en.hoverTip.textContent, "Fiji: 12");

  const pt = setup("pt-BR");
  pt.move("BR");
  assert.equal(pt.hoverTip.textContent, "Brazil: 1.475");

  assert.equal(languages.length, 32);
  for (const { code } of languages) {
    const m = setup(code);
    m.move("BR");
    assert.equal(m.hoverTip.textContent, "Brazil: " + new Intl.NumberFormat(code).format(1475), code);
    assert.ok(m.detail.children.at(-1).textContent.includes(new Intl.NumberFormat(code).format(1475)), code);
  }
});

test("hover tooltip shows 0 for explicit zero and missing country data", () => {
  for (const lang of ["en", "pt-BR"]) {
    const m = setup(lang);
    m.move("PT");
    assert.equal(m.hoverTip.hidden, false);
    assert.equal(m.hoverTip.textContent, "Portugal: 0");
    m.move("AQ");
    assert.equal(m.hoverTip.textContent, "Antarctica: 0");
    m.ctx.setStats({ countries: { AQ: 0 } });
    assert.equal(m.hoverTip.textContent, "Antarctica: 0");
    m.ctx.setStats(null);
    assert.equal(m.hoverTip.textContent, "Antarctica: 0");
  }
});

test("visible hover tooltip follows data updates and stays hidden after leaving", () => {
  const m = setup("en");
  m.move("AQ", 990, 490);
  assert.equal(m.hoverTip.textContent, "Antarctica: 0");
  m.ctx.setStats({ countries: { AQ: 12000 } });
  assert.equal(m.hoverTip.textContent, "Antarctica: 12,000");
  const coords = m.hoverTip.style.transform.match(/translate\((-?\d+)px, (-?\d+)px\)/);
  assert.ok(Number(coords[1]) + m.hoverTip.offsetWidth <= 1000);
  assert.ok(Number(coords[2]) + m.hoverTip.offsetHeight <= 500);
  m.move(null);
  assert.equal(m.hoverTip.hidden, true);
  m.ctx.setStats({ countries: { AQ: 1 } });
  assert.equal(m.hoverTip.hidden, true);
  m.move("BR");
  m.svg.listeners.pointerleave();
  assert.equal(m.hoverTip.hidden, true);
  m.move("BR", 300, 200, "touch");
  assert.equal(m.hoverTip.hidden, true);
});

test("click and touch show only the clicked country's popup; language selection keeps name labels", () => {
  for (const pointerType of ["mouse", "touch"]) {
    const m = setup("pt-BR");
    m.ctx.setActive = (code, pinned) => {
      if (!code) { delete m.detail.dataset.pinned; return; }
      if (pinned) m.detail.dataset.pinned = code;
    };
    const click = (target, clientX = 300, clientY = 200) =>
      m.svg.listeners.click({ target, pointerType, clientX, clientY, detail: 1 });
    click(m.byIso.BR);
    m.ctx.updateCountryLabels();
    assert.equal(m.hoverTip.hidden, false);
    assert.equal(m.hoverTip.textContent, "Brazil: 1.475");
    assert.equal(m.hoverTip.style.transform, "translate(314px, 216px)");
    assert.deepEqual(m.labels(), []);
    click(m.byIso.FJ, 990, 490);
    assert.equal(m.hoverTip.textContent, "Fiji: 12");
    const pos = m.hoverTip.style.transform.match(/translate\((-?\d+)px, (-?\d+)px\)/);
    assert.ok(Number(pos[1]) < 990 && Number(pos[2]) < 490, "popup flips at the edges");
    click(m.byIso.FJ);
    assert.equal(m.hoverTip.hidden, true);
    click(m.byIso.BR);
    click(element());
    assert.equal(m.hoverTip.hidden, true);

    m.ctx.setActive("pt-BR", true);
    m.ctx.updateCountryLabels();
    assert.deepEqual(m.labels().map((l) => l.textContent), ["Brazil", "Portugal"]);
    m.move("BR");
    assert.equal(m.hoverTip.hidden, true);
    m.move("FJ");
    assert.equal(m.hoverTip.textContent, "Fiji: 12");
  }
});

test("country popup text is 2pt larger than the former 12px, compact, and never wider than the map", () => {
  const css = read("css/style.css");
  const rules = css.match(/\.world-hover-tip\s*\{[^}]*\}/g);
  assert.equal(rules.length, 1, "a single rule sets the popup, for /world/ and the home modal, all screen sizes");
  const px = (prop) => parseFloat(rules[0].match(new RegExp("\\s" + prop + ":\\s*([\\d.]+)px"))[1]);
  assert.ok(Math.abs(px("font-size") - (12 + 2 * 96 / 72)) < 0.001);
  const scale = px("font-size") / 12;
  const [, v, h] = rules[0].match(/padding: ([\d.]+)px ([\d.]+)px/).map(Number);
  assert.ok(v > 3 && v <= 3 * scale && h > 8 && h <= 8 * scale, "padding grows, no more than the text");
  assert.match(rules[0], /max-width: calc\(100% - 4px\)/);
  assert.match(rules[0], /white-space: normal/);
});

test("all 32 homepages and the world PWA load the updated map and service worker cache", () => {
  const version = "/js/world-map.js?v=20270102-mys165e";
  for (const { code } of languages) {
    const path = code === "en" ? "index.html" : code.toLowerCase() + "/index.html";
    assert.ok(read(path).includes('src="' + version + '"'), path);
  }
  assert.ok(read("world/index.html").includes('src="' + version + '"'));
  const sw = read("world/sw.js");
  assert.ok(sw.includes('"' + version + '"'));
  assert.ok(sw.includes('const CACHE = "tecno-world-pwa-v6-mys120b"') === false);
  assert.ok(sw.includes('const CACHE = "tecno-world-pwa-v16-mys165f"'));
});
