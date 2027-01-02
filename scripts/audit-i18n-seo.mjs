#!/usr/bin/env node
/**
 * Automated SEO & i18n Integrity Audit across all 32 locales, 32 HTML files, and sitemap.xml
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

const isPt = (code) => code === "pt-BR" || code === "pt-PT";
// Regional siblings must be their own text, never a copy of each other.
const REGIONAL_PAIRS = [["pt-BR", "pt-PT"], ["es", "es-ES"]];
const enKeys = collectKeys(enDict);
const errors = [];
const titlesSeen = new Map();
const descsSeen = new Map();

const FORBIDDEN_EN_PT = /\b(authorial|autoral|unique|único|única|first|primeiro|primeira|prediction|previsão|previsões|destiny|destino|rider[- ]waite|pack|packs|dolby|vj xorume)\b/gi;
// Requested heading above the Chinese deck: only this exact text, in this exact key, may say "First"/"Primeiro".
const FIRST_HEADING = { en: "First Additional Deck", "pt-BR": "Primeiro Baralho Adicional", "pt-PT": "Primeiro Baralho Adicional" };
// Music is never described as generated, in any language.
const GENERATIVE_ALL = /generat|gerativ|génér|gener(?:ad|ar|iert|ier|oitu)|генератив|генер[иу]|生成|생성|genererad|genereret|generert|gegenereerd/i;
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

  if (dict.decks?.tierUpcoming === FIRST_HEADING[lang.code]) dict.decks.tierUpcoming = "";
  // "First name" is the standard form-field label (waitlist), not a marketing claim; exempt only that phrase.
  const rawText = JSON.stringify(dict).replace(/\bfirst([- ])name\b/gi, "given$1name");
  if (lang.code === "en" || isPt(lang.code)) {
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

// Deck catalog and music labels
const decksJson = JSON.parse(readFileSync(resolve(ROOT, "data/decks.json"), "utf8"));
for (const deck of [...(decksJson.tiers.included || []), ...(decksJson.tiers.upcoming || [])]) {
  for (const field of ["name", "tagline"]) {
    for (const lang of languages) {
      const text = deck[field]?.[lang.code];
      if (!text) { errors.push(`decks.json: ${deck.id}.${field} missing [${lang.code}]`); continue; }
      if (GENERATIVE_ALL.test(text)) errors.push(`decks.json: ${deck.id}.${field} [${lang.code}] describes generated content: ${text}`);
      if (BRAND_FORBIDDEN_ALL.test(text) || ((lang.code === "en" || isPt(lang.code)) && FORBIDDEN_EN_PT.test(text))) errors.push(`decks.json: ${deck.id}.${field} [${lang.code}] forbidden word: ${text}`);
      BRAND_FORBIDDEN_ALL.lastIndex = FORBIDDEN_EN_PT.lastIndex = 0;
      if (isPt(lang.code) && text.includes("—")) errors.push(`decks.json: ${deck.id}.${field} [${lang.code}] em-dash`);
    }
  }
}
for (const lang of languages) {
  const { sound, decks } = JSON.parse(readFileSync(resolve(ROOT, `i18n/${lang.code}.json`), "utf8"));
  for (const text of [sound.playLive, sound.stopLive, ...Object.entries(decks).filter(([k]) => /^(play|stop)[A-Z]/.test(k)).map(([, v]) => v)]) {
    if (GENERATIVE_ALL.test(text)) errors.push(`[${lang.code}] Music label describes generated content: ${text}`);
    if (isPt(lang.code) && text.includes("—")) errors.push(`[${lang.code}] em-dash in music label: ${text}`);
  }
}

// Pamela Colman Smith deck (MYS-160): its card text and the history popup cite the other name of the deck, always written
// "Rider–Waite–Smith" (en dashes). No other form of that name is allowed, and every mention of her is the full name.
const RWS = "Rider–Waite–Smith";
const OTHER_RWS = /rider[\s\p{P}]*waite/iu;
const PAMELA = { ru: [/Памел\p{L}*/gu, " Колман Смит"], uk: [/Памел\p{L}*/gu, " Колман Сміт"], ja: [/パメラ/g, "・コールマン・スミス"], ko: [/파멜라/g, " 콜먼 스미스"], "zh-Hans": [/帕梅拉/g, "·科尔曼·史密斯"], ar: [/باميلا/g, " كولمان سميث"], hi: [/पामेला/g, " कोलमैन स्मिथ"] };
const PAMELA_LATIN = [/Pamel\p{L}*/gu, " Colman Smith"];
const shortName = (text, code) => [PAMELA_LATIN, PAMELA[code]].filter(Boolean).some(([re, rest]) => [...text.matchAll(re)].some((m) => !text.slice(m.index + m[0].length).replaceAll("-", " ").startsWith(rest)));
const classicDeck = decksJson.tiers.included.find((d) => d.id === "classic");
for (const lang of languages) {
  const { pamelaHistory, decks } = JSON.parse(readFileSync(resolve(ROOT, `i18n/${lang.code}.json`), "utf8"));
  const texts = { name: classicDeck.name[lang.code], tagline: classicDeck.tagline[lang.code], badge: classicDeck.badge[lang.code], playClassic: decks.playClassic, stopClassic: decks.stopClassic, ...pamelaHistory };
  for (const key of ["tagline", "p1"]) if (!texts[key].includes(RWS)) errors.push(`[${lang.code}] ${key} of the classic deck does not cite ${RWS}`);
  for (const [key, text] of Object.entries(texts)) {
    if (OTHER_RWS.test(text.replaceAll(RWS, ""))) errors.push(`[${lang.code}] ${key}: write the deck name only as ${RWS}`);
    if (shortName(text, lang.code)) errors.push(`[${lang.code}] ${key}: Pamela Colman Smith without her full name`);
  }
}

// History popup of the Pamela Colman Smith deck. "William Rider & Son" and "Waite" are historical names.
for (const lang of languages) {
  const { pamelaHistory } = JSON.parse(readFileSync(resolve(ROOT, `i18n/${lang.code}.json`), "utf8"));
  for (const [key, text] of Object.entries(pamelaHistory || {})) {
    if (!text.trim()) errors.push(`[${lang.code}] pamelaHistory.${key} is empty`);
    if (GENERATIVE_ALL.test(text)) errors.push(`[${lang.code}] pamelaHistory.${key} describes generated content`);
    if (/cc0/i.test(text)) errors.push(`[${lang.code}] pamelaHistory.${key} mentions CC0`);
    if (/https?:|www\./i.test(text)) errors.push(`[${lang.code}] pamelaHistory.${key} has an external link`);
    if (isPt(lang.code) && text.includes("—")) errors.push(`[${lang.code}] em-dash in pamelaHistory.${key}`);
  }
}

for (const [a, b] of REGIONAL_PAIRS) {
  const flat = (o, p = "", out = {}) => { for (const [k, v] of Object.entries(o)) { if (v && typeof v === "object") flat(v, `${p}${k}.`, out); else out[p + k] = v; } return out; };
  const [da, db] = [a, b].map((c) => flat(JSON.parse(readFileSync(resolve(ROOT, `i18n/${c}.json`), "utf8"))));
  const long = Object.keys(da).filter((k) => typeof da[k] === "string" && da[k].length > 60);
  const same = long.filter((k) => da[k] === db[k]);
  if (same.length > long.length * 0.2) errors.push(`[${b}] looks copied from [${a}]: ${same.length} of ${long.length} long texts are identical: ${same.join(", ")}`);
}
const PT_BR_ONLY = /\b(aplicativos?|celular(?:es)?|baix(?:ar|e|ou)|tarô|você|tela|trilha sonora|assinatura|usuários?)\b/i;
const PT_PT_ONLY = /\b(telemóve(?:l|is)|ecrãs?|descarrega\w*|subscriç\w+|utilizador\w*|banda sonora)\b/i;
const ES_ES_ONLY = /\b(móvil(?:es)?|ordenador(?:es)?|barajas?|vosotros)\b/i;
const ES_419_ONLY = /\b(mazos?|computadoras?|celular(?:es)?)\b/i;
for (const [code, re] of [["pt-PT", PT_BR_ONLY], ["pt-BR", PT_PT_ONLY], ["es", ES_ES_ONLY], ["es-ES", ES_419_ONLY]]) {
  const files = [`i18n/${code}.json`, `i18n/legal/${code}.json`].map((f) => resolve(ROOT, f)).filter(existsSync);
  for (const f of files) {
    const m = readFileSync(f, "utf8").replace(/<[^>]+>/g, " ").match(new RegExp(re.source, "gi"));
    if (m) errors.push(`[${code}] Word(s) of the sibling variant in ${f.slice(ROOT.length + 1)}: ${[...new Set(m)].join(", ")}`);
  }
  for (const deck of Object.values(decksJson.tiers).flat()) for (const field of ["name", "tagline", "releaseDateText"]) {
    if (re.test(deck[field]?.[code] || "")) errors.push(`decks.json: ${deck.id}.${field} [${code}] uses the sibling variant: ${deck[field][code]}`);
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

// ---- MYS-85 checks: crawlable language links, single <h1>, OpenGraph/Twitter, pure language on legal pages, sitemap lastmod ----
const OG_LOCALES_AUDIT = { en: "en_US", "pt-BR": "pt_BR", "pt-PT": "pt_PT", es: "es_LA", "es-ES": "es_ES", fr: "fr_FR", de: "de_DE", it: "it_IT", nl: "nl_NL", ru: "ru_RU", ja: "ja_JP", ko: "ko_KR", "zh-Hans": "zh_CN", "zh-Hant": "zh_TW", ar: "ar_SA", tr: "tr_TR", pl: "pl_PL", cs: "cs_CZ", da: "da_DK", el: "el_GR", fi: "fi_FI", he: "he_IL", hi: "hi_IN", hu: "hu_HU", id: "id_ID", ms: "ms_MY", nb: "nb_NO", ro: "ro_RO", sv: "sv_SE", th: "th_TH", uk: "uk_UA", vi: "vi_VN" };
const homeHref = (code) => (code === "en" ? "/" : `/${legalSlug(code)}/`);
const homeFile = (code) => (code === "en" ? resolve(ROOT, "index.html") : resolve(ROOT, legalSlug(code), "index.html"));
const legalFile = (code, kind) => resolve(ROOT, "." + legalPath(code, kind), "index.html");
const countH1 = (html) => (html.match(/<h1[\s>]/g) || []).length;
const REQUIRED_SOCIAL = [
  ["og:type", /<meta property="og:type" content="[^"]+">/g],
  ["og:site_name", /<meta property="og:site_name" content="[^"]+">/g],
  ["og:title", /<meta property="og:title" content="[^"]+">/g],
  ["og:description", /<meta property="og:description" content="[^"]+">/g],
  ["og:url", /<meta property="og:url" content="[^"]+">/g],
  ["og:image", /<meta property="og:image" content="[^"]+">/g],
  ["og:locale", /<meta property="og:locale" content="[^"]+">/g],
  ["twitter:card", /<meta name="twitter:card" content="[^"]+">/g],
  ["twitter:title", /<meta name="twitter:title" content="[^"]+">/g],
  ["twitter:description", /<meta name="twitter:description" content="[^"]+">/g],
  ["twitter:image", /<meta name="twitter:image" content="[^"]+">/g]
];
function checkSocial(html, label, code, expectedUrl) {
  for (const [name, re] of REQUIRED_SOCIAL) {
    const n = (html.match(re) || []).length;
    if (n !== 1) errors.push(`[${label}] Expected exactly 1 ${name} tag, got ${n}`);
  }
  const ogUrl = (html.match(/<meta property="og:url" content="([^"]+)">/) || [])[1];
  if (ogUrl && ogUrl !== expectedUrl) errors.push(`[${label}] og:url ${ogUrl} != canonical ${expectedUrl}`);
  const ogLoc = (html.match(/<meta property="og:locale" content="([^"]+)">/) || [])[1];
  if (ogLoc && ogLoc !== OG_LOCALES_AUDIT[code]) errors.push(`[${label}] og:locale ${ogLoc} != ${OG_LOCALES_AUDIT[code]}`);
}
const PT_MARKERS = /Política de Privacidade|Suporte e (Imprensa|Contato)|Voltar ao Tecno Tarot|Vigência|id="content-pt"|>PT-BR<\/button>/i;
const EN_MARKERS = /Privacy Policy|Support &amp; Press Contact|Back to Tecno Tarot|Effective date|id="content-en"/i;

for (const lang of languages) {
  const html = readFileSync(homeFile(lang.code), "utf8");
  const label = `home ${lang.code}`;
  if (countH1(html) !== 1) errors.push(`[${label}] Expected exactly 1 <h1>, got ${countH1(html)}`);
  checkSocial(html, label, lang.code, `https://tecnotarot.com${homeHref(lang.code)}`);
  const menu = (html.match(/<div class="lang-menu" id="lang-menu"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "";
  const anchors = [...menu.matchAll(/<a\b[^>]*class="lang-option"[^>]*>/g)].map((m) => m[0]);
  if (/<button\b/.test(menu)) errors.push(`[${label}] Language menu still contains <button> options`);
  for (const other of languages) {
    const href = homeHref(other.code);
    const hit = anchors.filter((a) => a.includes(` href="${href}"`) && a.includes(`hreflang="${other.code}"`));
    if (hit.length !== 1) errors.push(`[${label}] Expected 1 static <a href="${href}" hreflang="${other.code}"> in #lang-menu, got ${hit.length}`);
    else if (other.code === lang.code && !hit[0].includes('aria-current="page"')) errors.push(`[${label}] Active language link lacks aria-current="page"`);
  }
  if (anchors.length !== languages.length) errors.push(`[${label}] #lang-menu has ${anchors.length} <a> options, expected ${languages.length}`);
}

for (const kind of ["privacy", "support"]) {
  for (const lang of languages) {
    const fp = legalFile(lang.code, kind);
    if (!existsSync(fp)) continue;
    const html = readFileSync(fp, "utf8");
    const label = `${lang.code}/${kind}`;
    if (countH1(html) !== 1) errors.push(`[${label}] Expected exactly 1 <h1>, got ${countH1(html)}`);
    checkSocial(html, label, lang.code, `https://tecnotarot.com${legalPath(lang.code, kind)}`);
    const body = html.slice(html.indexOf("<body")).replace(/<script[\s\S]*?<\/script>/g, " ");
    const text = body.replace(/<[^>]+>/g, " ");
    if (lang.code === "en" && PT_MARKERS.test(body)) errors.push(`[${label}] Portuguese text/markup mixed into the English page`);
    if (isPt(lang.code) && EN_MARKERS.test(text)) errors.push(`[${label}] English text mixed into the Portuguese page`);
    if (lang.code !== "en" && !isPt(lang.code) && (PT_MARKERS.test(body) || EN_MARKERS.test(text))) errors.push(`[${label}] English/Portuguese leftovers`);
    if (/<button\b/.test(body)) errors.push(`[${label}] Language switch uses <button> instead of <a href>`);
    for (const [code, href] of [["en", legalPath("en", kind)], ["pt-BR", legalPath("pt-BR", kind)]]) {
      if (!new RegExp(`<a\\b[^>]*href="${href}"[^>]*hreflang="${code}"`).test(body)) errors.push(`[${label}] Missing <a href="${href}"> language link (${code})`);
    }
    const home = homeHref(lang.code);
    if (!body.includes(`href="${home}"`)) errors.push(`[${label}] No link back to ${home}`);
    if (!html.includes("mailto:hello@tecnotarot.com")) errors.push(`[${label}] Missing hello@tecnotarot.com`);
    if (/@quasecinema\.org/.test(html)) errors.push(`[${label}] Old quasecinema.org email present`);
  }
}

// sitemap lastmod: valid YYYY-MM-DD, not in the future
const todayStr = new Date().toISOString().slice(0, 10);
for (const block of urlBlocks) {
  const loc = (block.match(/<loc>([^<]+)<\/loc>/) || [])[1];
  const lm = (block.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
  if (!lm || !/^\d{4}-\d{2}-\d{2}$/.test(lm) || Number.isNaN(Date.parse(lm))) errors.push(`sitemap.xml: invalid lastmod for ${loc}: ${lm}`);
  else if (lm > todayStr) errors.push(`sitemap.xml: lastmod in the future for ${loc}: ${lm}`);
}

console.log(`Audited ${languages.length} locales, ${languages.length} HTML pages, ${legalPages} privacy/support pages, and sitemap.xml (${urlBlocks.length} URLs).`);
if (errors.length > 0) {
  console.error(`FAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(" -", e);
  process.exit(1);
}
console.log("ALL CHECKS PASSED (0 errors)!");
