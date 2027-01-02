// MYS-164: public download floors (max, never a sum).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker.js";

const SCHEMA = ["0001_init", "0002_rustore_first_opens", "0004_store_release_state", "0005_store_release_at"]
  .map((f) => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");
const FLOORS = readFileSync(new URL("../migrations/0006_public_download_floors.sql", import.meta.url), "utf8");
globalThis.fetch = async () => new Response("", { status: 404 });
const AFTER = Date.parse("2027-01-02T15:00:00Z");

function makeEnv({ floors = true } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  if (floors) db.exec(FLOORS);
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
  const env = { DB, DOWNLOADS_BUCKET: {}, ADMIN_TOKEN: "admin-secret", DAILY_HASH_SALT: "salt" };
  for (const s of ["android", "windows", "macos"]) db.prepare("INSERT OR REPLACE INTO store_release_state (store, state, source) VALUES (?, 'released', 'manual')").run(s);
  return env;
}
const setPosted = (env, p) => {
  for (const [k, v] of Object.entries(p)) env.DB.raw.prepare("INSERT OR REPLACE INTO public_download_totals (platform, downloads, source, updated_at_utc) VALUES (?, ?, 'dashboard', '2027-01-02T03:58:29.000Z')").run(k, v);
};
const addMac = (env, n) => {
  for (let i = 0; i < n; i++) env.DB.raw.prepare("INSERT INTO download_events (ts_utc, day_brt, platform, version, file_key, visitor_hash, is_unique_day) VALUES ('2027-01-01T12:00:00Z', '2027-01-01', 'macos', 'v', 'k', ?, 0)").run("h" + i);
};
async function totals(env) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: AFTER });
  const res = await worker.fetch(new Request("https://downloads.tecnotarot.com/api/public-totals"), env, { waitUntil() {} });
  mock.timers.reset();
  return res.json();
}

test("floors lift android to 41 and keep windows at 1; total sums displayed values", async () => {
  const env = makeEnv();
  setPosted(env, { ios: 0, android: 0, macos: 0, windows: 1 });
  addMac(env, 8);
  const t = await totals(env);
  assert.deepEqual(t.platforms, { ios: 0, android: 41, macos: 8, windows: 1 });
  assert.equal(t.total, 50);
});

test("once the store value passes the floor it takes over, never summed", async () => {
  const env = makeEnv();
  setPosted(env, { ios: 0, android: 30, macos: 0, windows: 1 });
  assert.equal((await totals(env)).platforms.android, 41);
  setPosted(env, { android: 41 });
  assert.equal((await totals(env)).platforms.android, 41);
  setPosted(env, { android: 45, windows: 3 });
  const t = await totals(env);
  assert.equal(t.platforms.android, 45);
  assert.equal(t.platforms.windows, 3);
});

test("floors are read from D1, so they change without a deploy; 0 switches off", async () => {
  const env = makeEnv();
  setPosted(env, { ios: 0, android: 0, macos: 0, windows: 0 });
  env.DB.raw.prepare("UPDATE public_download_floors SET floor = 5 WHERE platform = 'windows'").run();
  assert.equal((await totals(env)).platforms.windows, 5);
  env.DB.raw.prepare("UPDATE public_download_floors SET floor = 0 WHERE platform = 'android'").run();
  assert.equal((await totals(env)).platforms.android, 0);
});

test("without the floors table the built-in defaults apply", async () => {
  const env = makeEnv({ floors: false });
  setPosted(env, { ios: 0, android: 0, macos: 0, windows: 0 });
  const t = await totals(env);
  assert.equal(t.platforms.android, 41);
  assert.equal(t.platforms.windows, 1);
});

test("macos never gets a floor and posted stays raw for the hourly sync", async () => {
  const env = makeEnv();
  setPosted(env, { ios: 0, android: 0, macos: 0, windows: 1 });
  addMac(env, 2);
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now: AFTER });
  const res = await worker.fetch(new Request("https://downloads.tecnotarot.com/api/stats?days=30", { headers: { Authorization: "Bearer admin-secret" } }), env, { waitUntil() {} });
  mock.timers.reset();
  const s = await res.json();
  assert.equal(s.publicTotals.posted.android, 0);
  assert.equal(s.publicTotals.platforms.macos, 2);
});

test("before release every count is still zero", async () => {
  const env = makeEnv();
  for (const s of ["android", "windows", "macos", "ios", "rustore"]) env.DB.raw.prepare("INSERT OR REPLACE INTO store_release_state (store, state, source) VALUES (?, 'held', 'manual')").run(s);
  const t = await totals(env);
  assert.equal(t.platforms.android, 0);
});
