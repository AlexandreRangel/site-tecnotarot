// Builds data/world-stats.json from aggregated GA4 numbers (no personal data).
// Input: a JSON export with this shape (prepared from GA4 reports "Visits by country" and
// "Language" for the Tecno Tarot property, e.g. via the Google Analytics connector):
//   { "totalVisits": 123, "countries": { "BR": 40, "US": 30 }, "languages": { "en": 50, "pt-BR": 40 } }
// countries keys: ISO 3166-1 alpha-2. languages keys: site language codes (i18n/languages.json).
// Usage: node scripts/update-world-stats.mjs path/to/ga4-export.json
import { readFileSync, writeFileSync } from "node:fs";

const input = process.argv[2];
if (!input) {
  console.error("Usage: node scripts/update-world-stats.mjs <ga4-export.json>");
  process.exit(1);
}
const src = JSON.parse(readFileSync(input, "utf8"));
const clean = (obj) => {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const n = Number(typeof v === "object" && v !== null ? v.visits : v);
    if (Number.isFinite(n) && n > 0) out[k] = Math.round(n);
  }
  return out;
};
const countries = clean(src.countries);
const languages = clean(src.languages);
const sum = Object.values(countries).reduce((a, b) => a + b, 0);
const total = Number.isFinite(Number(src.totalVisits)) ? Math.round(Number(src.totalVisits)) : sum;
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const out = {
  updatedAt: today,
  source: "Google Analytics (aggregated)",
  totalVisits: total,
  countries,
  languages,
};
writeFileSync(new URL("../data/world-stats.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`world-stats.json updated: ${total} visits, ${Object.keys(countries).length} countries, ${Object.keys(languages).length} languages`);
