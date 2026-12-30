// Runs the real js/starfield.js on a fake canvas with a fake clock and checks the motion of the page
// stars: app direction and layers, size -> speed, no visible jump, one loop, pause, reduced motion.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const source = read("js/starfield.js");
const languages = JSON.parse(read("i18n/languages.json"));

// Small deterministic generator so a failure can be reproduced.
function mulberry(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function load({ width = 1440, height = 900, reduced = false, seed = 1 } = {}) {
  const listeners = {};
  const on = (name, fn) => (listeners[name] ||= []).push(fn);
  const pending = new Map();
  let nextId = 1;
  let now = 5000;
  let arcs = [];
  const frames = []; // one entry per clearRect: [{ x, y, r, alpha, col }] of the discs drawn
  const ctx = {
    globalAlpha: 1,
    fillStyle: "",
    setTransform() {},
    beginPath() {},
    clearRect() { arcs = []; frames.push(arcs); },
    arc(x, y, r) { arcs.push({ x, y, r, alpha: this.globalAlpha, col: this.fillStyle }); },
    fill() {},
  };
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const motion = { matches: reduced, addEventListener: (_n, fn) => on("motion", fn) };
  const math = Object.create(Math, { random: { value: mulberry(seed) } });
  const window = { innerWidth: width, innerHeight: height, devicePixelRatio: 1, matchMedia: () => motion, addEventListener: on };
  const document = { hidden: false, getElementById: (id) => (id === "starfield" ? canvas : null), addEventListener: on };
  vm.runInNewContext(source, {
    window,
    document,
    Math: math,
    requestAnimationFrame(fn) { pending.set(nextId, fn); return nextId++; },
    cancelAnimationFrame(id) { pending.delete(id); },
  });
  const fire = (name) => (listeners[name] || []).forEach((fn) => fn());
  return {
    window, document, motion, pending, frames, fire,
    get stars() { return cores(frames.at(-1)); },
    get discs() { return frames.at(-1); },
    tick(ms = 1000 / 30) {
      now += ms;
      const due = [...pending.values()];
      pending.clear();
      due.forEach((fn) => fn(now));
    },
    resize(w, h) { window.innerWidth = w; window.innerHeight = h; fire("resize"); },
  };
}

// The core is the last disc of each star (a halo star draws radius x 3.2, x 2 and x 1.12).
const cores = (discs) => discs.filter((_d, i) => {
  const next = discs[i + 1];
  return !next || next.x !== discs[i].x || next.y !== discs[i].y;
}).map((d) => ({ ...d, size: d.r / 1.12 }));
const bySize = (stars) => new Map(stars.map((s) => [s.size, s]));

test("larger stars are nearer: faster, left to right; smaller ones slower, right to left (as in the app)", () => {
  const sky = load();
  sky.tick();
  const from = bySize(sky.stars);
  for (let i = 0; i < 30; i++) sky.tick();
  const moved = sky.stars.filter((s) => from.has(s.size))
    .map((s) => ({ size: s.size, v: s.x - from.get(s.size).x }))
    .filter((s) => Math.abs(s.v) < 100)
    .sort((a, b) => a.size - b.size);
  assert.ok(moved.length > 40);
  moved.forEach((s, i) => {
    if (i) assert.ok(Math.abs(s.v) > Math.abs(moved[i - 1].v), "speed grows with size");
    const front = s.size >= 0.35 + 1.35 * 0.45;
    assert.equal(s.v > 0, front, `size ${s.size}`);
    const [min, max] = front ? [10, 16] : [5, 9];
    assert.ok(Math.abs(s.v) >= min - 0.01 && Math.abs(s.v) <= max + 0.01, `${s.v} px/s`);
  });
  assert.ok(moved.some((s) => s.v > 0) && moved.some((s) => s.v < 0));
});

test("no star appears, vanishes or jumps on screen, halo included, in ten minutes", () => {
  for (const [width, height] of [[1440, 900], [390, 664]]) {
    const sky = load({ width, height });
    sky.tick();
    let before = bySize(sky.stars);
    let changes = 0;
    const seen = (s) => {
      const halo = s.size >= 0.9 ? s.size * 3.2 : s.size * 1.12;
      return s.x + halo > 1 && s.x - halo < width - 1 && s.y + halo > 1 && s.y - halo < height - 1;
    };
    for (let i = 0; i < 6000; i++) {
      sky.tick(100);
      const after = bySize(sky.stars);
      for (const [size, s] of after) {
        const old = before.get(size);
        if (old && Math.hypot(s.x - old.x, s.y - old.y) < 3) continue;
        changes++;
        assert.ok(!seen(s), `entered on screen at ${s.x},${s.y}`);
        if (old) assert.ok(!seen(old), `left on screen at ${old.x},${old.y}`);
      }
      for (const [size, s] of before) if (!after.has(size)) assert.ok(!seen(s), `vanished at ${s.x},${s.y}`);
      before = after;
    }
    assert.ok(changes > 20, "stars did go around");
  }
});

test("density stays at the site's own count, evenly spread, now and much later", () => {
  for (const [width, height, count] of [[1440, 900, 81], [1920, 1080, 95], [390, 664, 36]]) {
    let start = 0, later = 0, left = 0, top = 0;
    const runs = 60;
    const visible = (s) => s.x >= 0 && s.x <= width && s.y >= 0 && s.y <= height;
    for (let seed = 1; seed <= runs; seed++) {
      const sky = load({ width, height, seed });
      start += sky.stars.filter(visible).length;
      for (let i = 0; i < 600; i++) sky.tick(100);
      const stars = sky.stars.filter(visible);
      later += stars.length;
      left += stars.filter((s) => s.x < width / 2).length;
      top += stars.filter((s) => s.y < height / 2).length;
    }
    for (const total of [start, later]) assert.ok(Math.abs(total / runs / count - 1) < 0.05, `${width}: ${total / runs} for ${count}`);
    for (const half of [left, top]) assert.ok(Math.abs(half / later - 0.5) < 0.04, `${width}: ${half / later}`);
  }
});

test("look and pulse are unchanged: colours, halo discs and brightness range", () => {
  const sky = load();
  const range = new Map();
  for (let i = 0; i < 150; i++) {
    sky.tick();
    for (const s of sky.stars) {
      const r = range.get(s.size) || [1, 0];
      range.set(s.size, [Math.min(r[0], s.alpha), Math.max(r[1], s.alpha)]);
    }
  }
  assert.deepEqual([...new Set(sky.stars.map((s) => s.col))].sort(), ["#C79EFF", "#F4E8C8", "#FFC14D", "#FFEBA0"]);
  for (const s of sky.stars) {
    const own = sky.discs.filter((d) => d.x === s.x && d.y === s.y).map((d) => +(d.r / s.size).toFixed(2));
    assert.deepEqual(own, s.size >= 0.9 ? [3.2, 2, 1.12] : [1.12]);
  }
  const depth = [...range.values()].map(([min, max]) => min / max).sort((a, b) => a - b);
  assert.ok(Math.abs(depth[depth.length >> 1] - 0.5) < 0.05, "pulse goes from half to full brightness");
});

test("one loop only: resizing, hiding and showing never stack frames", () => {
  const sky = load();
  assert.equal(sky.pending.size, 1);
  for (let i = 0; i < 10; i++) {
    sky.resize(1000 + i * 40, 700);
    sky.tick();
    assert.equal(sky.pending.size, 1);
  }
  sky.document.hidden = true;
  sky.fire("visibilitychange");
  sky.fire("visibilitychange");
  assert.equal(sky.pending.size, 0);
  sky.resize(900, 700);
  assert.equal(sky.pending.size, 0, "resize does not wake a hidden tab");
  const before = bySize(sky.stars);
  sky.document.hidden = false;
  sky.fire("visibilitychange");
  sky.fire("visibilitychange");
  assert.equal(sky.pending.size, 1);
  sky.tick(3600000);
  sky.tick();
  for (const s of sky.stars) if (before.has(s.size)) assert.ok(Math.abs(s.x - before.get(s.size).x) < 1, "resumes where it stopped");
});

test("30 Hz on 60, 90 and 120 Hz displays", () => {
  for (const hz of [60, 90, 120]) {
    const sky = load();
    const drawn = sky.frames.length;
    for (let i = 0; i < hz * 2; i++) sky.tick(1000 / hz);
    assert.ok(Math.abs(sky.frames.length - drawn - 60) <= 1, `${hz}: ${sky.frames.length - drawn}`);
  }
});

test("mobile address bar: the sky stays still and the new strip is filled", () => {
  let extra = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const sky = load({ width: 390, height: 664, seed });
    for (let i = 0; i < 20; i++) sky.tick();
    const before = bySize(sky.stars);
    sky.resize(390, 744);
    const after = bySize(sky.stars);
    for (const [size, s] of before) {
      assert.equal(after.get(size).x, s.x);
      assert.equal(after.get(size).y, s.y);
    }
    for (const [size, s] of after) if (!before.has(size)) assert.ok(s.y > 664, "only below the old edge");
    extra += [...after.values()].filter((s) => s.y > 664 && s.y <= 744).length;
    sky.resize(390, 664);
    sky.resize(390, 744);
    assert.equal(sky.stars.length, after.size, "going back and forth adds nothing");
  }
  assert.ok(Math.abs(extra / 40 - (36 * 80) / 664) < 1, `${extra / 40}`);
});

test("reduced motion: static stars, no loop, and it follows the setting live", () => {
  const sky = load({ reduced: true });
  assert.equal(sky.pending.size, 0);
  assert.ok(sky.stars.length > 40);
  sky.resize(1000, 700);
  assert.equal(sky.pending.size, 0);
  sky.motion.matches = false;
  sky.fire("motion");
  assert.equal(sky.pending.size, 1);
  sky.motion.matches = true;
  sky.fire("motion");
  assert.equal(sky.pending.size, 0);
});

test("the 96 pages with the starfield load this version, and so does the generator", () => {
  const tag = '<script src="/js/starfield.js?v=20261230-mys141" defer></script>';
  assert.equal(languages.length, 32);
  for (const { code } of languages) {
    const base = code === "en" ? "" : `${code.toLowerCase()}/`;
    for (const page of ["", "privacy/", "support/"]) {
      const html = read(`${base}${page}index.html`);
      assert.equal(html.split('<canvas id="starfield"').length, 2, `${base}${page}`);
      assert.equal(html.split("/js/starfield.js").length, 2, `${base}${page}`);
      assert.ok(html.includes(tag), `${base}${page}`);
    }
  }
  assert.ok(read("scripts/build-legal-pages.mjs").includes(tag));
});
