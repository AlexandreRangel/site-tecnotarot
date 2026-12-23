#!/usr/bin/env node
/**
 * Automated SEO & i18n Integrity Audit across all 30 locales, 30 HTML files, and sitemap.xml
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");

const languages = JSON.parse(readFileSync(resolve(ROOT, "i18n/languages.json"), "utf8"));
const enDict = JSON.parse(readFileSync(resolve(ROOT, "i18n/en.json"), "utf8"));

function collectKeys(obj, prefix = "", out = []) {
  if (Array.isArray(obj)) {
    out.push(`${prefix}[len=${obj.length}]`);
  } else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) collectKeys(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.push(prefix);
  }
  return out;
}

const enKeys = collectKeys(enDict);
const errors = [];
const titlesSeen = new Map();
const descsSeen = new Map();

const FORBIDDEN_EN_PT = /\b(authorial|autoral|unique|único|única|first|primeiro|primeira|prediction|previsão|previsões|destiny|destino|rider[- ]waite|pack|packs|dolby|vj xorume)\b/gi;
const BRAND_FORBIDDEN_ALL = /\b(rider[- ]waite|dolby|vj xorume)\b/gi;

for (const lang of languages) {
  const jsonPath = resolve(ROOT, `i18n/${lang.code}.json`);
  if (!existsSync(jsonPath)) {
    errors.push(`Missing JSON: i18n/${lang.code}.json`);
    continue;
  }
  const dict = JSON.parse(readFileSync(jsonPath, "utf8"));
  const keys = collectKeys(dict);
  const missing = enKeys.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !enKeys.includes(k));
  if (missing.length || extra.length) {
    errors.push(`[${lang.code}] Key parity mismatch: missing=${missing.length}, extra=${extra.length}`);
  }

  // "First name" is the standard form-field label (waitlist), not a marketing claim; exempt only that phrase.
  const rawText = JSON.stringify(dict).replace(/\bfirst([- ])name\b/gi, "given$1name");
  if (lang.code === "en" || lang.code === "pt-BR") {
    const m = rawText.match(FORBIDDEN_EN_PT);
    if (m) errors.push(`[${lang.code}] Forbidden word(s): ${[...new Set(m)].join(", ")}`);
  } else {
    const m = rawText.match(BRAND_FORBIDDEN_ALL);
    if (m) errors.push(`[${lang.code}] Forbidden brand term(s): ${[...new Set(m)].join(", ")}`);
  }

  // Brand integrity checks
  for (const brand of ["Tecno Tarot", "Alexandre Rangel", "Quase-Cinema Lab"]) {
    if (!rawText.includes(brand)) errors.push(`[${lang.code}] Missing brand name: ${brand}`);
  }

  // HTML checks
  const htmlPath = lang.code === "en" ? resolve(ROOT, "index.html") : resolve(ROOT, lang.code.toLowerCase(), "index.html");
  if (!existsSync(htmlPath)) {
    errors.push(`Missing HTML: ${htmlPath}`);
    continue;
  }
  const html = readFileSync(htmlPath, "utf8");
  const expectedUrl = lang.code === "en" ? "https://tecnotarot.com/" : `https://tecnotarot.com/${lang.code.toLowerCase()}/`;

  if (!html.includes(`<html lang="${lang.code}" dir="${lang.dir}">`)) {
    errors.push(`[${lang.code}] Wrong <html> lang/dir attribute`);
  }
  if (!html.includes(`<link rel="canonical" href="${expectedUrl}">`)) {
    errors.push(`[${lang.code}] Missing self-referencing canonical: ${expectedUrl}`);
  }
  const hreflangs = html.match(/<link rel="alternate" hreflang="[^"]+" href="[^"]+">/g) || [];
  if (hreflangs.length !== languages.length + 1) {
    errors.push(`[${lang.code}] Expected ${languages.length + 1} hreflang tags, got ${hreflangs.length}`);
  }
  if (!html.includes('hreflang="x-default" href="https://tecnotarot.com/"')) {
    errors.push(`[${lang.code}] Missing x-default hreflang`);
  }

  const titleMatch = html.match(/<title>([^<]+)<\/title>/);
  const descMatch = html.match(/<meta name="description" content="([^"]+)">/);
  if (!titleMatch) errors.push(`[${lang.code}] Missing <title>`);
  else {
    const tv = titleMatch[1];
    if (titlesSeen.has(tv)) errors.push(`[${lang.code}] Duplicate <title> with [${titlesSeen.get(tv)}]: ${tv}`);
    titlesSeen.set(tv, lang.code);
  }
  if (!descMatch) errors.push(`[${lang.code}] Missing meta description`);
  else {
    const dv = descMatch[1];
    if (descsSeen.has(dv)) errors.push(`[${lang.code}] Duplicate meta description with [${descsSeen.get(dv)}]`);
    descsSeen.set(dv, lang.code);
  }
}

// Sitemap checks
const sitemap = readFileSync(resolve(ROOT, "sitemap.xml"), "utf8");
const urlBlocks = sitemap.match(/<url>[\s\S]*?<\/url>/g) || [];
if (urlBlocks.length !== languages.length * 3) {
  errors.push(`sitemap.xml: expected ${languages.length * 3} <url> entries, got ${urlBlocks.length}`);
}
const locs = (sitemap.match(/<loc>([^<]+)<\/loc>/g) || []).map((s) => s.replace(/<\/?loc>/g, ""));
const uniqueLocs = new Set(locs);
if (uniqueLocs.size !== locs.length) {
  errors.push(`sitemap.xml: duplicate <loc> entries found!`);
}


// Localized Privacy + Support pages (MYS-75): canonical, hreflang set, lang/dir, home links, forbidden terms
const legalSlug = (code) => (code === "en" ? "" : code.toLowerCase());
const legalPath = (code, kind) => (code === "en" ? `/${kind}/` : `/${legalSlug(code)}/${kind}/`);
const LEGAL_FORBIDDEN = /generativ|генератив|\bauthorial\b|\bautor(?:al|ais)\b|\bunique\b|\búnic[oa]s?\b|\bfirst\b|\bprimeir[oa]s?\b|prediction|previs(?:ão|ões)|\bdestiny\b|\bdestino\b|rider[- ]waite|\bpacks?\b|dolby|vj xorume|cc0/gi;
let legalPages = 0;
for (const kind of ["privacy", "support"]) {
  for (const lang of languages) {
    const fp = resolve(ROOT, "." + legalPath(lang.code, kind), "index.html");
    if (!existsSync(fp)) {
      errors.push(`Missing legal page: ${legalPath(lang.code, kind)}`);
      continue;
    }
    legalPages++;
    const html = readFileSync(fp, "utf8");
    const expected = `https://tecnotarot.com${legalPath(lang.code, kind)}`;
    if (!html.includes(`<link rel="canonical" href="${expected}">`)) errors.push(`[${lang.code}/${kind}] Missing canonical ${expected}`);
    const hl = html.match(/<link rel="alternate" hreflang="[^"]+" href="[^"]+">/g) || [];
    if (hl.length !== languages.length + 1) errors.push(`[${lang.code}/${kind}] Expected ${languages.length + 1} hreflang tags, got ${hl.length}`);
    for (const other of languages) {
      if (!html.includes(`hreflang="${other.code}" href="https://tecnotarot.com${legalPath(other.code, kind)}"`)) errors.push(`[${lang.code}/${kind}] Missing hreflang ${other.code}`);
    }
    if (!html.includes(`hreflang="x-default" href="https://tecnotarot.com/${kind}/"`)) errors.push(`[${lang.code}/${kind}] Missing x-default`);
    if (lang.code !== "en" && !html.includes(`<html lang="${lang.code}" dir="${lang.dir}">`)) errors.push(`[${lang.code}/${kind}] Wrong lang/dir`);
    if (lang.code !== "en") {
      const home = lang.code === "en" ? "/" : `/${legalSlug(lang.code)}/`;
      const homeLinks = (html.match(new RegExp(`href="${home}"`, "g")) || []).length;
      if (homeLinks < 3) errors.push(`[${lang.code}/${kind}] Logo/back/footer should link to ${home} (found ${homeLinks})`);
    }
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, " ");
    const fm = visible.match(LEGAL_FORBIDDEN);
    if (fm) errors.push(`[${lang.code}/${kind}] Forbidden term(s): ${[...new Set(fm)].join(", ")}`);
    if (!locs.includes(expected)) errors.push(`sitemap.xml: missing ${expected}`);
  }
}
// Home pages: privacy/support links point to the same language
for (const lang of languages) {
  const fp = lang.code === "en" ? resolve(ROOT, "index.html") : resolve(ROOT, legalSlug(lang.code), "index.html");
  const html = readFileSync(fp, "utf8");
  for (const kind of ["privacy", "support"]) {
    const links = [...html.matchAll(new RegExp(`href="(/[^"]*${kind}/)"`, "g"))].map((m) => m[1]);
    if (!links.length || links.some((h) => h !== legalPath(lang.code, kind))) errors.push(`[home ${lang.code}] ${kind} links not localized: ${links.join(" ")}`);
  }
}

console.log(`Audited ${languages.length} locales, ${languages.length} HTML pages, ${legalPages} privacy/support pages, and sitemap.xml (${urlBlocks.length} URLs).`);
if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(" -", e);
  process.exit(1);
}
console.log("ALL CHECKS PASSED (0 errors)!");
