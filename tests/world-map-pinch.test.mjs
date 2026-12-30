// Realistic touch pinches and single-country hatching (29/12/2026).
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function openPage(path, width = 390, height = 844, mobile = true) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, deviceScaleFactor: 1, serviceWorkers: "block" });
  await ctx.route(/(googletagmanager\.com|google-analytics\.com|redditstatic\.com|alb\.reddit\.com|stats\.tecnotarot\.com)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#world-map-wrap svg.world-map path", { state: "visible" });
  await page.waitForTimeout(600);
  await page.evaluate(() => document.getElementById("world-map-wrap").scrollIntoView({ block: "center", behavior: "instant" }));
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, pts = []) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y, id], i) => ({ x, y, id: id ?? i })) });
  return { ctx, page, errors, touch };
}

const info = (page) => page.evaluate(() => {
  const wrap = document.getElementById("world-map-wrap");
  const svg = wrap.querySelector("svg.world-map");
  const layer = svg.querySelector(":scope > .world-zoom-layer");
  const tr = layer.getAttribute("transform") || "";
  const m = tr.match(/translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)/);
  const tip = wrap.querySelector(".world-hover-tip");
  const a = svg.getBoundingClientRect(), b = wrap.getBoundingClientRect();
  const panel = document.querySelector("#world-modal .world-modal-panel");
  return {
    k: Number(svg.dataset.zoom || 1), tx: m ? +m[1] : 0, ty: m ? +m[2] : 0,
    pinned: document.getElementById("world-detail").dataset.pinned || "",
    tip: tip.hidden ? null : tip.textContent,
    hatched: [...svg.querySelectorAll(".world-countries path")].filter((p) => getComputedStyle(p).fill.includes("wl-hatch")).map((p) => p.getAttribute("data-iso")),
    selected: [...svg.querySelectorAll(".world-countries path.is-country-selected")].map((p) => p.getAttribute("data-iso")),
    labels: wrap.querySelectorAll(".world-country-label").length,
    cx: a.left + a.width / 2, cy: a.top + a.height / 2,
    wrap: { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
    svg: { top: a.top, bottom: a.bottom },
    touchAction: getComputedStyle(wrap).touchAction,
    scroll: panel.scrollTop + window.scrollY,
    visualScale: window.visualViewport ? window.visualViewport.scale : 1,
  };
});

async function reset(page) {
  await page.evaluate(() => {
    document.getElementById("world-map-wrap").dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
  });
  await sleep(300);
}

for (const path of ["/#map", "/world/"]) {
  for (const [width, height] of [[390, 844], [700, 900]]) {
    test("realistic repeated pinch from 1x: " + path + " " + width + "x" + height, async (t) => {
      const { ctx, page, errors, touch } = await openPage(path, width, height);
      try {
        let success = 0;
        const cases = [
          { delay: 50, dy: 3, slow: false },
          { delay: 150, dy: 12, slow: true },
          { delay: 100, dy: 30, slow: false },
          { delay: 150, dy: -30, slow: true },
          { delay: 0, dy: 0, slow: false },
          { delay: 80, dy: 6, slow: true, diagonal: true },
          { delay: 120, dy: -12, slow: false, frame: true },
          { delay: 50, dy: 24, slow: true },
          { delay: 150, dy: 2, slow: false, reverse: true },
          { delay: 110, dy: -35, slow: false, frame: true },
        ];
        for (let n = 0; n < cases.length; n++) {
          const c = cases[n];
          await reset(page);
          const g = await info(page);
          assert.equal(g.k, 1);
          let x = g.cx - 24, y = g.cy;
          if (c.frame && g.svg.top - g.wrap.top > 20) y = g.wrap.top + 15;
          const second = { x: g.cx + 24, y: g.cy + (c.diagonal ? 12 : 0) };
          if (c.reverse) {
            await touch("touchStart", [[second.x, second.y, 1]]);
            await sleep(c.delay / 2);
            await touch("touchMove", [[second.x, second.y + c.dy, 1]]);
            second.y += c.dy;
            await sleep(c.delay / 2);
          } else {
            await touch("touchStart", [[x, y, 0]]);
            await sleep(c.delay / 2);
            if (c.dy) {
              await touch("touchMove", [[x, y + c.dy / 2, 0]]);
              await sleep(12);
              await touch("touchMove", [[x, y + c.dy, 0]]);
              y += c.dy;
            }
            await sleep(c.delay / 2);
          }
          const mx = (x + second.x) / 2, my = (y + second.y) / 2;
          const pair = (scale) => [
            [mx + (x - mx) * scale, my + (y - my) * scale, 0],
            [mx + (second.x - mx) * scale, my + (second.y - my) * scale, 1],
          ];
          await touch("touchStart", pair(1));
          const steps = c.slow ? 12 : 4;
          for (let i = 1; i <= steps; i++) {
            await touch("touchMove", pair(1 + i / steps));
            await sleep(c.slow ? 40 : 8);
          }
          await sleep(60);
          let s = await info(page);
          const ok = Math.abs(s.k - 2) < 0.12;
          if (ok) success++;
          // Pinch back in without lifting: the map must shrink immediately.
          for (let i = 1; i <= 4; i++) {
            await touch("touchMove", pair(2 - i * 0.15));
            await sleep(12);
          }
          await sleep(60);
          const reduced = await info(page);
          await touch("touchEnd");
          await sleep(60);
          const end = await info(page);
          assert.ok(ok, JSON.stringify({ n, c, k: s.k }));
          assert.ok(Math.abs(reduced.k - 1.4) < 0.12, "pinch out " + JSON.stringify({ n, reduced: reduced.k }));
          assert.equal(end.pinned, "", "pinch must not select a country");
          assert.deepEqual(end.selected, []);
          assert.equal(end.visualScale, 1, "page itself does not zoom");
        }
        t.diagnostic(path + " " + width + "x" + height + ": " + success + "/" + cases.length + " pinches succeeded");
        assert.deepEqual(errors, []);
      } finally { await ctx.close(); }
    });
  }
}

test("pinch is centered between fingers, keeps selection, continues as one-finger pan, and follows a tap", async () => {
  const { ctx, page, errors, touch } = await openPage("/world/", 700, 900);
  try {
    const br = await findPoint(page, "BR");
    await page.touchscreen.tap(br.x, br.y);
    await sleep(80);
    let g = await info(page);
    assert.equal(g.pinned, "country:BR");
    // Start a pinch immediately after tapping, near the same point: it must not reset or dismiss.
    const cx = br.x, cy = br.y;
    const content = (x, y) => page.evaluate(([x, y]) => {
      const l = document.querySelector("#world-map-wrap .world-zoom-layer");
      const p = new DOMPoint(x, y).matrixTransform(l.getScreenCTM().inverse());
      return { x: p.x, y: p.y };
    }, [x, y]);
    const screen = (p) => page.evaluate((p) => {
      const l = document.querySelector("#world-map-wrap .world-zoom-layer");
      const q = new DOMPoint(p.x, p.y).matrixTransform(l.getScreenCTM());
      return { x: q.x, y: q.y };
    }, p);
    const anchor = await content(cx, cy);
    await touch("touchStart", [[cx - 30, cy, 0]]);
    await sleep(70);
    await touch("touchStart", [[cx - 30, cy, 0], [cx + 30, cy, 1]]);
    for (let i = 1; i <= 8; i++) {
      await touch("touchMove", [[cx - 30 - i * 8, cy, 0], [cx + 30 + i * 8, cy, 1]]);
      await sleep(16);
    }
    await sleep(60);
    g = await info(page);
    assert.ok(g.k > 2.9 && g.k < 3.2, "zoom " + g.k);
    const at = await screen(anchor);
    assert.ok(Math.abs(at.x - cx) < 3, "horizontal pinch centre " + JSON.stringify({ at, cx, cy }));

    // Lift the first finger only; the remaining finger keeps panning.
    const right = [cx + 94, cy, 1];
    await touch("touchEnd", [[cx - 94, cy, 0]]);
    await sleep(50);
    const beforePan = await content(right[0], right[1]);
    const beforePanScreen = await screen(beforePan);
    for (let i = 1; i <= 5; i++) {
      await touch("touchMove", [[right[0] - i * 8, right[1], 1]]);
      await sleep(16);
    }
    await sleep(60);
    const afterPan = await screen(beforePan);
    assert.ok(Math.abs((afterPan.x - beforePanScreen.x) + 40) < 4, "continuous pan " + JSON.stringify({ beforePanScreen, afterPan }));
    await touch("touchEnd");
    await sleep(450);
    g = await info(page);
    assert.equal(g.pinned, "country:BR");
    assert.deepEqual(g.selected, ["BR"]);

    // Pinch inward across the whole frame returns to 1x.
    const w = g.wrap;
    await touch("touchStart", [[g.cx - 250, g.cy, 0]]);
    await sleep(60);
    await touch("touchStart", [[g.cx - 250, g.cy, 0], [g.cx + 250, g.cy, 1]]);
    for (let i = 1; i <= 8; i++) {
      const d = 250 - i * 28;
      await touch("touchMove", [[g.cx - d, g.cy, 0], [g.cx + d, g.cy, 1]]);
      await sleep(16);
    }
    await touch("touchEnd");
    await sleep(100);
    g = await info(page);
    assert.equal(g.k, 1);
    assert.equal(g.touchAction, "pan-y");
    assert.equal(g.pinned, "country:BR");

    // The empty frame of the PWA also accepts both fingers.
    assert.ok(g.svg.top - w.top > 30);
    const top = g.wrap.top + 20;
    await touch("touchStart", [[g.cx - 30, top, 0], [g.cx + 30, top, 1]]);
    for (let i = 1; i <= 5; i++) await touch("touchMove", [[g.cx - 30 - i * 12, top, 0], [g.cx + 30 + i * 12, top, 1]]);
    await touch("touchEnd");
    await sleep(100);
    g = await info(page);
    assert.ok(g.k > 2.8, "frame pinch " + g.k);
    assert.equal(g.pinned, "country:BR");

    // A new tap after pinching works on the first attempt.
    await reset(page);
    await sleep(400);
    const p = await findPoint(page, "CN");
    await page.touchscreen.tap(p.x, p.y);
    await sleep(100);
    g = await info(page);
    assert.equal(g.pinned, "country:CN");
    assert.deepEqual(g.selected, ["CN"]);
    assert.deepEqual(errors, []);
  } finally { await ctx.close(); }
});

test("one finger at 1x still scrolls the panel, and a new pinch works afterwards", async () => {
  for (const path of ["/#map", "/world/"]) {
    const { ctx, page, errors, touch } = await openPage(path, 390, 520);
    try {
      let g = await info(page);
      await page.evaluate(() => {
        const panel = document.querySelector("#world-modal .world-modal-panel");
        panel.scrollTop = 0;
      });
      await sleep(100);
      g = await info(page);
      assert.equal(g.touchAction, "pan-y");
      const before = g.scroll;
      await touch("touchStart", [[g.cx, g.cy + 30, 0]]);
      for (let i = 1; i <= 10; i++) {
        await touch("touchMove", [[g.cx, g.cy + 30 - i * 10, 0]]);
        await sleep(20);
      }
      await touch("touchEnd");
      await sleep(500);
      g = await info(page);
      assert.equal(g.k, 1);
      if (path === "/#map") assert.ok(g.scroll > before, path + " one-finger scroll " + JSON.stringify({ before, after: g.scroll }));

      await page.evaluate(() => document.getElementById("world-map-wrap").scrollIntoView({ block: "center", behavior: "instant" }));
      await sleep(300);
      g = await info(page);
      await touch("touchStart", [[g.cx - 25, g.cy, 0]]);
      await sleep(100);
      await touch("touchStart", [[g.cx - 25, g.cy, 0], [g.cx + 25, g.cy, 1]]);
      for (let i = 1; i <= 5; i++) await touch("touchMove", [[g.cx - 25 - i * 10, g.cy, 0], [g.cx + 25 + i * 10, g.cy, 1]]);
      await touch("touchEnd");
      await sleep(100);
      assert.ok((await info(page)).k > 2.5, path);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  }
});

for (const mobile of [false, true]) {
  test((mobile ? "mobile" : "desktop") + ": only the clicked country is hatched, switching and dismissing with its popup", async () => {
    const { ctx, page, errors } = await openPage(mobile ? "/world/" : "/#map", mobile ? 390 : 1440, mobile ? 844 : 900, mobile);
    try {
      const press = async (p) => {
        assert.ok(p);
        if (mobile) await page.touchscreen.tap(p.x, p.y);
        else await page.mouse.click(p.x, p.y);
        await sleep(560);
      };
      const check = async (iso) => {
        await sleep(300);
        const s = await info(page);
        assert.deepEqual(s.selected, iso ? [iso] : []);
        assert.deepEqual(s.hatched, iso ? [iso] : []);
        if (iso) {
          assert.equal(s.pinned, "country:" + iso);
          assert.ok(s.tip, "popup is visible");
        } else {
          assert.equal(s.pinned, "");
        }
        assert.equal(s.labels, 0);
      };
      if (!mobile) {
        const p = await findPoint(page, "BR");
        await page.mouse.move(p.x, p.y);
        await check(null); // hover alone does not hatch
      }
      await press(await findPoint(page, "BR"));
      await check("BR");
      if (!mobile) {
        const p = await findPoint(page, "CN");
        await page.mouse.move(p.x, p.y);
        await sleep(300);
        const s = await info(page);
        assert.match(s.tip, /^China: /);
        await check("BR");
        await page.mouse.move(1, 1);
        await check("BR");
      }
      await press(await findPoint(page, "CN"));
      await check("CN");
      await press(await findPoint(page, "CN"));
      await check(null);
      assert.equal((await info(page)).tip, null);

      await press(await findPoint(page, "BR"));
      await press(await seaPoint(page));
      await check(null);

      await press(await findPoint(page, "BR"));
      const outside = await page.locator("#world-detail").boundingBox();
      await press({ x: outside.x + 10, y: outside.y + outside.height / 2 });
      await check(null);

      const other = mobile ? "KZ" : "FJ";
      await press(await findPoint(page, other));
      await check(other);
      await press(await findPoint(page, "BR"));

      const point = await findPoint(page, "BR");
      for (let i = 0; i < 6; i++) {
        await page.locator("#world-map-wrap").dispatchEvent("keydown", { key: "+", bubbles: true });
      }
      await sleep(400);
      const zoom = await page.evaluate(() => {
        const svg = document.querySelector("#world-map-wrap svg.world-map");
        const k = Number(svg.dataset.zoom);
        const tr = svg.querySelector("#wl-hatch").getAttribute("patternTransform");
        const m = tr.match(/scale\(([-\d.]+)\)/);
        const br = svg.querySelector('.world-countries path[data-iso="BR"]');
        return { k, scale: m ? Number(m[1]) : 1, cursor: getComputedStyle(br).cursor };
      });
      assert.ok(zoom.k > 1.5);
      assert.ok(Math.abs(zoom.k * zoom.scale - 1) < 0.01, "hatch keeps its screen size");
      await check("BR");

      // Double click/tap resets zoom and preserves the selected country's hatch.
      const p = await findPoint(page, "BR");
      assert.ok(p || point);
      if (mobile) {
        await page.touchscreen.tap(p.x, p.y);
        await sleep(60);
        await page.touchscreen.tap(p.x, p.y);
      } else await page.mouse.dblclick(p.x, p.y);
      await sleep(600);
      assert.equal((await info(page)).k, 1);
      await check("BR");

      const pill = page.locator('.world-lang-pill[data-lang="pt-BR"]');
      await pill.scrollIntoViewIfNeeded();
      if (mobile) await pill.tap(); else await pill.click();
      await sleep(500);
      const s = await info(page);
      assert.equal(s.pinned, "pt-BR");
      assert.deepEqual(s.selected, []);
      assert.ok(s.hatched.includes("BR") && s.hatched.includes("AO") && !s.hatched.includes("PT"));
      assert.equal(s.labels, 5);
      assert.deepEqual(errors, []);
    } finally { await ctx.close(); }
  });
}
