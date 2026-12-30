// MYS-126: Aptoide privacy section is published in all 32 languages.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const languages = JSON.parse(read("i18n/languages.json"));
const expected = "ar cs da de el en es es-es fi fr he hi hu id it ja ko ms nb nl pl pt-br pt-pt ro ru sv th tr uk vi zh-hans zh-hant".split(" ");
const legalFile = (code) => "i18n/legal/" + code + ".json";
const pageFile = (code, kind = "privacy") => (code === "en" ? "" : code.toLowerCase() + "/") + kind + "/index.html";
const mentions = /aptoide|appcoins/i;
const switchLine = /^const APTOIDE_PRIVACY_ENABLED = (true|false);$/m;
const committedEnabled = read("scripts/build-legal-pages.mjs").match(switchLine)?.[1] === "true";

function memoryBuild(enabled, options = {}) {
  const files = new Map(options.initial || []);
  const resolveFile = (p) => {
    const abs = p instanceof URL ? fileURLToPath(p) : path.resolve(String(p));
    return abs;
  };
  function readFileSync(p, encoding) {
    const abs = resolveFile(p);
    if (files.has(abs)) return files.get(abs);
    return fs.readFileSync(abs, encoding);
  }
  function writeFileSync(p, data) {
    files.set(resolveFile(p), String(data));
  }

  for (const lang of languages) {
    const abs = path.join(root, legalFile(lang.code));
    const data = JSON.parse(readFileSync(abs, "utf8"));
    if (options.localeFlags) data.aptoide_section.enabled = true;
    else if (options.resetLocaleFlags) data.aptoide_section.enabled = false;
    files.set(abs, JSON.stringify(data));
  }

  const buildPath = path.join(root, "scripts/build-legal-pages.mjs");
  let build = read("scripts/build-legal-pages.mjs");
  assert.match(build, switchLine);
  build = build.replace(switchLine, "const APTOIDE_PRIVACY_ENABLED = " + Boolean(enabled) + ";");
  const helper = read("scripts/aptoide-privacy.mjs");
  const strip = (s) => s.replace(/^#!.*\n/, "").replace(/^import .*;\n/gm, "").replace(/^export \{.*\};\n/gm, "").replace(/^export /gm, "");
  const code = "const { activeAptoide, restoreEnglish, applyAptoide, applyAptoideEnglish, withAptoide, renderAptoideSection } = (() => {\n" +
    strip(helper) + "\nreturn { activeAptoide, restoreEnglish, applyAptoide, applyAptoideEnglish, withAptoide, renderAptoideSection: renderSection };\n})();\n" +
    strip(build).replaceAll("import.meta.url", JSON.stringify(pathToFileURL(buildPath).href));
  vm.runInNewContext(code, {
    readFileSync, writeFileSync,
    mkdirSync() {},
    existsSync(p) { return files.has(resolveFile(p)) || fs.existsSync(resolveFile(p)); },
    resolve: path.resolve, dirname: path.dirname,
    fileURLToPath,
    console: { log() {} }
  }, { filename: buildPath });

  return {
    files,
    get(p) { return readFileSync(path.join(root, p), "utf8"); }
  };
}

test("MYS-126: all 32 languages store a complete Aptoide privacy section", () => {
  assert.deepEqual(languages.map((l) => l.code.toLowerCase()).sort(), [...expected].sort());
  const keys = Object.keys(JSON.parse(read(legalFile("en"))).aptoide_section.content).sort();
  for (const { code } of languages) {
    const block = JSON.parse(read(legalFile(code))).aptoide_section;
    assert.ok(block, code);
    assert.equal(typeof block.enabled, "boolean", code);
    assert.equal(block.enabled, false, code + " activation is controlled by the central switch");
    const t = block.content;
    assert.deepEqual(Object.keys(t).sort(), keys, code);
    for (const [key, value] of Object.entries(t)) {
      if (key === "dataItems") {
        assert.equal(value.length, 4, code);
        for (const item of value) assert.ok(item.trim(), code);
      } else assert.ok(typeof value === "string" && value.trim(), code + "." + key);
    }
    const text = JSON.stringify(t);
    for (const term of ["Aptoide", "AppCoins", "Google Analytics", "LGPD"]) assert.ok(text.includes(term), code + " missing " + term);
    assert.match(text, code === "pt-PT" || code === "es-ES" ? /RGPD/ : /GDPR/, code);
    assert.match(t.altApp, /Aptoide/i, code);
    for (const ph of ["{aptoide}", "{appcoins}", "{google}"]) assert.ok(t.providers.includes(ph), code + " " + ph);
    assert.ok(t.rights.includes("{email}"), code);
    if (code === "ru") {
      assert.match(t.altPurchases, /RuStore/);
      assert.ok(t.altPurchases.includes(JSON.parse(read(legalFile("ru"))).privacy.purchases.split(". ").find((s) => s.includes("RuStore Pay SDK"))), "Russian RuStore details preserved");
    } else assert.doesNotMatch(text, /rustore|рустор/i, code);
    assert.doesNotMatch(text, /generativ|генератив|rider[- ]waite|\bdolby\b/i, code);
    if (code === "en" || /^pt-/.test(code)) {
      assert.doesNotMatch(text, /\b(authorial|autoral|unique|único|única|first|primeiro|primeira|prediction|previsão|destiny|destino|pack|packs)\b/i, code);
    }
    if (/^pt-/.test(code)) assert.ok(!text.includes("—"), "no em dash in Portuguese");
  }
});

test("MYS-126: switching the section off removes it from generated legal pages", () => {
  const out = memoryBuild(false, { resetLocaleFlags: true });
  for (const { code } of languages) {
    for (const kind of ["privacy", "support"]) {
      const html = out.get(pageFile(code, kind));
      assert.doesNotMatch(html, mentions, code + "/" + kind);
      assert.ok(!html.includes("aptoide-privacy"), code + "/" + kind);
    }
    assert.doesNotMatch(out.get(pageFile(code, "support")), /rustore/i);
    if (code !== "ru") assert.doesNotMatch(out.get(pageFile(code)), /rustore/i, code);
  }
});

test("MYS-126: published privacy policies in all 32 languages include the Aptoide section", () => {
  assert.equal(committedEnabled, true, "Aptoide privacy section must be enabled");
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const built = memoryBuild(committedEnabled);
  for (const { code } of languages) {
    const p = pageFile(code);
    const html = read(p);
    const t = JSON.parse(read(legalFile(code))).aptoide_section.content;
    assert.equal(html, built.get(p), "published page matches build: " + p);
    assert.ok(html.includes('<html lang="' + code + '"'), code);
    assert.equal(html.split('<h2 id="aptoide-privacy">').length - 1, 1, code);
    const section = html.match(/<h2 id="aptoide-privacy">[\s\S]*?(?=<h2\b)/)?.[0];
    assert.ok(section, code);
    assert.ok(section.includes('<h2 id="aptoide-privacy">' + esc(t.heading) + "</h2>"), code);
    for (const key of ["scope", "dataIntro", "additional", "delivery", "purposes", "legal"]) assert.ok(section.includes(t[key]), code + " " + key);
    for (const item of t.dataItems) assert.ok(section.includes(item), code);
    for (const key of ["linkAptoide", "linkAppCoins", "linkGoogle"]) assert.ok(section.includes(esc(t[key])), code + " " + key);
    for (const key of ["altApp", "altIntro", "altPurchases"]) assert.ok(html.includes(t[key]), code + " " + key);
    assert.ok(html.includes("<h2>" + esc(t.altHeading) + "</h2>"), code);
    for (const meta of ['name="description"', 'property="og:description"', 'name="twitter:description"']) {
      assert.ok(html.includes("<meta " + meta + ' content="' + esc(t.altDescription) + '"'), code + " " + meta);
    }
    for (const url of [
      "https://en.aptoide.com/company/legal?section=privacy",
      "https://wallet.aptoide.com/legal?document=privacy",
      "https://policies.google.com/privacy",
      "mailto:hello@tecnotarot.com"
    ]) assert.ok(section.includes('href="' + url + '"'), code + " " + url);
    assert.match(html, /hello@tecnotarot\.com/, code);
    assert.doesNotMatch(html, /\{(aptoide|appcoins|google|email)\}/, code);
    if (code === "ru") assert.match(html, /RuStore/);
    else assert.doesNotMatch(html, /rustore|рустор/i, code);
    if (/^pt-/.test(code)) assert.ok(!html.includes("—"), "no em dash in Portuguese");
    assert.doesNotMatch(read(pageFile(code, "support")), mentions, code + " support");
  }
});

test("MYS-126: enabling the flag in memory renders the section in all 32 languages", () => {
  const enabled = memoryBuild(true, { resetLocaleFlags: true });
  const disabled = memoryBuild(false, { resetLocaleFlags: true });
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  for (const { code } of languages) {
    const t = JSON.parse(read(legalFile(code))).aptoide_section.content;
    const html = enabled.get(pageFile(code));
    assert.equal(html.split('<h2 id="aptoide-privacy">').length - 1, 1, code);
    assert.ok(html.includes(esc(t.heading)), code);
    assert.ok(html.includes(t.scope), code);
    for (const item of t.dataItems) assert.ok(html.includes(item), code);
    for (const key of ["altApp", "altIntro", "altPurchases"]) assert.ok(html.includes(t[key]), code + " " + key);
    assert.ok(html.includes("<h2>" + esc(t.altHeading) + "</h2>"), code);
    assert.ok(html.includes('content="' + esc(t.altDescription) + '"'), code);
    for (const url of [
      "https://en.aptoide.com/company/legal?section=privacy",
      "https://wallet.aptoide.com/legal?document=privacy",
      "https://policies.google.com/privacy",
      "mailto:hello@tecnotarot.com"
    ]) assert.ok(html.includes('href="' + url + '"'), code + " " + url);
    assert.doesNotMatch(html, /\{(aptoide|appcoins|google|email)\}/, code);
    if (code === "ru") assert.match(html, /RuStore/);
    else assert.doesNotMatch(html, /rustore/i, code);
    assert.equal(enabled.get(pageFile(code, "support")), disabled.get(pageFile(code, "support")), code + " support");
  }

  const again = memoryBuild(true, { initial: enabled.files, resetLocaleFlags: true });
  const restored = memoryBuild(false, { initial: again.files, resetLocaleFlags: true });
  const individual = memoryBuild(false, { localeFlags: true });
  for (const { code } of languages) {
    const p = pageFile(code);
    assert.equal(again.get(p), enabled.get(p), code + " enabled rebuild is idempotent");
    assert.equal(restored.get(p), disabled.get(p), code + " disabling restores the original page");
    assert.equal(individual.get(p), enabled.get(p), code + " individual locale flags");
  }
});

test("MYS-126: building legal pages leaves home pages unchanged", () => {
  for (const enabled of [false, true]) {
    const out = memoryBuild(enabled);
    for (const { code } of languages) {
      const p = code === "en" ? "index.html" : code.toLowerCase() + "/index.html";
      assert.equal(out.get(p), read(p), p);
    }
  }
});
