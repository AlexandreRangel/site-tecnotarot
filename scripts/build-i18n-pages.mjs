#!/usr/bin/env node
/**
 * Build 32 Google Search Console-Proof Static Localized Homepages + sitemap.xml
 * -----------------------------------------------------------------------------
 * Zero external dependencies. Idempotent: re-run any time after editing index.html
 * or updating any i18n/<lang>.json file.
 *
 * Usage:
 *   node scripts/build-i18n-pages.mjs
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const SITE_ORIGIN = "https://tecnotarot.com";

const OG_LOCALES = {
  en: "en_US",
  "pt-BR": "pt_BR",
  "pt-PT": "pt_PT",
  es: "es_LA",
  "es-ES": "es_ES",
  fr: "fr_FR",
  de: "de_DE",
  it: "it_IT",
  nl: "nl_NL",
  ru: "ru_RU",
  ja: "ja_JP",
  ko: "ko_KR",
  "zh-Hans": "zh_CN",
  "zh-Hant": "zh_TW",
  ar: "ar_SA",
  tr: "tr_TR",
  pl: "pl_PL",
  cs: "cs_CZ",
  da: "da_DK",
  el: "el_GR",
  fi: "fi_FI",
  he: "he_IL",
  hi: "hi_IN",
  hu: "hu_HU",
  id: "id_ID",
  ms: "ms_MY",
  nb: "nb_NO",
  ro: "ro_RO",
  sv: "sv_SE",
  th: "th_TH",
  uk: "uk_UA",
  vi: "vi_VN"
};

const pdfIcon = "<svg class=\"presskit-dl-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M14 3H7a1.5 1.5 0 0 0-1.5 1.5v15A1.5 1.5 0 0 0 7 21h10a1.5 1.5 0 0 0 1.5-1.5V7.5z\"/><path d=\"M14 3v4.5h4.5\"/><path d=\"M12 11v6\"/><path d=\"M9.5 14.5 12 17l2.5-2.5\"/></svg>";
const zipIcon = "<svg class=\"presskit-dl-icon\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.7\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\" focusable=\"false\"><path d=\"M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4z\"/><path d=\"M3.5 7.5 12 11.5l8.5-4\"/><path d=\"M12 11.5v9\"/><path d=\"M7.75 5.5l8.5 4\"/></svg>";
const languages = JSON.parse(readFileSync(resolve(ROOT, "i18n/languages.json"), "utf8"));
const enDict = JSON.parse(readFileSync(resolve(ROOT, "i18n/en.json"), "utf8"));
const baseHtmlRaw = readFileSync(resolve(ROOT, "index.html"), "utf8");

// Soft hyphens (U+00AD) in the five paragraphs of the history popup, for browsers without a hyphenation dictionary
// of the page language. i18n/<lang>.json stays clean; js/i18n.js keeps the pre-rendered text when it is the same.
const historyHyphenation = JSON.parse(readFileSync(resolve(ROOT, "scripts/history-hyphenation.json"), "utf8"));
function softHyphenate(text, code) {
  if (!historyHyphenation[code]) return text;
  const words = new Map(historyHyphenation[code].split(" ").map((w) => [w.replaceAll("-", ""), w.replaceAll("-", "\u00AD")]));
  return text.replace(/[\p{L}\p{M}]+/gu, (w) => words.get(w) || w);
}

function getNested(obj, path) {
  return path.split(".").reduce((acc, k) => (acc && acc[k] !== undefined ? acc[k] : undefined), obj);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

function langSlug(code) {
  return code === "en" ? "" : code.toLowerCase();
}

function langPageUrl(code) {
  return code === "en" ? `${SITE_ORIGIN}/` : `${SITE_ORIGIN}/${langSlug(code)}/`;
}

// Normalize asset/script/style/page links in template HTML to root-relative paths
// so both / and /<slug>/ resolve every resource cleanly without 404s.
function normalizeTemplatePaths(html) {
  let out = html;
  out = out.replace(/href="(assets\/|css\/|support\/|privacy\/)/g, 'href="/$1');
  out = out.replace(/src="(assets\/|js\/)/g, 'src="/$1');
  out = out.replace(/poster="(assets\/)/g, 'poster="/$1');
  return out;
}

// MYS-157 / MYS-153: platforms held per page language. Rebuild after editing launch-hold.json so the static
// pages agree; js/main.js applies the live file either way.
const launchHold = JSON.parse(readFileSync(resolve(ROOT, "launch-hold.json"), "utf8")).hold || {};
// The Worker holds RuStore; set to true (and rebuild) once it is released.
const RUSTORE_RELEASED = false;

// Build identical reciprocal hreflang block (32 languages + x-default)
const hreflangLines = [
  ...languages.map((l) => `  <link rel="alternate" hreflang="${l.code}" href="${langPageUrl(l.code)}">`),
  `  <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/">`
].join("\n");

// Showcase "Every card has depth" (hidden 02/01/2027, Alexandre): its markup lives in templates/showcase-section.html
// and its media in assets/showcase/. It is left out of every page unless the build runs with SHOW_SHOWCASE=1.
const SHOW_SHOWCASE = process.env.SHOW_SHOWCASE === "1" || process.env.SHOW_SHOWCASE === "true";
const SHOWCASE_MARKER_TEXT = `      <!-- SHOWCASE_SECTION (hidden, Alexandre): the "Every card has depth" showcase is kept in
           templates/showcase-section.html with its media in assets/showcase/. Build with SHOW_SHOWCASE=1
           (node scripts/build-i18n-pages.mjs) and restore the nav links href="#showcase" to show it again. -->
`;
const SHOWCASE_MARKER = /[ \t]*<!-- SHOWCASE_SECTION \(hidden[\s\S]*?-->\n/;
const SHOWCASE_BLOCK = /[ \t]*<!-- SHOWCASE: 3 Real Multi-Layer[\s\S]*?<section class="section" id="showcase">[\s\S]*?<\/section>\n/;
function applyShowcaseFlag(html) {
  const hasMarker = SHOWCASE_MARKER.test(html);
  const hasSection = html.includes('<section class="section" id="showcase">');
  if (!hasMarker && !hasSection) throw new Error("index.html: neither the SHOWCASE_SECTION marker nor the showcase section was found");
  if (SHOW_SHOWCASE) {
    if (!hasMarker) return html;
    const partial = readFileSync(resolve(ROOT, "templates/showcase-section.html"), "utf8");
    return html.replace(SHOWCASE_MARKER, () => partial);
  }
  // Hidden (default): keep the marker, and drop the section if an earlier SHOW_SHOWCASE=1 build left it in index.html.
  if (hasSection) {
    if (!SHOWCASE_BLOCK.test(html)) throw new Error("index.html: showcase section found but its block could not be delimited");
    html = html.replace(SHOWCASE_BLOCK, () => SHOWCASE_MARKER_TEXT);
  }
  return html;
}
const templateHtml = normalizeTemplatePaths(applyShowcaseFlag(baseHtmlRaw));

function loadDict(code) {
  const fp = resolve(ROOT, `i18n/${code}.json`);
  if (!existsSync(fp)) return enDict;
  try {
    const parsed = JSON.parse(readFileSync(fp, "utf8"));
    return parsed && parsed.hero ? parsed : enDict;
  } catch {
    return enDict;
  }
}

// Showcase card titles (ids 0, 3, 17) per locale: { "<locale>": { "0": "...", ... } }
function loadShowcaseTitles(code) {
  const fp = resolve(ROOT, "data/showcase-titles.json");
  if (!existsSync(fp)) return {};
  try {
    const all = JSON.parse(readFileSync(fp, "utf8"));
    return (all && all[code]) || {};
  } catch {
    return {};
  }
}

// Language selector options: one <a href> per language (keep in sync with renderPicker in js/i18n.js)
function flagImgHtml(emoji) {
  let cc = "";
  for (const ch of String(emoji || "")) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x1f1e6 && cp <= 0x1f1ff) cc += String.fromCharCode(cp - 0x1f1e6 + 97);
  }
  if (!cc) return emoji || "";
  return `<img class="wl-flag" src="/assets/flags/${cc}.svg" alt="" width="18" height="12" decoding="async" aria-hidden="true">`;
}
// Alexandre 31/12/2026 16:12: menu alphabetical by native name; Latin-script names first, other scripts at the end.
const menuLatin = (l) => /^\p{Script=Latin}/u.test(l.nativeName);
function langMenuLinks(currentCode) {
  return [...languages]
    .sort((a, b) => (menuLatin(b) - menuLatin(a)) || a.nativeName.localeCompare(b.nativeName, "en", { sensitivity: "base" }))
    .map((l) => {
      const active = l.code === currentCode;
      const href = l.code === "en" ? "/" : `/${langSlug(l.code)}/`;
      return (
        `            <a class="lang-option" role="option" tabindex="-1" data-lang="${l.code}" href="${href}" hreflang="${l.code}" lang="${l.code}" aria-selected="${active}"${active ? ' aria-current="page"' : ''}>\n` +
        `              <span class="lang-option-left">\n` +
        `                <span class="lang-flag" aria-hidden="true">${flagImgHtml(l.flag)}</span>\n` +
        `                <span>${escapeHtml(l.nativeName)}</span>\n` +
        `              </span>\n` +
        `              <span class="lang-code">${l.code}</span>\n` +
        `            </a>`
      );
    })
    .join("\n");
}

function renderForLang(lang) {
  const dict = loadDict(lang.code);
  const t = (key) => {
    const v = getNested(dict, key);
    if (v !== undefined) return v;
    const fb = getNested(enDict, key);
    return fb !== undefined ? fb : key;
  };

  const pageUrl = langPageUrl(lang.code);
  const seoTitle = getNested(dict, "seo.title") || t("meta.title");
  const seoDesc = getNested(dict, "seo.description") || t("meta.description");
  const seoKeywords = getNested(dict, "seo.keywords") || getNested(enDict, "seo.keywords") || "";
  const ogTitle = getNested(dict, "seo.ogTitle") || seoTitle;
  const ogDesc = getNested(dict, "seo.ogDescription") || seoDesc;
  const ogLocale = OG_LOCALES[lang.code] || "en_US";

  let html = templateHtml;

  // 1. <html lang="..." dir="...">
  html = html.replace(/<html\s+lang="[^"]*"\s+dir="[^"]*">/, `<html lang="${lang.code}" dir="${lang.dir || "ltr"}">`);

  // 2. <title>, description, keywords
  html = html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeHtml(seoTitle)}</title>`);
  html = html.replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${escapeAttr(seoDesc)}">`);
  html = html.replace(/<meta name="keywords" content="[^"]*">/, `<meta name="keywords" content="${escapeAttr(seoKeywords)}">`);

  // 3. Remove any previous alternate hreflang lines, then set self-referencing canonical + full hreflang block
  html = html.replace(/\n\s*<link rel="alternate" hreflang="[^"]+" href="[^"]+">/g, "");
  html = html.replace(
    /<link rel="canonical" href="[^"]*">/,
    `<link rel="canonical" href="${pageUrl}">\n${hreflangLines}`
  );

  // 4. OpenGraph & Twitter Card
  html = html.replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${pageUrl}">`);
  if (/<meta property="og:locale" content="[^"]*">/.test(html)) {
    html = html.replace(/<meta property="og:locale" content="[^"]*">/, `<meta property="og:locale" content="${ogLocale}">`);
  } else {
    html = html.replace(
      /<meta property="og:url" content="[^"]*">/,
      `<meta property="og:url" content="${pageUrl}">\n  <meta property="og:locale" content="${ogLocale}">`
    );
  }
  html = html.replace(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${escapeAttr(ogTitle)}">`);
  html = html.replace(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${escapeAttr(ogDesc)}">`);
  html = html.replace(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${escapeAttr(ogTitle)}">`);
  html = html.replace(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${escapeAttr(ogDesc)}">`);

  // 5. JSON-LD structured data (url, inLanguage, description)
  html = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, () => {
    const ld = {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          name: "Tecno Tarot",
          url: pageUrl,
          inLanguage: lang.code,
          publisher: {
            "@type": "Organization",
            name: "Quase-Cinema Lab",
            url: "https://quasecinema.org/"
          }
        },
        {
          "@type": "SoftwareApplication",
          name: "Tecno Tarot",
          "alternateName": ["Techno Tarot", "TecnoTarot"],
          applicationCategory: "LifestyleApplication",
          operatingSystem: "iOS, Android, macOS, Windows",
          url: pageUrl,
          inLanguage: lang.code,
          image: `${SITE_ORIGIN}/assets/og-image.jpg?v=20270101`,
          description: seoDesc,
          author: {
            "@type": "Person",
            name: "Alexandre Rangel",
            url: "https://alexandrerangel.art.br/"
          },
          publisher: {
            "@type": "Organization",
            name: "Quase-Cinema Lab",
            url: "https://quasecinema.org/"
          },
          offers: {
            "@type": "Offer",
            price: "0",
            priceCurrency: "USD"
          }
        }
      ]
    };
    return `<script type="application/ld+json">\n  ${JSON.stringify(ld, null, 2).replace(/\n/g, "\n  ")}\n  </script>`;
  });

  // 6. Pre-render [data-i18n="..."] text content (leaf elements without nested element tags)
  html = html.replace(
    /(<[a-zA-Z0-9-]+\b[^>]*\bdata-i18n="([^"]+)"[^>]*>)([^<]*)(<\/[a-zA-Z0-9-]+>)/g,
    (match, openTag, key, _inner, closeTag) => {
      const val = t(key);
      if (typeof val !== "string") return match;
      const text = /^pamelaHistory\.p\d$/.test(key) ? softHyphenate(val, lang.code) : val;
      return `${openTag}${escapeHtml(text)}${closeTag}`;
    }
  );

  // 6b. Download badges ship in their post-launch state (MYS-153), so nothing flashes before js/main.js runs:
  // Android, Windows and macOS open (empty status), except a platform held for the language in launch-hold.json
  // and the /ru/ RuStore badge, closed while the Worker holds that store. iOS is not published yet.
  // Links stay on the waitlist: js/main.js opens them after it hears from the Worker.
  const held = launchHold[lang.code.toLowerCase()] || [];
  const isOpen = (platform) => ["android", "macos", "windows"].includes(platform) && !held.includes(platform)
    && !(platform === "android" && lang.code === "ru" && !RUSTORE_RELEASED);
  html = html.replace(/<a\b[^>]*\bclass="dl-platform"[^>]*>[\s\S]*?<\/a>/g, (block) => {
    let open = block.slice(0, block.indexOf(">") + 1);
    const rest = block.slice(open.length);
    const platform = (open.match(/\bdata-platform="([^"]+)"/) || [])[1];
    const available = isOpen(platform);
    open = open.replace(/\bdata-status="[^"]*"/, 'data-status="' + (available ? "available-now" : "coming-soon") + '"');
    const pending = ["android", "macos", "windows", "ios"].includes(platform) ? "hero.comingJanuary2027" : "hero.comingSoon";
    return open + rest.replace(/<span class="dl-status[^"]*"[^>]*>[^<]*<\/span>/,
      () => available
        ? '<span class="dl-status is-available-now"></span>'
        : '<span class="dl-status" data-i18n="' + pending + '">' + escapeHtml(t(pending)) + '</span>');
  });

  // 6b2. Platform banner, as updatePlatformBanner in js/main.js writes it.
  const bannerOpen = [];
  const bannerSoon = [];
  for (const [platform, name] of [["macos", "Mac"], ["windows", "Windows"], ["android", "Android"], ["ios", "iOS"]]) {
    const label = platform === "android" && lang.code === "ru" ? "Android (RuStore)" : name;
    (isOpen(platform) ? bannerOpen : bannerSoon).push(label);
  }
  const bannerList = (names) => new Intl.ListFormat(lang.code, { style: "long", type: "conjunction" })
    .format(lang.code === "ja" ? names.map((n) => n + "版") : names);
  const bannerParts = bannerOpen.length ? [t("advantages.bannerAvailable").replace("{list}", bannerList(bannerOpen))] : [];
  if (bannerOpen.length && bannerSoon.length) bannerParts.push(t("advantages.bannerComing").replace("{list}", bannerList(bannerSoon)));
  html = html.replace(/<a class="coming-banner" id="app-coming-note"[^>]*>[^<]*<\/a>/, () => bannerOpen.length
    ? '<a class="coming-banner" id="app-coming-note" href="#downloads">' + escapeHtml(bannerParts.join(" ")) + '</a>'
    : '<a class="coming-banner" id="app-coming-note" href="#waitlist" data-open-waitlist data-i18n="advantages.comingSoonBanner">' + escapeHtml(t("advantages.comingSoonBanner")) + '</a>');

  // 6b3. Panel title, signup title and consent: launched wording once any badge is open.
  for (const key of ["hero.dlPanelTitle", "waitlist.title", "waitlist.consent"]) {
    const wanted = bannerOpen.length ? key + "Launched" : key;
    const re = new RegExp('(<[a-z0-9]+\\b[^>]*\\bdata-i18n=")' + key.replace(".", "\\.") + '(?:Launched)?("[^>]*>)[^<]*', "g");
    html = html.replace(re, (_m, a, z) => a + wanted + z + escapeHtml(t(wanted)));
  }

  // 6b4. Post-draw button (MYS-154): download panel once any badge is open, email signup otherwise.
  const ctaKey = bannerOpen.length ? "daily.teaserCtaButton" : "daily.signupCtaButton";
  html = html.replace(/<a\b[^>]*\bid="daily-download-cta"[^>]*>[^<]*<\/a>/, () =>
    '<a class="btn btn-primary" id="daily-download-cta" href="' + (bannerOpen.length ? '#downloads"' : '#waitlist" data-open-waitlist')
    + ' data-i18n="' + ctaKey + '">' + escapeHtml(t(ctaKey)) + '</a>');

  // 6c. Russian pages show RuStore in the static HTML as well.
  if (lang.code === "ru") {
    html = html.replace(/<a\b[^>]*\bclass="dl-platform"[^>]*>[\s\S]*?<\/a>/g, (block) => {
      const open = block.slice(0, block.indexOf(">") + 1);
      if (!/\bdata-platform="android"/.test(open)) return block;
      // MYS-122: the Russian Android / RuStore badge has its own instant. MYS-143: it also needs the store "released".
      let nextOpen = open.replace(/\s+data-release-(at|href)="[^"]*"/g, "").replace(/\s+data-status="[^"]*"/, "");
      nextOpen = nextOpen.replace(/>$/, ' data-store="rustore" data-release-at="2026-12-31T21:00:00Z" data-release-href="https://www.rustore.ru/catalog/app/org.quasecinema.tarot" data-status="' + (isOpen("android") ? "available-now" : "coming-soon") + '">');
      return (nextOpen + block.slice(open.length)).replace(
        /<span class="dl-store">[^<]*<\/span>/, '<span class="dl-store">RuStore</span>'
      );
    });
    html = html.replace(
      /<span class="dl-tooltip" id="dl-tip-android"[^>]*>[^<]*<\/span>/,
      () => '<span class="dl-tooltip" id="dl-tip-android" role="tooltip" data-i18n="hero.dlTip_androidRuStore" hidden>' + escapeHtml(t("hero.dlTip_androidRuStore")) + '</span>'
    );
  }

  // 7. Pre-render [data-i18n-aria="..."] and [data-i18n-title="..."]
  html = html.replace(
    /(<[a-zA-Z0-9-]+\b[^>]*\bdata-i18n-aria="([^"]+)"[^>]*>)/g,
    (tag, _full, key) => {
      const val = t(key);
      if (typeof val !== "string") return tag;
      if (/\baria-label="[^"]*"/.test(tag)) {
        return tag.replace(/\baria-label="[^"]*"/, `aria-label="${escapeAttr(val)}"`);
      }
      return tag.replace(/>$/, ` aria-label="${escapeAttr(val)}">`);
    }
  );
  // 7a. Pre-render [data-i18n-alt="..."] (image alt texts) and [data-i18n-content="..."] (meta contents, e.g. og:image:alt)
  html = html.replace(
    /(<[a-zA-Z0-9-]+\b[^>]*\bdata-i18n-alt="([^"]+)"[^>]*>)/g,
    (tag, _full, key) => {
      const val = t(key);
      if (typeof val !== "string") return tag;
      if (/\salt="[^"]*"/.test(tag)) return tag.replace(/(\s)alt="[^"]*"/, `$1alt="${escapeAttr(val)}"`);
      return tag.replace(/\s*\/?>$/, (end) => ` alt="${escapeAttr(val)}"${end}`);
    }
  );
  html = html.replace(
    /(<meta\b[^>]*\bdata-i18n-content="([^"]+)"[^>]*>)/g,
    (tag, _full, key) => {
      const val = t(key);
      if (typeof val !== "string") return tag;
      if (/\scontent="[^"]*"/.test(tag)) return tag.replace(/(\s)content="[^"]*"/, `$1content="${escapeAttr(val)}"`);
      return tag.replace(/\s*\/?>$/, (end) => ` content="${escapeAttr(val)}"${end}`);
    }
  );

  // 7b. Pre-render [data-i18n-placeholder="..."] (waitlist form inputs)
  html = html.replace(
    /(<[a-zA-Z0-9-]+\b[^>]*\bdata-i18n-placeholder="([^"]+)"[^>]*>)/g,
    (tag, _full, key) => {
      const val = t(key);
      if (typeof val !== "string") return tag;
      if (/\splaceholder="[^"]*"/.test(tag)) {
        return tag.replace(/(\s)placeholder="[^"]*"/, `$1placeholder="${escapeAttr(val)}"`);
      }
      return tag.replace(/\s*\/?>$/, (end) => ` placeholder="${escapeAttr(val)}"${end}`);
    }
  );

  // 7c. Waitlist (Brevo): one <option> per site language, preselect the page language in LANGUAGE and set the Brevo locale
  html = html.replace(
    /(<select\b[^>]*\bname="LANGUAGE"[^>]*>)([\s\S]*?)(<\/select>)/g,
    (_m, open, inner, close) => {
      const indent = (inner.match(/\n([ \t]*)<option/) || [])[1] || "";
      const tail = (inner.match(/\n[ \t]*$/) || [""])[0];
      const options = languages.map((l) => `\n${indent}<option value="${l.code}"${l.code === lang.code ? " selected" : ""}>${escapeHtml(l.nativeName)}</option>`);
      return `${open}${options.join("")}${tail}${close}`;
    }
  );
  html = html.replace(
    /(<input\b[^>]*\bname="locale"[^>]*\bvalue=")[^"]*(")/g,
    (_m, a, b) => `${a}${escapeAttr(lang.code || "en")}${b}`
  );

  html = html.replace(
    /(<[a-zA-Z0-9-]+\b[^>]*\bdata-i18n-title="([^"]+)"[^>]*>)/g,
    (tag, _full, key) => {
      const val = t(key);
      if (typeof val !== "string") return tag;
      if (/(^|\s)title="[^"]*"/.test(tag)) {
        return tag.replace(/(^|\s)title="[^"]*"/, `$1title="${escapeAttr(val)}"`);
      }
      return tag.replace(/>$/, ` title="${escapeAttr(val)}">`);
    }
  );

  // 8. Pre-render active language button flag & nativeName
  html = html.replace(
    /<span class="lang-btn-flag" aria-hidden="true">[\s\S]*?<\/span>/,
    `<span class="lang-btn-flag" aria-hidden="true">${flagImgHtml(lang.flag)}</span>`
  );
  html = html.replace(
    /<span class="lang-btn-name">[^<]*<\/span>/,
    `<span class="lang-btn-name">${escapeHtml(lang.nativeName)}</span>`
  );

  // 8b. Pre-render the 32 language options as real <a href> links (crawlable without JS; same markup as js/i18n.js renderPicker)
  html = html.replace(
    /(<div class="lang-menu" id="lang-menu"[^>]*>)[\s\S]*?(<\/div>)/,
    (_m, open, close) => `${open}\n${langMenuLinks(lang.code)}\n          ${close}`
  );

  // 9. Pre-render #adv-grid (advantages.items) so crawlers index all 6 advantage cards
  const advItems = t("advantages.items");
  if (Array.isArray(advItems)) {
    const advHtml = advItems
      .map(
        (item, i) =>
          `            <article class="adv-card"><h3>${escapeHtml(item.title)}</h3><p>${escapeHtml(item.body)}</p></article>`
      )
      .join("\n");
    html = html.replace(
      /<div class="adv-grid" id="adv-grid">[\s\S]*?<\/div>/,
      `<div class="adv-grid" id="adv-grid">\n${advHtml}\n          </div>`
    );
  }

  // 10. Pre-render the 3 showcase card titles from data/showcase-titles.json
  const titles = loadShowcaseTitles(lang.code);
  if (titles && Object.keys(titles).length > 0) {
    html = html.replace(
      /(<text\b[^>]*\bdata-card-title-id="(\d+)"[^>]*>)([^<]*)(<\/text>)/g,
      (match, openTag, idStr, _inner, closeTag) => {
        const name = titles[idStr];
        if (!name) return match;
        return `${openTag}${escapeHtml(name)}${closeTag}`;
      }
    );
  }

  // 11. PressKit modal (simplified 25/12/2026, Alexandre via Tarot Marketing): language dropdown with the languages of
  //     data/presskit.json "pdfLangs" (native names from i18n/languages.json), pre-selected with this page's language,
  //     then the "Press Kit PDF" link and the "Complete Press Kit.zip" link of that language. Rendered between the
  //     <!-- presskit-body:start --> / <!-- presskit-body:end --> markers, so rebuilding is idempotent.
  //     js/presskit.js updates both hrefs when the visitor changes the dropdown.
  {
    const presskitCfg = JSON.parse(readFileSync(resolve(ROOT, "data/presskit.json"), "utf8"));
    const pdfBase = presskitCfg.pdfBase || "https://media.tecnotarot.com/press-kit/pdfs/press-kit-tecno-tarot-";
    const mediaBase = presskitCfg.mediaZipBase || "https://media.tecnotarot.com/press-kit/zips/press-kit-tecno-tarot-";
    const fileQuery = presskitCfg.fileVersion ? `?v=${presskitCfg.fileVersion}` : "";
    const pdfSet = new Set(presskitCfg.pdfLangs || []);
    const zipSet = new Set(presskitCfg.mediaZipLangs || []);
    const optionLangs = languages
      .map((l) => ({ lang: l, slug: langSlug(l.code) || "en" }))
      .filter((x) => pdfSet.has(x.slug) && zipSet.has(x.slug));
    const wanted = langSlug(lang.code) || "en";
    const sel = optionLangs.find((x) => x.slug === wanted) || optionLangs.find((x) => x.slug === "en");
    const lines = [
      `      <div class="presskit-lang-field">`,
      `        <select class="presskit-lang-select" id="presskit-lang-select" data-i18n-aria="presskit.langLabel" aria-label="${escapeAttr(t("presskit.langLabel"))}">`
    ];
    for (const { lang: l, slug } of optionLangs) {
      const isSel = sel && slug === sel.slug ? " selected" : "";
      lines.push(`          <option value="${slug}" lang="${l.code}"${isSel}>${escapeHtml(l.nativeName)}</option>`);
    }
    lines.push(
      `        </select>`,
      `      </div>`,
      `      <a class="presskit-dl" id="presskit-pdf" href="${pdfBase}${sel.slug}.pdf${fileQuery}" target="_blank" rel="noopener" hreflang="${sel.lang.code}" data-presskit-slug="${sel.slug}">`,
      `        ${pdfIcon}`,
      `        <span class="presskit-dl-label" data-i18n="presskit.pdfLabel">${escapeHtml(t("presskit.pdfLabel"))}</span>`,
      `      </a>`,
      `      <a class="presskit-dl presskit-dl-complete" id="presskit-complete" href="${mediaBase}${sel.slug}.zip${fileQuery}" target="_blank" rel="noopener" hreflang="${sel.lang.code}" data-presskit-slug="${sel.slug}">`,
      `        ${zipIcon}`,
      `        <span class="presskit-dl-label" data-i18n="presskit.completeLabel">${escapeHtml(t("presskit.completeLabel"))}</span>`,
      `      </a>`,
      `      <p class="presskit-complete-desc" data-i18n="presskit.completeDesc">${escapeHtml(t("presskit.completeDesc"))}</p>`
    );
    const NL = String.fromCharCode(10);
    html = html.replace(
      /(<!-- presskit-body:start[\s\S]*?-->)[\s\S]*?(<!-- presskit-body:end -->)/,
      (_m, a, b2) => `${a}${NL}${lines.join(NL)}${NL}      ${b2}`
    );
  }

  return html;
}

// Write all 32 static localized homepages
for (const lang of languages) {
  const rendered = renderForLang(lang);
  if (lang.code === "en") {
    writeFileSync(resolve(ROOT, "index.html"), rendered, "utf8");
  } else {
    const slug = langSlug(lang.code);
    const dir = resolve(ROOT, slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "index.html"), rendered, "utf8");
  }
}

// Generate Google Search Console-proof sitemap.xml (32 localized homepages + 32 support + 32 privacy = 96 URLs)
const today = new Date().toISOString().slice(0, 10);
const xhtmlLinks = [
  ...languages.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.code}" href="${langPageUrl(l.code)}"/>`),
  `    <xhtml:link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/"/>`
].join("\n");

const homeEntries = languages
  .map(
    (l) => `  <url>
    <loc>${langPageUrl(l.code)}</loc>
    <lastmod>${today}</lastmod>
${xhtmlLinks}
  </url>`
  )
  .join("\n");

const legalUrl = (code, kind) => (code === "en" ? `${SITE_ORIGIN}/${kind}/` : `${SITE_ORIGIN}/${langSlug(code)}/${kind}/`);
const legalEntries = (kind) => {
  const links = [
    ...languages.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.code}" href="${legalUrl(l.code, kind)}"/>`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${legalUrl("en", kind)}"/>`
  ].join("\n");
  return languages
    .map((l) => `  <url>\n    <loc>${legalUrl(l.code, kind)}</loc>\n    <lastmod>${today}</lastmod>\n${links}\n  </url>`)
    .join("\n");
};

const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${homeEntries}
${legalEntries("support")}
${legalEntries("privacy")}
</urlset>
`;

writeFileSync(resolve(ROOT, "sitemap.xml"), sitemapXml, "utf8");
await import("./build-legal-pages.mjs");
console.log(`Built ${languages.length} static localized homepages + ${(languages.length - 1) * 2} localized privacy/support pages + sitemap.xml (${languages.length * 3} URLs).`);
