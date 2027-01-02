// Live deck music (29/12/2026, Alexandre): four decks, one engine, one stereo pair of AnalyserNodes, one animation loop.
// Architecture and rules: docs/dynamic-music-previews.md
// PLAYWRIGHT_PATH / CHROME_PATH override the default locations of Playwright and Chrome.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const firstExisting = (...paths) => paths.find((p) => p && existsSync(p));
const pwPath = firstExisting(process.env.PLAYWRIGHT_PATH, "/workspace/mys23/node_modules/playwright/index.mjs");
const chromePath = firstExisting(process.env.CHROME_PATH, "/usr/bin/google-chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe");
assert.ok(pwPath, "Playwright not found: set PLAYWRIGHT_PATH to its index.mjs");
const { chromium } = await import(pathToFileURL(pwPath).href);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".m4a": "audio/mp4", ".webp": "image/webp" };
const DECKS = ["bauhaus", "gaia", "classic", "chinese"];
const BASE = { bauhaus: "bauhaus-live", gaia: "gaia-live", classic: "classic-live", chinese: "chinese-live" };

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
  browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"] });
});
after(async () => { await browser?.close(); server?.close(); });

// The tall default viewport keeps the top player and all the cards on screen, so every FFT may draw at once.
async function open(path = "/", opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 7000 }, ...opts });
  await ctx.route((url) => !url.href.startsWith(base), (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  const audio = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("request", (r) => { if (r.url().includes("/assets/audio/")) audio.push(new URL(r.url()).pathname); });
  await page.addInitScript(() => {
    const m = (window.__m = { analysers: 0, contexts: 0, reads: [], wires: [], pending: 0, maxPending: 0 });
    const create = BaseAudioContext.prototype.createAnalyser;
    BaseAudioContext.prototype.createAnalyser = function () { m.analysers++; return create.call(this); };
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, output = 0, ...rest) {
      const analysis = [this, to].some((n) => n instanceof AnalyserNode || n instanceof ChannelSplitterNode);
      if (analysis || to instanceof AudioDestinationNode) m.wires.push({ from: this, to, output });
      return connect.call(this, to, output, ...rest);
    };
    const AC = window.AudioContext;
    window.AudioContext = class extends AC { constructor(...a) { super(...a); m.contexts++; } };
    const read = AnalyserNode.prototype.getByteFrequencyData;
    AnalyserNode.prototype.getByteFrequencyData = function (d) { m.reads.push(document.timeline.currentTime); return read.call(this, d); };
    const raf = window.requestAnimationFrame;
    const cancel = window.cancelAnimationFrame;
    const tracked = new Set();
    window.requestAnimationFrame = (cb) => {
      if (!new Error().stack.includes("/js/audio.js")) return raf.call(window, cb);
      m.maxPending = Math.max(m.maxPending, ++m.pending);
      const id = raf.call(window, (t) => { tracked.delete(id); m.pending--; cb(t); });
      tracked.add(id);
      return id;
    };
    window.cancelAnimationFrame = (id) => {
      if (tracked.delete(id)) m.pending--;
      return cancel.call(window, id);
    };
  });
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(".deck-card.tier-upcoming .music-btn");
  return { ctx, page, errors, audio };
}

const cardBtn = (deck) => `.deck-card .music-btn[data-music-deck="${deck}"]`;
const playing = (page, deck) => page.waitForFunction((d) => { const s = TecnoAudio.getState(); return s.playing && s.deck === d; }, deck, { timeout: 20000 });
const settled = (page) => page.waitForFunction(() => !TecnoAudio.getState().visualizerRunning, null, { timeout: 5000 });
const ui = (page) => page.evaluate(() => ({
  pressed: [...document.querySelectorAll("[data-music-deck]")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.id || "card-" + b.dataset.musicDeck),
  panels: [...document.querySelectorAll(".deck-fft.is-visible")].map((p) => p.dataset.fftDeck),
  shown: [...document.querySelectorAll(".deck-fft")].filter((p) => p.getBoundingClientRect().height > 5 && getComputedStyle(p).visibility === "visible").map((p) => p.dataset.fftDeck),
  topPlaying: document.getElementById("gen-music-viz-btn").classList.contains("is-playing")
}));

test("Bauhaus: top button and card control one instance, with both FFTs in sync", async () => {
  // Both displays follow the same music; on this screen the card has more room than the top one
  const { ctx, page, errors } = await open("/", { viewport: { width: 600, height: 9000 }, deviceScaleFactor: 2 });
  await page.click("#gen-play-btn");
  await playing(page, "bauhaus");
  await page.waitForTimeout(700);
  await page.waitForFunction(() => {
    const p = document.querySelector('.deck-fft[data-fft-deck="bauhaus"]');
    return p && p.getBoundingClientRect().height > 5 && getComputedStyle(p).visibility === "visible";
  }, null, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await ui(page), { pressed: ["gen-play-btn", "gen-music-viz-btn", "card-bauhaus"], panels: ["bauhaus"], shown: ["bauhaus"], topPlaying: true });

  // Bar heights read back from the pixels of both canvases, in the same instant: left channel above the center line,
  // right channel below it (every bar has ink on the center row, even at rest)
  const compare = () => page.evaluate(() => {
    const levels = (cv) => {
      const { width: w, height: h } = cv;
      const px = cv.getContext("2d").getImageData(0, 0, w, h).data;
      const inked = (x) => px[4 * ((h >> 1) * w + x) + 3] > 60;
      const starts = [];
      for (let x = 0; x < w; x++) if (inked(x) && !(x && inked(x - 1))) starts.push(x);
      return starts.map((x) => {
        const n = [0, 0];
        for (let y = 0; y < h; y++) if (px[4 * (y * w + x) + 3] > 60) n[y < h >> 1 ? 0 : 1]++;
        return n.map((v) => (2 * v) / h);
      });
    };
    const a = levels(document.getElementById("hero-music-viz"));
    const b = levels(document.querySelector('.deck-fft canvas[data-fft-deck="bauhaus"]'));
    return { bars: [a.length, b.length], peak: Math.max(...a.flat()), peaks: [Math.max(...a.flat()), Math.max(...b.flat())],
        diff: Math.abs(Math.max(...a.flat()) - Math.max(...b.flat())) };
  });
  let peak = 0;
  for (let i = 0; i < 12; i++) {
    const r = await compare();
    peak = Math.max(peak, r.peak);
    assert.deepEqual(r.bars, [120, 144]);
    assert.ok(r.diff < 0.06, `bars differ by ${r.diff}`);
    await page.waitForTimeout(150);
  }
  assert.ok(peak > 0.12, `bars should move with the music (peak ${peak})`);

  // The card button stops what the top button started, and the other way around
  await page.click(cardBtn("bauhaus"));
  await page.waitForTimeout(600);
  await page.waitForFunction(() => !document.querySelector('.deck-fft') || [...document.querySelectorAll('.deck-fft')].every((p) => getComputedStyle(p).visibility === "hidden"), null, { timeout: 5000 }).catch(() => {});
  assert.deepEqual(await ui(page), { pressed: [], panels: [], shown: [], topPlaying: false });
  await page.click(cardBtn("bauhaus"));
  await playing(page, "bauhaus");
  await page.click("#gen-play-btn");
  assert.equal((await ui(page)).pressed.length, 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("exclusivity: each deck stops the previous one, and only its own FFT shows", async () => {
  const { ctx, page, errors, audio } = await open();
  assert.deepEqual((await ui(page)).shown, [], "no FFT panel before playing");
  for (const deck of DECKS) {
    await page.click(cardBtn(deck));
    await playing(page, deck);
    await page.waitForTimeout(600);
    const s = await ui(page);
    assert.deepEqual(s.panels, [deck]);
    assert.deepEqual(s.shown, [deck]);
    assert.deepEqual(s.pressed, deck === "bauhaus" ? ["gen-play-btn", "gen-music-viz-btn", "card-bauhaus"] : ["card-" + deck]);
    assert.equal(s.topPlaying, deck === "bauhaus");
    assert.ok(audio.some((p) => p.startsWith(`/assets/audio/${BASE[deck]}/`)));
  }
  // Quick clicks: only the last deck survives, even while the others are still loading
  await page.evaluate(() => { for (const d of ["gaia", "classic", "bauhaus", "gaia"]) TecnoAudio.toggleDeck(d); });
  await playing(page, "gaia");
  await page.waitForTimeout(600);
  assert.deepEqual((await ui(page)).shown, ["gaia"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("one AnalyserNode per channel, one loop, one analysis pass per frame; idle when stopped, hidden or off screen", async () => {
  const { ctx, page, errors } = await open();
  assert.equal(await page.evaluate(() => TecnoAudio.getState().visualizerRunning), false);
  await page.click("#gen-play-btn");
  await playing(page, "bauhaus");
  await page.waitForTimeout(1200);
  await page.click(cardBtn("chinese"));
  await playing(page, "chinese");
  await page.waitForTimeout(800);
  const m = await page.evaluate(() => ({ analysers: __m.analysers, contexts: __m.contexts, maxPending: __m.maxPending, frames: new Set(__m.reads).size, reads: __m.reads.length }));
  assert.equal(m.contexts, 1);
  assert.equal(m.analysers, 2);
  assert.equal(m.maxPending, 1, "a single loop");
  assert.ok(m.frames > 20, `frames: ${m.frames}`);
  assert.equal(m.reads, 2 * m.frames, "one frequency read per channel and frame, whatever the number of canvases");

  const quiet = async (label) => {
    await settled(page);
    const n = await page.evaluate(() => __m.reads.length);
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => __m.reads.length), n, label);
  };
  const setHidden = (v) => page.evaluate((v) => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => v });
    document.dispatchEvent(new Event("visibilitychange"));
  }, v);
  await setHidden(true);
  await quiet("hidden tab");
  await setHidden(false);
  await page.waitForFunction(() => TecnoAudio.getState().visualizerRunning);

  await page.setViewportSize({ width: 1440, height: 700 });
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await quiet("off screen");
  assert.equal(await page.evaluate(() => TecnoAudio.getState().playing), true, "the music goes on");
  await page.locator(cardBtn("chinese")).scrollIntoViewIfNeeded();
  await page.waitForFunction(() => TecnoAudio.getState().visualizerRunning);

  await page.click(cardBtn("chinese"));
  await quiet("stopped");
  assert.deepEqual(errors, []);
  await ctx.close();
});

// Expected bars and heights: [top, card]. The play button takes the height of the top FFT while it shows.
for (const [name, path, opts, bars, cardHeight] of [
  ["desktop 1440", "/", {}, [180, 144], 80.19],
  ["unfolded foldable 673", "/", { viewport: { width: 673, height: 9000 }, deviceScaleFactor: 2.625, isMobile: true, hasTouch: true }, [144, 72], 75.33],
  ["mobile 390", "/", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, [56, 72], 75.33],
  ["narrow low-density screen", "/pt-br/", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 1 }, [56, 72], 75.33],
  ["RTL desktop", "/ar/", {}, [180, 144], 80.19],
  ["RTL mobile", "/ar/", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, [56, 72], 75.33]
]) {
  test(`stereo FFT on ${name}: left channel up, right channel down, button as tall as the FFT`, async () => {
    const { ctx, page, errors } = await open(path, opts);
    const rest = await page.evaluate(() => document.getElementById("gen-play-btn").getBoundingClientRect().height);
    await page.click("#gen-play-btn");
    await playing(page, "bauhaus");
    await page.waitForTimeout(600);

    // One splitter feeds one analyser per channel; the sound itself goes straight from the volume to the output
    const graph = await page.evaluate(() => {
      const { wires } = __m;
      const toOutput = wires.filter((w) => w.to instanceof AudioDestinationNode);
      const split = wires.filter((w) => w.to instanceof ChannelSplitterNode);
      const channels = wires.filter((w) => w.from instanceof ChannelSplitterNode);
      return {
        toOutput: toOutput.length, split: split.length, sameSource: split[0].from === toOutput[0].from, source: toOutput[0].from.constructor.name,
        outputs: channels.map((w) => w.output), analysers: new Set(channels.map((w) => w.to)).size, onlyAnalysers: channels.every((w) => w.to instanceof AnalyserNode),
        fromAnalyser: wires.filter((w) => w.from instanceof AnalyserNode).length, fftSizes: channels.map((w) => w.to.fftSize)
      };
    });
    assert.deepEqual(graph, { toOutput: 1, split: 1, sameSource: true, source: "GainNode", outputs: [0, 1], analysers: 2, onlyAnalysers: true, fromAnalyser: 0, fftSizes: [4096, 4096] });

    await page.waitForFunction(() => {
      const a = document.getElementById("gen-play-btn").getBoundingClientRect();
      const b = document.getElementById("gen-music-viz-btn").getBoundingClientRect();
      return Math.abs(a.height - b.height) < 0.5;
    }, null, { timeout: 5000 }).catch(() => {});
    const box = await page.evaluate(() => {
      const rect = (s) => document.querySelector(s).getBoundingClientRect();
      const [play, top, card] = ["#gen-play-btn", "#gen-music-viz-btn", ".deck-fft.is-visible .deck-fft-panel"].map(rect);
      return { top: play.top - top.top, bottom: play.bottom - top.bottom, height: play.height, card: card.height, overflow: document.documentElement.scrollWidth - innerWidth };
    });
    assert.ok(Math.abs(box.top) < 0.5 && Math.abs(box.bottom) < 0.5 && Math.abs(box.card - cardHeight) < 0.1 && box.overflow <= 0, JSON.stringify(box));
    assert.ok(rest < box.height - 10, `before playing the button keeps its own height: ${rest} / ${box.height}`);

    // Only one channel sounds: the ink of the other half is just the resting bars
    for (const loud of [0, 1]) {
      await page.evaluate((loud) => {
        const node = __m.wires.find((w) => w.from instanceof ChannelSplitterNode && w.output === loud).to;
        AnalyserNode.prototype.getByteFrequencyData = function (d) { __m.reads.push(document.timeline.currentTime); d.fill(this === node ? 255 : 0); };
        __m.from = new Set(__m.reads).size;
      }, loud);
      // Counted in frames, not in time: the bars of the other half need some 20 to come to rest
      await page.waitForFunction(() => new Set(__m.reads).size >= __m.from + 24, null, { timeout: 15000 });
      const views = await page.evaluate(() => [...document.querySelectorAll('canvas[data-fft-deck="bauhaus"]')].map((cv) => {
        const { width: w, height: h } = cv;
        const px = cv.getContext("2d").getImageData(0, 0, w, h).data;
        const ink = (x, y) => px[4 * (y * w + x) + 3] > 60;
        const mid = h >> 1;
        const xs = Array.from({ length: w }, (_, x) => x);
        const rows = Array.from({ length: h }, (_, y) => y).filter((y) => xs.some((x) => ink(x, y)));
        return { bars: xs.filter((x) => ink(x, mid) && !(x && ink(x - 1, mid))).length, up: (mid - rows[0]) / mid, down: (rows[rows.length - 1] + 1 - mid) / mid };
      }));
      assert.deepEqual(views.map((v) => v.bars), bars);
      for (const v of views) {
        const [on, off] = loud === 0 ? [v.up, v.down] : [v.down, v.up];
        assert.ok(on > 0.68 && on <= 0.99 && off < 0.1, `channel ${loud}: ${JSON.stringify(v)}`);
      }
    }

    // Letters: L in the top half, R in the bottom half, on the physical left in every direction, above the bars
    const letters = await page.evaluate(() => ["#gen-music-viz-btn", ".deck-fft.is-visible .deck-fft-panel"].map((s) => {
      const host = document.querySelector(s);
      const free = (host.clientHeight / 2) * (1 - 0.66 * 0.96);
      return ["::before", "::after"].map((p) => {
        const c = getComputedStyle(host, p);
        const [start, size] = [parseFloat(p === "::before" ? c.top : c.bottom), parseFloat(c.fontSize)];
        return { text: c.content[1], left: c.left, edge: start < 6, clear: start + size <= free };
      });
    }));
    for (const pair of letters) assert.deepEqual(pair.map(({ text, left, edge }) => ({ text, left, edge })), ["L", "R"].map((text) => ({ text, left: "8px", edge: true })));
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

// Which volume sliders can be seen, their width against the FFT above, and what the Tab key can reach
const volumes = (page) => page.evaluate(() => [...document.querySelectorAll(".music-volume")].filter((s) => s.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && s.getBoundingClientRect().height > 5
  && s.closest(".sound-player, .deck-fft").classList.contains("is-visible")).map((s) => {
  const host = s.closest(".sound-player, .deck-fft");
  const wrap = s.closest(".volume-wrap").getBoundingClientRect();
  const fft = host.querySelector(".gen-music-viz-btn, .deck-fft-panel").getBoundingClientRect();
  s.focus();
  return { id: s.id || "card-" + host.dataset.fftDeck, value: Number(s.value), below: wrap.top >= fft.bottom, wrap: Math.round(wrap.width), fft: Math.round(fft.width), end: Math.round(wrap.right - fft.right), focus: document.activeElement === s };
}));
const focusableSliders = (page) => page.evaluate(() => [...document.querySelectorAll(".music-volume")].filter((s) => { s.focus(); return document.activeElement === s; }).length);

for (const [name, opts] of [["desktop", {}], ["mobile", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
  test(`volume on ${name}: only under the FFT of the deck that plays, in sync on both Bauhaus players`, async () => {
    const { ctx, page, errors } = await open("/", opts);
    assert.equal(await page.locator(".music-volume").count(), 5);
    const hidden = async (label) => {
      await page.waitForFunction(() => [...document.querySelectorAll(".music-volume, #gen-music-viz-btn")].every((e) => getComputedStyle(e).visibility === "hidden"), null, { timeout: 3000 });
      assert.deepEqual(await volumes(page), [], label);
      assert.equal(await focusableSliders(page), 0, label);
    };
    await hidden("before playing");
    const top = await page.evaluate(() => document.getElementById("daily-draw").getBoundingClientRect().top);

    await page.click("#gen-play-btn");
    await playing(page, "bauhaus");
    await page.waitForTimeout(600);
    let v = await volumes(page);
    assert.deepEqual(v.map((s) => s.id), ["audio-volume", "card-bauhaus"]);
    for (const s of v) {
      assert.ok(s.below && s.focus && s.end === 0, JSON.stringify(s));
      assert.equal(s.wrap, Math.max(s.fft, s.id === "audio-volume" ? 200 : 0), JSON.stringify(s));
    }
    assert.equal(await page.evaluate(() => document.getElementById("daily-draw").getBoundingClientRect().top), top, "the page does not move");
    await page.locator("#audio-volume").fill("0.2");
    assert.deepEqual((await volumes(page)).map((s) => s.value), [0.2, 0.2]);
    await page.locator('.deck-fft[data-fft-deck="bauhaus"] .music-volume').fill("0.8");
    assert.deepEqual((await volumes(page)).map((s) => s.value), [0.8, 0.8]);

    await page.click(cardBtn("bauhaus"));
    await hidden("after a pause");
    for (const deck of ["gaia", "classic", "chinese"]) {
      await page.click(cardBtn(deck));
      await playing(page, deck);
      await page.waitForTimeout(600);
      v = await volumes(page);
      assert.deepEqual(v.map((s) => [s.id, s.value]), [["card-" + deck, 0.8]]);
      assert.equal(await focusableSliders(page), 1);
      assert.equal(await page.locator("#gen-music-viz-btn").isVisible(), false);
    }
    await page.click(cardBtn("chinese"));
    await hidden("after the last pause");
    // The top FFT opens the fullscreen visualizer instead of pausing; Escape returns the focus to it
    await page.click("#gen-play-btn");
    await playing(page, "bauhaus");
    await page.waitForTimeout(100);
    await page.focus("#gen-music-viz-btn");
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.className), "fft-fullscreen");
    assert.deepEqual(await page.evaluate(() => { const s = TecnoAudio.getState(); return [s.playing, s.visualizerFullscreen]; }), [true, true]);
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !TecnoAudio.getState().visualizerFullscreen);
    assert.equal(await page.evaluate(() => document.activeElement.id), "gen-music-viz-btn");
    assert.equal(await page.evaluate(() => TecnoAudio.getState().playing), true);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test("sparkles: one slow cycle each (3.2 to 5.2 s), never a fast flicker", async () => {
  const { ctx, page } = await open();
  await page.click(cardBtn("gaia"));
  await playing(page, "gaia");
  await page.waitForTimeout(5500); // every sparkle has restarted at least once
  const r = await page.evaluate(() => new Promise((done) => {
    const cycles = new Map([...document.querySelectorAll(".dl-sparkle")].map((s) => [s, 0]));
    document.addEventListener("animationiteration", (e) => { if (cycles.has(e.target)) cycles.set(e.target, cycles.get(e.target) + 1); }, true);
    setTimeout(() => done([...cycles].map(([s, n]) => ({ n, sec: parseFloat(getComputedStyle(s).animationDuration), set: s.parentElement.className }))), 3000);
  }));
  for (const set of ["draw-sparkles", "music-sparkles"]) assert.ok(r.some((s) => s.set.includes(set)), set);
  assert.ok(!r.some((s) => s.set.includes("viz-sparkles")), "the FFTs draw their own sparks");
  // In 3 s a cycle of 3.2 s or more can only end once
  for (const s of r) assert.ok(s.n <= 1 && s.sec >= 3.2 && s.sec <= 5.2, JSON.stringify(s));
  await ctx.close();
});

test("audio is lazy: nothing before a click, then only the samples of today's chapter", async () => {
  const { ctx, page, audio } = await open();
  await page.waitForTimeout(1200);
  assert.deepEqual(audio, []);
  await page.click(cardBtn("classic"));
  await playing(page, "classic");
  await page.waitForFunction(() => { const s = TecnoAudio.getState(); return s.loadedSamples === s.totalDaySamples; }, null, { timeout: 30000 });
  const { chapterId, totalDaySamples } = await page.evaluate(() => TecnoAudio.getState());
  const engine = json("assets/audio/classic-live/engine.json");
  const chaptersOf = new Map(engine.samples.map((s) => [s.file, s.chapters]));
  const files = audio.filter((p) => p.endsWith(".m4a")).map((p) => p.split("/").pop());
  assert.equal(new Set(files).size, totalDaySamples);
  assert.ok(files.length < engine.samples.length * 0.7, `${files.length} of ${engine.samples.length}`);
  for (const f of files) assert.ok(!chaptersOf.get(f) || chaptersOf.get(f).includes(chapterId), f);
  await ctx.close();
});

test("chapters of the day follow the app's reference vectors", async () => {
  const ids = "orvalho gruta papel vidro sino mare brasa neblina corda trovao lua relva poeira rio ferro aurora".split(" ");
  const list = ids.map((id) => ({ id, opening: !["gruta", "trovao", "ferro"].includes(id) }));
  const expected = {
    "2026-12-01": "corda sino poeira relva trovao neblina brasa rio papel orvalho lua vidro gruta aurora mare ferro",
    "2026-12-02": "orvalho lua brasa rio gruta poeira papel relva ferro neblina mare vidro trovao aurora corda sino",
    "2026-12-03": "brasa trovao relva neblina corda ferro aurora poeira vidro rio lua mare orvalho gruta papel sino",
    "2026-12-04": "rio mare aurora sino trovao corda neblina poeira vidro papel ferro brasa relva orvalho gruta lua"
  };
  const { ctx, page } = await open();
  const got = await page.evaluate(({ list, days }) => Object.fromEntries(days.map((d) => [d, TecnoAudio.dailyChapters("ever-changing-120", list, new Date(d + "T12:00:00")).join(" ")])), { list, days: Object.keys(expected) });
  assert.deepEqual(got, expected);
  await ctx.close();
});

test("day, 48 h, Moon and season cycles follow the app's reference vectors", async () => {
  // MusicVectors/ever_changing.vectors.json in the app repository: new and full moons, solstices, equinoxes, leap days
  const keys = ["tide", "moonPhase", "moonLight", "sunLongitude", "sunHeight", "tempoMult", "restMult", "driftDepthMult", "driftPeriodMult", "baseGainDb", "groupGainDb"];
  const vectors = [
    ["ever-changing-120", "1999-12-31", [0.90945, 0.788026, 0.381672, 279.356451, -0.986696, 0.984633, 1.061833, 1.057251, 1.109134, -0.004989, -0.767649]],
    ["ever-changing-120", "2000-01-06", [0.889636, 0.991205, 0.000763, 285.472011, -0.963761, 0.980154, 1.099924, 1.000114, 1.106756, -0.01359, -0.764001]],
    ["ever-changing-120", "2000-02-29", [0.626015, 0.819817, 0.28763, 340.213395, -0.338518, 0.986097, 1.071237, 1.043144, 1.075122, -0.248056, -0.59544]],
    ["ever-changing-120", "2024-02-29", [0.831495, 0.664558, 0.755714, 340.394256, -0.335546, 0.991726, 1.024429, 1.113357, 1.099779, -0.24917, -0.542956]],
    ["ever-changing-120", "2024-03-01", [-0.831495, 0.698422, 0.659217, 341.398094, -0.318991, 0.990635, 1.034078, 1.098883, 0.900221, -0.255378, -0.952495]],
    ["ever-changing-120", "2026-03-20", [0.863095, 0.061952, 0.037405, 359.890759, -0.001907, 0.984441, 1.09626, 1.005611, 1.103571, -0.374285, -0.409941]],
    ["ever-changing-120", "2026-06-21", [-0.97522, 0.211229, 0.379399, 90.143032, 0.999997, 0.992553, 1.06206, 1.05691, 0.882974, -0.749999, -0.493806]],
    ["ever-changing-120", "2026-09-23", [-0.535076, 0.394369, 0.89386, 180.47789, -0.008341, 0.994693, 1.010614, 1.134079, 0.935791, -0.371872, -0.761897]],
    ["ever-changing-120", "2026-12-21", [0.568606, 0.408193, 0.919096, 269.62226, -0.999978, 0.991029, 1.00809, 1.137864, 1.068233, -8e-06, -0.85784]],
    ["ever-changing-120", "2026-12-24", [-0.867131, 0.509783, 0.999056, 272.677802, -0.998908, 0.991993, 1.000094, 1.149858, 0.895944, -0.000409, -1.216373]],
    ["ever-changing-120", "2026-12-26", [-0.977135, 0.577509, 0.941869, 274.715398, -0.996615, 0.991316, 1.005813, 1.14128, 0.882744, -0.001269, -1.243014]],
    ["ever-changing-120", "2026-12-27", [0.504891, 0.611372, 0.882494, 275.734336, -0.994996, 0.99061, 1.011751, 1.132374, 1.060587, -0.001877, -0.871901]],
    ["ever-changing-120", "2026-12-28", [-0.504891, 0.645236, 0.805868, 276.753354, -0.993062, 0.989698, 1.019413, 1.12088, 0.939413, -0.002602, -1.123621]],
    ["ever-changing-120", "2026-12-31", [0.649743, 0.746825, 0.509973, 279.810775, -0.985376, 0.986178, 1.049003, 1.076496, 1.077969, -0.005484, -0.83208]],
    ["ever-changing-120", "2027-01-01", [-0.649743, 0.780688, 0.404186, 280.830004, -0.982189, 0.984921, 1.059581, 1.060628, 0.922031, -0.006679, -1.155757]],
    ["ever-changing-120", "2100-03-01", [-0.510901, 0.672905, 0.73284, 340.96681, -0.326116, 0.99149, 1.026716, 1.109926, 0.938692, -0.252707, -0.875019]],
    ["deusas-da-natureza-3d", "1999-12-31", [0.756444, 0.788026, 0.381672, 279.356451, -0.986696, 0.984633, 1.061833, 1.057251, 1.090773, -0.004989, -0.8059]],
    ["deusas-da-natureza-3d", "2000-01-06", [0.695613, 0.991205, 0.000763, 285.472011, -0.963761, 0.980154, 1.099924, 1.000114, 1.083474, -0.01359, -0.812507]],
    ["deusas-da-natureza-3d", "2000-02-29", [0.592329, 0.819817, 0.28763, 340.213395, -0.338518, 0.986097, 1.071237, 1.043144, 1.07108, -0.248056, -0.603862]],
    ["deusas-da-natureza-3d", "2024-02-29", [0.636227, 0.664558, 0.755714, 340.394256, -0.335546, 0.991726, 1.024429, 1.113357, 1.076347, -0.24917, -0.591773]],
    ["deusas-da-natureza-3d", "2024-03-01", [-0.636227, 0.698422, 0.659217, 341.398094, -0.318991, 0.990635, 1.034078, 1.098883, 0.923653, -0.255378, -0.903678]],
    ["deusas-da-natureza-3d", "2026-03-20", [0.532424, 0.061952, 0.037405, 359.890759, -0.001907, 0.984441, 1.09626, 1.005611, 1.063891, -0.374285, -0.492609]],
    ["deusas-da-natureza-3d", "2026-06-21", [-0.761529, 0.211229, 0.379399, 90.143032, 0.999997, 0.992553, 1.06206, 1.05691, 0.908616, -0.749999, -0.440383]],
    ["deusas-da-natureza-3d", "2026-09-23", [-0.624358, 0.394369, 0.89386, 180.47789, -0.008341, 0.994693, 1.010614, 1.134079, 0.925077, -0.371872, -0.784217]],
    ["deusas-da-natureza-3d", "2026-12-21", [0.544815, 0.408193, 0.919096, 269.62226, -0.999978, 0.991029, 1.00809, 1.137864, 1.065378, -8e-06, -0.863788]],
    ["deusas-da-natureza-3d", "2026-12-24", [-0.723728, 0.509783, 0.999056, 272.677802, -0.998908, 0.991993, 1.000094, 1.149858, 0.913153, -0.000409, -1.180523]],
    ["deusas-da-natureza-3d", "2026-12-26", [-0.939172, 0.577509, 0.941869, 274.715398, -0.996615, 0.991316, 1.005813, 1.14128, 0.887299, -0.001269, -1.233524]],
    ["deusas-da-natureza-3d", "2026-12-27", [0.695648, 0.611372, 0.882494, 275.734336, -0.994996, 0.99061, 1.011751, 1.132374, 1.083478, -0.001877, -0.824211]],
    ["deusas-da-natureza-3d", "2026-12-28", [-0.695648, 0.645236, 0.805868, 276.753354, -0.993062, 0.989698, 1.019413, 1.12088, 0.916522, -0.002602, -1.17131]],
    ["deusas-da-natureza-3d", "2026-12-31", [0.605359, 0.746825, 0.509973, 279.810775, -0.985376, 0.986178, 1.049003, 1.076496, 1.072643, -0.005484, -0.843176]],
    ["deusas-da-natureza-3d", "2027-01-01", [-0.605359, 0.780688, 0.404186, 280.830004, -0.982189, 0.984921, 1.059581, 1.060628, 0.927357, -0.006679, -1.144661]],
    ["deusas-da-natureza-3d", "2100-03-01", [-0.586926, 0.672905, 0.73284, 340.96681, -0.326116, 0.99149, 1.026716, 1.109926, 0.929569, -0.252707, -0.894025]]
  ];
  const { ctx, page } = await open();
  const got = await page.evaluate((v) => v.map(([deck, date]) => TecnoAudio.dayCycles(deck, new Date(date + "T12:00:00"))), vectors);
  vectors.forEach(([deck, date, want], i) => {
    assert.equal(got[i].date, date);
    keys.forEach((k, j) => assert.ok(Math.abs(got[i][k] - want[j]) < 1.5e-6, `${deck} ${date} ${k}: ${got[i][k]} != ${want[j]}`));
  });
  await ctx.close();
});

test("Bauhaus: the 16 chapters in the order of the day, with the cycles of the date and no pencil sample", async () => {
  const { ctx, page, errors, audio } = await open();
  await page.clock.setFixedTime(new Date("2027-01-08T12:00:00"));
  // Chapter timers (7 to 9 min) run 200 times faster; notes, sections and rests keep their real time
  await page.evaluate(() => { const real = window.setTimeout; window.setTimeout = (fn, ms, ...a) => real(fn, ms > 400000 ? ms / 200 : ms, ...a); });
  const seen = await page.evaluate(() => new Promise((done) => {
    const out = [];
    const timer = setInterval(() => {
      const s = TecnoAudio.getState();
      if (s.playing && out[out.length - 1] !== s.chapterId) out.push(s.chapterId);
      if (out.length === 17) { clearInterval(timer); done(out); }
    }, 50);
    TecnoAudio.toggleDeck("bauhaus");
  }));
  const s = await page.evaluate(() => TecnoAudio.getState());
  const engine = json("assets/audio/bauhaus-live/engine.json");
  assert.equal(engine.contentVersion, 23);
  assert.deepEqual([...new Set(seen)].sort(), engine.chapters.list.map((c) => c.id).sort());
  assert.deepEqual(seen, [...s.chapters, s.chapters[0]]);
  assert.deepEqual(s.cycles, await page.evaluate(() => TecnoAudio.dayCycles("bauhaus-tarot", new Date("2027-01-08T12:00:00"))));
  await page.waitForTimeout(1500);
  const files = new Set(audio.filter((p) => p.endsWith(".m4a")).map((p) => p.split("/").pop()));
  assert.ok(files.size > 100, `${files.size} samples requested`);
  for (const f of files) assert.doesNotMatch(f, /683677|wheel|loom|drawpaper|type_b|noise_hit/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("only Bauhaus follows the slow cycles; the other decks play as before", async () => {
  const { ctx, page } = await open();
  for (const deck of DECKS) {
    await page.click(cardBtn(deck));
    await playing(page, deck);
    assert.equal(await page.evaluate(() => Boolean(TecnoAudio.getState().cycles)), deck === "bauhaus", deck);
  }
  await ctx.close();
});

test("a catalog re-render keeps the music and the state of the new buttons", async () => {
  const { ctx, page, errors } = await open("/pt-br/");
  await page.click(cardBtn("gaia"));
  await playing(page, "gaia");
  await page.evaluate(() => TecnoDecks.render());
  await page.waitForTimeout(600);
  assert.deepEqual((await ui(page)).shown, ["gaia"]);
  assert.equal(await page.innerText(cardBtn("gaia")), "Pausar a música do baralho Gaia");
  await page.click(cardBtn("gaia"));
  assert.equal(await page.innerText(cardBtn("gaia")), "Ouvir prévia da música do baralho Gaia");
  assert.deepEqual(errors, []);
  await ctx.close();
});

for (const [name, opts] of [["desktop 1440", { viewport: { width: 1440, height: 900 } }], ["mobile 390", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }]]) {
  test(`layout on ${name}: full-width buttons, FFT as wide as the button, no horizontal scroll`, async () => {
    for (const path of ["/", "/pt-br/", "/de/", "/ar/"]) {
      const { ctx, page } = await open(path, opts);
      await page.click(cardBtn("gaia"));
      await playing(page, "gaia");
      await page.waitForTimeout(500);
      const r = await page.evaluate(() => {
        const box = (e) => e.getBoundingClientRect();
        const h3 = document.querySelector(".tier-head--additional h3");
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          topFft: Math.round(box(document.getElementById("gen-music-viz-btn")).width),
          gap: box(document.querySelector(".deck-card.tier-upcoming")).top - box(h3).bottom,
          line: getComputedStyle(h3.parentElement).borderBottomWidth,
          cards: [...document.querySelectorAll(".deck-music")].map((m) => ({ col: box(m).width, btn: box(m.querySelector(".music-btn")).width, fft: box(m.querySelector(".deck-fft-panel")).width })),
          canvas: (() => { const c = document.querySelector('.deck-fft.is-visible canvas'); return c.width / c.clientWidth; })()
        };
      });
      assert.ok(r.overflow <= 0, `${path} overflow ${r.overflow}`);
      assert.equal(r.topFft, opts.isMobile ? 89 : 560, `${path} top FFT width`);
      assert.ok(Math.abs(r.gap - 19.7) < 1, `${path} heading gap ${r.gap}`);
      assert.equal(r.line, "0px");
      assert.equal(r.cards.length, 4);
      for (const c of r.cards) {
        assert.ok(Math.abs(c.btn - c.col) < 1 && Math.abs(c.fft - c.btn) < 1, `${path} ${JSON.stringify(c)}`);
      }
      assert.ok(Math.abs(r.canvas - (opts.deviceScaleFactor || 1)) < 0.05, `HiDPI canvas ratio ${r.canvas}`);
      await ctx.close();
    }
  });
}

for (const [name, opts] of [["desktop 1x", { deviceScaleFactor: 1 }], ["desktop 2x", { deviceScaleFactor: 2 }], ["mobile 2x", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 2, isMobile: true }], ["mobile 3x", { viewport: { width: 390, height: 9000 }, deviceScaleFactor: 3, isMobile: true }]]) {
  test(`FFT bars stay off the border on ${name}`, async () => {
    const { ctx, page } = await open("/", opts);
    assert.equal(await page.locator(".deck-music-note").count(), 0);
    for (const deck of DECKS) {
      await page.click(cardBtn(deck));
      await playing(page, deck);
      await page.waitForTimeout(600);
      // Loudest possible spectrum: every bar at its maximum height
      await page.evaluate(() => { AnalyserNode.prototype.getByteFrequencyData = (d) => d.fill(255); });
      await page.waitForTimeout(500);
      const views = await page.evaluate((d) => [...document.querySelectorAll(`canvas[data-fft-deck="${d}"]`)].map((cv) => {
        const { width: w, height: h } = cv;
        const px = cv.getContext("2d").getImageData(0, 0, w, h).data;
        const ink = (x, y) => px[4 * (y * w + x) + 3] > 0;
        const runs = [];
        for (let x = 0; x < w; x++) if (ink(x, h >> 1)) (x && ink(x - 1, h >> 1) ? runs[runs.length - 1][1]++ : runs.push([x, x + 1]));
        const rows = Array.from({ length: h }, (_, y) => y).filter((y) => runs.some(([a, b]) => ink((a + b) >> 1, y)));
        const gaps = runs.slice(1).map((r, i) => r[0] - runs[i][1]);
        return { bars: runs.length, left: runs[0][0], right: w - runs[runs.length - 1][1], top: rows[0], bottom: h - 1 - rows[rows.length - 1], min: Math.min(...gaps), max: Math.max(...gaps) };
      }), deck);
      assert.equal(views.length, deck === "bauhaus" ? 2 : 1);
      for (const v of views) {
        const info = `${deck} ${JSON.stringify(v)}`;
        assert.ok([216, 180, 144, 120, 108, 96, 72, 64, 56, 48, 40].includes(v.bars), info);
        assert.equal(v.left, v.right, info);
        assert.ok(v.min >= 1 && v.left >= 1 && v.right >= 1 && v.left <= 2 * (opts.deviceScaleFactor > 2 ? 2 : opts.deviceScaleFactor) + 1, info);
        assert.ok(v.top >= v.left && v.bottom >= v.left, info);
      }
    }
    await ctx.close();
  });
}

// Unfolded foldables have fractional widths. A frame takes one; a browser viewport cannot be set to it.
test("a width between 767 and 768 px gets the wide FFT, not the phone one", async () => {
  const css = await readFile(join(root, "css/style.css"), "utf8");
  assert.ok(css.includes("@media (max-width: 767.98px)"));
  assert.ok(css.includes("--gen-viz-w: clamp(262px, calc(100vw - 340px), 560px)"));
  const { ctx, page } = await open("/", { viewport: { width: 767, height: 900 } });
  const width = await page.evaluate(() => document.getElementById("gen-music-viz-btn").getBoundingClientRect().width);
  assert.ok(width > 400, String(width));
  await ctx.close();
});

test("reduced motion: a few quiet updates per second and no panel transition", async () => {
  const { ctx, page } = await open("/", { reducedMotion: "reduce" });
  await page.click("#gen-play-btn");
  await playing(page, "bauhaus");
  const updates = () => page.evaluate(() => new Set(__m.reads).size);
  const n = await updates();
  await page.waitForTimeout(2000);
  const done = (await updates()) - n;
  assert.ok(done >= 2 && done <= 10, `updates in 2 s: ${done}`);
  assert.equal(await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".deck-fft")).transitionDuration)), 0);
  await ctx.close();
});

test("copy: labels in the 32 languages, exact English and Portuguese texts", () => {
  const languages = json("i18n/languages.json");
  assert.equal(languages.length, 32);
  const keys = ["tierUpcoming", "playGaia", "stopGaia", "playClassic", "stopClassic", "playChinese", "stopChinese"];
  const en = json("i18n/en.json");
  const pt = json("i18n/pt-BR.json");
  const catalog = json("data/decks.json").tiers;
  const pamela = catalog.included.find((d) => d.id === "classic");
  const live = [...catalog.included, ...catalog.upcoming].filter((d) => d.liveMusic).map((d) => d.id);
  assert.deepEqual(live.sort(), [...DECKS].sort());
  for (const { code } of languages) {
    const d = json(`i18n/${code}.json`);
    const labels = [d.sound.playLive, d.sound.stopLive, ...keys.map((k) => d.decks[k])];
    assert.ok(labels.every((s) => typeof s === "string" && s.trim()), code);
    assert.equal(new Set(labels).size, labels.length, `${code}: every label is different`);
    if (code !== "en") assert.ok(!labels.some((s) => /\b(Preview the|Pause the|Deck Music)\b/.test(s)), `${code}: English left`);
    if (code !== "en") assert.notEqual(pamela.tagline[code], pamela.tagline.en, code);
    assert.ok(pamela.tagline[code]?.includes("1909"), code);
    const html = readFileSync(join(root, code === "en" ? "" : code.toLowerCase(), "index.html"), "utf8");
    assert.ok(typeof d.decks.tierUpcomingSub === "string" && d.decks.tierUpcomingSub.includes("78"), code + ": additional deck subtitle");
    let platformIndex = -1;
    for (const platform of ["iOS", "Android", "macOS", "Windows"]) {
      const next = d.decks.tierUpcomingSub.indexOf(platform, platformIndex + 1);
      assert.ok(next > platformIndex, code + ": " + platform);
      platformIndex = next;
    }
    // Daily card: the two sentences are two blocks, one per line
    assert.ok(html.includes(`<span data-i18n="daily.subtitle">${d.daily.subtitle}</span> <span data-i18n="daily.subtitleAction">${d.daily.subtitleAction}</span>`), `${code}: daily subtitle`);
    for (const asset of ["css/style.css", "js/audio.js", "js/decks-catalog.js", "js/i18n.js", "js/main.js"]) {
      const version = asset === "js/audio.js" ? "20270102-mys162-v2" : asset === "css/style.css" ? "20270102-mys168d" : asset === "js/decks-catalog.js" ? "20270102-mys168c" : asset === "js/i18n.js" ? "20270102-mys165h" : "20270102-mys173r";
      assert.ok(html.includes(`${asset}?v=${version}`), `${code}: ${asset} version`);
    }
  }
  assert.deepEqual([en.sound.playLive, en.decks.playGaia, en.decks.playClassic, en.decks.playChinese], ["Bauhaus", "Gaia", "Pamela Colman Smith", "Chinese"].map((n) => `Preview the ${n} Deck Music`));
  assert.deepEqual([pt.sound.playLive, pt.decks.playGaia, pt.decks.playClassic, pt.decks.playChinese], ["Bauhaus", "Gaia", "Pamela Colman Smith", "Chinês"].map((n) => `Ouvir prévia da música do baralho ${n}`));
  assert.equal(en.decks.tierIncludedSub, "Ready offline at the moment you install Tecno Tarot.");
  assert.equal(en.decks.tierUpcoming, "First Additional Deck");
  assert.equal(pt.decks.tierUpcoming, "Primeiro Baralho Adicional");
  assert.equal(en.decks.tierUpcomingSub, "Complete 78-card decks, each with its own art and music, available to purchase inside the app for iOS, Android, macOS and Windows.");
  assert.equal(pt.decks.tierUpcomingSub, "Baralhos completos de 78 cartas, com arte e música próprias, que podem ser adquiridos dentro do app para iOS, Android, macOS e Windows.");
  assert.equal(pt.decks.subtitleAdditional, "Baralhos adicionais podem ser adquiridos dentro do app.");
  assert.equal(pamela.tagline.en, "Restored historical public domain plates. Enjoy with original ever-changing music. This deck is also known as Rider–Waite–Smith: the publisher Rider released it in 1909, Arthur Edward Waite conceived its symbolism, and Pamela Colman Smith drew the cards.");
  assert.equal(pamela.tagline["pt-BR"], "Lâminas históricas restauradas, em domínio público. Aproveite com música original em constante transformação. Este baralho também é conhecido como Rider–Waite–Smith: a editora Rider o publicou em 1909, Arthur Edward Waite concebeu seu simbolismo e Pamela Colman Smith desenhou as cartas.");
});

test("audio packs: every listed sample exists and every chapter can play", () => {
  for (const deck of DECKS) {
    const dir = `assets/audio/${BASE[deck]}`;
    const engine = json(`${dir}/engine.json`);
    for (const s of engine.samples) assert.ok(existsSync(join(root, dir, s.file)), `${deck}: ${s.file}`);
    assert.ok(!JSON.stringify(engine).includes("683677"), `${deck}: pencil sample`);
    for (const c of engine.chapters.list) assert.ok(engine.samples.some((s) => !s.chapters || s.chapters.includes(c.id)), `${deck}: ${c.id}`);
  }
});
