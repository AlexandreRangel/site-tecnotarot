// Sparks of the fullscreen FFT against the small ones (MYS-162): js/audio.js in the fake page of audio-harness.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createPage, randomFrom, source } from "./audio-harness.mjs";

// Short strong peaks at random places, three at a time, 80 ms of every 200: silence between them, so no bar rings for long
function peaks() {
  const random = randomFrom(7);
  let slot = -1;
  let at = [];
  return (data, t) => {
    const now = Math.floor(t / 0.2);
    if (now !== slot) {
      slot = now;
      at = [0, 1, 2].map(() => Math.round(5 * Math.pow(250, random())));
    }
    data.fill(0);
    if (t % 0.2 < 0.08) for (const bin of at) data[bin] = 230;
  };
}

const set = (name, value) => (s) => {
  const out = s.replace(new RegExp(`^(    ${name}: )[\\d.]+,`, "m"), `$1${value},`);
  assert.notEqual(out, s, name);
  return out;
};
// Many more births than the site allows, to fill every place there is
const crowded = (densePeaks) => (s) =>
  [["perSecond", 60], ["maxPerSecond", 80], ["tokens", 20], ["reserve", 0], ["cooldownS", 0.01], ["densePeaks", densePeaks]].reduce((x, [k, v]) => set(k, v)(x), s);

async function watch({ full, seconds, edit }) {
  const page = await createPage({ bins: peaks(), edit });
  await page.play(page.top);
  if (full) {
    page.topFft.click();
    assert.equal(page.audio.getState().visualizerFullscreen, true);
  }
  const canvas = full ? page.document.body.children[0].firstChild : page.canvases.bauhaus;
  // A spark is recognized by its size at birth: the part lost since then follows from its opacity
  const sparks = new Map();
  let most = 0;
  let frame = null;
  page.onStep = () => {
    const { sparks: drawn } = canvas.getContext("2d");
    if (drawn === frame) return;
    frame = drawn;
    most = Math.max(most, drawn.length);
    for (const { alpha, size } of drawn) {
      const age = 1 - Math.pow(alpha, 1 / 1.4);
      const key = (size / (1 - 0.25 * age)).toFixed(6);
      if (!sparks.has(key)) sparks.set(key, []);
      sparks.get(key).push([page.now, age]);
    }
  };
  await page.run(seconds, 16);
  // Its own fade time: the fastest pace it ages at is the one of a silent bar
  const fades = [];
  for (const path of sparks.values()) {
    let pace = 0;
    for (let i = 8; i < path.length; i++) pace = Math.max(pace, (path[i][1] - path[i - 8][1]) / (path[i][0] - path[i - 8][0]));
    if (path[path.length - 1][1] > 0.9) fades.push(1 / pace);
  }
  return { most, fades, births: sparks.size };
}

test("SPARKS: the fullscreen block is the only difference", () => {
  const block = source.slice(source.indexOf("const SPARKS = {"), source.indexOf("const STARS = {"));
  for (const line of [/^    max: 18,/m, /^    burst: 3,/m, /^    perSecond: 3,/m, /^    maxPerSecond: 4,/m, /^    tokens: 2,/m, /^    fadeS: 4,/m, /^    fadeCurve: 1\.4,/m, /^    ringingSlowdown: 0\.35,/m]) assert.match(block, line);
  assert.match(block, /fullscreen: \{\s*max: 21,.*\n\s*burst: 3,.*\n\s*fadeExtra: 0\.3 /);
});

test("small FFT: every spark keeps the same 4 s fade", async () => {
  const { fades, most } = await watch({ full: false, seconds: 40 });
  assert.ok(fades.length > 50, `${fades.length} sparks`);
  for (const s of fades) assert.ok(Math.abs(s - 4) < 0.02, `${s} s`);
  assert.ok(most <= 21, String(most));
});

test("fullscreen: each spark has its own fade time, from 100% to 130%, at the same birth rate", async () => {
  const full = await watch({ full: true, seconds: 60 });
  const small = await watch({ full: false, seconds: 60 });
  const { fades } = full;
  assert.ok(fades.length > 80, `${fades.length} sparks`);
  for (const s of fades) assert.ok(s > 3.98 && s < 5.22, `${s} s`);
  const mean = fades.reduce((a, s) => a + s, 0) / fades.length;
  assert.ok(Math.abs(mean - 4.6) < 0.15, `mean ${mean}`);
  for (const third of [4, 4.4, 4.8]) assert.ok(fades.filter((s) => s >= third && s < third + 0.4).length > fades.length / 6, `spread from ${third} s`);
  assert.ok(full.most <= 24, String(full.most));
  assert.ok(Math.abs(full.births / small.births - 1) < 0.2, `births: ${full.births} / ${small.births}`);
});

for (const [full, max, total] of [[false, 18, 21], [true, 21, 24]]) {
  test(`${full ? "fullscreen" : "small FFT"}: up to ${max} sparks, and ${total} while the burst is open`, async () => {
    assert.equal((await watch({ full, seconds: 12, edit: crowded(1e9) })).most, max);
    assert.equal((await watch({ full, seconds: 12, edit: crowded(0) })).most, total);
  });
}
