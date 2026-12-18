#!/usr/bin/env node
/**
 * Tecno Tarot Website i18n Translation Pipeline (Designed for Alexandre's Mac)
 * ---------------------------------------------------------------------------
 * Translates i18n/en.json into the remaining 28 locales using Claude Code CLI
 * (Pass 1: translation with Opus/Fable; Pass 2: QA review with a second Anthropic model),
 * preserving exact JSON keys, forbidden-word rules, and brand terminology.
 *
 * Usage (on Mac, after approving i18n/en.json):
 *   node scripts/translate-site.mjs                 # translate all pending locales
 *   node scripts/translate-site.mjs es fr de ja     # translate specific locales
 *   TRANSLATE_MODEL=claude-opus-4-6 REVIEW_MODEL=claude-sonnet-4-6 node scripts/translate-site.mjs
 */

import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const I18N_DIR = resolve(ROOT, "i18n");

const TRANSLATE_MODEL = process.env.TRANSLATE_MODEL || "opus";
const REVIEW_MODEL = process.env.REVIEW_MODEL || "sonnet";

const languages = JSON.parse(readFileSync(resolve(I18N_DIR, "languages.json"), "utf8"));
const enSource = JSON.parse(readFileSync(resolve(I18N_DIR, "en.json"), "utf8"));

const requested = process.argv.slice(2);
const targets = languages.filter((l) => {
  if (l.code === "en" || l.code === "pt-BR") return false;
  if (requested.length > 0) return requested.includes(l.code);
  return l.status !== "complete";
});

if (targets.length === 0) {
  console.log("No target locales to translate.");
  process.exit(0);
}

const RULES = `
MANDATORY BRAND & COPY RULES:
- Keep brand names untranslated: "Tecno Tarot", "Alexandre Rangel", "Quase-Cinema Lab", "Bauhaus".
- Keep URLs exact: alexandrerangel.art.br, quasecinema.org.
- NEVER use equivalents of forbidden words: "unique", "first", "prediction", "destiny", "Rider Waite", "pack", "Dolby", "Dolby Atmos", "VJ Xorume".
- Maintain refined, artistic, minimalist editorial tone suitable for a computational art project.
- Return ONLY valid JSON with the EXACT same keys and structure as the English input. No markdown fences.
`.trim();

function runClaude(model, prompt) {
  return execFileSync("claude", ["-p", "--model", model, prompt], {
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  }).trim();
}

function extractJson(raw) {
  const cleaned = raw.replace(/^\`\`\`json\s*/i, "").replace(/\`\`\`\s*$/, "").trim();
  return JSON.parse(cleaned);
}

for (const lang of targets) {
  console.log(`\n==> Translating [${lang.code}] ${lang.nativeName}...`);
  const p1 = `Translate the following website UI JSON from English into ${lang.nativeName} (locale: ${lang.code}).\n\n${RULES}\n\nJSON:\n${JSON.stringify(enSource, null, 2)}`;
  const draftRaw = runClaude(TRANSLATE_MODEL, p1);
  const draft = extractJson(draftRaw);

  console.log(`    Reviewing [${lang.code}] with ${REVIEW_MODEL}...`);
  const p2 = `Review and refine this ${lang.nativeName} (${lang.code}) translation against the English source and rules. Fix any awkward phrasing, tone issues, or forbidden words. Return ONLY the final valid JSON.\n\n${RULES}\n\nENGLISH SOURCE:\n${JSON.stringify(enSource, null, 2)}\n\nDRAFT TRANSLATION:\n${JSON.stringify(draft, null, 2)}`;
  const reviewedRaw = runClaude(REVIEW_MODEL, p2);
  const finalObj = extractJson(reviewedRaw);

  writeFileSync(resolve(I18N_DIR, `${lang.code}.json`), JSON.stringify(finalObj, null, 2) + "\n", "utf8");
  lang.status = "complete";
  writeFileSync(resolve(I18N_DIR, "languages.json"), JSON.stringify(languages, null, 2) + "\n", "utf8");
  console.log(`    Saved i18n/${lang.code}.json`);
}

console.log("\nAll requested translations finished.");
