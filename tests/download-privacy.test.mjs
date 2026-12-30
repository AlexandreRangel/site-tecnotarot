// MYS-136: website download counting in every privacy policy, with Aptoide on or off.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const languages = JSON.parse(read("i18n/languages.json"));
const legalFile = (code) => "i18n/legal/" + code + ".json";
const pageFile = (code, kind = "privacy") => (code === "en" ? "" : code.toLowerCase() + "/") + kind + "/index.html";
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


function paragraphFor(code) {
  const d = JSON.parse(read(legalFile(code)));
  if (code !== "en" && code !== "pt-BR" && d.privacy) return d.privacy.analytics.split(/<\/p>\s*<p>/).slice(-1)[0];
  const source = code === "en" ? read("privacy/index.html") : read("i18n/legal/" + code + ".privacy.html");
  const before = source.split('<h2 id="waitlist-privacy">')[0];
  const pt = code === "pt-BR" ? source.split('<h2 id="lista-privacidade">')[0] : before;
  const ps = [...pt.matchAll(/<p>([\s\S]*?)<\/p>/g)];
  return ps[ps.length - 1][1];
}

test("MYS-136: download counting appears once in every language with Aptoide enabled or disabled", () => {
  const enabled = memoryBuild(true, { resetLocaleFlags: true });
  const disabled = memoryBuild(false, { resetLocaleFlags: true });
  for (const { code } of languages) {
    const d = JSON.parse(read(legalFile(code)));
    const para = paragraphFor(code);
    assert.match(para, /^<strong>[^<]+<\/strong>/, code + " paragraph");
    for (const term of ["Mac", "PDF", "ZIP"]) assert.ok(para.includes(term), code + " missing " + term);
    if (d.privacy && code !== "pt-BR" && code !== "en") {
      assert.equal(d.privacy.analytics.split(/<\/p>\s*<p>/).length, 3, code);
    }
    const baseApp = code === "en" ? d.aptoide_section.original.app
      : code === "pt-BR" ? read("i18n/legal/pt-BR.privacy.html").match(/<li>([\s\S]*?)<\/li>/)[1]
      : d.privacy.appItems[0];
    for (const [name, out] of [["on", enabled], ["off", disabled], ["published", { get: read }]]) {
      const html = out.get(pageFile(code));
      assert.equal(html.split(para).length - 1, 1, code + " " + name);
      const at = html.indexOf(para);
      // The paragraph belongs to the website analytics section.
      const before = html.slice(0, at);
      const heading = [...before.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].pop()[1];
      const expectedHeading = d.privacy && d.privacy.hAnalytics ? d.privacy.hAnalytics : code === "en" ? "Website Analytics" : "Estatísticas do Site";
      assert.equal(heading, expectedHeading, code + " " + name);
      assert.ok(html.includes("<li>" + (name === "off" ? baseApp : d.aptoide_section.content.altApp) + "</li>"), code + " " + name + " app sentence");
      if (code === "ru") {
        assert.match(html, /RuStore/);
        const ru = d.privacy.rustoreCounter;
        assert.ok(html.includes(ru), "Russian RuStore paragraph preserved");
      } else {
        assert.doesNotMatch(html, /rustore|рустор/i, code + " " + name);
      }
      if (name === "off") assert.doesNotMatch(html, /aptoide|appcoins/i, code);
      else assert.equal(html.split('<h2 id="aptoide-privacy">').length - 1, 1, code);
    }
    if (code.toLowerCase().startsWith("pt-")) {
      assert.ok(!(para + baseApp + d.aptoide_section.content.altApp).includes("—"), code);
    }
  }
});
