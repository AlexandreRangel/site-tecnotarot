// World map zoom + pan (28/12/2026, Alexandre): wheel / pinch zoom 1x..8x, drag pan while zoomed,
// double click / double tap reset, click vs drag, tooltip and selection labels follow the zoom.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const pwPath = ["/workspace/mys23/node_modules/playwright/index.mjs"].find((p) => existsSync(p));
const { chromium } = await import(pwPath);
const root = fileURLToPath(new URL("../", import.meta.url));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };

let server, base, browser;
const BLOCK = /(googletagmanager\.com|google-analytics\.com|redditstatic\.com|alb\.reddit\.com|stats\.tecnotarot\.com)/;

before(async () => {
  server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    const file = join(root, normalize(p));
    try {
      const data = await readFile(file);
      res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
});
after(async () => { await browser?.close(); server?.close(); });

async function openWorld(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  await ctx.route(BLOCK, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "/world/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#world-map-wrap svg.world-map path");
  await page.waitForTimeout(600);
  return { ctx, page, errors };
}

const state = (page) => page.evaluate(() => {
  const svg = document.querySelector("#world-map-wrap svg.world-map");
  const layer = svg.querySelector(":scope > .world-zoom-layer");
  const wrap = document.getElementById("world-map-wrap");
  const tip = wrap.querySelector(".world-hover-tip");
  const tr = layer.getAttribute("transform") || "";
  const m = tr.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/);
  return {
    k: Number(svg.dataset.zoom),
    tx: m ? +m[1] : 0, ty: m ? +m[2] : 0,
    pinned: document.getElementById("world-detail")?.dataset.pinned || "",
    labels: [...wrap.querySelectorAll(".world-country-label")].map((e) => ({ iso: e.dataset.iso, text: e.textContent, t: e.style.transform })),
    tip: tip && !tip.hidden ? { text: tip.textContent, t: tip.style.transform } : null,
    touchAction: wrap.style.touchAction,
    cls: wrap.className,
    hatch: svg.querySelector("#wl-hatch")?.getAttribute("patternTransform"),
  };
});

const center = (page, iso) => page.evaluate((iso) => {
  const p = document.querySelector(`.world-countries path[data-iso="${iso}"]`);
  const b = p.getBBox();
  const pt = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(p.getScreenCTM());
  return { x: pt.x, y: pt.y };
}, iso);

const svgPointOf = (page, x, y) => page.evaluate(([x, y]) => {
  const svg = document.querySelector("#world-map-wrap svg.world-map");
  const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM().inverse());
  return { x: p.x, y: p.y };
}, [x, y]);

const isoAt = (page, x, y) => page.evaluate(([x, y]) => {
  const e = document.elementFromPoint(x, y);
  return e ? e.getAttribute("data-iso") : null;
}, [x, y]);

test("wheel zooms in anchored at the pointer, clamps to 8x, and wheel out returns to 1x", async () => {
  const { ctx, page, errors } = await openWorld();
  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  const before = await svgPointOf(page, de.x, de.y);
  await page.mouse.wheel(0, -250);
  await page.waitForTimeout(150);
  let s = await state(page);
  assert.ok(s.k > 1.2 && s.k < 3, "zoom after one wheel step: " + s.k);
  assert.equal(await isoAt(page, de.x, de.y), "DE", "pointer stays over the same country");
  // content point under the pointer is unchanged: (p - t) / k
  const under = { x: (before.x - s.tx) / s.k, y: (before.y - s.ty) / s.k };
  assert.ok(Math.hypot(under.x - before.x, under.y - before.y) < 1.5, "anchored at pointer");
  assert.equal(s.touchAction, "none");
  assert.match(s.cls, /is-zoomed/);
  assert.ok(Math.abs(Number(s.hatch.match(/scale\(([-\d.]+)\)/)[1]) - 1 / s.k) < 0.002, "hatch counter-scaled: " + s.hatch);
  for (let i = 0; i < 20; i++) await page.mouse.wheel(0, -250);
  await page.waitForTimeout(150);
  s = await state(page);
  assert.equal(s.k, 8);
  for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 250);
  await page.waitForTimeout(150);
  s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.tx, 0);
  assert.equal(s.touchAction, "pan-y");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("drag pans only while zoomed and never moves the map outside its frame", async () => {
  const { ctx, page } = await openWorld();
  const c = await center(page, "BR");
  // at 1x a mouse drag does nothing
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x + 80, c.y + 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(100);
  let s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.tx, 0);

  await page.mouse.move(c.x, c.y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  await page.waitForTimeout(150);
  s = await state(page);
  assert.ok(s.k > 2);
  const k = s.k;
  const t0 = { tx: s.tx, ty: s.ty };
  await page.mouse.down();
  await page.mouse.move(c.x + 60, c.y + 25, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  s = await state(page);
  assert.equal(s.k, k);
  assert.ok(Math.abs(s.tx - t0.tx) > 5 || Math.abs(s.ty - t0.ty) > 5, "pan moved the map");
  assert.equal(s.pinned, "", "dragging does not select a country");

  // drag far in every direction: clamped to the frame
  for (const [dx, dy] of [[3000, 3000], [-6000, -6000], [6000, -6000], [-6000, 6000]]) {
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + dx / 4, c.y + dy / 4, { steps: 4 });
    await page.mouse.move(c.x + dx / 2, c.y + dy / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(80);
    s = await state(page);
    const vb = await page.evaluate(() => { const v = document.querySelector("svg.world-map").viewBox.baseVal; return { w: v.width, h: v.height }; });
    assert.ok(s.tx <= 1e-6 && s.tx >= vb.w * (1 - s.k) - 1e-3, "tx within bounds " + s.tx);
    assert.ok(s.ty <= 1e-6 && s.ty >= vb.h * (1 - s.k) - 1e-3, "ty within bounds " + s.ty);
  }
  await ctx.close();
});

test("click selects a country, a small jitter still counts as click, double click resets zoom and keeps selection", async () => {
  const { ctx, page } = await openWorld();
  const br = await center(page, "BR");
  await page.mouse.move(br.x, br.y);
  await page.mouse.down();
  await page.mouse.move(br.x + 2, br.y + 1);
  await page.mouse.up();
  await page.waitForTimeout(200);
  let s = await state(page);
  assert.equal(s.pinned, "country:BR");
  assert.ok(s.labels.length >= 5, "selection labels shown");

  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
  await page.waitForTimeout(200);
  s = await state(page);
  assert.ok(s.k > 2);
  const labelsZoomed = s.labels.map((l) => l.iso).sort();
  assert.ok(labelsZoomed.includes("PT"), "Portugal label visible over Europe: " + labelsZoomed);
  assert.ok(!labelsZoomed.includes("BR"), "Brazil is off-screen and its label is hidden: " + labelsZoomed);

  await page.mouse.dblclick(de.x, de.y);
  await page.waitForTimeout(250);
  s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.pinned, "country:BR", "double click keeps the previous selection");
  assert.equal(s.labels.length, 6);
  await ctx.close();
});

test("hover tooltip keeps its size and follows the pointer while zoomed", async () => {
  const { ctx, page } = await openWorld();
  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  await page.waitForTimeout(100);
  const size0 = await page.evaluate(() => { const t = document.querySelector(".world-hover-tip"); const r = t.getBoundingClientRect(); return [t.hidden, t.textContent, r.width, r.height]; });
  assert.equal(size0[0], false);
  assert.match(size0[1], /^Germany: /);
  for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -200);
  await page.mouse.move(de.x + 1, de.y + 1);
  await page.waitForTimeout(150);
  const size1 = await page.evaluate(() => { const t = document.querySelector(".world-hover-tip"); const r = t.getBoundingClientRect(); return [t.hidden, t.textContent, r.width, r.height]; });
  const s = await state(page);
  assert.ok(s.k > 2);
  assert.equal(size1[0], false);
  assert.ok(Math.abs(size1[3] - size0[3]) < 0.5, "tooltip height constant");
  await ctx.close();
});

test("mobile: pinch zooms, one finger pans while zoomed, tap selects, double tap resets", async () => {
  const { ctx, page, errors } = await openWorld({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  let s = await state(page);
  assert.equal(s.touchAction, "pan-y");
  const br = await center(page, "BR");
  await touch("touchStart", [[br.x - 20, br.y], [br.x + 20, br.y]]);
  for (let i = 1; i <= 10; i++) { const d = 20 + i * 6; await touch("touchMove", [[br.x - d, br.y], [br.x + d, br.y]]); }
  await touch("touchEnd", []);
  await page.waitForTimeout(250);
  s = await state(page);
  assert.ok(s.k > 2.5 && s.k <= 4.01, "pinch zoom " + s.k);
  assert.equal(s.pinned, "", "pinch does not select");
  assert.equal(s.touchAction, "none");
  const t0 = { tx: s.tx, ty: s.ty };

  const b2 = await center(page, "BR");
  await touch("touchStart", [[b2.x, b2.y]]);
  for (let i = 1; i <= 8; i++) await touch("touchMove", [[b2.x + i * 6, b2.y - i * 3]]);
  await touch("touchEnd", []);
  await page.waitForTimeout(250);
  s = await state(page);
  assert.ok(Math.abs(s.tx - t0.tx) > 5 || Math.abs(s.ty - t0.ty) > 5, "one finger pans when zoomed");
  assert.equal(s.pinned, "", "finger drag does not select");

  const b3 = await center(page, "BR");
  await page.touchscreen.tap(b3.x, b3.y);
  await page.waitForTimeout(300);
  s = await state(page);
  assert.equal(s.pinned, "country:BR");
  assert.ok(s.labels.some((l) => l.iso === "BR"));

  await page.waitForTimeout(450);
  const b4 = await center(page, "BR");
  await page.touchscreen.tap(b4.x, b4.y);
  await page.waitForTimeout(70);
  await page.touchscreen.tap(b4.x, b4.y);
  await page.waitForTimeout(350);
  s = await state(page);
  assert.equal(s.k, 1, "double tap resets zoom");
  assert.equal(s.pinned, "country:BR", "double tap keeps the selection");
  assert.equal(s.touchAction, "pan-y");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("pinch in goes back to 1x and never below", async () => {
  const { ctx, page } = await openWorld({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const br = await center(page, "BR");
  await touch("touchStart", [[br.x - 15, br.y], [br.x + 15, br.y]]);
  for (let i = 1; i <= 10; i++) { const d = 15 + i * 8; await touch("touchMove", [[br.x - d, br.y], [br.x + d, br.y]]); }
  await touch("touchEnd", []);
  await page.waitForTimeout(200);
  let s = await state(page);
  assert.ok(s.k > 3);
  await touch("touchStart", [[br.x - 120, br.y], [br.x + 120, br.y]]);
  for (let i = 1; i <= 12; i++) { const d = 120 - i * 9; await touch("touchMove", [[br.x - d, br.y], [br.x + d, br.y]]); }
  await touch("touchEnd", []);
  await page.waitForTimeout(200);
  s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.tx, 0);
  assert.equal(s.ty, 0);
  await ctx.close();
});

test("cache busting: pages and /world/ service worker reference the zoom build", async () => {
  const { readFileSync } = await import("node:fs");
  const languages = JSON.parse(readFileSync(join(root, "i18n/languages.json"), "utf8"));
  for (const { code } of languages) {
    const path = code === "en" ? "index.html" : code.toLowerCase() + "/index.html";
    const html = readFileSync(join(root, path), "utf8");
    assert.ok(html.includes('src="/js/world-map.js?v=20261228-mys123"'), path);
    assert.ok(html.includes('href="/css/style.css?v=20261228-mys123"'), path);
  }
  const world = readFileSync(join(root, "world/index.html"), "utf8");
  assert.ok(world.includes('src="/js/world-map.js?v=20261228-mys123"'));
  const sw = readFileSync(join(root, "world/sw.js"), "utf8");
  assert.ok(sw.includes('"/js/world-map.js?v=20261228-mys123"'));
  assert.ok(sw.includes('const CACHE = "tecno-world-pwa-v8-mys123"'));
});
