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

const wheelTimes = (page, point, count, deltaY = -100) => page.evaluate(([point, count, deltaY]) => {
  const svg = document.querySelector("#world-map-wrap svg.world-map");
  for (let i = 0; i < count; i++) {
    svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, deltaY }));
  }
}, [point, count, deltaY]);

test("wheel zooms in anchored at the pointer, clamps to 8x, and wheel out returns to 1x", async () => {
  const { ctx, page, errors } = await openWorld();
  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  const before = await svgPointOf(page, de.x, de.y);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(300);
  let s = await state(page);
  assert.ok(Math.abs(s.k - 1.12) < 0.002, "zoom after one wheel step: " + s.k);
  assert.equal(await isoAt(page, de.x, de.y), "DE", "pointer stays over the same country");
  // content point under the pointer is unchanged: (p - t) / k
  const under = { x: (before.x - s.tx) / s.k, y: (before.y - s.ty) / s.k };
  assert.ok(Math.hypot(under.x - before.x, under.y - before.y) < 1.5, "anchored at pointer");
  assert.equal(s.touchAction, "none");
  assert.match(s.cls, /is-zoomed/);
  assert.ok(Math.abs(Number(s.hatch.match(/scale\(([-\d.]+)\)/)[1]) - 1 / s.k) < 0.002, "hatch counter-scaled: " + s.hatch);
  await wheelTimes(page, de, 25, -100);
  await page.waitForTimeout(300);
  s = await state(page);
  assert.equal(s.k, 8);
  await wheelTimes(page, de, 25, 100);
  await page.waitForTimeout(300);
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
  await wheelTimes(page, c, 10);
  await page.waitForTimeout(300);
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
    const vb = await page.evaluate(() => { const v = document.querySelector("svg.world-map").viewBox.baseVal; return { x: v.x, y: v.y, w: v.width, h: v.height }; });
    assert.ok(s.tx <= vb.x + 0.01 && s.tx + 1000 * s.k >= vb.x + vb.w - 0.01, "tx within bounds " + s.tx);
    assert.ok(s.ty <= vb.y + 0.01 && s.ty + 388.9 * s.k >= vb.y + vb.h - 0.01, "ty within bounds " + s.ty);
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
  assert.equal(s.labels.length, 0);
  assert.match(s.tip.text, /^Brazil: /);
  const initialTip = s.tip;

  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  await wheelTimes(page, de, 10);
  await page.waitForTimeout(300);
  s = await state(page);
  assert.ok(s.k > 2);
  assert.equal(s.tip, null, "popup hides temporarily when Brazil's anchor leaves the visible map");

  await page.mouse.dblclick(de.x, de.y);
  await page.waitForTimeout(300);
  s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.pinned, "country:BR", "double click keeps the previous selection");
  assert.equal(s.labels.length, 0);
  assert.deepEqual(s.tip, initialTip);

  // Language pills retain the language labels and their zoom behavior.
  await page.locator('.world-lang-pill[data-lang="pt-BR"]').evaluate((el) => el.click());
  await page.waitForTimeout(150);
  s = await state(page);
  assert.equal(s.labels.length, 5);
  const ao = await center(page, "AO");
  await page.mouse.move(ao.x, ao.y);
  await wheelTimes(page, ao, 10);
  await page.waitForTimeout(300);
  s = await state(page);
  const labelsZoomed = s.labels.map((l) => l.iso).sort();
  assert.ok(labelsZoomed.includes("AO"), "Angola label visible over Africa: " + labelsZoomed);
  assert.ok(!labelsZoomed.includes("BR"), "Brazil is off-screen and its label is hidden: " + labelsZoomed);
  await page.waitForTimeout(550);
  await page.mouse.dblclick(ao.x, ao.y);
  await page.waitForTimeout(300);
  s = await state(page);
  assert.equal(s.k, 1);
  assert.equal(s.pinned, "pt-BR");
  assert.equal(s.labels.length, 5);
  // Portugal and Spain belong to their own regional pills.
  for (const [code, iso] of [["pt-PT", "PT"], ["es-ES", "ES"]]) {
    await page.locator(`.world-lang-pill[data-lang="${code}"]`).evaluate((el) => el.click());
    await page.waitForTimeout(150);
    s = await state(page);
    assert.equal(s.pinned, code);
    assert.deepEqual(s.labels.map((l) => l.iso), [iso]);
  }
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
  await wheelTimes(page, de, 10);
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
  assert.equal(s.labels.length, 0);
  assert.match(s.tip.text, /^Brazil: /);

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

const geometry = (page) => page.evaluate(() => {
  const wrap = document.getElementById("world-map-wrap");
  const svg = wrap.querySelector("svg.world-map");
  const rect = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height });
  const w = wrap.getBoundingClientRect();
  const cs = getComputedStyle(wrap);
  const inner = {
    left: w.left + parseFloat(cs.borderLeftWidth),
    top: w.top + parseFloat(cs.borderTopWidth),
    right: w.right - parseFloat(cs.borderRightWidth),
    bottom: w.bottom - parseFloat(cs.borderBottomWidth),
  };
  const m = svg.querySelector(":scope > .world-zoom-layer").getScreenCTM();
  const a = new DOMPoint(0, 0).matrixTransform(m);
  const b = new DOMPoint(1000, 388.9).matrixTransform(m);
  return { wrap: rect(w), inner, svg: rect(svg.getBoundingClientRect()), content: { left: a.x, top: a.y, right: b.x, bottom: b.y }, viewBox: svg.getAttribute("viewBox") };
});

const hit = (page, point) => page.evaluate(({ x, y }) => {
  const el = document.elementFromPoint(x, y);
  return { cursor: el ? getComputedStyle(el).cursor : null, iso: el?.closest(".world-countries path")?.getAttribute("data-iso") || null };
}, point);

const seaPoint = (page) => page.evaluate(() => {
  const r = document.getElementById("world-map-wrap").getBoundingClientRect();
  const svg = document.querySelector("#world-map-wrap svg.world-map");
  for (let y = r.top + 10; y < r.bottom - 10; y += 12) {
    for (let x = r.left + 10; x < r.right - 10; x += 12) {
      const el = document.elementFromPoint(x, y);
      if (el && svg.contains(el) && !el.closest(".world-countries path")) return { x, y };
    }
  }
  return null;
});

test("zoomed countries keep their 1x cursor; only the ocean shows grab, and dragging shows grabbing", async () => {
  const { ctx, page, errors } = await openWorld();
  const initial = await page.evaluate(() => {
    const out = {};
    for (const p of document.querySelectorAll(".world-countries path")) out[p.dataset.iso] = getComputedStyle(p).cursor;
    out.wrap = getComputedStyle(document.getElementById("world-map-wrap")).cursor;
    return out;
  });
  const de = await center(page, "DE");
  const sea0 = await seaPoint(page);
  assert.ok(sea0);
  await page.mouse.move(sea0.x, sea0.y);
  assert.notEqual((await hit(page, sea0)).cursor, "grab");

  await page.mouse.move(de.x, de.y);
  const country0 = await hit(page, de);
  assert.equal(country0.iso, "DE");
  await wheelTimes(page, de, 10);
  await page.waitForTimeout(300);
  const zoomed = await page.evaluate(() => {
    const out = {};
    for (const p of document.querySelectorAll(".world-countries path")) out[p.dataset.iso] = getComputedStyle(p).cursor;
    out.wrap = getComputedStyle(document.getElementById("world-map-wrap")).cursor;
    return out;
  });
  const { wrap: wrap0, ...countries0 } = initial;
  const { wrap: wrap1, ...countries1 } = zoomed;
  assert.deepEqual(countries1, countries0);
  assert.equal(wrap1, "grab");
  assert.notEqual(wrap0, "grab");
  assert.deepEqual(await hit(page, de), country0);

  const sea = await seaPoint(page);
  assert.ok(sea, "visible ocean");
  await page.mouse.move(sea.x, sea.y);
  assert.equal((await hit(page, sea)).cursor, "grab");

  for (const start of [de, sea]) {
    await page.mouse.move(start.x, start.y);
    const before = await state(page);
    await page.mouse.down();
    await page.mouse.move(start.x + 30, start.y + 12, { steps: 4 });
    const dragging = await page.evaluate(() => ({
      cls: document.getElementById("world-map-wrap").className,
      cursors: [...document.querySelectorAll("#world-map-wrap, #world-map-wrap svg.world-map, .world-countries path")].map((e) => getComputedStyle(e).cursor),
    }));
    assert.match(dragging.cls, /is-panning/);
    assert.ok(dragging.cursors.every((c) => c === "grabbing"));
    await page.mouse.up();
    const after = await state(page);
    assert.ok(Math.abs(after.tx - before.tx) > 1 || Math.abs(after.ty - before.ty) > 1, "drag pans");
    assert.doesNotMatch(after.cls, /is-panning/);
    assert.equal(after.pinned, "");
  }

  await page.locator("#world-map-wrap").focus();
  await page.keyboard.press("0");
  await page.waitForTimeout(300);
  assert.equal((await state(page)).k, 1);
  const restored = await page.evaluate(() => getComputedStyle(document.getElementById("world-map-wrap")).cursor);
  assert.equal(restored, wrap0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const mode of ["desktop", "desktop-pwa", "mobile-pwa", "mobile-home"]) {
  test("zoomed map fills its frame and respects pan limits: " + mode, async () => {
    const mobile = mode.startsWith("mobile");
    const home = mode === "desktop" || mode === "mobile-home";
    let ctx, page, errors;
    if (!home) {
      ({ ctx, page, errors } = await openWorld(mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {}));
    } else {
      ctx = await browser.newContext(mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1440, height: 900 } });
      await ctx.route(BLOCK, (r) => r.abort());
      page = await ctx.newPage();
      errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      await page.goto(base + "/#map", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#world-map-wrap svg.world-map path", { state: "visible" });
      await page.waitForTimeout(600);
    }
    const g0 = await geometry(page);
    const c = { x: (g0.inner.left + g0.inner.right) / 2, y: (g0.inner.top + g0.inner.bottom) / 2 };
    await wheelTimes(page, c, 12);
    await page.waitForTimeout(300);
    let g = await geometry(page);
    const check = (g, initial) => {
      for (const key of ["left", "top", "right", "bottom"]) {
        assert.ok(Math.abs(g.svg[key] - g.inner[key]) < 1, "SVG fills frame: " + key + " " + JSON.stringify(g));
        assert.ok(Math.abs(g.wrap[key] - initial.wrap[key]) < 1, "frame stays unchanged: " + key + " " + JSON.stringify({ g, initial }));
      }
      assert.ok(g.content.left <= g.inner.left + 1 && g.content.right >= g.inner.right - 1, "content covers horizontal frame");
      assert.ok(g.content.top <= g.inner.top + 1 && g.content.bottom >= g.inner.bottom - 1, "content covers vertical frame");
    };
    check(g, g0);

    // Every part of the frame, including the area outside the original SVG, belongs to the map.
    const edges = await page.evaluate(() => {
      const svg = document.querySelector("#world-map-wrap svg.world-map");
      const r = svg.getBoundingClientRect();
      return [[r.left + 3, r.top + r.height / 2], [r.right - 3, r.top + r.height / 2], [r.left + r.width / 2, r.top + 3], [r.right - 3, r.bottom - 20]]
        .map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && svg.contains(e); });
    });
    assert.deepEqual(edges, [true, true, true, true]);

    for (const [dx, dy] of [[-1, -1], [1, 1]]) {
      for (let i = 0; i < 5; i++) {
        const r = (await geometry(page)).inner;
        const x = dx < 0 ? r.right - 8 : r.left + 8;
        const y = dy < 0 ? r.bottom - 8 : r.top + 8;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(dx < 0 ? r.left + 8 : r.right - 8, dy < 0 ? r.top + 8 : r.bottom - 8, { steps: 3 });
        await page.mouse.up();
      }
      g = await geometry(page);
      check(g, g0);
      if (dx < 0) assert.ok(Math.abs(g.content.right - g.inner.right) < 1.5, "pan stops at right map edge");
      else assert.ok(Math.abs(g.content.left - g.inner.left) < 1.5, "pan stops at left map edge");
    }

    // Resizing while zoomed recalculates the frame.
    await page.setViewportSize(mobile ? { width: 430, height: 800 } : { width: 1280, height: 800 });
    await page.waitForTimeout(300);
    g = await geometry(page);
    for (const key of ["left", "top", "right", "bottom"]) assert.ok(Math.abs(g.svg[key] - g.inner[key]) < 1, "resized SVG fills frame");

    await page.locator("#world-map-wrap").focus();
    await page.keyboard.press("0");
    await page.waitForTimeout(300);
    const reset = await geometry(page);
    assert.equal((await state(page)).k, 1);
    assert.equal(reset.viewBox, g0.viewBox);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 });
    await page.waitForTimeout(300);
    const restored = await geometry(page);
    for (const key of ["left", "top", "right", "bottom"]) {
      assert.ok(Math.abs(restored.svg[key] - g0.svg[key]) < 1, "1x layout restored: " + key);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

const recordZoom = (page) => page.evaluate(() => {
  window.__zoomSamples = [];
  const svg = document.querySelector("#world-map-wrap svg.world-map");
  window.__recordZoom = true;
  const sample = () => {
    window.__zoomSamples.push({
      k: Number(svg.dataset.zoom),
      transform: svg.querySelector(":scope > .world-zoom-layer").getAttribute("transform") || "",
    });
    if (window.__recordZoom) requestAnimationFrame(sample);
  };
  sample();
});
const stopRecording = (page) => page.evaluate(() => { window.__recordZoom = false; return window.__zoomSamples; });

test("wheel zoom eases through smaller accumulated steps and normalizes wheel delta modes", async () => {
  const { ctx, page, errors } = await openWorld();
  const de = await center(page, "DE");
  await page.mouse.move(de.x, de.y);
  const anchor = await page.evaluate(() => {
    const r = document.getElementById("world-map-wrap").getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const before = await svgPointOf(page, anchor.x, anchor.y);

  await recordZoom(page);
  const immediate = await page.evaluate(() => Number(document.querySelector("svg.world-map").dataset.zoom));
  assert.equal(immediate, 1);
  await wheelTimes(page, anchor, 1);
  // Add more notches during the running transition.
  await page.waitForTimeout(40);
  await wheelTimes(page, anchor, 3);
  await page.waitForTimeout(350);
  let s = await state(page);
  assert.ok(Math.abs(s.k - Math.pow(1.12, 4)) < 0.002, "accumulated zoom: " + s.k);
  const samples = await stopRecording(page);
  assert.ok(samples.some((v) => v.k > 1 && v.k < 1.12), "intermediate animation frames");
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i];
    if (i) assert.ok(v.k >= samples[i - 1].k, "monotonic zoom: " + JSON.stringify(samples));
    const m = v.transform.match(/translate\(([\d.-]+) ([\d.-]+)\) scale\(([\d.]+)\)/);
    if (m) {
      const x = (before.x - Number(m[1])) / Number(m[3]);
      const y = (before.y - Number(m[2])) / Number(m[3]);
      assert.ok(Math.hypot(x - before.x, y - before.y) < 2, "anchor remains fixed during animation");
    }
  }

  await page.locator("#world-map-wrap").focus();
  await page.keyboard.press("0");
  await page.waitForTimeout(300);

  const normalized = async (deltaY, deltaMode) => {
    await page.locator("#world-map-wrap").focus();
    await page.keyboard.press("0");
    await page.waitForTimeout(300);
    await page.evaluate(([de, deltaY, deltaMode]) => {
      document.querySelector("svg.world-map").dispatchEvent(new WheelEvent("wheel", {
        bubbles: true, cancelable: true, clientX: de.x, clientY: de.y, deltaY, deltaMode,
      }));
    }, [de, deltaY, deltaMode]);
    await page.waitForTimeout(300);
    return (await state(page)).k;
  };
  assert.ok(Math.abs(await normalized(-100, 0) - 1.12) < 0.002);
  assert.ok(Math.abs(await normalized(-50, 0) - Math.sqrt(1.12)) < 0.002);
  assert.ok(Math.abs(await normalized(-3, 1) - 1.12) < 0.002);
  assert.ok(Math.abs(await normalized(-0.25, 2) - 1.12) < 0.002);

  await page.locator("#world-map-wrap").focus();
  await page.keyboard.press("0");
  await page.waitForTimeout(300);
  await recordZoom(page);
  await page.keyboard.press("+");
  await page.waitForTimeout(300);
  let keys = await stopRecording(page);
  assert.ok(keys.some((v) => v.k > 1 && v.k < 1.119), "keyboard zoom in animates");
  assert.ok(Math.abs((await state(page)).k - 1.12) < 0.002);

  await page.keyboard.press("+");
  await page.waitForTimeout(300);
  await recordZoom(page);
  await page.keyboard.press("-");
  await page.waitForTimeout(300);
  keys = await stopRecording(page);
  assert.ok(keys.some((v) => v.k > 1.121 && v.k < 1.12 * 1.12 - 0.001), "keyboard zoom out animates");
  assert.ok(Math.abs((await state(page)).k - 1.12) < 0.002);

  await recordZoom(page);
  await page.mouse.dblclick(de.x, de.y);
  await page.waitForTimeout(300);
  const reset = await stopRecording(page);
  assert.ok(reset.some((v) => v.k > 1 && v.k < 1.119), "double click reset animates");
  assert.equal((await state(page)).k, 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("reduced motion applies the same small zoom steps immediately", async () => {
  const { ctx, page, errors } = await openWorld({ reducedMotion: "reduce" });
  const de = await center(page, "DE");
  // Read the result synchronously after dispatching the event.
  const immediate = await page.evaluate((de) => {
    const svg = document.querySelector("svg.world-map");
    svg.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: de.x, clientY: de.y, deltaY: -100 }));
    const wheel = Number(svg.dataset.zoom);
    const wrap = document.getElementById("world-map-wrap");
    wrap.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    const plus = Number(svg.dataset.zoom);
    wrap.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true }));
    const minus = Number(svg.dataset.zoom);
    return { wheel, plus, minus };
  }, de);
  assert.deepEqual(immediate, { wheel: 1.12, plus: 1.254, minus: 1.12 });
  await page.mouse.dblclick(de.x, de.y);
  assert.equal((await state(page)).k, 1);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("cache busting: pages and /world/ service worker reference the zoom build", async () => {
  const { readFileSync } = await import("node:fs");
  const languages = JSON.parse(readFileSync(join(root, "i18n/languages.json"), "utf8"));
  for (const { code } of languages) {
    const path = code === "en" ? "index.html" : code.toLowerCase() + "/index.html";
    const html = readFileSync(join(root, path), "utf8");
    assert.ok(html.includes('src="/js/world-map.js?v=20270102-mys165e"'), path);
    assert.ok(html.includes('href="/css/style.css?v=20270102-chinese-mobile"'), path);
  }
  const world = readFileSync(join(root, "world/index.html"), "utf8");
  assert.ok(world.includes('src="/js/world-map.js?v=20270102-mys165e"'));
  const sw = readFileSync(join(root, "world/sw.js"), "utf8");
  assert.ok(sw.includes('"/js/world-map.js?v=20270102-mys165e"'));
  assert.ok(sw.includes('const CACHE = "tecno-world-pwa-v22-chinese-mobile"'));
});
