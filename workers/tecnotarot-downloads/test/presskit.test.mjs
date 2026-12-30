
// MYS-133: press kit download counter per language and format.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { backup } from "../worker.js";

const SCHEMA = ["0001_init", "0002_rustore_first_opens", "0003_presskit_downloads"]
  .map((f) => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const SITE = { Origin: "https://tecnotarot.com", "Content-Type": "text/plain;charset=UTF-8" };
const admin = { Authorization: "Bearer admin-secret" };

function makeEnv(extra = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  const puts = new Map();
  const DB = {
    raw: db,
    prepare(sql) {
      let args = [];
      const api = {
        bind(...a) { args = a; return api; },
        async run() { return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
        async all() { return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
        async first() { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
      };
      return api;
    },
  };
  return { DB, DOWNLOADS_BUCKET: { puts, async put(k, v) { puts.set(k, v); } }, ADMIN_TOKEN: "admin-secret", DAILY_HASH_SALT: "salt", ...extra };
}

async function call(env, path, { method = "GET", headers = {}, body, now = "2026-12-30T15:00:00Z", ip = "203.0.113.9" } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: Date.parse(now) });
  const request = new Request(`https://downloads.tecnotarot.com${path}`, {
    method, body, headers: { "User-Agent": UA, "CF-Connecting-IP": ip, ...headers },
  });
  const res = await worker.fetch(request, env, { waitUntil() {} });
  mock.timers.reset();
  return res;
}
const click = (env, body, opts = {}) =>
  call(env, "/api/presskit/download", { method: "POST", headers: SITE, body: typeof body === "string" ? body : JSON.stringify(body), ...opts });
const read = async (env) => (await call(env, "/api/presskit/downloads", { headers: admin })).json();
const rows = (env) => env.DB.raw.prepare("SELECT * FROM presskit_downloads ORDER BY day_brt, slug, format").all().map((r) => ({ ...r }));

test("presskit: counts from now, before the app release, one row per BRT day, slug and format", async () => {
  const env = makeEnv();
  assert.deepEqual(env.DB.raw.prepare("PRAGMA table_info(presskit_downloads)").all().map((c) => c.name), ["day_brt", "slug", "format", "downloads"]);
  for (const b of [{ slug: "pt-br", format: "pdf" }, { slug: "pt-br", format: "pdf" }, { slug: "pt-br", format: "zip" }, { slug: "en", format: "zip" }]) {
    const res = await click(env, b);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://tecnotarot.com");
  }
  // 2026-12-31T02:30Z is still 2026-12-30 in BRT; 03:30Z is 2026-12-31.
  await click(env, { slug: "en", format: "pdf" }, { now: "2026-12-31T02:30:00Z" });
  await click(env, { slug: "en", format: "pdf" }, { now: "2026-12-31T03:30:00Z" });
  assert.deepEqual(rows(env), [
    { day_brt: "2026-12-30", slug: "en", format: "pdf", downloads: 1 },
    { day_brt: "2026-12-30", slug: "en", format: "zip", downloads: 1 },
    { day_brt: "2026-12-30", slug: "pt-br", format: "pdf", downloads: 2 },
    { day_brt: "2026-12-30", slug: "pt-br", format: "zip", downloads: 1 },
    { day_brt: "2026-12-31", slug: "en", format: "pdf", downloads: 1 },
  ]);
  const d = await read(env);
  assert.equal(d.total, 6);
  assert.equal(d.pdf, 4);
  assert.equal(d.zip, 2);
  assert.deepEqual(d.languages, [
    { slug: "en", downloads: 3, pdf: 2, zip: 1 },
    { slug: "pt-br", downloads: 3, pdf: 2, zip: 1 },
  ]);
});

test("presskit: accepts the coming pt-pt, es-es and es-419 slugs and any well-formed slug", async () => {
  const env = makeEnv();
  for (const slug of ["pt-pt", "es-es", "es-419", "zh-hant", "PT-PT"]) assert.equal((await click(env, { slug, format: "pdf" })).status, 204);
  const d = await read(env);
  assert.deepEqual(d.languages.map((l) => l.slug).sort(), ["es-419", "es-es", "pt-pt", "zh-hant"]);
  assert.equal(d.languages.find((l) => l.slug === "pt-pt").downloads, 2);
});

test("presskit: rejects bad slug, bad format, bad body, foreign origin and other methods", async () => {
  const env = makeEnv();
  for (const b of [{ slug: "../x", format: "pdf" }, { slug: "", format: "pdf" }, { slug: "en", format: "exe" }, { format: "pdf" }, [], "nope", { slug: "a".repeat(40), format: "pdf" }]) {
    assert.equal((await click(env, b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await click(env, "x".repeat(300))).status, 413);
  assert.equal((await click(env, { slug: "en", format: "pdf" }, { headers: { Origin: "https://evil.example" } })).status, 403);
  assert.equal((await click(env, { slug: "en", format: "pdf" }, { headers: {} })).status, 403);
  assert.equal((await call(env, "/api/presskit/download")).status, 405);
  const pre = await call(env, "/api/presskit/download", { method: "OPTIONS", headers: { Origin: "https://www.tecnotarot.com" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("Access-Control-Allow-Origin"), "https://www.tecnotarot.com");
  assert.equal(rows(env).length, 0);
  // Referer is accepted when Origin is absent.
  assert.equal((await click(env, { slug: "en", format: "pdf" }, { headers: { Referer: "https://tecnotarot.com/pt-br/" } })).status, 204);
  assert.equal(rows(env).length, 1);
});

test("presskit: robots, automated browsers and floods are not counted", async () => {
  let allowed = true;
  const keys = [];
  const env = makeEnv({ PRESSKIT_LIMIT: { limit: async ({ key }) => (keys.push(key), { success: allowed }) } });
  for (const ua of ["", "Googlebot/2.1", "curl/8.5.0", "Mozilla/5.0 HeadlessChrome/131.0"]) {
    assert.equal((await click(env, { slug: "en", format: "pdf" }, { headers: { ...SITE, "User-Agent": ua } })).status, 204);
  }
  assert.equal((await click(env, { slug: "en", format: "pdf", automated: true })).status, 204);
  assert.equal(rows(env).length, 0);
  allowed = false;
  assert.equal((await click(env, { slug: "en", format: "pdf" })).status, 429);
  assert.equal(rows(env).length, 0);
  assert.ok(keys.length > 0);
});

test("presskit: reading needs the admin token and nothing goes into the app totals", async () => {
  const env = makeEnv();
  await click(env, { slug: "ja", format: "zip" });
  assert.equal((await call(env, "/api/presskit/downloads")).status, 401);
  assert.equal((await call(env, "/api/presskit/downloads", { headers: { Authorization: "Bearer wrong" } })).status, 401);
  assert.equal((await call(env, "/api/presskit/downloads", { method: "POST", headers: admin })).status, 405);
  const totals = await (await call(env, "/api/public-totals")).json();
  assert.equal(totals.total, 0);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) AS n FROM download_events").get().n, 0);
  const rs = await (await call(env, "/api/rustore/installs", { headers: admin })).json();
  assert.equal(rs.downloads, 0);
});

test("presskit: the daily backup carries the aggregate and survives a missing table", async () => {
  const env = makeEnv();
  await click(env, { slug: "fr", format: "pdf" }, { now: "2027-01-01T15:00:00Z" });
  await backup(env, Date.parse("2027-01-02T03:15:00Z"));
  const saved = () => JSON.parse(env.DOWNLOADS_BUCKET.puts.get("backups/downloads-2027-01-01.json")).presskitDownloads;
  assert.deepEqual(saved(), [{ day: "2027-01-01", slug: "fr", format: "pdf", downloads: 1 }]);
  env.DB.raw.exec("DROP TABLE presskit_downloads");
  await backup(env, Date.parse("2027-01-02T03:15:00Z"));
  assert.equal(saved(), null);
});
