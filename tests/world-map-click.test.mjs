// World map click/tap popup (29/12/2026): one country, same popup as hover.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = await import("/workspace/mys23/node_modules/playwright/index.mjs");
const root = fileURLToPath(new URL("../", import.meta.url));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".webmanifest": "application/manifest+json" };
let server, base, browser;

before(async () => {
  server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    try {
      const data = await readFile(join(root, normalize(p)));
      res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true });
});
after(async () => { await browser?.close(); server?.close(); });

async function openPage(mobile = false, path = mobile ? "/world/" : "/#map") {
  const ctx = await browser.newContext(mobile
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  await ctx.route(/(googletagmanager\.com|google-analytics\.com|redditstatic\.com|alb\.reddit\.com|stats\.tecnotarot\.com)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#world-map-wrap svg.world-map path", { state: "visible" });
  await page.waitForTimeout(600);
  // The opening animation moves the map: points are only valid once it has finished
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.animationName === "world-rise").map((a) => a.finished)));
  return { ctx, page, errors };
}

const state = (page) => page.evaluate(() => {
  const wrap = document.getElementById("world-map-wrap");
  const tip = wrap.querySelector(".world-hover-tip");
  const detail = document.getElementById("world-detail");
  const svg = wrap.querySelector("svg.world-map");
  const r = tip.getBoundingClientRect();
  return {
    tip: tip.hidden ? null : { text: tip.textContent, t: tip.style.transform, width: r.width, height: r.height },
    pinned: detail.dataset.pinned || "",
    detail: detail.textContent,
    live: detail.getAttribute("aria-live"),
    labels: wrap.querySelectorAll(".world-country-label").length,
    leaders: wrap.querySelectorAll(".world-country-leaders line").length,
    active: svg.querySelectorAll(".world-countries path.is-active").length,
    k: Number(svg.dataset.zoom || 1),
  };
});

// Return a visible point on the country, avoiding controls above the map.
const findPoint = (page, iso) => page.evaluate((iso) => {
  const wrap = document.getElementById("world-map-wrap");
  const wr = wrap.getBoundingClientRect();
  const p = wrap.querySelector('.world-countries path[data-iso="' + iso + '"]');
  const hit = (x, y) => {
    if (x <= wr.left + 1 || x >= wr.right - 1 || y <= wr.top + 1 || y >= wr.bottom - 1 || y < 0 || y >= innerHeight) return false;
    const el = document.elementFromPoint(x, y);
    return !!el && el.closest(".world-countries path") === p;
  };
  const b = p.getBBox(), m = p.getScreenCTM();
  const c = new DOMPoint(b.x + b.width / 2, b.y + b.height / 2).matrixTransform(m);
  if (hit(c.x, c.y)) return { x: c.x, y: c.y };
  const r = p.getBoundingClientRect();
  let best = null, score = -1;
  for (let y = Math.max(r.top, wr.top) + 1; y < Math.min(r.bottom, wr.bottom); y += 2) {
    for (let x = Math.max(r.left, wr.left) + 1; x < Math.min(r.right, wr.right); x += 2) {
      if (!hit(x, y)) continue;
      let n = 0;
      for (const [dx, dy] of [[2,0],[-2,0],[0,2],[0,-2]]) if (hit(x + dx, y + dy)) n++;
      if (n > score) { score = n; best = { x, y }; }
      if (n === 4) return best;
    }
  }
  return best;
}, iso);

const seaPoint = (page) => page.evaluate(() => {
  const wrap = document.getElementById("world-map-wrap");
  const r = wrap.getBoundingClientRect();
  const svg = wrap.querySelector("svg.world-map");
  for (let y = r.top + 10; y < Math.min(r.bottom - 10, innerHeight); y += 10) {
    for (let x = r.left + 10; x < r.right - 10; x += 10) {
      const el = document.elementFromPoint(x, y);
      if (el && svg.contains(el) && !el.closest(".world-countries path")) return { x, y };
    }
  }
  return null;
});

const expected = (page, iso, pt) => page.evaluate(({ iso, pt }) => {
  const wrap = document.getElementById("world-map-wrap");
  const r = wrap.getBoundingClientRect();
  const tip = wrap.querySelector(".world-hover-tip");
  const p = wrap.querySelector('.world-countries path[data-iso="' + iso + '"]');
  const lang = window.TecnoI18n ? window.TecnoI18n.getLang() : "en";
  const text = (p.getAttribute("data-name") || iso) + ": " + new Intl.NumberFormat(lang).format(Number(p.getAttribute("data-visits") || 0));
  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const px = pt.x - r.left, py = pt.y - r.top;
  let x = px + 14, y = py + 16;
  if (x + tw > r.width - 2) x = px - 14 - tw;
  if (y + th > r.height - 2) y = py - 16 + 4 - th;
  x = Math.max(2, Math.min(x, r.width - tw - 2));
  y = Math.max(2, Math.min(y, r.height - th - 2));
  return { text, t: "translate(" + Math.round(x) + "px, " + Math.round(y) + "px)", aria: p.getAttribute("aria-label"), name: p.getAttribute("data-name") || iso };
}, { iso, pt });

for (const mobile of [false, true]) {
  test((mobile ? "mobile touch" : "desktop click") + " shows, switches and dismisses a single-country popup", async () => {
    const { ctx, page, errors } = await openPage(mobile, mobile ? "/world/" : "/pt-br/#map");
    const press = async (pt) => {
      if (!pt) throw new Error("missing point");
      if (mobile) await page.touchscreen.tap(pt.x, pt.y);
      else await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(560);
    };
    const check = async (iso, pt) => {
      const s = await state(page);
      const e = await expected(page, iso, pt);
      assert.ok(s.tip, JSON.stringify(s));
      assert.equal(s.tip.text, e.text);
      const coords = (t) => t.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const actual = coords(s.tip.t), want = coords(e.t);
      assert.ok(Math.abs(actual[0] - want[0]) <= 1 && Math.abs(actual[1] - want[1]) <= 1, JSON.stringify({ actual, want }));
      assert.equal(s.active, 0);
      assert.equal(s.labels, 0);
      assert.equal(s.leaders, 0);
      assert.equal(e.aria, e.name);
      assert.equal(s.live, "polite");
      assert.ok(s.detail.includes(e.text), s.detail);
      return s;
    };

    const br = await findPoint(page, "BR");
    const cn = await findPoint(page, "CN");
    await press(br);
    const pinned = await check("BR", br);

    if (!mobile) {
      // Hover temporarily previews another country; leaving restores the pinned popup.
      await page.mouse.move(cn.x, cn.y);
      assert.equal((await state(page)).tip.text, (await expected(page, "CN", cn)).text);
      await page.mouse.move(1, 1);
      assert.deepEqual((await state(page)).tip, pinned.tip);
    }

    await press(cn);
    await check("CN", cn);
    await press(cn);
    assert.equal((await state(page)).tip, null, "same country closes");
    assert.equal((await state(page)).pinned, "");

    await press(br);
    await press(await seaPoint(page));
    assert.equal((await state(page)).tip, null, "ocean closes");
    assert.equal((await state(page)).pinned, "");

    await press(br);
    const outside = page.locator("#world-detail");
    if (mobile) await outside.tap(); else await outside.click();
    await page.waitForTimeout(100);
    assert.equal((await state(page)).tip, null, "outside the map closes");
    assert.equal((await state(page)).pinned, "");

    // Language pills still highlight all countries of their language.
    await press(br);
    const pill = page.locator('.world-lang-pill[data-lang="pt-BR"]');
    if (mobile) await pill.tap(); else await pill.click();
    await page.waitForTimeout(560);
    let s = await state(page);
    assert.equal(s.pinned, "pt-BR");
    assert.equal(s.labels, 5);
    assert.ok(s.active >= 5);
    assert.equal(await pill.getAttribute("aria-pressed"), "true");

    await page.locator("#world-map-wrap").scrollIntoViewIfNeeded();
    await press(await findPoint(page, "BR"));
    await check("BR", await findPoint(page, "BR"));
    await pill.evaluate((el) => el.click());
    await pill.evaluate((el) => el.click());
    await page.waitForTimeout(100);
    s = await state(page);
    assert.equal(s.pinned, "");
    assert.equal(s.labels, 0);
    assert.equal(s.active, 0);

    if (!mobile) {
      const p = await findPoint(page, "CN");
      await page.mouse.move(p.x, p.y);
      assert.equal((await state(page)).tip.text, (await expected(page, "CN", p)).text);
      await page.mouse.move(1, 1);
      assert.equal((await state(page)).tip, null);
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  test((mobile ? "mobile" : "desktop") + " drag and zoom preserve pinned popup behavior", async () => {
    const { ctx, page, errors } = await openPage(mobile);
    const cdp = mobile ? await ctx.newCDPSession(page) : null;
    const touch = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    const br = await findPoint(page, "BR");
    const press = async (pt) => {
      if (mobile) await page.touchscreen.tap(pt.x, pt.y);
      else await page.mouse.click(pt.x, pt.y);
      await page.waitForTimeout(560);
    };
    const drag = async (pt, dx, dy) => {
      if (mobile) {
        await touch("touchStart", [[pt.x, pt.y]]);
        for (let i = 1; i <= 4; i++) await touch("touchMove", [[pt.x + dx * i / 4, pt.y + dy * i / 4]]);
        await touch("touchEnd", []);
      } else {
        await page.mouse.move(pt.x, pt.y);
        await page.mouse.down();
        await page.mouse.move(pt.x + dx, pt.y + dy, { steps: 4 });
        await page.mouse.up();
      }
      await page.waitForTimeout(560);
    };

    if (!mobile) {
      await drag(br, 12, 0);
      assert.equal((await state(page)).pinned, "", "1x drag does not open a popup");
      await page.mouse.move(1, 1);
    }

    await press(br);
    const initial = await state(page);
    const local = await page.evaluate((br) => {
      const p = document.querySelector('.world-countries path[data-iso="BR"]');
      const q = new DOMPoint(br.x, br.y).matrixTransform(p.getScreenCTM().inverse());
      return { x: q.x, y: q.y };
    }, br);
    const mapped = () => page.evaluate((local) => {
      const p = document.querySelector('.world-countries path[data-iso="BR"]');
      const q = new DOMPoint(local.x, local.y).matrixTransform(p.getScreenCTM());
      return { x: q.x, y: q.y };
    }, local);
    const assertFollows = async () => {
      const s = await state(page);
      const e = await expected(page, "BR", await mapped());
      assert.ok(s.tip, JSON.stringify(s));
      assert.equal(s.tip.text, initial.tip.text);
      const a = s.tip.t.match(/-?\d+/g).map(Number), b = e.t.match(/-?\d+/g).map(Number);
      assert.ok(Math.abs(a[0] - b[0]) <= 2 && Math.abs(a[1] - b[1]) <= 2, JSON.stringify({ a, b }));
      assert.ok(Math.abs(s.tip.width - initial.tip.width) < 0.5);
      assert.ok(Math.abs(s.tip.height - initial.tip.height) < 0.5);
    };

    const dismiss = async () => {
      await page.locator("#world-detail").dispatchEvent("click");
      await page.waitForTimeout(100);
    };
    // Gestures on a map without a popup must not open one.
    await dismiss();
    assert.equal((await state(page)).tip, null);
    if (mobile) {
      const p = await findPoint(page, "BR");
      await touch("touchStart", [[p.x - 15, p.y], [p.x + 15, p.y]]);
      for (let i = 1; i <= 5; i++) await touch("touchMove", [[p.x - 15 - i * 3, p.y], [p.x + 15 + i * 3, p.y]]);
      await touch("touchEnd", []);
    } else {
      await page.mouse.move(br.x, br.y);
      await page.mouse.wheel(0, -100);
    }
    await page.waitForTimeout(400);
    let s = await state(page);
    assert.ok(s.k > 1);
    assert.equal(s.pinned, "");
    if (mobile) assert.equal(s.tip, null);

    await dismiss();
    await page.locator("#world-map-wrap").focus();
    await page.keyboard.press("0");
    await page.waitForTimeout(350);
    // Restore the same anchor by clicking the original point.
    await press(br);

    if (mobile) {
      await touch("touchStart", [[br.x - 15, br.y], [br.x + 15, br.y]]);
      for (let i = 1; i <= 5; i++) await touch("touchMove", [[br.x - 15 - i * 3, br.y], [br.x + 15 + i * 3, br.y]]);
      await touch("touchEnd", []);
    } else {
      await page.mouse.move(br.x, br.y);
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(80);
      await page.mouse.wheel(0, -100);
    }
    await page.waitForTimeout(400);
    assert.ok((await state(page)).k > 1);
    await assertFollows();

    const p = await mapped();
    await drag(p, -18, -8);
    assert.equal((await state(page)).pinned, "country:BR", "drag keeps the existing popup");
    await assertFollows();

    const q = await findPoint(page, "BR");
    assert.ok(q);
    await page.waitForTimeout(400);
    if (mobile) {
      await page.touchscreen.tap(q.x, q.y);
      await page.waitForTimeout(60);
      await page.touchscreen.tap(q.x, q.y);
    } else {
      await page.mouse.dblclick(q.x, q.y);
    }
    await page.waitForTimeout(400);
    s = await state(page);
    assert.equal(s.k, 1);
    assert.equal(s.pinned, "country:BR");
    await assertFollows();
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
