import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const pwPath = [process.env.PLAYWRIGHT_PATH, "/workspace/mys23/node_modules/playwright/index.mjs"].find((p) => p && existsSync(p));
const chromePath = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe"].find((p) => p && existsSync(p));
const { chromium } = await import(pathToFileURL(pwPath).href);
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const expected = {
  "en": "78-card", "pt-BR": "78 cartas", "pt-PT": "78 cartas", "es": "78 cartas",
  "es-ES": "78 cartas", "fr": "78 cartes", "de": "78 Karten", "it": "78 carte",
  "nl": "78 kaarten", "ru": "78 карт", "ja": "78枚", "ko": "78장",
  "zh-Hans": "78张牌", "zh-Hant": "78 張牌", "ar": "78 بطاقة", "tr": "78 kartlık",
  "pl": "78 kart", "cs": "78 kartách", "da": "78 kort", "el": "78 καρτών",
  "fi": "78 kortin", "he": "78 קלפים", "hi": "78 कार्ड", "hu": "78 lapos",
  "id": "78 kartu", "ms": "78 kad", "nb": "78 kort", "ro": "78 de cărți",
  "sv": "78 kort", "th": "78 ใบ", "uk": "78 карт", "vi": "78 lá"
};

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
  browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--mute-audio"] });
});
after(async () => { await browser?.close(); await new Promise((r) => server ? server.close(r) : r()); });

test("additional deck subtitle emphasizes only the card count in all 32 languages", async () => {
  const languages = json("i18n/languages.json");
  assert.deepEqual(languages.map((l) => l.code).sort(), Object.keys(expected).sort());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route((url) => !url.href.startsWith(base), (r) => r.abort());
  const page = await ctx.newPage();
  for (const { code } of languages) {
    const d = json("i18n/" + code + ".json");
    const text = d.decks.tierUpcomingSub;
    assert.ok(!/[<>]|\*\*/.test(text), code + ": plain translation");
    await page.goto(base + (code === "en" ? "/" : "/" + code.toLowerCase() + "/"), { waitUntil: "domcontentloaded" });
    const p = page.locator(".tier-head--additional p");
    await p.locator("strong").waitFor({ state: "attached" });
    const result = await p.evaluate((el) => ({
      text: el.textContent,
      children: [...el.children].map((c) => ({ tag: c.tagName, text: c.textContent, weight: getComputedStyle(c).fontWeight })),
      weight: getComputedStyle(el).fontWeight,
      aria: el.hasAttribute("aria-label"),
      metadata: [...document.querySelectorAll("head meta, head title, head script")].map((m) => m.outerHTML).join("\n"),
      otherHeadings: [...document.querySelectorAll(".tier-head:not(.tier-head--additional) p strong")].length
    }));
    assert.equal(result.text, text, code);
    assert.deepEqual(result.children, [{ tag: "STRONG", text: expected[code], weight: "600" }], code);
    assert.equal(result.weight, "400", code + ": surrounding text");
    assert.equal(result.aria, false, code);
    assert.ok(!result.metadata.includes("<strong>"), code + ": metadata");
    assert.equal(result.otherHeadings, 0, code);
  }
  await ctx.close();
});

test("additional deck subtitle escapes translation text", async () => {
  const ctx = await browser.newContext();
  await ctx.route((url) => !url.href.startsWith(base), (r) => r.abort());
  await ctx.route("**/i18n/en.json*", async (r) => {
    const d = json("i18n/en.json");
    d.decks.tierUpcomingSub = '<img src=x onerror="window.__injected=1"> 78-card <b>&</b>';
    await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(d) });
  });
  const page = await ctx.newPage();
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  const p = page.locator(".tier-head--additional p");
  await p.locator("strong").waitFor({ state: "attached" });
  assert.equal(await p.textContent(), '<img src=x onerror="window.__injected=1"> 78-card <b>&</b>');
  assert.equal(await p.locator("img, b").count(), 0);
  await ctx.close();
});
