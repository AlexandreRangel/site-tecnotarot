// Render the published Aptoide privacy section. Controlled by APTOIDE_PRIVACY_ENABLED in scripts/build-legal-pages.mjs.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const START = "<!-- aptoide-privacy:start -->";
const END = "<!-- aptoide-privacy:end -->";
const NL = String.fromCharCode(10);
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function readBlock(root, code) {
  const path = resolve(root, "i18n/legal/" + code + ".json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")).aptoide_section || null : null;
}

export function activeAptoide(root, code, allEnabled) {
  const block = readBlock(root, code);
  if (!block && allEnabled) throw new Error("Missing Aptoide privacy content: " + code);
  return block && (allEnabled || block.enabled === true) ? block : null;
}

function renderSection(block) {
  const t = block.content;
  const link = (url, label) => '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + esc(label) + "</a>";
  const values = {
    aptoide: link("https://en.aptoide.com/company/legal?section=privacy", t.linkAptoide),
    appcoins: link("https://wallet.aptoide.com/legal?document=privacy", t.linkAppCoins),
    google: link("https://policies.google.com/privacy", t.linkGoogle),
    email: '<a href="mailto:hello@tecnotarot.com">hello@tecnotarot.com</a>'
  };
  const fill = (text) => text.replace(/\{(aptoide|appcoins|google|email)\}/g, (_, key) => values[key]);
  return [
    '<h2 id="aptoide-privacy">' + esc(t.heading) + "</h2>",
    "        <p>" + t.scope + "</p>",
    "        <p>" + t.dataIntro + "</p>",
    "        <ul>",
    ...t.dataItems.map((i) => "          <li>" + i + "</li>"),
    "        </ul>",
    ...["additional", "delivery", "purposes", "legal", "providers", "rights"].map((k) => "        <p>" + fill(t[k]) + "</p>")
  ].join(NL);
}

function transformHtml(article, values, insert, code) {
  let out = article;
  const change = (re, fn, label) => {
    if (!re.test(out)) throw new Error("Cannot update " + label + " in " + code + " privacy page");
    out = out.replace(re, fn);
  };
  change(/(<h1>[\s\S]*?<\/h1>\s*<p>[\s\S]*?<\/p>\s*<p>)([\s\S]*?)(<\/p>)/, (_, a, b, c) => a + values.intro + c, "intro");
  change(/(<h2>)([\s\S]*?)(<\/h2>)(\s*<ul>\s*<li>)([\s\S]*?)(<\/li>)/,
    (_, a, b, c, d, e, f) => a + values.heading + c + d + values.app + f, "app");

  let headings = [...out.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/g)];
  if (headings.length < 3) throw new Error("Unexpected privacy structure: " + code);
  const pos = headings[1].index + headings[1][0].length;
  const tail = out.slice(pos);
  const p = tail.match(/^(\s*<p>)([\s\S]*?)(<\/p>)/);
  if (!p) throw new Error("Cannot update purchases in " + code + " privacy page");
  out = out.slice(0, pos) + p[1] + values.purchases + p[3] + tail.slice(p[0].length);

  if (insert) {
    headings = [...out.matchAll(/<h2\b[^>]*>[\s\S]*?<\/h2>/g)];
    const at = headings[2].index;
    out = out.slice(0, at) + START + NL + "        " + insert + NL + "        " + END + NL + NL + "        " + out.slice(at);
  }
  return out;
}

function alternatives(block) {
  const t = block.content;
  return { intro: t.altIntro, heading: t.altHeading, app: t.altApp, purchases: t.altPurchases };
}

function setDescription(html, description) {
  return html.replace(/(<meta (?:name="description"|property="og:description"|name="twitter:description") content=")[^"]*(")/g,
    (_, a, b) => a + esc(description) + b);
}

// English /privacy/ is both the source and the output, so restore its base text before each build.
export function restoreEnglish(root, html) {
  if (!html.includes(START)) return html;
  const block = readBlock(root, "en");
  if (!block || !block.original) throw new Error("Missing original English privacy content");
  const start = html.indexOf(START);
  const end = html.indexOf(END);
  if (end < start) throw new Error("Invalid Aptoide privacy markers in /privacy/");
  let cut = end + END.length;
  const suffix = NL + NL + "        ";
  if (html.slice(cut, cut + suffix.length) === suffix) cut += suffix.length;
  const out = html.slice(0, start) + html.slice(cut);
  return setDescription(transformHtml(out, block.original, null, "en"), block.original.description);
}

export function applyAptoide(html, code, block) {
  if (!block) return html;
  return transformHtml(html, alternatives(block), renderSection(block), code);
}

export function applyAptoideEnglish(html, block) {
  if (!block) return html;
  const o = block.original;
  for (const [key, value] of Object.entries(o)) {
    const expected = key === "description" ? esc(value) : value;
    if (!html.includes(expected)) throw new Error("English privacy content changed; update original." + key + " in i18n/legal/en.json");
  }
  return setDescription(applyAptoide(html, "en", block), block.content.altDescription);
}

export function withAptoide(legal, block) {
  if (!block) return legal;
  const t = block.content;
  const p = legal.privacy;
  return {
    ...legal,
    privacy: {
      ...p,
      intro: t.altIntro,
      hApp: t.altHeading,
      appItems: [t.altApp, ...p.appItems.slice(1)],
      purchases: t.altPurchases,
      description: t.altDescription
    }
  };
}

export { renderSection as renderAptoideSection };
