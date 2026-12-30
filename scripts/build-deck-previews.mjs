#!/usr/bin/env node
/**
 * Export the web slice of a deck's music pack (engine.json + AAC samples) for the live previews.
 * Rules: docs/dynamic-music-previews.md. Zero dependencies; needs ffmpeg in PATH. Only reads the packs.
 *
 *   node scripts/build-deck-previews.mjs <packs root> [deck ...]
 *   e.g. node scripts/build-deck-previews.mjs "C:/Users/me/TarotMasters/_app_packages" gaia classic chinese
 */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// One chapter per musical theme: the pack has 8 themes, each in two variants ("_1" and "_2").
// Bauhaus samples are lighter, so its 16 chapters stay.
const DECKS = {
  bauhaus: { pack: "bauhaus", out: "bauhaus-live", allChapters: true },
  gaia: { pack: "deusas-da-natureza-3d", out: "gaia-live" },
  classic: { pack: "rws-pam-a", out: "classic-live" },
  chinese: { pack: "chinese", out: "chinese-live" }
};
const keepChapter = (cfg) => (c) => cfg.allChapters || c.id.endsWith("_1");

const TOP_KEYS = [
  "schema", "engine_spec", "engine_spec_minor", "deck", "contentVersion", "tempo_bpm", "beats_per_bar", "max_voices",
  "pan_limit", "key", "tuning", "register", "silence", "variety", "sections", "effects"
];
const SAMPLE_KEYS = [
  "id", "instrument", "file", "root", "pitched", "frames", "sampleRate", "loopStartSample", "loopEndSample", "gainDb", "chapters"
];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] != null).map((k) => [k, o[k]]));

function slice(engine, cfg) {
  const chapters = engine.chapters.list.filter(keepChapter(cfg));
  const ids = new Set(chapters.map((c) => c.id));
  // "card" groups only sound when a card is on the table, so a preview never reaches them.
  const groups = engine.groups
    .filter((g) => g.role !== "card" && (!g.chapters || g.chapters.some((c) => ids.has(c))))
    .map((g) => ({ ...pick(g, ["id", "role", "excludes", "layers"]), ...(g.chapters ? { chapters: g.chapters.filter((c) => ids.has(c)) } : {}) }));
  const used = new Set(groups.flatMap((g) => g.layers.flatMap((l) => l.instruments)));
  const samples = engine.samples
    .filter((s) => used.has(s.instrument) && (!s.chapters || s.chapters.some((c) => ids.has(c))))
    .map((s) => ({
      ...pick(s, SAMPLE_KEYS), file: basename(s.file),
      ...(s.chapters ? { chapters: s.chapters.filter((c) => ids.has(c)) } : {})
    }));
  const insts = new Set(samples.map((s) => s.instrument));
  return {
    ...pick(engine, TOP_KEYS),
    scales: pick(engine.scales, [engine.key.mode]),
    chapters: { ...pick(engine.chapters, ["length_s", "crossfade_s"]), list: chapters },
    groups,
    instruments: pick(engine.instruments, [...insts]),
    samples
  };
}

async function convert(src, dst) {
  // Same recipe as the Bauhaus samples: AAC-LC, 128 kbps target, 48 kHz, original channels, no metadata, faststart.
  await run("ffmpeg", ["-v", "error", "-y", "-i", src, "-vn", "-map_metadata", "-1", "-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-movflags", "+faststart", dst]);
}

async function exportDeck(root, id) {
  const cfg = DECKS[id];
  const src = resolve(root, cfg.pack, "music");
  const out = resolve(ROOT, "assets/audio", cfg.out);
  const engine = slice(JSON.parse(readFileSync(resolve(src, "engine.json"), "utf8")), cfg);
  mkdirSync(out, { recursive: true });
  const wanted = new Set(["engine.json", ...engine.samples.map((s) => s.file)]);
  for (const f of readdirSync(out)) if (!wanted.has(f)) rmSync(resolve(out, f));
  const queue = engine.samples.map((s) => s.file);
  const worker = async () => {
    for (let f = queue.shift(); f; f = queue.shift()) await convert(resolve(src, "samples", f), resolve(out, f));
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(6, availableParallelism() >> 1)) }, worker));
  writeFileSync(resolve(out, "engine.json"), JSON.stringify(engine), "utf8");
  const bytes = [...wanted].reduce((n, f) => n + statSync(resolve(out, f)).size, 0);
  console.log(`${id}: contentVersion ${engine.contentVersion}, ${engine.chapters.list.length} chapters, ${engine.samples.length} samples, ${(bytes / 1e6).toFixed(2)} MB`);
}

const [root, ...ids] = process.argv.slice(2);
if (!root || !existsSync(root)) {
  console.error("Usage: node scripts/build-deck-previews.mjs <packs root> [bauhaus gaia classic chinese]");
  process.exit(1);
}
for (const id of ids.length ? ids : Object.keys(DECKS)) {
  if (!DECKS[id]) throw new Error(`Unknown deck: ${id}`);
  await exportDeck(root, id);
}
