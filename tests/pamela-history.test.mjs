// History link and popup of the Pamela Colman Smith deck (30/12/2026, Alexandre).
// PLAYWRIGHT_PATH / CHROME_PATH override the default locations of Playwright and Chrome.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const json = (p) => JSON.parse(readFileSync(join(root, p), "utf8"));
const firstExisting = (...paths) => paths.find((p) => p && existsSync(p));
const pwPath = firstExisting(process.env.PLAYWRIGHT_PATH, "/workspace/mys23/node_modules/playwright/index.mjs");
const chromePath = firstExisting(process.env.CHROME_PATH, "/usr/bin/google-chrome", "C:/Program Files/Google/Chrome/Application/chrome.exe");
assert.ok(pwPath, "Playwright not found: set PLAYWRIGHT_PATH to its index.mjs");
const { chromium } = await import(pathToFileURL(pwPath).href);

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".m4a": "audio/mp4", ".webp": "image/webp", ".woff2": "font/woff2" };
const languages = json("i18n/languages.json");
const KEYS = ["link", "title", "p1", "p2", "p3", "p4", "p5", "sourcesTitle", "source1", "source2", "source3"];
const pathOf = (code) => (code === "en" ? "/" : `/${code.toLowerCase()}/`);
const LINK = ".deck-history-link";
const BODY = ["p1", "p2", "p3", "p4", "p5"];
const SHY = /\u00AD/g;
// Languages without hyphenation (Vietnamese words have a single syllable)
const NO_HYPHENS = ["ja", "zh-Hans", "zh-Hant", "ko", "th", "ar", "he", "hi", "vi"];
const HYPHENATION = json("scripts/history-hyphenation.json");
// Length of the five paragraphs (condensed text, plus the other name of the deck and her full name, MYS-160)
const CHARS = { en: 2079, "pt-BR": 2078, "pt-PT": 2099, es: 2171, "es-ES": 2178, fr: 2216, de: 2251, it: 2127, nl: 2291, ru: 2068, ja: 991, ko: 1082, "zh-Hans": 735, "zh-Hant": 878, ar: 1779, tr: 2004, pl: 2078, cs: 1958, da: 2087, el: 2263, fi: 2146, he: 1621, hi: 2027, hu: 2007, id: 2227, ms: 2243, nb: 2057, ro: 2206, sv: 2100, th: 1934, uk: 2020, vi: 2084 };
const LINK_LABELS = {
  "en": "Pamela Colman Smith history",
  "pt-BR": "História de Pamela Colman Smith",
  "pt-PT": "História de Pamela Colman Smith",
  "ar": "قصة باميلا كولمان سميث",
  "cs": "Příběh Pamely Colman Smith",
  "da": "Pamela Colman Smiths historie",
  "de": "Die Geschichte von Pamela Colman Smith",
  "el": "Η ιστορία της Pamela Colman Smith",
  "es": "Historia de Pamela Colman Smith",
  "es-ES": "Historia de Pamela Colman Smith",
  "fi": "Pamela Colman Smithin tarina",
  "fr": "L’histoire de Pamela Colman Smith",
  "he": "הסיפור של Pamela Colman Smith",
  "hi": "पामेला कोलमैन स्मिथ की कहानी",
  "hu": "Pamela Colman Smith története",
  "id": "Kisah Pamela Colman Smith",
  "it": "La storia di Pamela Colman Smith",
  "ja": "パメラ・コールマン・スミスの物語",
  "ko": "파멜라 콜먼 스미스 이야기",
  "ms": "Kisah Pamela Colman Smith",
  "nb": "Pamela Colman Smiths historie",
  "nl": "Het verhaal van Pamela Colman Smith",
  "pl": "Historia Pameli Colman Smith",
  "ro": "Povestea Pamelei Colman Smith",
  "ru": "История Памелы Колман Смит",
  "sv": "Pamela Colman Smiths historia",
  "th": "ประวัติของ Pamela Colman Smith",
  "tr": "Pamela Colman Smith’in hikâyesi",
  "uk": "Історія Памели Колман Сміт",
  "vi": "Câu chuyện về Pamela Colman Smith",
  "zh-Hans": "帕梅拉·科尔曼·史密斯的故事",
  "zh-Hant": "Pamela Colman Smith 的故事"
};
const TAGLINE_1909 = json("data/decks.json").tiers.included.find((d) => d.id === "classic").tagline;

let server, base, browser;
before(async () => {
  server = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    try {
      const data = await readFile(join(root, normalize(p)));
      res.writeHead(200, { "content-type": MIME[extname(p)] || "application/octet-stream" });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + server.address().port;
  browser = await chromium.launch({ executablePath: chromePath, headless: true, args: ["--mute-audio"] });
});
after(async () => { await browser?.close(); server?.close(); });

const DESKTOP = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

async function open(path, opts = DESKTOP) {
  const ctx = await browser.newContext(opts);
  await ctx.route((url) => !url.href.startsWith(base), (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForSelector(LINK);
  return { ctx, page, errors };
}
const isOpen = (page) => page.evaluate(() => !document.getElementById("history-modal").hidden);
const focused = (page) => page.evaluate(() => document.activeElement.className);

test("copy: complete and translated in the 32 languages, without forbidden terms", () => {
  assert.equal(languages.length, 32);
  // The forbidden words of the brand guide and their equivalents (first, unique, prediction, destiny).
  const EQUIVALENTS = {
    ar: /الأول[ىي]?(?!\p{L})|لأول|فريد|تنبؤ|مصير/u, cs: /první|poprvé|jedinečn|unikátn|předpově|osud/i, da: /(?<!\p{L})første|unik|forudsig|skæbne/iu,
    de: /(?<!\p{L})erst(e|en|er|es|mals)(?!\p{L})|einzigartig|einmalig|vorhersag|schicksal/iu, el: /πρώτ|μοναδικ|πρόβλεψ|πεπρωμέν|μοίρα/i, en: /\b(first|unique|prediction|destiny|authorial)\b/i,
    es: /primer|únic|predicci|destino/i, fi: /ensimmäi|ensi kert|ainutlaat|ennust|kohtalo/i, fr: /(?<!\p{L})premi[eè]r|unique|prédiction|destin(?!\p{L})/iu,
    he: /ראשונ|ראשון|ייחודי|תחזית|ניבוי|גורל/, hi: /पहल[ीाे](?!\p{L})|प्रथम|अनोख|अद्वितीय|भविष्यवाणी|नियति|भाग्य/u, hu: /(?<!\p{L})első|először|egyedi|egyedülálló|jóslat|előrejelz|végzet|(?<!\p{L})sors/iu,
    id: /pertama|unik|ramalan|prediksi|takdir/i, it: /(?<!\p{L})prim[aoei](?!\p{L})|unic[oa]|previsione|destino/iu, ja: /最初|初めて|第一|唯一|独自|ユニーク|予言|予測|運命/,
    ko: /처음|최초|첫|유일|독특|고유|예언|예측|운명/, ms: /pertama|unik|ramalan|takdir/i, nb: /(?<!\p{L})første|unik|spådom|forutsig|skjebne/iu,
    nl: /(?<!\p{L})eerst(e)?(?!\p{L})|uniek|voorspel|(?<!\p{L})lot(?!\p{L})/iu, pl: /pierwsz|unikaln|wyjątkow|przepowied|przeznacz/i, "pt-BR": /\b(primeir|únic|previs|destino|autoral)/i, "pt-PT": /\b(primeir|únic|previs|destino|autoral)/i, "es-ES": /primer|únic|predicci|destino/i,
    ro: /(?<!\p{L})prim(a|ul|ele|ii)(?!\p{L})|unic|predicți|destin(?!\p{L})/iu, ru: /перв(ый|ая|ое|ые|ого|ой|ым)|впервые|уникальн|предсказ|судьб/i, sv: /(?<!\p{L})först|unik|förutsäg|(?<!\p{L})öde/iu,
    th: /แรก(?!บันดาล)|เอกลักษณ์|ทำนาย|พยากรณ์|โชคชะตา|พรหมลิขิต/, tr: /(?<!\p{L})ilk(?!\p{L})|benzersiz|eşsiz|kehanet|kader/iu, uk: /перш(ий|а|е|і|ого|ої)|вперше|унікальн|передбач|дол(я|ю|і)(?!\p{L})/iu,
    vi: /đầu tiên|lần đầu|độc đáo|duy nhất|dự đoán|tiên đoán|định mệnh|số phận/i, "zh-Hans": /第一|首次|首个|独特|唯一|预测|预言|命运/, "zh-Hant": /第一|首次|首個|獨特|唯一|預測|預言|命運/
  };
  const EVERYWHERE = /generativ|генератив|生成|생성|rider[- ]waite|райдер|\bpacks?\b|dolby|vj xorume|cc0|—/i;
  const en = json("i18n/en.json").pamelaHistory;
  const seen = new Map();
  for (const { code } of languages) {
    const h = json(`i18n/${code}.json`).pamelaHistory;
    assert.deepEqual(Object.keys(h), KEYS, code);
    const text = KEYS.map((k) => h[k]).join("\n");
    assert.ok(KEYS.every((k) => h[k].trim() === h[k] && h[k]), code);
    assert.doesNotMatch(text, EVERYWHERE, code);
    // The other name of the deck, always in this exact form (MYS-160)
    assert.ok(h.p1.includes("Rider–Waite–Smith"), code);
    assert.ok(EQUIVALENTS[code], code);
    assert.doesNotMatch(text, EQUIVALENTS[code], code);
    // Same facts in every language
    for (const [key, facts] of Object.entries({ title: ["1909"], p1: ["1909", "William Rider & Son", "78"], p2: ["1878"], p3: ["1901"], p5: ["1951", "1909"], source2: ["Pamela Colman Smith: The Untold Story", "U.S. Games Systems", "2018", "Stuart R. Kaplan", "Mary K. Greer", "Boyd Parsons"], source3: ["Pamela Colman Smith: Artist, Feminist, and Mystic", "Clemson University Press", "2021", "Elizabeth Foley O'Connor"] })) {
      for (const fact of facts) if (!(code === "ar" && fact === "78")) assert.ok(h[key].includes(fact), `${code}.${key}: ${fact}`);
    }
    if (code !== "en") {
      for (const k of KEYS.slice(0, 9)) assert.notEqual(h[k], en[k], `${code}.${k} is still in English`);
      assert.doesNotMatch(KEYS.slice(0, 9).map((k) => h[k]).join(" "), /\b(the deck|artist who|Queen of|Minor Arcana|Golden Dawn|between)\b/i, `${code}: English left`);
      if (!/^pt-/.test(code)) assert.doesNotMatch(text, /ção\b|ções\b|baralho|\btarô\b/i, `${code}: Portuguese left`);
    }
    assert.ok(!seen.has(h.p1), `${code} repeats ${seen.get(h.p1)}`);
    seen.set(h.p1, code);
  }
  for (const { code } of languages) assert.equal(json(`i18n/${code}.json`).pamelaHistory.link, LINK_LABELS[code], code);
  // Condensed text, in the same proportion everywhere; the soft hyphens belong to the build, never to the JSON.
  for (const { code } of languages) {
    const h = json(`i18n/${code}.json`).pamelaHistory;
    const chars = BODY.reduce((n, k) => n + [...h[k]].length, 0);
    assert.ok(Math.abs(chars / CHARS[code] - 1) <= 0.03, `${code}: ${chars} characters in the five paragraphs`);
    assert.ok(!Object.values(h).join("").includes("\u00AD"), `${code}: soft hyphen in the JSON`);
  }
  const el = json("i18n/el.json").pamelaHistory;
  assert.ok(el.p3.includes("στο Τάγμα της Χρυσής Χαραυγής"));
  assert.doesNotMatch(Object.values(el).join(" "), /Χρυσ\S*\s+Αυγ/i);
  const pt = json("i18n/pt-BR.json").pamelaHistory;
  assert.equal(pt.title, "Pamela Colman Smith e o tarô de 1909");
  assert.equal(pt.sourcesTitle, "Fontes e leituras");
  assert.match(pt.p5, /acompanhadas de música original em constante transformação\.$/);
  assert.match(en.p4, /Minor Arcana.*Queen of Wands/);
  assert.match(en.p5, /original ever-changing music\.$/);
});

test("static pages: the popup is pre-rendered in each language, closed and without links", () => {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  for (const { code } of languages) {
    const html = readFileSync(join(root, pathOf(code), "index.html"), "utf8");
    const { pamelaHistory: h, world } = json(`i18n/${code}.json`);
    const modal = html.slice(html.indexOf('<div class="world-modal history-modal"'), html.indexOf("<!-- PressKit modal"));
    assert.match(modal, /^<div class="world-modal history-modal" id="history-modal" hidden>/, code);
    const plain = modal.replace(SHY, "");
    for (const k of KEYS.slice(1)) assert.ok(plain.includes(`data-i18n="pamelaHistory.${k}">${esc(h[k])}<`), `${code}.${k}`);
    // Soft hyphens only in the five paragraphs, and every long lowercase word is in the reviewed list
    assert.ok(!html.replace(/<p data-i18n="pamelaHistory\.p\d">[^<]*<\/p>/g, "").includes("\u00AD"), `${code}: soft hyphen outside the paragraphs`);
    assert.equal(Boolean(HYPHENATION[code]), !NO_HYPHENS.includes(code), code);
    for (const k of BODY) assert.equal(modal.match(new RegExp(`pamelaHistory\\.${k}">([^<]*)<`))[1].includes("\u00AD"), !NO_HYPHENS.includes(code), `${code}.${k}: soft hyphens`);
    if (HYPHENATION[code]) {
      const known = new Set(HYPHENATION[code].replaceAll("-", "").split(" "));
      const missing = BODY.flatMap((k) => h[k].match(/[\p{L}\p{M}]+/gu)).filter((w) => [...w].length > 5 && !/^\p{Lu}/u.test(w) && !known.has(w));
      assert.deepEqual(missing, [], `${code}: words missing in scripts/history-hyphenation.json`);
    }
    assert.ok(modal.includes(`aria-label="${world.close}"`), `${code}: close label`);
    assert.doesNotMatch(modal, /<a\b|https?:/, code);
    assert.ok(html.includes("/js/history-popup.js?v=20261230-mys131c"), code);
  }
});

test("32 languages: one link, only in the Pamela card, right below its text; the popup fits and shows that language", async () => {
  const check = async ({ code, dir }) => {
    const { ctx, page, errors } = await open(pathOf(code), PHONE);
    const h = json(`i18n/${code}.json`).pamelaHistory;
    const s = await page.evaluate((sel) => {
      const links = [...document.querySelectorAll(sel)];
      const prev = links[0].previousElementSibling;
      return { n: links.length, text: links[0].textContent, prev: prev.className, tagline: prev.textContent, music: links[0].closest(".deck-card").querySelector(".music-btn").dataset.musicDeck, below: links[0].getBoundingClientRect().top - prev.getBoundingClientRect().bottom, line: getComputedStyle(links[0]).textDecorationLine };
    }, LINK);
    assert.deepEqual([s.n, s.text, s.prev, s.tagline, s.music, s.line], [1, h.link, "deck-tagline", TAGLINE_1909[code], "classic", "underline"], code);
    assert.ok(s.below >= 0 && s.below < 12, `${code}: ${s.below}px below the text`);
    await page.click(LINK);
    const m = await page.evaluate(() => {
      const p = document.querySelector(".history-panel"), b = document.querySelector(".history-body"), r = p.getBoundingClientRect(), c = document.querySelector(".history-close").getBoundingClientRect(), t = document.getElementById("history-modal-title").getBoundingClientRect();
      return { title: document.getElementById("history-modal-title").textContent, last: b.querySelector("p:nth-of-type(5)").textContent.replace(/\u00AD/g, ""), inside: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, scrolls: b.scrollHeight > b.clientHeight, sideways: b.scrollWidth - b.clientWidth, page: document.documentElement.scrollWidth - innerWidth, closeAfterTitle: c.left > t.left, dir: getComputedStyle(p).direction };
    });
    assert.deepEqual(m, { title: h.title, last: h.p5, inside: true, scrolls: true, sideways: 0, page: 0, closeAfterTitle: dir !== "rtl", dir: dir || "ltr" }, code);
    assert.deepEqual(errors, [], code);
    await ctx.close();
  };
  const queue = [...languages];
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await check(queue.shift()); }));
});

test("typography: text 15% larger, first-line indent, justified and hyphenated, still so after the i18n script runs", async () => {
  const check = async (code) => {
    const { ctx, page } = await open(pathOf(code));
    // Applies the texts once more, as js/i18n.js does on load
    await page.evaluate((c) => TecnoI18n.setLanguage(c), code);
    await page.click(LINK);
    for (const [width, { viewport }] of [["desktop", DESKTOP], ["phone", PHONE]]) {
      await page.setViewportSize(viewport);
      const s = await page.evaluate(() => {
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
        const paragraphs = [...document.querySelectorAll(".history-body > p")].map((p) => {
          const c = getComputedStyle(p), size = parseFloat(c.fontSize);
          return { rem: size / rem, indent: parseFloat(c.textIndent) / size, align: c.textAlign, hyphens: c.hyphens, gap: parseFloat(c.marginTop) + parseFloat(c.marginBottom), shy: p.textContent.includes("\u00AD"), lang: p.closest("[lang]").lang };
        });
        const sources = [...document.querySelectorAll(".history-sources li")].map((li) => [parseFloat(getComputedStyle(li).fontSize) / rem, parseFloat(getComputedStyle(li).textIndent)]);
        return { paragraphs, sources };
      });
      const label = `${code} ${width}`;
      const hyphenated = !NO_HYPHENS.includes(code);
      const loose = code === "th" || (code === "he" && width === "phone");
      const indent = code.startsWith("zh") ? 2 : code === "ja" || code === "ko" ? 1 : 1.6;
      assert.equal(s.paragraphs.length, 5, label);
      for (const p of s.paragraphs) {
        assert.ok(Math.abs(p.rem - 1.15) < 0.001, `${label}: ${p.rem}rem`);
        assert.ok(Math.abs(p.indent - indent) < 0.01, `${label}: indent ${p.indent}em`);
        assert.deepEqual([p.align, p.hyphens, p.gap, p.shy, p.lang], [loose ? "start" : "justify", hyphenated || code === "vi" ? "auto" : "manual", 0, hyphenated, code], label);
      }
      assert.deepEqual(s.sources, Array(3).fill([0.8125, 0]), `${label}: sources`);
    }
    await ctx.close();
  };
  const queue = languages.map(({ code }) => code);
  await Promise.all(Array.from({ length: 5 }, async () => { while (queue.length) await check(queue.shift()); }));
});

for (const [name, opts] of [["desktop", DESKTOP], ["phone", PHONE]]) {
  test(`${name}: Esc, close button and backdrop close it; focus is trapped and returns to the link`, async () => {
    const { ctx, page, errors } = await open("/pt-br/", opts);
    const closers = [
      () => page.keyboard.press("Escape"),
      () => page.click(".history-close"),
      () => page.mouse.click(4, 4)
    ];
    for (const closeIt of closers) {
      await page.focus(LINK);
      await page.keyboard.press("Enter");
      assert.equal(await isOpen(page), true);
      assert.match(await focused(page), /history-close/);
      for (const key of ["Tab", "Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
        await page.keyboard.press(key);
        assert.ok(await page.evaluate(() => document.querySelector(".history-panel").contains(document.activeElement)), key);
      }
      // A click on the text keeps the popup open, and Tab still stays inside
      await page.click(".history-body p");
      assert.equal(await isOpen(page), true);
      await page.keyboard.press("Tab");
      assert.ok(await page.evaluate(() => document.querySelector(".history-panel").contains(document.activeElement)));
      await closeIt();
      assert.equal(await isOpen(page), false);
      assert.equal(await focused(page), "deck-history-link");
      assert.equal(await page.evaluate(() => document.body.classList.contains("world-modal-open")), false);
    }
    const a11y = await page.evaluate(() => { const p = document.querySelector(".history-panel"); return [p.getAttribute("role"), p.getAttribute("aria-modal"), document.getElementById(p.getAttribute("aria-labelledby")).textContent, document.querySelector(".history-close").getAttribute("aria-label")]; });
    assert.deepEqual(a11y, ["dialog", "true", "Pamela Colman Smith e o tarô de 1909", "Fechar"]);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}

test("the click only opens the popup: no music, no navigation, carousels stay in step", async () => {
  const { ctx, page } = await open("/");
  const audio = [];
  page.on("request", (r) => { if (r.url().includes("/assets/audio/")) audio.push(r.url()); });
  const state = () => page.evaluate(() => ({ url: location.href, playing: TecnoAudio.getState().playing, y: scrollY, pressed: document.querySelectorAll('[data-music-deck][aria-pressed="true"]').length, cards: [...document.querySelectorAll(".tier-included .deck-slide.is-current")].map((i) => i.src.split("/").pop()) }));
  await page.locator(LINK).scrollIntoViewIfNeeded();
  const before = await state();
  await page.click(LINK);
  assert.equal(await isOpen(page), true);
  await page.waitForTimeout(300);
  await page.keyboard.press("Escape");
  const later = await state();
  assert.deepEqual(later, before);
  assert.equal(new Set(later.cards).size, 1);
  assert.deepEqual(audio, []);
  await ctx.close();
});

test("desktop: the music buttons of the three cards stay aligned", async () => {
  for (const path of ["/", "/pt-br/", "/ar/", "/de/"]) {
    const { ctx, page } = await open(path);
    const tops = await page.evaluate(() => [...document.querySelectorAll(".tier-included .music-btn")].map((b) => Math.round(b.getBoundingClientRect().top)));
    assert.equal(tops.length, 3);
    assert.equal(new Set(tops).size, 1, `${path}: ${tops}`);
    await ctx.close();
  }
});

test("reduced motion: the popup and the link do not animate", async () => {
  const { ctx, page } = await open("/", { ...DESKTOP, reducedMotion: "reduce" });
  await page.click(LINK);
  const motion = await page.evaluate(() => [".history-panel", "#history-modal .world-modal-backdrop"].map((s) => getComputedStyle(document.querySelector(s)).animationName).concat(getComputedStyle(document.querySelector(".deck-history-link")).transitionDuration));
  assert.deepEqual(motion, ["none", "none", "0s"]);
  await ctx.close();
});
