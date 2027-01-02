// Play and pause fades (MYS-162): js/audio.js in the fake page of audio-harness.mjs, no browser needed.
import test from "node:test";
import assert from "node:assert/strict";
import { createPage, source } from "./audio-harness.mjs";

const near = (value, expected, by, label) => assert.ok(Math.abs(value - expected) <= by, `${label}: ${value}, expected ${expected} +- ${by}`);
const pressed = (btn) => btn.getAttribute("aria-pressed");
const only = (page, node, label) => assert.ok(page.faders().length === 1 && page.faders()[0] === node, label || "one player, the same one");
const buffers = (page) => page.ctx.nodes.filter((n) => n.kind === "BufferSource" && n.started);

// Largest change of a gain between two steps of 4 ms, over everything that runs until stop() is called.
// A 2 s ramp moves 0.002 per step: anything well above is a click.
function watchSteps(page) {
  const last = new Map(page.faders().map((node) => [node, page.level(node)]));
  let worst = 0;
  page.onStep = () => {
    for (const node of page.faders()) {
      const level = page.level(node);
      if (last.has(node)) worst = Math.max(worst, Math.abs(level - last.get(node)));
      else worst = Math.max(worst, level); // a new player starts from silence
      last.set(node, level);
    }
  };
  return () => { page.onStep = null; return worst; };
}

test("pause: the button changes at once, the sound takes 2 s to fade and only then the session ends", async () => {
  const page = await createPage();
  const { top, topFft, cards } = page;
  await page.play(top);
  await page.run(3);
  const [fader] = page.faders();
  assert.equal(page.level(fader), 1);
  assert.deepEqual([top, topFft, cards.bauhaus].map(pressed), ["true", "true", "true"]);

  const worst = watchSteps(page);
  top.click();
  assert.deepEqual([top, topFft, cards.bauhaus].map(pressed), ["false", "false", "false"]);
  assert.equal(top.classList.contains("is-playing"), false);
  assert.equal(page.audio.getState().playing, false);
  await page.run(1);
  near(page.level(fader), 0.5, 0.03, "half way");
  assert.ok(buffers(page).some((n) => !n.stopped), "still sounding");
  assert.equal(page.topPlayer.classList.contains("is-visible"), true, "the FFT follows the sound down");
  await page.run(0.95);
  assert.ok(page.level(fader) > 0 && page.faders().length === 1, "alive until the end of the fade");
  await page.run(0.05);
  assert.equal(page.level(fader), 0);
  await page.run(0.1);
  assert.equal(page.faders().length, 0, "disconnected");
  assert.equal(page.topPlayer.classList.contains("is-visible"), false);
  assert.ok(worst() < 0.004, "no gain jump");
  const notes = buffers(page).length;
  await page.run(5);
  assert.equal(buffers(page).length, notes, "nothing is composed any more");
  assert.ok(buffers(page).every((n) => n.to.size === 0), "every note is disconnected");
  assert.equal(page.timers.size, 0, "no timer left");
  assert.equal(page.audio.getState().visualizerRunning, false);
});

test("play starts from silence and takes 2 s, also after a finished pause", async () => {
  const page = await createPage();
  for (let n = 0; n < 2; n++) {
    await page.play(page.cards.gaia);
    const [fader] = page.faders();
    near(page.level(fader), 0, 0.01, "start");
    await page.run(1);
    near(page.level(fader), 0.5, 0.03, "half way");
    await page.run(1.07);
    assert.equal(page.level(fader), 1);
    page.cards.gaia.click();
    await page.run(2.2);
    assert.equal(page.faders().length, 0);
  }
});

for (const ahead of [0, 0.03]) {
  test(`play during the fade-out goes on with the same session, without a step (audio thread ${ahead * 1000} ms ahead)`, async () => {
    const page = await createPage({ ahead });
    const { top, cards } = page;
    await page.play(top);
    await page.run(3);
    const [fader] = page.faders();
    const plays = page.gtags.length;
    const worst = watchSteps(page);
    top.click();
    await page.run(1.5);
    near(page.level(fader), 0.25, 0.04, "when play is pressed");
    cards.bauhaus.click();
    assert.deepEqual([pressed(top), pressed(cards.bauhaus)], ["true", "true"]);
    assert.equal(page.audio.getState().playing, true, "no loading");
    await page.run(0.3);
    assert.ok(page.level(fader) > 0.3, "already going up");
    await page.run(1.3);
    assert.equal(page.level(fader), 1);
    await page.run(4); // a stale timer would have ended it
    only(page, fader);
    assert.equal(page.level(fader), 1);
    assert.equal(page.gtags.length, plays, "the same play goes on");

    // Impatient clicks: an odd number of them pauses
    for (let i = 0; i < 9; i++) { top.click(); await page.run(0.14); }
    assert.equal(pressed(top), "false");
    only(page, fader, "never a second copy");
    await page.run(2.1);
    assert.equal(page.faders().length, 0);
    assert.ok(worst() < 0.004, "no gain jump");
  });
}

test("another deck: the previous one fades out for 2 s, and going back to it resumes it", async () => {
  const page = await createPage();
  const { cards, audio } = page;
  await page.play(cards.gaia);
  await page.run(3);
  const [gaia] = page.faders();
  const worst = watchSteps(page);
  await page.play(cards.classic);
  assert.deepEqual([pressed(cards.gaia), pressed(cards.classic)], ["false", "true"]);
  await page.run(0.5);
  const classic = page.faders().find((n) => n !== gaia);
  assert.ok(page.level(gaia) > 0.5 && page.level(classic) > 0.1, "both are heard");
  assert.deepEqual(Object.keys(page.panels).filter((id) => page.panels[id].classList.contains("is-visible")), ["classic"]);

  cards.gaia.click(); // back while it fades: no download, no new session
  assert.deepEqual([audio.getState().deck, audio.getState().playing], ["gaia", true]);
  assert.ok(audio.getState().loadedSamples > 0, "with its own samples");
  await page.run(1);
  assert.equal(page.level(gaia), 1);
  await page.run(1.2);
  only(page, gaia, "the other one has ended");

  // Through all the decks, faster than they load
  for (const id of ["chinese", "classic", "bauhaus", "gaia", "classic"]) { cards[id].click(); await page.run(0.05); }
  await page.until(() => audio.getState().playing);
  await page.run(2.3);
  assert.equal(audio.getState().deck, "classic");
  assert.equal(page.faders().length, 1);
  assert.ok(worst() < 0.004, "no gain jump");
  assert.deepEqual(Object.values(cards).map(pressed), ["false", "false", "true", "false"]);
});

test("a click while loading cancels it at once", async () => {
  const page = await createPage({ loadMs: 400 });
  page.top.click();
  assert.equal(page.top.getAttribute("aria-busy"), "true");
  await page.run(0.5);
  page.top.click();
  assert.equal(page.top.getAttribute("aria-busy"), "false");
  await page.run(3);
  assert.equal(page.faders().length, 0);
  assert.equal(buffers(page).length, 0);
});

test("the user volume is another gain: it moves during a fade without touching it", async () => {
  const page = await createPage();
  await page.play(page.top);
  await page.run(3);
  const [fader] = page.faders();
  page.top.click();
  await page.run(1);
  page.slider.value = "0.2";
  page.document.dispatchEvent({ type: "input", target: page.slider });
  const volume = [...fader.to][0];
  await page.run(0.02);
  assert.equal(volume.gain.value, 0.2);
  near(page.level(fader), 0.49, 0.03, "the fade goes on");
});

test("static previews: same fades, crossing, resuming and natural end", async () => {
  const page = await createPage();
  const [a, b] = page.files;
  a.click();
  assert.equal(pressed(a), "true");
  await page.run(0.2);
  const [faderA] = page.faders();
  assert.equal(page.level(faderA), 0, "silent until the file sounds");
  await page.run(2.2);
  assert.equal(page.level(faderA), 1);
  const worst = watchSteps(page);

  b.click();
  assert.deepEqual([pressed(a), pressed(b)], ["false", "true"]);
  await page.run(1);
  assert.equal(page.audios[0].paused, false, "the first one is still fading");
  near(page.level(faderA), 0.5, 0.03, "half way");
  a.click();
  assert.equal(page.audios.length, 2, "resumed, not loaded again");
  await page.run(1.2);
  assert.equal(page.level(faderA), 1);
  await page.run(1);
  assert.deepEqual(page.audios.map((x) => x.paused), [false, true]);
  only(page, faderA);

  a.click();
  assert.equal(pressed(a), "false");
  await page.run(1.9);
  assert.equal(page.audios[0].paused, false);
  await page.run(0.2);
  assert.equal(page.audios[0].paused, true);
  assert.equal(page.faders().length, 0);
  assert.ok(worst() < 0.004, "no gain jump");

  b.click();
  await page.run(1);
  page.audios[2].dispatchEvent({ type: "ended" });
  assert.equal(pressed(b), "false", "a file that ends just ends");
  assert.equal(page.faders().length, 0);

  // A deck takes over from a file
  a.click();
  await page.run(3);
  await page.play(page.cards.gaia);
  assert.equal(pressed(a), "false");
  await page.run(2.2);
  assert.equal(page.audios[3].paused, true);
  assert.equal(page.faders().length, 1);
});

test("one place for the fade times", () => {
  assert.match(source, /const PLAY_FADE = \{\s*outS: 2,.*\n\s*inS: 2,/);
  assert.doesNotMatch(source, /STOP_FADE_S/);
});
