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
  const out = s.replace(new RegExp(`^(    ${name}: )(?:\\[[^\\]]*\\]|[\\d.]+),`, "m"), `$1${value},`);
  assert.notEqual(out, s, name);
  return out;
};
// Many more births than the site allows, to fill every place there is
const crowded = (densePeaks) => (s) =>
  [["perSecond", "[60, 60]"], ["maxPerSecond", "[80, 80]"], ["tokens", "[20, 20]"], ["reserve", 0], ["cooldownS", 0.01], ["densePeaks", densePeaks]].reduce((x, [k, v]) => set(k, v)(x), s);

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
  for (const line of [/^    max: 24,/m, /^    burst: 3,/m, /^    fadeS: 4,/m, /^    fadeCurve: 1\.4,/m, /^    ringingSlowdown: 0\.35,/m]) assert.match(block, line);
  assert.match(block, /fullscreen: \{\s*max: 27,.*\n\s*burst: 3,.*\n\s*fadeExtra: 0\.3 /);
});

test("small FFT: every spark keeps the same 4 s fade", async () => {
  const { fades, most } = await watch({ full: false, seconds: 40 });
  assert.ok(fades.length > 50, `${fades.length} sparks`);
  for (const s of fades) assert.ok(Math.abs(s - 4) < 0.02, `${s} s`);
  assert.ok(most <= 27, String(most));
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
  assert.ok(full.most <= 30, String(full.most));
  assert.ok(Math.abs(full.births / small.births - 1) < 0.2, `births: ${full.births} / ${small.births}`);
});

for (const [full, max, total] of [[false, 24, 27], [true, 27, 30]]) {
  test(`${full ? "fullscreen" : "small FFT"}: up to ${max} sparks, and ${total} while the burst is open`, async () => {
    assert.equal((await watch({ full, seconds: 12, edit: crowded(1e9) })).most, max);
    assert.equal((await watch({ full, seconds: 12, edit: crowded(0) })).most, total);
  });
}

// A spectrum made of 16 bands: `level` is their height (0..255), and at the times in `hits` all of them jump for 0.12 s
const bands = (level, hits, jump) => (data, t) => {
  data.fill(0);
  const up = hits.some((at) => t >= at && t < at + 0.12) ? jump : 0;
  for (let n = 0; n < 16; n++) {
    const from = Math.round(5 * Math.pow(1.45, n));
    for (let i = from; i < Math.max(from + 1, from * 1.3) && i < data.length; i++) data[i] = level + up - (i - from > 0 ? 6 : 0);
  }
};

// Births per frame, counted where the code makes them (`console` is shared with the fake page)
async function births({ bins, full, seconds }) {
  const born = (console.sparkTest = []);
  const edit = (s) => {
    const out = s.replace("    spark.alive = true;\n", "    spark.alive = true;\n    console.sparkTest.push(ctx.currentTime);\n");
    assert.notEqual(out, s);
    return out;
  };
  const page = await createPage({ bins, edit });
  await page.play(page.top);
  if (full) page.topFft.click();
  await page.run(seconds, 16);
  delete console.sparkTest;
  return born;
}

for (const full of [false, true]) {
  const name = full ? "fullscreen" : "small FFT";
  test(`${name}: every jump of a rich passage throws several sparks, however many came before`, async () => {
    const hits = Array.from({ length: 12 }, (_, n) => 4 + n * 1.5);
    const born = await births({ bins: bands(150, hits, 45), full, seconds: 24 });
    for (const at of hits) {
      const count = born.filter((t) => t >= at && t < at + 0.3).length;
      assert.ok(count >= 2, `${count} sparks at ${at} s`);
    }
  });

  test(`${name}: calm music stays calm, and a sustained sound throws nothing`, async () => {
    const steady = await births({ bins: bands(150, [], 0), full, seconds: 12 });
    assert.ok(steady.filter((t) => t > 4).length === 0, `${steady.length} sparks`);
    const hits = Array.from({ length: 12 }, (_, n) => 4 + n * 1.5);
    const calm = (await births({ bins: bands(40, hits, 24), full, seconds: 24 })).filter((t) => t >= 4).length;
    const rich = (await births({ bins: bands(150, hits, 45), full, seconds: 24 })).filter((t) => t >= 4).length;
    assert.ok(calm / 20 <= 2.5 && calm < rich * 0.75, `calm ${calm}, rich ${rich}`);
  });
}
