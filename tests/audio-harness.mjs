// Runs js/audio.js without a browser: a small fake page, a clock moved by hand and a Web Audio whose AudioParams
// follow the automation rules of the specification. Used by tests/audio-fades.test.mjs and tests/fft-sparks.test.mjs.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const source = readFileSync(join(root, "js/audio.js"), "utf8");

// The same numbers in every run (mulberry32), so a test never depends on luck
export function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Param {
  constructor(ctx, value = 0) { this.ctx = ctx; this.base = value; this.events = []; }
  get value() { return this.at(this.ctx.currentTime); }
  set value(v) { this.base = v; }
  add(event) {
    if (!Number.isFinite(event.t) || event.t < 0 || (event.v !== undefined && !Number.isFinite(event.v))) throw new TypeError(`bad automation ${JSON.stringify(event)}`);
    this.events.push(event);
    this.events.sort((a, b) => a.t - b.t); // stable: same time = order of the calls
    return this;
  }
  setValueAtTime(v, t) { return this.add({ type: "set", v, t }); }
  linearRampToValueAtTime(v, t) { return this.add({ type: "line", v, t }); }
  exponentialRampToValueAtTime(v, t) { return this.add({ type: "exp", v, t }); }
  setValueCurveAtTime(curve, t, d) { return this.add({ type: "curve", v: curve[curve.length - 1], t, d }); }
  setTargetAtTime(v, t) { return this.add({ type: "set", v, t }); }
  cancelScheduledValues(t) { this.events = this.events.filter((e) => e.t < t); return this; }
  at(t) {
    let v = this.base;
    let from = 0;
    for (const e of this.events) {
      if (e.t > t) {
        if (e.type === "line") return v + ((e.v - v) * (t - from)) / (e.t - from);
        if (e.type === "exp") return v * Math.pow(e.v / v, (t - from) / (e.t - from));
        return v;
      }
      v = e.v;
      from = e.t;
    }
    return v;
  }
}

const PARAMS = ["gain", "frequency", "Q", "threshold", "knee", "ratio", "attack", "release", "delayTime", "pan", "playbackRate"];

class Node {
  constructor(ctx, kind) {
    this.ctx = ctx;
    this.kind = kind;
    this.to = new Set();
    for (const name of PARAMS) this[name] = new Param(ctx, name === "gain" ? 1 : 0);
    ctx.nodes.push(this);
  }
  connect(node) { this.to.add(node); return node; }
  disconnect() { this.to.clear(); }
}

class Element {
  constructor(tag, attrs = {}, parent = null) {
    this.tag = tag;
    this.attrs = { ...attrs };
    this.id = attrs.id || "";
    this.parentElement = parent;
    this.children = [];
    this.listeners = {};
    this.style = {};
    this.textContent = "";
    this.isConnected = true;
    this.clientWidth = 400;
    this.clientHeight = 80;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c), contains: (c) => classes.has(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c))
    };
    this.parts = {};
  }
  get firstChild() { return this.children[0]; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
  remove() {}
  focus() {}
  matches() { return false; }
  closest() { return null; }
  querySelector(s) { return this.parts[s] || (this.parts[s] = new Element(s, {}, this)); }
  getBoundingClientRect() { return { width: 1440, height: 900, top: 0, left: 0, right: 1440, bottom: 900 }; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  dispatchEvent(e) { for (const fn of this.listeners[e.type] || []) fn(e); }
  click() { this.dispatchEvent({ type: "click", target: this }); }
  getContext() { return (this.c2d ||= new Canvas2d(this)); }
}

class Canvas2d {
  constructor(canvas) { this.canvas = canvas; this.globalAlpha = 1; this.sparks = []; this.onFrame = null; }
  clearRect() { this.sparks = []; }
  drawImage(sprite, x, y, size) { this.sparks.push({ alpha: this.globalAlpha, size }); }
  createLinearGradient() { return { addColorStop() {} }; }
  createRadialGradient() { return { addColorStop() {} }; }
  scale() {} fillRect() {} fill() {} beginPath() {} rect() {} roundRect() {} arc() {}
}

// edit: changes the source before it runs. bins(data, t): fills the spectrum (0..255) at the time t, in seconds.
// loadMs: how long every download takes. ahead: how many seconds of sound the audio thread has already made.
export async function createPage({ edit = (s) => s, bins = (data) => data.fill(0), loadMs = 20, ahead = 0, seed = 162 } = {}) {
  let ms = 1000;
  let nextId = 1;
  const timers = new Map();
  let frames = [];
  const contexts = [];
  const audios = [];
  const gtags = [];

  class AudioContext extends Element {
    constructor() {
      super("ctx");
      this.born = ms;
      this.nodes = [];
      this.sampleRate = 48000;
      this.state = "suspended";
      this.destination = new Node(this, "destination");
      contexts.push(this);
      for (const kind of ["Gain", "BiquadFilter", "DynamicsCompressor", "WaveShaper", "Convolver", "Delay", "ChannelMerger", "ChannelSplitter", "StereoPanner"]) {
        this[`create${kind}`] = () => new Node(this, kind);
      }
    }
    get currentTime() { return (ms - this.born) / 1000; }
    async resume() { this.state = "running"; }
    createBuffer(channels, length, rate) { const data = new Float32Array(1); return { duration: length / rate, getChannelData: () => data }; }
    async decodeAudioData() { return { duration: 9 }; }
    createMediaElementSource(element) { return Object.assign(new Node(this, "MediaElementSource"), { element }); }
    createAnalyser() {
      const ctx = this;
      return Object.assign(new Node(this, "Analyser"), {
        fftSize: 4096, frequencyBinCount: 2048,
        getByteFrequencyData(data) { bins(data, ctx.currentTime); },
        getFloatTimeDomainData(data) { data.fill(0.1); }
      });
    }
    createBufferSource() {
      const node = new Node(this, "BufferSource");
      node.start = () => { node.started = true; };
      node.stop = (at) => {
        if (at !== undefined) { node.timer = window.setTimeout(() => node.onended?.(), (at - this.currentTime) * 1000); return; }
        window.clearTimeout(node.timer);
        if (!node.stopped) { node.stopped = true; window.setTimeout(() => node.onended?.(), 0); }
      };
      return node;
    }
  }

  class Audio extends Element {
    constructor() { super("audio"); this.paused = true; this.src = ""; audios.push(this); }
    async play() {
      this.paused = false;
      window.setTimeout(() => { if (!this.paused) this.dispatchEvent({ type: "playing" }); }, 300);
    }
    pause() { this.paused = true; this.pausedAt = ms; }
    load() {}
  }

  const deckIds = ["bauhaus", "gaia", "classic", "chinese"];
  const topPlayer = new Element("div", { "data-fft-deck": "bauhaus" });
  const top = new Element("button", { id: "gen-play-btn", "data-music-deck": "bauhaus" });
  const topFft = new Element("button", { id: "gen-music-viz-btn", "data-music-deck": "bauhaus" });
  topFft.parts[".gen-play-icon"] = topFft.parts[".gen-play-text"] = null;
  topFft.querySelector = () => null;
  const cards = Object.fromEntries(deckIds.map((id) => [id, new Element("button", { "data-music-deck": id })]));
  const panels = Object.fromEntries(deckIds.map((id) => [id, new Element("div", { "data-fft-deck": id })]));
  const canvases = Object.fromEntries(deckIds.map((id) => {
    const canvas = new Element("canvas", { "data-fft-deck": id }, panels[id]);
    canvas.closest = () => panels[id];
    return [id, canvas];
  }));
  const slider = Object.assign(new Element("input"), { value: "0.5" });
  slider.matches = (s) => s === ".music-volume";
  const files = ["a", "b"].map((id) => new Element("button", { "data-deck-id": id, "data-audio": `/${id}.m4a`, "data-deck-name": id }));
  const bySelector = {
    "#sound [data-music-deck]": [top, topFft],
    "[data-music-deck]": [top, topFft, ...Object.values(cards)],
    ".music-volume": [slider],
    ".sound-player, .deck-fft": [topPlayer, ...Object.values(panels)],
    ".deck-fft-panel": [],
    "canvas[data-fft-deck]": Object.values(canvases),
    ".deck-audio-btn": files
  };

  const document = new Element("document");
  Object.assign(document, {
    hidden: false, body: new Element("body"), documentElement: new Element("html"), activeElement: null,
    createElement: (tag) => Object.assign(new Element(tag), { clientWidth: 1440, clientHeight: 900 }),
    getElementById: (id) => [top, topFft].find((e) => e.id === id) || null,
    querySelector: () => null,
    querySelectorAll: (s) => bySelector[s] || []
  });

  const window = new Element("window");
  Object.assign(window, {
    window, document, AudioContext, Audio, console, Date, Event: class { constructor(type) { this.type = type; } },
    Path2D: class {}, innerWidth: 1440, innerHeight: 900, scrollX: 0, scrollY: 0, devicePixelRatio: 1, scrollTo() {},
    navigator: { hardwareConcurrency: 4, userAgent: "node" }, history: { state: null, pushState() {}, back() {} },
    performance: { now: () => ms }, getComputedStyle: () => ({}), gtag: (...a) => gtags.push(a),
    setTimeout: (fn, wait = 0) => { timers.set(nextId, { at: ms + Math.max(0, wait), fn, id: nextId }); return nextId++; },
    clearTimeout: (id) => timers.delete(id),
    requestAnimationFrame: (fn) => { frames.push({ id: nextId, fn }); return nextId++; },
    cancelAnimationFrame: (id) => { frames = frames.filter((f) => f.id !== id); },
    fetch: async (url) => {
      await new Promise((done) => window.setTimeout(done, loadMs));
      const json = url.endsWith(".json") ? JSON.parse(readFileSync(join(root, url), "utf8")) : null;
      return { ok: true, json: async () => json, arrayBuffer: async () => new ArrayBuffer(8) };
    }
  });
  vm.createContext(window);
  vm.runInContext("Math", window).random = randomFrom(seed);
  vm.runInContext(edit(source), window);
  const audio = window.TecnoAudio;
  audio.init();
  files.forEach((btn) => btn.addEventListener("click", () => audio.togglePreview(btn.getAttribute("data-audio"), btn)));
  Object.values(cards).forEach((btn) => btn.addEventListener("click", () => audio.toggleDeck(btn.getAttribute("data-music-deck"))));

  const settle = () => new Promise((done) => setImmediate(done)); // lets every pending promise finish
  let lastFrame = 0;
  let onStep = null;
  const page = {
    audio, document, slider, top, topFft, cards, panels, canvases, files, audios, gtags, timers, topPlayer,
    get ctx() { return contexts[0]; },
    get now() { return ms / 1000; },
    set onStep(fn) { onStep = fn; },
    // The gains that feed the user volume: one per session that is alive
    faders() {
      const volume = page.ctx.nodes.find((n) => n.to.has(page.ctx.destination));
      return page.ctx.nodes.filter((n) => n.to.has(volume));
    },
    level: (node) => node.gain.at(page.ctx.currentTime + ahead),
    async run(seconds, stepMs = 4) {
      const end = ms + seconds * 1000;
      while (ms < end - 1e-6) {
        ms += stepMs;
        for (const timer of [...timers.values()].filter((x) => x.at <= ms).sort((a, b) => a.at - b.at || a.id - b.id)) {
          if (timers.delete(timer.id)) timer.fn();
        }
        await settle();
        if (ms - lastFrame >= 16) {
          lastFrame = ms;
          for (const f of frames.splice(0)) f.fn(ms);
        }
        if (onStep) onStep();
      }
    },
    async until(test, seconds = 10) {
      const end = ms + seconds * 1000;
      while (!test()) {
        if (ms > end) throw new Error("timeout");
        await page.run(0.004);
      }
    },
    async play(btn, deck = btn.getAttribute("data-music-deck")) {
      btn.click();
      await page.until(() => audio.getState().playing && audio.getState().deck === deck);
    }
  };
  return page;
}
