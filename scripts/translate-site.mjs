#!/usr/bin/env node
/**
 * Tecno Tarot Website i18n Translation Pipeline (Designed for Alexandre's Mac)
 * ---------------------------------------------------------------------------
 * Translates i18n/en.json into the remaining 28 locales using Claude Code CLI
 * (Pass 1: translation + native SEO localization; Pass 2: QA review with a second Anthropic model),
 * preserving exact JSON keys, forbidden-word rules, and brand terminology.
 *
 * Usage (on Mac):
 *   node scripts/translate-site.mjs                       # translate all pending locales
 *   node scripts/translate-site.mjs --incremental         # translate only missing/changed keys (or full if pending)
 *   node scripts/translate-site.mjs --incremental --keys=hero.lead,seo.title
 *   node scripts/translate-site.mjs es fr de ja           # translate specific locales
 *   CONCURRENCY=3 TRANSLATE_MODEL=opus REVIEW_MODEL=sonnet node scripts/translate-site.mjs
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawn, execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const I18N_DIR = resolve(ROOT, "i18n");

const TRANSLATE_MODEL = process.env.TRANSLATE_MODEL || "opus";
const REVIEW_MODEL = process.env.REVIEW_MODEL || "sonnet";
const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";

// Parse CLI args
const args = process.argv.slice(2);
let incremental = false;
let includePt = false;
let concurrency = Math.max(1, parseInt(process.env.CONCURRENCY || "3", 10) || 3);
let explicitKeys = [];
const requestedLocales = [];

for (const arg of args) {
  if (arg === "--incremental") incremental = true;
  else if (arg === "--include-pt") includePt = true;
  else if (arg.startsWith("--concurrency=")) concurrency = Math.max(1, parseInt(arg.split("=")[1], 10) || 3);
  else if (arg.startsWith("--keys=")) explicitKeys = arg.split("=")[1].split(",").map((s) => s.trim()).filter(Boolean);
  else if (!arg.startsWith("--")) requestedLocales.push(arg);
}

const languagesPath = resolve(I18N_DIR, "languages.json");
const languages = JSON.parse(readFileSync(languagesPath, "utf8"));
const enSource = JSON.parse(readFileSync(resolve(I18N_DIR, "en.json"), "utf8"));

// Helpers for nested key diffing / merging
function getPath(obj, path) {
  return path.split(".").reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
}

function setPath(obj, path, val) {
  const parts = path.split(".");
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== "object" || Array.isArray(cur[parts[i]])) {
      cur[parts[i]] = {};
    }
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = val;
}

function collectLeafPaths(obj, prefix = "", out = []) {
  if (Array.isArray(obj)) {
    out.push(prefix);
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      collectLeafPaths(v, prefix ? `${prefix}.${k}` : k, out);
    }
  } else {
    out.push(prefix);
  }
  return out;
}

function detectGitChangedEnKeys() {
  try {
    const prevRaw = execFileSync("git", ["show", "HEAD:i18n/en.json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const prev = JSON.parse(prevRaw);
    const changed = [];
    for (const p of collectLeafPaths(enSource)) {
      if (JSON.stringify(getPath(enSource, p)) !== JSON.stringify(getPath(prev, p))) {
        changed.push(p);
      }
    }
    return changed;
  } catch {
    return [];
  }
}

function reorderLikeTemplate(template, target) {
  if (Array.isArray(template)) {
    return Array.isArray(target) ? target : template;
  }
  if (template && typeof template === "object") {
    const out = {};
    for (const [k, v] of Object.entries(template)) {
      out[k] = target && target[k] !== undefined ? reorderLikeTemplate(v, target[k]) : v;
    }
    return out;
  }
  return target !== undefined ? target : template;
}

function validateParity(template, candidate, prefix = "") {
  if (Array.isArray(template)) {
    if (!Array.isArray(candidate) || candidate.length !== template.length) {
      throw new Error(`Array mismatch at ${prefix}: expected len ${template.length}, got ${Array.isArray(candidate) ? candidate.length : typeof candidate}`);
    }
    for (let i = 0; i < template.length; i++) {
      validateParity(template[i], candidate[i], `${prefix}[${i}]`);
    }
    return;
  }
  if (template && typeof template === "object") {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error(`Object expected at ${prefix}`);
    }
    for (const k of Object.keys(template)) {
      if (candidate[k] === undefined) throw new Error(`Missing key ${prefix ? prefix + "." + k : k}`);
      validateParity(template[k], candidate[k], prefix ? `${prefix}.${k}` : k);
    }
    return;
  }
  if (typeof candidate !== typeof template) {
    throw new Error(`Type mismatch at ${prefix}: expected ${typeof template}, got ${typeof candidate}`);
  }
}

const RULES = `
MANDATORY BRAND, SEO & COPY RULES:
1. BRAND NAMES (keep exact, untranslated): "Tecno Tarot", "Alexandre Rangel", "Quase-Cinema Lab", "Bauhaus". Always write the full name "Pamela Colman Smith", never shortened (or its full transliteration where the language already uses one).
2. URLS (keep exact): alexandrerangel.art.br, quasecinema.org.
3. STRICT FORBIDDEN WORDS — NEVER use these words OR their equivalents/translations in the target language:
   - "authorial" / "autoral" (say "artist's tarot" / "original" instead)
   - "unique" / "único"
   - "first" / "primeiro"
   - "prediction" / "previsão" (tarot here is reflective/contemplative, never fortune-telling/prediction)
   - "destiny" / "destino"
   - "Rider Waite" / "Rider-Waite" (only exception: the exact name "Rider–Waite–Smith", with en dashes, where the English source has it)
   - "pack" (use "deck" / local equivalent for tarot deck)
   - "Dolby" / "Dolby Atmos"
   - "VJ Xorume"
4. NATIVE SEO LOCALIZATION (for the "seo" section when present):
   - Do NOT produce stiff literal translations for seo.title, seo.description, seo.keywords, seo.ogTitle, seo.ogDescription.
   - Use the authentic, natural high-intent search phrases that real users actually type into Google in this language when looking for a free offline tarot app, daily tarot card reading, 3D tarot deck, or meditative/ambient tarot app.
   - Keep seo.title <= 65 characters (or natural equivalent width for CJK/Arabic/Thai).
   - Keep seo.description around 135-160 characters (concise, compelling, zero forbidden words).
   - Provide 8-12 natural, comma-separated local search terms in seo.keywords (always including "Tecno Tarot" and "Alexandre Rangel").
5. FORMATTING & TONE:
   - Preserve line breaks (\n) such as in hero.eyebrow (two-line header).
   - Maintain refined, artistic, minimalist editorial tone suitable for a computational art project.
   - Return ONLY valid JSON with the EXACT same keys and structure as the input JSON. No markdown fences, no commentary.
`.trim();

function runClaude(model, prompt) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(CLAUDE_BIN, ["-p", "--model", model], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", rejectPromise);
    child.on("close", (code) => {
      if (code !== 0) {
        rejectPromise(new Error(`claude (${model}) exited ${code}: ${stderr.slice(0, 500)}`));
      } else {
        resolvePromise(stdout.trim());
      }
    });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

function extractJson(raw) {
  let s = raw.trim();
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  const firstBrace = s.indexOf("{");
  const lastBrace = s.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    s = s.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(s);
}

async function runPassWithRetry(model, prompt, template, label) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const raw = await runClaude(model, prompt);
      const parsed = extractJson(raw);
      validateParity(template, parsed);
      return parsed;
    } catch (err) {
      lastErr = err;
      console.warn(`    [retry ${attempt}/3] ${label}: ${err.message}`);
    }
  }
  throw lastErr;
}

const gitChangedKeys = incremental ? detectGitChangedEnKeys() : [];
if (incremental && gitChangedKeys.length > 0) {
  console.log(`Detected ${gitChangedKeys.length} changed key(s) in i18n/en.json vs HEAD: ${gitChangedKeys.join(", ")}`);
}

const targets = languages.filter((l) => {
  if (l.code === "en") return false;
  if (l.code === "pt-BR" && !includePt && !requestedLocales.includes("pt-BR")) return false;
  if (requestedLocales.length > 0) return requestedLocales.includes(l.code);
  if (incremental) return true;
  return l.status !== "complete";
});

if (targets.length === 0) {
  console.log("No target locales to translate.");
  process.exit(0);
}

console.log(`Starting translation for ${targets.length} locale(s) [mode=${incremental ? "incremental" : "full"}, concurrency=${concurrency}, pass1=${TRANSLATE_MODEL}, pass2=${REVIEW_MODEL}]\n`);

const allEnPaths = collectLeafPaths(enSource);

async function processLocale(lang) {
  const filePath = resolve(I18N_DIR, `${lang.code}.json`);
  let existing = null;
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8"));
      if (parsed && parsed.hero && parsed.nav) existing = parsed;
    } catch {
      existing = null;
    }
  }

  let payloadToTranslate = enSource;
  let isPartial = false;

  if (incremental && existing) {
    const needed = new Set([...explicitKeys, ...gitChangedKeys]);
    for (const p of allEnPaths) {
      const ev = getPath(existing, p);
      const sv = getPath(enSource, p);
      if (ev === undefined || (Array.isArray(sv) && (!Array.isArray(ev) || ev.length !== sv.length))) {
        needed.add(p);
      }
    }
    if (needed.size === 0) {
      console.log(`[skip] [${lang.code}] ${lang.nativeName} — already up to date.`);
      if (lang.status !== "complete") {
        lang.status = "complete";
        writeFileSync(languagesPath, JSON.stringify(languages, null, 2) + "\n", "utf8");
      }
      return { code: lang.code, status: "skipped" };
    }
    if (needed.size < allEnPaths.length * 0.7) {
      isPartial = true;
      payloadToTranslate = {};
      for (const p of needed) {
        const val = getPath(enSource, p);
        if (val !== undefined) setPath(payloadToTranslate, p, val);
      }
    }
  }

  const startMs = Date.now();
  console.log(`==> [${lang.code}] ${lang.nativeName} (${isPartial ? `incremental: ${collectLeafPaths(payloadToTranslate).length} keys` : "full"}) — Pass 1 (${TRANSLATE_MODEL})...`);

  const p1 = `Translate the following website UI & SEO JSON from English into ${lang.nativeName} (BCP-47 locale: ${lang.code}, text direction: ${lang.dir}).

${RULES}

ENGLISH SOURCE JSON:
${JSON.stringify(payloadToTranslate, null, 2)}`;

  const draft = await runPassWithRetry(TRANSLATE_MODEL, p1, payloadToTranslate, `${lang.code} pass1`);

  console.log(`    [${lang.code}] Pass 2 QA review (${REVIEW_MODEL})...`);
  const p2 = `Review and refine this ${lang.nativeName} (${lang.code}) translation against the English source and ALL mandatory rules.
Check carefully:
- Zero forbidden words (or their equivalents in ${lang.nativeName}): authorial, unique, first, prediction, destiny, Rider Waite (except the exact name "Rider–Waite–Smith" where the source has it), pack, Dolby, VJ Xorume.
- Brand names intact: Tecno Tarot, Alexandre Rangel, Quase-Cinema Lab, Bauhaus.
- For "seo" fields (if present): ensure authentic, natural local Google search phrasing for tarot apps in ${lang.nativeName}, good title/description lengths, and no awkward literalism.
- Exact JSON key parity and valid JSON output only (no markdown fences).

${RULES}

ENGLISH SOURCE JSON:
${JSON.stringify(payloadToTranslate, null, 2)}

DRAFT TRANSLATION JSON:
${JSON.stringify(draft, null, 2)}`;

  const reviewed = await runPassWithRetry(REVIEW_MODEL, p2, payloadToTranslate, `${lang.code} pass2`);

  let finalObj;
  if (isPartial && existing) {
    finalObj = structuredClone(existing);
    for (const p of collectLeafPaths(reviewed)) {
      setPath(finalObj, p, getPath(reviewed, p));
    }
    finalObj = reorderLikeTemplate(enSource, finalObj);
  } else {
    finalObj = reorderLikeTemplate(enSource, reviewed);
  }

  validateParity(enSource, finalObj);
  writeFileSync(filePath, JSON.stringify(finalObj, null, 2) + "\n", "utf8");
  lang.status = "complete";
  writeFileSync(languagesPath, JSON.stringify(languages, null, 2) + "\n", "utf8");
  const secs = ((Date.now() - startMs) / 1000).toFixed(1);
  console.log(`[ok] [${lang.code}] ${lang.nativeName} saved in ${secs}s`);
  return { code: lang.code, status: "ok", secs };
}

const results = [];
let idx = 0;

async function worker() {
  while (idx < targets.length) {
    const lang = targets[idx++];
    try {
      const r = await processLocale(lang);
      results.push(r);
    } catch (err) {
      console.error(`[FAIL] [${lang.code}] ${lang.nativeName}: ${err.message}`);
      results.push({ code: lang.code, status: "failed", error: err.message });
    }
  }
}

await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));

const ok = results.filter((r) => r.status === "ok").length;
const skipped = results.filter((r) => r.status === "skipped").length;
const failed = results.filter((r) => r.status === "failed");
console.log(`\nDone: ${ok} translated, ${skipped} skipped, ${failed.length} failed.`);
if (failed.length > 0) {
  console.error("Failed locales:", failed.map((f) => `${f.code} (${f.error})`).join("; "));
  process.exit(1);
}
