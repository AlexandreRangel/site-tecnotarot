#!/usr/bin/env node
/**
 * Syncs all 78 cards' complete Ficha reading data + 32-locale Ficha UI labels
 * directly from origin/main of /workspace/tarot-app (never touches tarot-app working tree).
 *
 * Outputs:
 *   - data/ficha-ui.json (UI labels for all 32 site locales)
 *   - data/showcase-titles.json (only the 3 showcase card titles per locale, for the static pages)
 *   - <CARDS_PRIVATE_DIR>/<locale>.json: full readings, written OUTSIDE the site repo
 *     (default /workspace/tecnotarot-private/cards) because the public site no longer
 *     ships the readings bank; the draw Worker reads them from KV.
 */
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "..");
const TAROT_REPO = process.env.TAROT_APP_REPO || "/workspace/tarot-app";
const CARDS_OUT_DIR = resolve(process.env.CARDS_PRIVATE_DIR || "/workspace/tecnotarot-private/cards");
const SHOWCASE_TITLES_OUT = resolve(ROOT, "data/showcase-titles.json");
const SHOWCASE_IDS = [0, 3, 17];
if (CARDS_OUT_DIR === ROOT || CARDS_OUT_DIR.startsWith(ROOT + "/")) {
  throw new Error("CARDS_PRIVATE_DIR must be outside the site repo: " + CARDS_OUT_DIR);
}
const FICHA_UI_OUT = resolve(ROOT, "data/ficha-ui.json");

const languages = JSON.parse(readFileSync(resolve(ROOT, "i18n/languages.json"), "utf8"));

const GENERATED_LABELS = {
  "pt-BR": ["Luz:", "Sombra:"],
  "pt-PT": ["Luz:", "Sombra:"],
  en: ["Light:", "Shadow:"],
  es: ["Luz:", "Sombra:"],
  fr: ["Lumière:", "Ombre:"],
};

const ELEMENT_KEYS = new Set(["fogo", "agua", "terra", "ar"]);

function elementKeyFromSuit(naipe) {
  switch ((naipe || "").toLowerCase()) {
    case "paus":
    case "bastoes":
    case "bastões":
    case "wands":
      return "fogo";
    case "copas":
    case "cups":
      return "agua";
    case "espadas":
    case "swords":
      return "ar";
    case "ouros":
    case "pentaculos":
    case "pentáculos":
    case "pentacles":
    case "coins":
      return "terra";
    default:
      return null;
  }
}

function squeezed(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

/** Exact neutral GenderInflection.resolve(text, gender: .neutral) from TarotCore */
function resolveGenderNeutral(text) {
  if (!text || typeof text !== "string") return "";
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "{") {
      const close = text.indexOf("}", i + 1);
      if (close !== -1) {
        const inner = text.slice(i + 1, close);
        if (inner.includes("|")) {
          const parts = inner.split("|");
          if (parts.length >= 2 && parts.length <= 3) {
            out += parts.length >= 3 ? parts[2] : parts[0];
            i = close + 1;
            continue;
          }
        }
      }
    }
    out += text[i];
    i++;
  }
  return out;
}

function resolveFragment(frag, cardShortName) {
  if (!frag) return "";
  const base = frag.texto_neutro || frag.texto || "";
  return squeezed(resolveGenderNeutral(base).replaceAll("{carta}", cardShortName));
}

function stripSuffix(suffix, text) {
  if (!suffix || !text) return null;
  const s = squeezed(suffix);
  const t = squeezed(text);
  if (!s || !t.endsWith(s)) return null;
  const head = squeezed(t.slice(0, t.length - s.length));
  return head.length > 0 ? head : null;
}

function stripPrefixLabels(labels, text) {
  for (const label of labels) {
    if (text.startsWith(label)) {
      const rest = squeezed(text.slice(label.length));
      if (rest) return rest;
    }
  }
  return text;
}

function formatLeadIn(label, locale) {
  let word = String(label || "").trim();
  while (word.endsWith(":") || word.endsWith("：")) {
    word = word.slice(0, -1).trim();
  }
  if (locale === "fr" || locale.startsWith("fr-")) return word + "\u202F: ";
  if (locale.startsWith("zh") || locale === "ja" || locale.startsWith("ja-")) return word + "：";
  return word + ": ";
}

function splitLightShadow(paragraph, lightLabels, shadowLabels, shadowHint) {
  for (let i = 0; i < lightLabels.length; i++) {
    const ll = lightLabels[i];
    const sl = shadowLabels[i];
    if (paragraph.startsWith(ll)) {
      const marker = " " + sl;
      const cut = paragraph.indexOf(marker, ll.length);
      if (cut !== -1) {
        const l = squeezed(paragraph.slice(ll.length, cut));
        const s = squeezed(paragraph.slice(cut + marker.length));
        if (l && s) return { kind: "lightShadow", light: l, shadow: s };
      }
    }
  }
  if (shadowHint) {
    const lead = stripSuffix(shadowHint, paragraph);
    if (lead) return { kind: "lightShadow", light: lead, shadow: shadowHint };
  }
  return { kind: "lightShadow", paragraphs: [paragraph] };
}

function extractSections(doc, locale) {
  const shortName = doc.nome_curto || doc.nome || "";
  const baseLoc = locale.split("-")[0];
  const labelPair = GENERATED_LABELS[locale] || GENERATED_LABELS[baseLoc] || null;
  const lightLabels = labelPair ? [labelPair[0]] : [];
  const shadowLabels = labelPair ? [labelPair[1]] : [];

  const blocos = doc.blocos || {};
  const shadowHint = resolveFragment(blocos.sombra?.[0], shortName);
  const questionHint = resolveFragment(blocos.pergunta?.[0], shortName);
  const shortAdviceHint = resolveFragment(blocos.conselho?.[0], shortName);

  // Prefer authored secoes (versao === 1) if present
  if (doc.secoes && doc.secoes.versao === 1 && doc.secoes.completo) {
    const p = doc.secoes.completo;
    const res = (v) => (v ? squeezed(resolveGenderNeutral(v).replaceAll("{carta}", shortName)) : "");
    const out = [];
    const sobre = res(p.sobre);
    if (sobre) out.push({ kind: "about", paragraphs: [sobre] });
    const luz = res(p.luz);
    const sombra = res(p.sombra);
    if (luz && sombra) {
      out.push({
        kind: "lightShadow",
        light: stripPrefixLabels(lightLabels, luz),
        shadow: stripPrefixLabels(shadowLabels, sombra),
      });
    }
    const conselho = res(p.conselho);
    if (conselho) out.push({ kind: "advice", paragraphs: [conselho] });
    const pergunta = res(p.pergunta);
    if (pergunta) out.push({ kind: "question", paragraphs: [pergunta] });
    const simbolos = res(p.simbolos);
    if (simbolos) out.push({ kind: "symbols", paragraphs: [simbolos] });
    const tradicao = res(p.tradicao);
    if (tradicao) out.push({ kind: "tradition", paragraphs: [tradicao] });
    const fecho = res(p.fecho);
    if (fecho) out.push({ kind: "closing", paragraphs: [fecho] });
    if (out.length > 0) return out;
  }

  // Otherwise derive from niveis.completo (exact ReadingSections.cardSections logic)
  const rawFull = doc.niveis?.completo || doc.niveis?.medio || doc.niveis?.curto || "";
  const resolved = resolveGenderNeutral(rawFull).replaceAll("{carta}", shortName);
  const body = resolved
    .split(/\n\s*\n/)
    .map((p) => squeezed(p))
    .filter(Boolean);

  if (body.length === 6) {
    const out = [{ kind: "about", paragraphs: [body[0]] }];
    out.push(splitLightShadow(body[1], lightLabels, shadowLabels, shadowHint));
    const adviceLead = questionHint ? stripSuffix(questionHint, body[2]) : null;
    if (adviceLead) {
      out.push({ kind: "advice", paragraphs: [adviceLead] });
      out.push({ kind: "question", paragraphs: [questionHint] });
    } else {
      out.push({ kind: "advice", paragraphs: [body[2]] });
    }
    out.push({ kind: "symbols", paragraphs: [body[3]] });
    out.push({ kind: "tradition", paragraphs: [body[4]] });
    out.push({ kind: "closing", paragraphs: [body[5]] });
    return out;
  }

  if (body.length === 3) {
    const out = [{ kind: "about", paragraphs: [body[0]] }];
    out.push(splitLightShadow(body[1], lightLabels, shadowLabels, shadowHint));
    const adviceLead = questionHint ? stripSuffix(questionHint, body[2]) : null;
    if (adviceLead) {
      out.push({ kind: "advice", paragraphs: [adviceLead] });
      out.push({ kind: "question", paragraphs: [questionHint] });
    } else {
      out.push({ kind: "advice", paragraphs: [body[2]] });
    }
    return out;
  }

  if (body.length === 1 && shortAdviceHint) {
    const lead = stripSuffix(shortAdviceHint, body[0]);
    if (lead) {
      return [
        { kind: "about", paragraphs: [lead] },
        { kind: "advice", paragraphs: [shortAdviceHint] },
      ];
    }
  }

  return body.length ? [{ kind: "about", paragraphs: body }] : [];
}

// Extract textos + ChromeStrings.json from origin/main into a temp dir
const work = mkdtempSync(join(tmpdir(), "tarot-sync-"));
try {
  execFileSync(
    "bash",
    [
      "-lc",
      `git -C "${TAROT_REPO}" archive origin/main TarotCore/Sources/TarotCore/textos TarotCore/Sources/TarotCore/ChromeStrings.json | tar -x -C "${work}"`,
    ],
    { stdio: "inherit" }
  );

  const chromePath = join(work, "TarotCore/Sources/TarotCore/ChromeStrings.json");
  const chrome = JSON.parse(readFileSync(chromePath, "utf8")).strings;
  const textosRoot = join(work, "TarotCore/Sources/TarotCore/textos");

  const getChrome = (key, locale, fallbackEn = "") => {
    const entry = chrome[key];
    if (!entry) return fallbackEn;
    return entry[locale] || entry[locale.split("-")[0]] || entry.en || fallbackEn;
  };

  // 1. Build data/ficha-ui.json for all 32 locales
  const fichaUi = {};
  for (const lang of languages) {
    const loc = lang.code;
    const lightLabel = getChrome("reading.section.light", loc, "Light");
    const shadowLabel = getChrome("reading.section.shadow", loc, "Shadow");
    fichaUi[loc] = {
      kicker: getChrome("draw.kind.dailyCard", loc, "Single card"),
      headings: {
        about: getChrome("reading.section.about", loc, "About the card"),
        lightShadow: getChrome("reading.section.lightShadow", loc, "Light and shadow"),
        advice: getChrome("cardSave.fullGamePosition.conselho", loc, "Advice"),
        question: getChrome("reading.section.question", loc, "To reflect on"),
        symbols: getChrome("reading.section.symbols", loc, "Symbols"),
        tradition: getChrome("reading.section.tradition", loc, "In the tradition"),
        closing: getChrome("reading.section.closing", loc, "To take with you"),
      },
      lightLeadIn: formatLeadIn(lightLabel, loc),
      shadowLeadIn: formatLeadIn(shadowLabel, loc),
      facts: {
        arcana: getChrome("reading.ficha.arcana", loc, "Arcana"),
        major: getChrome("reading.ficha.major", loc, "Major"),
        minor: getChrome("reading.ficha.minor", loc, "Minor"),
        number: getChrome("reading.ficha.number", loc, "Number"),
        astro: getChrome("reading.ficha.astro", loc, "Astrology"),
        element: getChrome("reading.ficha.element", loc, "Element"),
        keywords: getChrome("reading.ficha.keywords", loc, "Keywords"),
      },
      elements: {
        fogo: getChrome("cardSave.fullGamePosition.fogo", loc, "Fire"),
        agua: getChrome("cardSave.fullGamePosition.agua", loc, "Water"),
        terra: getChrome("cardSave.fullGamePosition.terra", loc, "Earth"),
        ar: getChrome("cardSave.fullGamePosition.ar", loc, "Air"),
      },
    };
  }
  if (existsSync(FICHA_UI_OUT)) {
    try {
      const prev = JSON.parse(readFileSync(FICHA_UI_OUT, "utf8"));
      for (const loc of Object.keys(fichaUi)) {
        for (const key of ["kicker", "marseilleParenthetical", "fullInAppNotice", "rateLimited", "drawError"]) {
          if (prev[loc] && typeof prev[loc][key] === "string") fichaUi[loc][key] = prev[loc][key];
        }
      }
    } catch {
      // ignore unreadable previous file
    }
  }
  mkdirSync(dirname(FICHA_UI_OUT), { recursive: true });
  writeFileSync(FICHA_UI_OUT, JSON.stringify(fichaUi, null, 2) + "\n", "utf8");

  // 2. Build the private full-readings files (outside the repo) for all 32 locales
  mkdirSync(CARDS_OUT_DIR, { recursive: true });
  const showcaseTitles = {};
  const enEssencia = JSON.parse(readFileSync(join(textosRoot, "en/ficha/essencia.json"), "utf8")).cartas || {};

  let totalCards = 0;
  let fullSplitCount = 0;
  let lightShadowSplitCount = 0;
  let questionSplitCount = 0;
  let fallbackCount = 0;

  for (const lang of languages) {
    const loc = lang.code;
    const locDir = join(textosRoot, loc);
    const cartasDir = join(locDir, "cartas");
    const essPath = join(locDir, "ficha/essencia.json");
    const essCartas = existsSync(essPath)
      ? JSON.parse(readFileSync(essPath, "utf8")).cartas || {}
      : {};

    const files = readdirSync(cartasDir)
      .filter((f) => f.endsWith(".json"))
      .sort();

    const cards = [];
    for (const f of files) {
      const doc = JSON.parse(readFileSync(join(cartasDir, f), "utf8"));
      const id = Number(doc.id);
      const ess = essCartas[String(id)] || enEssencia[String(id)] || {};
      const sections = extractSections(doc, loc);

      const suit = doc.naipe || "";
      const rawEl = elementKeyFromSuit(suit) || (ELEMENT_KEYS.has(doc.elemento) ? doc.elemento : null) || (ELEMENT_KEYS.has(ess.elemento) ? ess.elemento : null) || "";
      const astro = squeezed(ess.astro || "");
      const subtitle = squeezed(ess.subtitulo || "");
      const keywords = Array.isArray(ess.palavras_chave)
        ? ess.palavras_chave.map((k) => squeezed(k)).filter(Boolean).slice(0, 3)
        : [];

      const aboutSec = sections.find((s) => s.kind === "about");
      const teaser = aboutSec?.paragraphs?.[0] || resolveFragment(doc.blocos?.abertura?.[0], doc.nome_curto || doc.nome) || "";

      totalCards++;
      if (sections.length >= 6) fullSplitCount++;
      else fallbackCount++;
      if (sections.some((s) => s.kind === "lightShadow" && s.light && s.shadow)) lightShadowSplitCount++;
      if (sections.some((s) => s.kind === "question")) questionSplitCount++;

      cards.push({
        id,
        name: doc.nome,
        arcana: doc.arcano || (id < 22 ? "maior" : "menor"),
        numero: typeof doc.numero === "number" ? doc.numero : id,
        suit,
        element: rawEl,
        astro,
        subtitle,
        keywords,
        teaser,
        sections,
      });
    }

    cards.sort((a, b) => a.id - b.id);
    if (cards.length !== 78) {
      throw new Error(`Expected 78 cards for ${loc}, got ${cards.length}`);
    }
    const names = Object.fromEntries(cards.map((c) => [c.id, c.name]));
    showcaseTitles[loc] = Object.fromEntries(SHOWCASE_IDS.map((id) => [String(id), names[id]]));
    writeFileSync(resolve(CARDS_OUT_DIR, `${loc}.json`), JSON.stringify(cards) + "\n", "utf8");
  }

  writeFileSync(SHOWCASE_TITLES_OUT, JSON.stringify(showcaseTitles, null, 1) + "\n", "utf8");

  console.log(`Synced ${totalCards} cards across ${languages.length} locales.`);
  console.log(`  6+ sections: ${fullSplitCount}/${totalCards}, light/shadow split: ${lightShadowSplitCount}/${totalCards}, question split: ${questionSplitCount}/${totalCards}, fallback: ${fallbackCount}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
