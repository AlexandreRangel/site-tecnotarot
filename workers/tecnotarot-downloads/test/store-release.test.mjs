// MYS-140: release state of each store (automatic checks, manual endpoint, public fields and cron).
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { RELEASE_AT, RUSTORE_RELEASE_AT } from "../worker.js";

const migration = (f) => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8");
const BASE = ["0001_init", "0002_rustore_first_opens", "0003_presskit_downloads"].map(migration).join("\n");
const STORES = ["android", "windows", "rustore", "ios", "macos"];
const RELEASE = Date.parse(RELEASE_AT);
const RUSTORE = Date.parse(RUSTORE_RELEASE_AT);
const MIN = 60000;
const admin = { Authorization: "Bearer admin-secret" };

function makeEnv({ table = true } = {}) {
  const db = new DatabaseSync(":memory:");
  db.exec(BASE + (table ? migration("0004_store_release_state") : ""));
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
  return { DB, DOWNLOADS_BUCKET: { puts, async put(k, v) { puts.set(k, v); } }, ADMIN_TOKEN: "admin-secret" };
}

// What the three store sites answer. A function may throw or change a state while the check is running.
const web = { windows: null, rustore: null, android: null, calls: [] };
const PUBLISHED = {
  windows: () => Response.json({ Products: [{ ProductId: "9nrx3zpsvcs2" }] }),
  rustore: () => new Response('<link href="https://www.rustore.ru/catalog/app/org.quasecinema.tarot">'),
};
function resetWeb() {
  web.windows = () => Response.json({ Products: [] });
  web.rustore = () => new Response("org.quasecinema.tarot", { status: 404 });
  web.android = () => new Response("Install org.quasecinema.tarot"); // 200 before publication, as in real life
  web.calls = [];
}
globalThis.fetch = async (url, init) => {
  const store = { "displaycatalog.mp.microsoft.com": "windows", "www.rustore.ru": "rustore", "play.google.com": "android" }[new URL(url).hostname];
  assert.ok(store, url);
  assert.equal(init.redirect, "manual");
  assert.ok(init.signal instanceof AbortSignal);
  web.calls.push(store);
  return web[store]();
};
test.beforeEach(resetWeb);
test.afterEach(() => mock.timers.reset());

async function at(now, run) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now });
  const pending = [];
  const res = await run({ waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  return res;
}
const cron = (env, now, expression = "*/5 * * * *") =>
  at(now, (ctx) => worker.scheduled({ cron: expression, scheduledTime: now }, env, ctx));
const call = (env, path, { now = RELEASE + MIN, ...init } = {}) =>
  at(now, (ctx) => worker.fetch(new Request(`https://downloads.tecnotarot.com${path}`, init), env, ctx));
const act = (env, store, action, opts = {}) =>
  call(env, "/api/store-release", { method: "POST", headers: admin, body: JSON.stringify({ store, action }), ...opts });
const report = async (env, now) => (await (await call(env, "/api/store-release", { headers: admin, now })).json()).stores;
const totals = async (env, now) => (await call(env, "/api/public-totals", { now })).json();
const only = (...released) => Object.fromEntries(STORES.map((s) => [s, released.includes(s)]));

test("no check and no automatic release before each store's instant", async () => {
  const env = makeEnv();
  Object.assign(web, PUBLISHED);
  await cron(env, RUSTORE - 1);
  await totals(env, RUSTORE - 1);
  assert.deepEqual(web.calls, []);
  await cron(env, RUSTORE);
  assert.deepEqual(web.calls, ["rustore"]);
  await cron(env, RELEASE - 1);
  assert.deepEqual(web.calls, ["rustore"]);
  assert.deepEqual((await totals(env, RELEASE - 1)).stores, only("rustore"));
  await cron(env, RELEASE);
  assert.deepEqual((await totals(env, RELEASE)).stores, only("rustore", "windows"));
});

test("windows: only the exact product in the public catalog counts", async () => {
  const negatives = {
    empty: () => Response.json({ Products: [] }),
    "wrong id": () => Response.json({ Products: [{ ProductId: "9NRX3ZPSVCS3" }, {}, null] }),
    "not an array": () => Response.json({ Products: { ProductId: "9NRX3ZPSVCS2" } }),
    "null body": () => Response.json(null),
    "not JSON": () => new Response("<html>9NRX3ZPSVCS2</html>"),
    "HTTP 500": () => Response.json({ Products: [{ ProductId: "9NRX3ZPSVCS2" }] }, { status: 500 }),
    offline: () => { throw new TypeError("offline"); },
    timeout: () => { throw new DOMException("late", "TimeoutError"); },
  };
  const env = makeEnv();
  let now = RELEASE;
  for (const [name, answer] of Object.entries(negatives)) {
    web.windows = answer;
    await cron(env, (now += 5 * MIN));
    const { windows } = await report(env, now);
    assert.deepEqual([windows.state, windows.source, windows.lastCheck.published], ["pending", null, false], name);
    assert.equal(windows.lastCheck.at, new Date(now).toISOString(), name);
  }
  assert.equal((await report(env, now)).windows.lastCheck.result, "timeout");
  web.windows = PUBLISHED.windows;
  await cron(env, (now += 5 * MIN));
  const { windows } = await report(env, now);
  assert.deepEqual(windows, {
    state: "released", source: "auto", changedAt: new Date(now).toISOString(), releaseAt: RELEASE_AT, autoDetect: true,
    lastCheck: { at: new Date(now).toISOString(), published: true, result: "in_catalog" },
  });
});

test("rustore: 404, redirect and a page without the app id are not published; 200 with it is", async () => {
  const env = makeEnv();
  let now = RUSTORE;
  for (const answer of [
    () => new Response("org.quasecinema.tarot", { status: 404 }),
    () => new Response(null, { status: 302, headers: { Location: "/catalog/app/org.quasecinema.tarot" } }),
    () => new Response("catalog"),
  ]) {
    web.rustore = answer;
    await cron(env, now);
    assert.equal((await report(env, now)).rustore.state, "pending");
    now += 5 * MIN;
  }
  web.rustore = PUBLISHED.rustore;
  await cron(env, now);
  const { rustore } = await report(env, now);
  assert.deepEqual([rustore.state, rustore.source, rustore.releaseAt], ["released", "auto", RUSTORE_RELEASE_AT]);
});

test("android, ios and macos are never released automatically", async () => {
  const env = makeEnv();
  Object.assign(web, PUBLISHED);
  for (let i = 0; i < 4; i++) {
    await cron(env, RELEASE + i * 5 * MIN);
    await totals(env, RELEASE + i * 5 * MIN);
  }
  const stores = await report(env);
  for (const s of ["android", "ios", "macos"]) assert.deepEqual([stores[s].state, stores[s].autoDetect], ["pending", false], s);
  assert.deepEqual([stores.android.lastCheck.published, stores.android.lastCheck.result], [null, "http_200_info_only"]);
  assert.equal(stores.ios.lastCheck, null);
  assert.equal((await act(env, "android", "release")).status, 200);
  assert.deepEqual((await totals(env)).stores, only("android", "windows", "rustore"));
});

test("released stays released, and a released or held store is not checked any more", async () => {
  const env = makeEnv();
  Object.assign(web, PUBLISHED);
  await cron(env, RELEASE);
  resetWeb();
  await cron(env, RELEASE + 5 * MIN);
  await totals(env, RELEASE + 60 * MIN);
  assert.deepEqual(web.calls, ["android"]);
  assert.deepEqual((await totals(env)).stores, only("windows", "rustore"));
});

test("manual endpoint: token, input and methods", async () => {
  const env = makeEnv();
  for (const headers of [{}, { Authorization: "Bearer nope" }, { Authorization: "admin-secret" }]) {
    assert.equal((await act(env, "windows", "release", { headers })).status, 401);
    assert.equal((await call(env, "/api/store-release", { headers })).status, 401);
  }
  const bad = ["{nope", "null", "[]", "{}", '{"store":"windows"}', '{"store":"linux","action":"release"}', '{"store":"windows","action":"toString"}',
    '{"store":["windows"],"action":"release"}', '{"store":"windows","action":["release"]}', '{"store":"windows","action":"release","x":1}'];
  for (const body of bad) {
    assert.equal((await call(env, "/api/store-release", { method: "POST", headers: admin, body })).status, 400, body);
  }
  assert.equal((await call(env, "/api/store-release", { method: "POST", headers: admin, body: " ".repeat(3000) })).status, 413);
  for (const method of ["PUT", "DELETE", "HEAD"]) {
    assert.equal((await call(env, "/api/store-release", { method, headers: admin })).status, 405, method);
  }
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM store_release_state").get().n, 0);
});

test("release, hold and reset; automatic checks respect a hold and resume after a reset", async () => {
  const env = makeEnv();
  Object.assign(web, PUBLISHED);
  let now = RELEASE - 60 * MIN;
  const early = await (await act(env, "windows", "release", { now })).json(); // accepted before the instant
  assert.deepEqual(Object.keys(early.stores), STORES);
  assert.deepEqual([early.ok, early.stores.windows.state, early.stores.windows.source, early.stores.windows.changedAt],
    [true, "released", "manual", new Date(now).toISOString()]);

  const held = await (await act(env, "windows", "hold", { now })).json(); // overrides released
  assert.deepEqual([held.stores.windows.state, held.stores.windows.source], ["held", "manual"]);
  await cron(env, (now = RELEASE));
  await totals(env, (now += 10 * MIN));
  assert.ok(!web.calls.includes("windows"));
  let data = await totals(env, now);
  assert.deepEqual([data.stores.windows, data.storeStates.windows], [false, "held"]);

  const reset = await (await act(env, "windows", "reset", { now })).json();
  assert.deepEqual([reset.stores.windows.state, reset.stores.windows.source], ["pending", null]);
  await cron(env, (now += 5 * MIN));
  assert.deepEqual([(await report(env, now)).windows.state, (await report(env, now)).windows.source], ["released", "auto"]);

  await act(env, "macos", "hold", { now });
  data = await totals(env, now);
  assert.equal(data.storeStates.macos, "held");
  assert.equal(data.platforms.macos, 0); // counters are not affected
});

test("MYS-143: with every store held, no check runs and nothing is released, by cron or by visitors", async () => {
  const env = makeEnv();
  Object.assign(web, PUBLISHED);
  for (const s of STORES) await act(env, s, "hold", { now: RUSTORE - MIN });
  for (const now of [RUSTORE, RELEASE, RELEASE + 60 * MIN, RELEASE + 30 * 24 * 60 * MIN]) {
    await cron(env, now);
    const data = await totals(env, now);
    assert.deepEqual([data.storeStates, data.stores, data.released], [Object.fromEntries(STORES.map((s) => [s, "held"])), only(), false]);
  }
  assert.deepEqual(web.calls, []);
});

test("a hold set while a check is running wins", async () => {
  const env = makeEnv();
  web.windows = () => {
    env.DB.raw.exec("UPDATE store_release_state SET state = 'held', source = 'manual' WHERE store = 'windows'");
    return PUBLISHED.windows();
  };
  await cron(env, RELEASE);
  const { windows } = await report(env);
  assert.deepEqual([windows.state, windows.source], ["held", "manual"]);
});

test("public-totals fallback: checks a pending store after 2 minutes, once for simultaneous visitors", async () => {
  const env = makeEnv();
  await cron(env, RELEASE);
  web.calls = [];
  await totals(env, RELEASE + MIN);
  assert.deepEqual(web.calls, []); // last check is recent
  Object.assign(web, PUBLISHED);
  const now = RELEASE + 3 * MIN;
  const answers = await at(now, (ctx) => Promise.all(Array.from({ length: 10 }, () =>
    worker.fetch(new Request("https://downloads.tecnotarot.com/api/public-totals"), env, ctx))));
  for (const res of answers) assert.equal(res.status, 200);
  assert.deepEqual(web.calls.sort(), ["rustore", "windows"]);
  assert.deepEqual((await totals(env, now)).stores, only("windows", "rustore"));
});

test("missing table: everything is pending, and the first write creates it", async () => {
  const env = makeEnv({ table: false });
  const early = await totals(env, RUSTORE - 1);
  assert.deepEqual([early.stores, early.storeStates], [only(), Object.fromEntries(STORES.map((s) => [s, "pending"]))]);
  assert.equal((await report(env, RUSTORE - 1)).windows.state, "pending");
  await cron(env, RUSTORE - 1);
  assert.throws(() => env.DB.raw.prepare("SELECT 1 FROM store_release_state"));
  assert.equal((await act(env, "android", "release")).status, 200);
  assert.deepEqual((await totals(env)).stores, only("android"));

  const auto = makeEnv({ table: false });
  Object.assign(web, PUBLISHED);
  await cron(auto, RELEASE);
  assert.deepEqual((await totals(auto)).stores, only("windows", "rustore"));
  const columns = (e) => e.DB.raw.prepare("PRAGMA table_info(store_release_state)").all().map((c) => ({ ...c }));
  assert.deepEqual(columns(auto), columns(makeEnv())); // same table as the migration
});

test("public-totals keeps every old field and its cache rule, for GET and HEAD", async () => {
  const res = await call(makeEnv(), "/api/public-totals", { now: RELEASE - 1 });
  assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
  assert.deepEqual(await res.json(), {
    platforms: { ios: 0, android: 0, macos: 0, windows: 0 }, total: 0, releaseAt: RELEASE_AT, released: false, updatedAt: null,
    stores: only(), storeStates: Object.fromEntries(STORES.map((s) => [s, "pending"])),
    storeReleaseAt: { android: RELEASE_AT, windows: RELEASE_AT, rustore: RUSTORE_RELEASE_AT, ios: RELEASE_AT, macos: RELEASE_AT },
    decks: { chinese: { collectors: 0 } }, // TA-362: 0 without the table
  });
  assert.equal(await (await call(makeEnv(), "/api/public-totals", { method: "HEAD" })).text(), "");
});

test("cron: the backup runs only on its own schedule, the checks only on theirs", async () => {
  const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.deepEqual(JSON.parse(toml.match(/^crons = (\[.*?\])/m)[1]), ["15 3 * * *", "*/5 * * * *"]);
  const env = makeEnv();
  const now = Date.parse("2027-01-02T03:15:00Z");
  await cron(env, now);
  assert.equal(env.DOWNLOADS_BUCKET.puts.size, 0);
  assert.deepEqual(web.calls.sort(), ["android", "rustore", "windows"]);
  web.calls = [];
  await cron(env, now, "15 3 * * *");
  assert.deepEqual([...env.DOWNLOADS_BUCKET.puts.keys()], ["backups/downloads-2027-01-01.json"]);
  assert.deepEqual(web.calls, []);
  await cron(env, now, "0 0 1 1 *");
  assert.equal(env.DOWNLOADS_BUCKET.puts.size, 1);
});
