#!/usr/bin/env node
/**
 * Build 30 Google Search Console-Proof Static Localized Homepages + sitemap.xml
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
  es: "es_ES",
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

// Download panel title "A · B": show as two stacked lines (normalized back to one line before rendering, so rebuilds are idempotent).
const DL_SPLIT_RE =
  /(<span\b[^>]*\bdata-i18n="hero\.dlPanelTitle"[^>]*>)\s*<span class="dl-head-line">([^<]*)<\/span>\s*<span class="dl-head-line dl-head-date">([^<]*)<\/span>\s*(<\/span>)/g;
const DL_FLAT_RE = /(<span\b[^>]*\bdata-i18n="hero\.dlPanelTitle"[^>]*>)([^<]*)(<\/span>)/g;

const languages = JSON.parse(readFileSync(resolve(ROOT, "i18n/languages.json"), "utf8"));
const enDict = JSON.parse(readFileSync(resolve(ROOT, "i18n/en.json"), "utf8"));
const baseHtmlRaw = readFileSync(resolve(ROOT, "index.html"), "utf8").replace(DL_SPLIT_RE, (_m, open, a, b, close) => `${open}${a} · ${b}${close}`);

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

// Build identical reciprocal hreflang block (30 languages + x-default)
const hreflangLines = [
  ...languages.map((l) => `  <link rel="alternate" hreflang="${l.code}" href="${langPageUrl(l.code)}">`),
  `  <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/">`
].join("\n");

const templateHtml = normalizeTemplatePaths(baseHtmlRaw);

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
  return `<img class="wl-flag" src="/assets/flags/${cc}.svg" alt="" width="16" height="12" decoding="async" aria-hidden="true">`;
}
function langMenuLinks(currentCode) {
  return languages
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
          image: `${SITE_ORIGIN}/assets/og-image.jpg`,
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
      return `${openTag}${escapeHtml(val)}${closeTag}`;
    }
  );

  // 6b. Download panel title: break the line after "Download the app" (split at the " · " separator)
  html = html.replace(DL_FLAT_RE, (match, openTag, inner, closeTag) => {
    const parts = inner.split(/\s*(?:·|・)\s*/);
    if (parts.length < 2) return match;
    return `${openTag}<span class="dl-head-line">${parts[0]}</span><span class="dl-head-line dl-head-date">${parts.slice(1).join(" · ")}</span>${closeTag}`;
  });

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

  // 7c. Waitlist (Brevo): preselect the page language in LANGUAGE and set the Brevo locale
  html = html.replace(
    /(<select\b[^>]*\bname="LANGUAGE"[^>]*>)([\s\S]*?)(<\/select>)/g,
    (_m, open, inner, close) => {
      const cleaned = inner.replace(/\sselected(?=[\s>])/g, "");
      const codes = [...cleaned.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
      const pick = codes.includes(lang.code) ? lang.code : "en";
      const next = cleaned.replace(`<option value="${pick}"`, `<option value="${pick}" selected`);
      return `${open}${next}${close}`;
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
    /<span class="lang-btn-flag" aria-hidden="true">[^<]*<\/span>/,
    `<span class="lang-btn-flag" aria-hidden="true">${lang.flag}</span>`
  );
  html = html.replace(
    /<span class="lang-btn-name">[^<]*<\/span>/,
    `<span class="lang-btn-name">${escapeHtml(lang.nativeName)}</span>`
  );

  // 8b. Pre-render the 30 language options as real <a href> links (crawlable without JS; same markup as js/i18n.js renderPicker)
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

  // 11. PressKit modal: highlight the PDF of this page's language (fallback to English when that PDF is not on media.tecnotarot.com)
  {
    const presskitCfg = JSON.parse(readFileSync(resolve(ROOT, "data/presskit.json"), "utf8"));
    const available = new Set(presskitCfg.pdfLangs || []);
    const wanted = langSlug(lang.code) || "en";
    const useSlug = available.has(wanted) ? wanted : "en";
    const target = languages.find((l) => (langSlug(l.code) || "en") === useSlug) || languages[0];
    let cc = "";
    for (const ch of String(target.flag || "")) {
      const cp = ch.codePointAt(0);
      if (cp >= 0x1f1e6 && cp <= 0x1f1ff) cc += String.fromCharCode(cp - 0x1f1e6 + 97);
    }
    html = html.replace(
      /<a class="presskit-current" id="presskit-current" href="[^"]*"([^>]*?)hreflang="[^"]*" data-presskit-slug="[^"]*">/,
      (_m, mid) => `<a class="presskit-current" id="presskit-current" href="${presskitCfg.pdfBase}${useSlug}.pdf"${mid}hreflang="${target.code}" data-presskit-slug="${useSlug}">`
    );
    html = html.replace(/<img class="wl-flag" id="presskit-current-flag" src="[^"]*"/, `<img class="wl-flag" id="presskit-current-flag" src="/assets/flags/${cc}.svg"`);
    html = html.replace(/<span id="presskit-current-lang" lang="[^"]*">[^<]*<\/span>/, `<span id="presskit-current-lang" lang="${target.code}">${escapeHtml(target.nativeName)}</span>`);
    html = html.replace(
      /<span class="presskit-fallback" id="presskit-current-fallback" lang="en"( hidden)?>(English)<\/span>/,
      `<span class="presskit-fallback" id="presskit-current-fallback" lang="en"${useSlug === wanted ? " hidden" : ""}>(English)</span>`
    );
    html = html.replace(/(<a class="presskit-lang"[^>]*data-presskit-lang="([^"]+)")( aria-current="true")?/g, (_m, start, s) => start + (s === wanted ? ' aria-current="true"' : ""));
  }

  // 12. PressKit modal: full media zips per language (PDF + 3 vertical 9:16 videos with sound), from data/presskit.json "mediaZipLangs".
  //     Rendered between the <!-- presskit-media:start --> / <!-- presskit-media:end --> markers, so rebuilding is idempotent.
  //     - highlight card for the full media zip of this page's language, only when that language is in mediaZipLangs;
  //     - compact pill list of every language whose full media zip is available, on all 30 pages (hidden when the list is empty).
  {
    const presskitCfg = JSON.parse(readFileSync(resolve(ROOT, "data/presskit.json"), "utf8"));
    const mediaBase = presskitCfg.mediaZipBase || "https://media.tecnotarot.com/press-kit/zips/press-kit-tecno-tarot-";
    const mediaSet = new Set(presskitCfg.mediaZipLangs || []);
    const mediaLangs = languages
      .map((l) => ({ lang: l, slug: langSlug(l.code) || "en" }))
      .filter((x) => mediaSet.has(x.slug));
    const wanted = langSlug(lang.code) || "en";
    const flagCc = (l) => {
      let cc = "";
      for (const ch of String(l.flag || "")) {
        const cp = ch.codePointAt(0);
        if (cp >= 0x1f1e6 && cp <= 0x1f1ff) cc += String.fromCharCode(cp - 0x1f1e6 + 97);
      }
      return cc;
    };
    const flagImg = (l, lazy) => `<img class="wl-flag" src="/assets/flags/${flagCc(l)}.svg" alt="" width="16" height="12" decoding="async"${lazy ? ' loading="lazy"' : ""} aria-hidden="true">`;
    const desc = escapeHtml(t("presskit.mediaDesc"));
    const lines = [];
    const current = mediaLangs.find((x) => x.slug === wanted);
    if (current) {
      const l = current.lang;
      lines.push(
        `      <a class="presskit-current presskit-media-current" id="presskit-media-current" href="${mediaBase}${current.slug}.zip" target="_blank" rel="noopener" hreflang="${l.code}" data-presskit-slug="${current.slug}">`,
        `        <span class="presskit-current-label" data-i18n="presskit.mediaCurrentLabel">${escapeHtml(t("presskit.mediaCurrentLabel"))}</span>`,
        `        <span class="presskit-current-name">${flagImg(l, false)}<span lang="${l.code}">${escapeHtml(l.nativeName)}</span><span class="presskit-ext" aria-hidden="true">ZIP</span></span>`,
        `        <span class="presskit-media-desc" data-i18n="presskit.mediaDesc">${desc}</span>`,
        `      </a>`
      );
    }
    if (mediaLangs.length > 0) {
      lines.push(
        `      <div class="presskit-media" id="presskit-media">`,
        `        <h3 class="presskit-langs-title" id="presskit-media-title" data-i18n="presskit.mediaTitle">${escapeHtml(t("presskit.mediaTitle"))}</h3>`,
        `        <p class="presskit-media-desc" data-i18n="presskit.mediaDesc">${desc}</p>`,
        `        <ul class="presskit-langs-grid presskit-media-grid" aria-labelledby="presskit-media-title">`
      );
      for (const { lang: l, slug } of mediaLangs) {
        const cur = slug === wanted ? ' aria-current="true"' : "";
        lines.push(
          `          <li><a class="presskit-lang" href="${mediaBase}${slug}.zip" target="_blank" rel="noopener" hreflang="${l.code}" lang="${l.code}" data-presskit-media="${slug}"${cur}>${flagImg(l, true)}<span>${escapeHtml(l.nativeName)}</span><span class="presskit-ext" aria-hidden="true">ZIP</span></a></li>`
        );
      }
      lines.push(`        </ul>`, `      </div>`);
    }
    const NL = String.fromCharCode(10);
    const block = lines.length ? NL + lines.join(NL) + NL + "      " : NL + "      ";
    html = html.replace(
      /(<!-- presskit-media:start[\s\S]*?-->)[\s\S]*?(<!-- presskit-media:end -->)/,
      (_m, a, b) => `${a}${block}${b}`
    );
  }

  return html;
}

// Write all 30 static localized homepages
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

// Generate Google Search Console-proof sitemap.xml (30 localized homepages + 30 support + 30 privacy = 90 URLs)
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
console.log(`Built ${languages.length} static localized homepages + 58 localized privacy/support pages + sitemap.xml (${languages.length * 3} URLs).`);
