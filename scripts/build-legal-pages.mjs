#!/usr/bin/env node
/**
 * Build localized Privacy + Support pages (MYS-75, 23/12/2026).
 * - /privacy/ and /support/ are the EN pages (English only, EN/PT-BR links to the matching pages); only hreflang links are added.
 * - PT-BR gets /pt-br/privacy/ and /pt-br/support/, built verbatim from i18n/legal/pt-BR.<kind>.html.
 * - The other 30 locales get /<lang>/privacy/ and /<lang>/support/ from i18n/legal/<lang>.json.
 * Idempotent. Called by scripts/build-i18n-pages.mjs.
 *
 * Aptoide privacy section: active in all 32 languages since 29/12/2026, from i18n/legal/<lang>.json ("aptoide_section").
 * The central switch APTOIDE_PRIVACY_ENABLED below applies to every language and takes precedence when true.
 * After editing translations, run 'node scripts/build-legal-pages.mjs'.
 * To deactivate: change the central switch to false (with every language's own block "enabled" set to false) and rebuild.
 * To reactivate: change it to true and rebuild. Individual languages can also enable their own block with "enabled": true.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { activeAptoide, restoreEnglish, applyAptoide, applyAptoideEnglish, withAptoide, renderAptoideSection } from "./aptoide-privacy.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://tecnotarot.com";
const languages = JSON.parse(readFileSync(resolve(ROOT, "i18n/languages.json"), "utf8"));

const OG_LOCALES = { en: "en_US", "pt-BR": "pt_BR", "pt-PT": "pt_PT", es: "es_LA", "es-ES": "es_ES", fr: "fr_FR", de: "de_DE", it: "it_IT", nl: "nl_NL", ru: "ru_RU", ja: "ja_JP", ko: "ko_KR", "zh-Hans": "zh_CN", "zh-Hant": "zh_TW", ar: "ar_SA", tr: "tr_TR", pl: "pl_PL", cs: "cs_CZ", da: "da_DK", el: "el_GR", fi: "fi_FI", he: "he_IL", hi: "hi_IN", hu: "hu_HU", id: "id_ID", ms: "ms_MY", nb: "nb_NO", ro: "ro_RO", sv: "sv_SE", th: "th_TH", uk: "uk_UA", vi: "vi_VN" };

const slug = (code) => (code === "en" ? "" : code.toLowerCase());
function legalPath(code, kind) {
  return code === "en" ? `/${kind}/` : `/${slug(code)}/${kind}/`;
}
const homePath = (code) => (code === "en" ? "/" : `/${slug(code)}/`);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function hreflangBlock(kind, indent = "  ") {
  return [
    ...languages.map((l) => `${indent}<link rel="alternate" hreflang="${l.code}" href="${SITE}${legalPath(l.code, kind)}">`),
    `${indent}<link rel="alternate" hreflang="x-default" href="${SITE}${legalPath("en", kind)}">`
  ].join("\n");
}

// Aptoide privacy section is published in all 32 languages, approved by Alexandre on 29/12/2026.
const APTOIDE_PRIVACY_ENABLED = true;

const KINDS = ["privacy", "support"];
const sources = Object.fromEntries(KINDS.map((k) => [k, readFileSync(resolve(ROOT, `${k}/index.html`), "utf8")]));

sources.privacy = restoreEnglish(ROOT, sources.privacy);

function ptBlock(kind) {
  // PT-BR source text lives in i18n/legal/pt-BR.<kind>.html (moved out of the EN pages on 24/12/2026 so /privacy/ and /support/ are English-only).
  const fp = resolve(ROOT, `i18n/legal/pt-BR.${kind}.html`);
  if (!existsSync(fp)) throw new Error(`PT-BR source not found: ${fp}`);
  return readFileSync(fp, "utf8");
}

function renderArticle(kind, code, L, dict) {
  const aptoide = kind === "privacy" ? activeAptoide(ROOT, code, APTOIDE_PRIVACY_ENABLED) : null;
  if (code === "pt-BR") {
    const pt = applyAptoide(ptBlock(kind), code, aptoide);
    return pt.replace(/href="\.\.\/"/g, `href="${homePath(code)}"`);
  }
  const t = kind === "privacy" ? withAptoide(L, aptoide).privacy : L[kind];
  const back = `<p style="margin-top:2rem;"><a class="btn btn-secondary" href="${homePath(code)}">${esc(t.back)}</a></p>`;
  if (kind === "privacy") {
    return `
        <span class="eyebrow">${esc(t.eyebrow)}</span>
        <h1>${esc(t.h1)}</h1>
        <p>${t.effective}</p>
        <p>${t.intro}</p>

        <h2>${esc(t.hApp)}</h2>
        <ul>
${t.appItems.map((i) => `          <li>${i}</li>`).join("\n")}
        </ul>

        <h2>${esc(t.hPurchases)}</h2>
        <p>${t.purchases}</p>
${t.rustoreCounter ? `\n        <p>${t.rustoreCounter}</p>\n` : ""}
        ${aptoide ? renderAptoideSection(aptoide) + "\n\n        " : ""}<h2>${esc(t.hStorage)}</h2>
        <p>${t.storage}</p>

        <h2>${esc(t.hAnalytics)}</h2>
        <p>${t.analytics}</p>

        <h2 id="waitlist-privacy">${esc(t.hWaitlist)}</h2>
        <p>${t.waitlist}</p>

        <h2>${esc(t.hContact)}</h2>
        <p>${t.contact}</p>

        ${back}
      `;
  }
  return `
        <span class="eyebrow">${esc(t.eyebrow)}</span>
        <h1>${esc(t.h1)}</h1>
        <p>${t.intro}</p>

        <h2>${esc(t.hApp)}</h2>
        <p>${t.app}</p>

        <h2>${esc(t.hPress)}</h2>
        <p>${t.press}</p>

        ${back}
      `;
}

function renderPage(kind, lang) {
  const code = lang.code;
  const dict = JSON.parse(readFileSync(resolve(ROOT, `i18n/${code}.json`), "utf8"));
  const L = code === "pt-BR" ? null : JSON.parse(readFileSync(resolve(ROOT, `i18n/legal/${code}.json`), "utf8"));
  const other = kind === "privacy" ? "support" : "privacy";
  const src = sources[kind];
  const title = code === "pt-BR"
    ? (kind === "privacy" ? "Política de Privacidade · Tecno Tarot" : "Suporte e Imprensa · Tecno Tarot")
    : L[kind].title;
  let description;
  if (code === "pt-BR") {
    description = kind === "privacy"
      ? "Política de Privacidade do aplicativo Tecno Tarot e do site tecnotarot.com. O aplicativo funciona totalmente offline, sem anúncios e sem rastreamento; o site usa estatísticas agregadas que respeitam a privacidade e o Reddit Pixel para medir visitas."
      : "Contato oficial de suporte e imprensa do Tecno Tarot, um aplicativo de tarô de artista de Alexandre Rangel e do Quase-Cinema Lab.";
  } else description = L[kind].description;
  const home = L ? L.home : "Início";
  const pageAptoide = kind === "privacy" ? activeAptoide(ROOT, code, APTOIDE_PRIVACY_ENABLED) : null;
  if (pageAptoide) description = pageAptoide.content.altDescription;
  const url = SITE + legalPath(code, kind);
  const ogAlt = dict.seo && dict.seo.ogImageAlt ? dict.seo.ogImageAlt : "Tecno Tarot";
  const ogLocale = OG_LOCALES[code] || "en_US";

  let head = src.match(/<head>[\s\S]*?<\/head>/)[0];
  head = head
    .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(description)}">`)
    .replace(/\n\s*<link rel="alternate" hreflang="[^"]+" href="[^"]+">/g, "")
    .replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${url}">\n${hreflangBlock(kind)}`)
    .replace(/\n  <meta (?:property="og:|name="twitter:)[^>]*>/g, "")
    .replace(/href="\.\.\/(assets|css)\//g, 'href="/$1/')
    .replace(/href="\/css\/style\.css(?:\?v=[^"]*)?"/, 'href="/css/style.css?v=20270102-chinese-mobile"')
    .replace(/<\/head>/, `  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Tecno Tarot">
  <meta property="og:url" content="${url}">
  <meta property="og:locale" content="${ogLocale}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${SITE}/assets/og-image.jpg?v=20270101">
  <meta property="og:image:alt" content="${esc(ogAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${SITE}/assets/og-image.jpg?v=20270101">
</head>`);

  const otherLabel = dict.footer[other];
  return `<!DOCTYPE html>
<html lang="${code}" dir="${lang.dir || "ltr"}">
${head}
<body>
  <canvas id="starfield" aria-hidden="true"></canvas>
  <div class="site-shell">
    <header class="topbar">
      <div class="container topbar-inner">
        <a class="brand-mark" href="${homePath(code)}">
          <img src="/assets/favicon.png" alt="" width="34" height="34">
          <span>Tecno Tarot</span>
        </a>
        <div style="display:flex;gap:0.6rem;align-items:center;">
          <a class="btn btn-ghost" href="${legalPath("en", kind)}" lang="en" hreflang="en">EN</a>
          <a class="btn btn-ghost" href="${legalPath("pt-BR", kind)}" lang="pt-BR" hreflang="pt-BR">PT-BR</a>
        </div>
      </div>
    </header>

    <main class="container legal-main">
      <article class="legal-card" id="content-${code === "pt-BR" ? "pt" : "loc"}">${renderArticle(kind, code, L, dict)}</article>
    </main>

    <footer class="site-footer">
      <div class="container footer-inner">
        <div class="footer-links">
          <a href="${homePath(code)}">${esc(home)}</a>
          <a href="${legalPath(code, other)}">${esc(otherLabel)}</a>
        </div>
        <div class="footer-meta">© Quase-Cinema Lab LTDA</div>
      </div>
    </footer>
  </div>
  <script src="/js/starfield.js?v=20261230-mys141" defer></script>
</body>
</html>
`;
}

let count = 0;
for (const lang of languages) {
  if (lang.code === "en") continue;
  for (const kind of KINDS) {
    const dir = resolve(ROOT, slug(lang.code), kind);
    mkdirSync(dir, { recursive: true });
    writeFileSync(resolve(dir, "index.html"), renderPage(kind, lang), "utf8");
    count++;
  }
}

// EN pages: add the reciprocal hreflang block (nothing else changes).
for (const kind of KINDS) {
  const fp = resolve(ROOT, kind, "index.html");
  let html = (kind === "privacy" ? applyAptoideEnglish(sources.privacy, activeAptoide(ROOT, "en", APTOIDE_PRIVACY_ENABLED)) : readFileSync(fp, "utf8")).replace(/\n\s*<link rel="alternate" hreflang="[^"]+" href="[^"]+">/g, "");
  html = html.replace(/(<link rel="canonical" href="[^"]*">)/, `$1\n${hreflangBlock(kind)}`);
  writeFileSync(fp, html, "utf8");
}

// Home pages: point footer + waitlist privacy/support links to the page in the same language.
for (const lang of languages) {
  const fp = lang.code === "en" ? resolve(ROOT, "index.html") : resolve(ROOT, slug(lang.code), "index.html");
  let html = readFileSync(fp, "utf8");
  for (const kind of KINDS) {
    html = html.replace(new RegExp(`href="/(?:[a-z-]+/)?${kind}/"`, "g"), `href="${legalPath(lang.code, kind)}"`);
  }
  writeFileSync(fp, html, "utf8");
}

console.log(`Built ${count} localized privacy/support pages (+ hreflang on /privacy/ and /support/, home links per language).`);
