// The 32 language options follow the app: pt-BR / pt-PT and general Spanish / Spain, with the same names, flags and rules.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const languages = JSON.parse(read("i18n/languages.json"));
const pageOf = (code, kind = "") => (code === "en" ? "" : code.toLowerCase() + "/") + (kind ? kind + "/" : "") + "index.html";

const APP = {
  "en": ["English", "us"], "pt-BR": ["Português (Brasil)", "br"], "pt-PT": ["Português (Portugal)", "pt"],
  "es": ["Español", "mx"], "es-ES": ["Español (España)", "es"], "fr": ["Français", "fr"], "de": ["Deutsch", "de"],
  "it": ["Italiano", "it"], "nl": ["Nederlands", "nl"], "ru": ["Русский", "ru"], "ja": ["日本語", "jp"], "ko": ["한국어", "kr"],
  "zh-Hans": ["简体中文", "cn"], "zh-Hant": ["繁體中文", "hk"], "ar": ["العربية", "eg"], "tr": ["Türkçe", "tr"], "pl": ["Polski", "pl"],
  "cs": ["Čeština", "cz"], "da": ["Dansk", "dk"], "el": ["Ελληνικά", "gr"], "fi": ["Suomi", "fi"], "he": ["עברית", "il"],
  "hi": ["हिन्दी", "in"], "hu": ["Magyar", "hu"], "id": ["Bahasa Indonesia", "id"], "ms": ["Bahasa Melayu", "my"],
  "nb": ["Norsk bokmål", "no"], "ro": ["Română", "ro"], "sv": ["Svenska", "se"], "th": ["ไทย", "th"], "uk": ["Українська", "ua"], "vi": ["Tiếng Việt", "vn"]
};
const FLAG_EMOJI = /[\u{1F1E6}-\u{1F1FF}]/u;

test("32 options with the names and SVG flags of the app, on every home, without emoji flags", () => {
  assert.deepEqual(languages.map((l) => l.code).sort(), Object.keys(APP).sort());
  for (const { code } of languages) {
    const html = read(pageOf(code));
    assert.doesNotMatch(html, FLAG_EMOJI, code);
    const button = html.match(/<span class="lang-btn-flag"[^>]*>([\s\S]*?)<\/span>/)[1];
    assert.ok(button.includes(`src="/assets/flags/${APP[code][1]}.svg"`), `${code}: button flag`);
    const menu = html.match(/<div class="lang-menu"[\s\S]*?<\/div>/)[0];
    for (const [other, [name, cc]] of Object.entries(APP)) {
      const option = menu.match(new RegExp(`<a class="lang-option"[^>]*data-lang="${other}"[\\s\\S]*?</a>`))[0];
      assert.ok(option.includes(`<span>${name}</span>`) && option.includes(`/assets/flags/${cc}.svg`), `${code}: ${other}`);
    }
    const signup = html.match(/<select[^>]*name="LANGUAGE"[\s\S]*?<\/select>/)[0];
    assert.equal((signup.match(/<option /g) || []).length, 32, code);
    assert.ok(signup.includes(`<option value="${code}" selected>`), `${code}: sign-up language`);
  }
  for (const [, cc] of Object.values(APP)) assert.match(read(`assets/flags/${cc}.svg`), /<svg/, cc);
});

test("home, privacy and support of the 32 languages are reciprocal in hreflang and listed in the sitemap", () => {
  const sitemap = read("sitemap.xml");
  assert.equal((sitemap.match(/<url>/g) || []).length, 96);
  for (const kind of ["", "privacy", "support"]) {
    const url = (code) => "https://tecnotarot.com/" + pageOf(code, kind).replace("index.html", "");
    for (const { code } of languages) {
      const html = read(pageOf(code, kind));
      for (const { code: other } of languages) assert.ok(html.includes(`hreflang="${other}" href="${url(other)}"`), `${code}/${kind} -> ${other}`);
      assert.ok(html.includes(`hreflang="x-default" href="${url("en")}"`), `${code}/${kind} x-default`);
      assert.ok(sitemap.includes(`<loc>${url(code)}</loc>`), url(code));
    }
  }
});

const RULES = {
  "pt-PT": "pt-PT", "PT-pt": "pt-PT", "pt-Latn-PT": "pt-PT", "pt-BR": "pt-BR", "pt": "pt-BR", "pt-AO": "pt-BR",
  "es-ES": "es-ES", "es-Latn-ES": "es-ES", "es": "es", "es-MX": "es", "es-419": "es", "es-AR": "es", "es-US": "es",
  "zh": "zh-Hans", "zh-CN": "zh-Hans", "zh-TW": "zh-Hant", "zh-HK": "zh-Hant", "zh-Hant-TW": "zh-Hant",
  "no": "nb", "nn-NO": "nb", "iw": "he", "in": "id", "en-GB": "en", "de-AT": "de", "xx": null
};

test("regional rules of the app: ?lang= on the site", () => {
  const src = read("js/i18n.js");
  const at = src.indexOf("function matchLang(");
  const fn = src.slice(at, src.indexOf("\n  }\n", at) + 4);
  const matchLang = vm.runInNewContext(`(() => { ${fn}; return matchLang; })()`, { languages });
  for (const [tag, code] of Object.entries(RULES)) assert.equal(matchLang(tag), code, tag);
});

test("regional rules of the app: browser languages on the map app", () => {
  const script = read("world/index.html").match(/<script>([\s\S]*?)<\/script>/)[1];
  const run = (prefs, search = "") => {
    let url = null;
    vm.runInNewContext(script, { URLSearchParams, location: { search, pathname: "/world/", hash: "" }, navigator: { languages: prefs }, history: { replaceState: (_s, _t, u) => { url = u; } } });
    return url && new URLSearchParams(url.split("?")[1]).get("lang");
  };
  for (const [tag, code] of Object.entries(RULES)) assert.equal(run([tag]), code === "en" ? null : code, tag);
  assert.equal(run(["xx", "pt-PT"]), "pt-PT");
  assert.equal(run(["fr"], "?lang=es-MX"), "es");
  assert.equal(run(["fr"], "?lang=es-ES"), null, "a site code in the URL is left as it is");
});

test("the two regional variants have their own data everywhere", () => {
  const ui = JSON.parse(read("data/ficha-ui.json"));
  const titles = JSON.parse(read("data/showcase-titles.json"));
  for (const code of ["pt-PT", "es-ES"]) {
    assert.ok(existsSync(join(root, `i18n/${code}.json`)) && existsSync(join(root, `i18n/legal/${code}.json`)), code);
    assert.deepEqual(Object.keys(ui[code]), Object.keys(ui.en), code);
    assert.equal(Object.keys(titles[code]).length, 3, code);
  }
  assert.match(read("pt-pt/index.html"), /telemóvel/);
  assert.match(read("es-es/index.html"), /ordenador/);
  assert.match(read("es/index.html"), /computadora/);
});

test("press kit: each regional page preselects its own files", () => {
  for (const [slug, code] of [["pt-pt", "pt-PT"], ["es-es", "es-ES"], ["pt-br", "pt-BR"], ["es", "es"]]) {
    const html = readFileSync(join(root, slug, "index.html"), "utf8");
    assert.ok(html.includes(`<option value="${slug}" lang="${code}" selected>`), slug);
    assert.ok(html.includes(`/press-kit/pdfs/press-kit-tecno-tarot-${slug}.pdf?v=20261230-32"`), slug);
    assert.ok(html.includes(`/press-kit/zips/press-kit-tecno-tarot-${slug}.zip?v=20261230-32"`), slug);
  }
});

test("press kit: all 32 pages and the language switch use the same cache-busting file links", () => {
  const { fileVersion, pdfLangs } = JSON.parse(readFileSync(join(root, "data/presskit.json"), "utf8"));
  assert.equal(pdfLangs.length, 32);
  const js = readFileSync(join(root, "js/presskit.js"), "utf8");
  assert.ok(js.includes(`const FILE_QUERY = "?v=${fileVersion}";`));
  assert.ok(js.includes('slug + ".pdf" + FILE_QUERY;'));
  assert.ok(js.includes('slug + ".zip" + FILE_QUERY;'));
  for (const slug of pdfLangs) {
    const html = readFileSync(join(root, slug === "en" ? "" : slug, "index.html"), "utf8");
    assert.ok(html.includes(`/press-kit/pdfs/press-kit-tecno-tarot-${slug}.pdf?v=${fileVersion}"`), slug);
    assert.ok(html.includes(`/press-kit/zips/press-kit-tecno-tarot-${slug}.zip?v=${fileVersion}"`), slug);
    assert.ok(html.includes(`/js/presskit.js?v=${fileVersion}"`), slug);
  }
});
