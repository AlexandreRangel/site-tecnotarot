// node --test workers/tecnotarot-downloads/test/worker.test.mjs  (Node 22.13+; uses node:sqlite as a D1 stand-in)
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { FILE_KEY, FILE_SIZE, FILE_SHA256, RELEASE_AT, RUSTORE_RELEASE_AT, backup, clean, parseRange } from "../worker.js";

const SCHEMA = ["0001_init", "0002_rustore_first_opens", "0004_store_release_state"]
  .map((f) => readFileSync(new URL(`../migrations/${f}.sql`, import.meta.url), "utf8")).join("\n");
// MYS-140: after the release, public-totals may check the stores. No test here reaches the network.
globalThis.fetch = async () => new Response("", { status: 404 });
const RELEASE = Date.parse(RELEASE_AT);
const AFTER = Date.parse("2027-01-02T15:00:00Z");
const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15";
const IP = "203.0.113.77";

function d1() {
  const db = new DatabaseSync(":memory:");
  db.exec(SCHEMA);
  const queries = [];
  return {
    raw: db,
    queries,
    prepare(sql) {
      let args = [];
      const api = {
        bind(...a) { args = a.map((v) => (typeof v === "boolean" ? Number(v) : v)); return api; },
        async run() { queries.push(sql); return { meta: { changes: Number(db.prepare(sql).run(...args).changes) } }; },
        async all() { queries.push(sql); return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
        async first() { queries.push(sql); const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
      };
      return api;
    },
  };
}

function r2(size = FILE_SIZE) {
  const puts = new Map();
  const gets = [];
  const meta = { size, httpEtag: '"abc123"', uploaded: new Date("2026-12-28T00:00:00Z") };
  return {
    puts,
    gets,
    async head(key) { return key === FILE_KEY ? meta : null; },
    async get(key, opts) {
      gets.push({ key, opts });
      // A lazy stand-in for the body: the Worker must pass it through untouched.
      return { ...meta, body: new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("dmg")); c.close(); } }) };
    },
    async put(key, value) { puts.set(key, value); },
  };
}

const setStates = (env, states) => {
  for (const [store, state] of Object.entries(states)) {
    env.DB.raw.prepare("INSERT OR REPLACE INTO store_release_state (store, state, source) VALUES (?, ?, 'manual')").run(store, state);
  }
};
const HELD = { android: "held", windows: "held", rustore: "held", ios: "held", macos: "held" };

// MYS-143: macos and rustore are released here, unless a test says otherwise.
function makeEnv(extra = {}) {
  const env = { DB: d1(), DOWNLOADS_BUCKET: r2(), ADMIN_TOKEN: "admin-secret", PREVIEW_TOKEN: "preview-secret", DAILY_HASH_SALT: "salt", ...extra };
  setStates(env, { macos: "released", rustore: "released" });
  return env;
}

async function call(env, path, { method = "GET", headers = {}, body, cf, now = AFTER, ip = IP } = {}) {
  mock.timers.reset();
  mock.timers.enable({ apis: ["Date"], now });
  const pending = [];
  const request = new Request(`https://downloads.tecnotarot.com${path}`, {
    method, body, headers: { "User-Agent": UA, "CF-Connecting-IP": ip, ...headers },
  });
  if (cf) Object.defineProperty(request, "cf", { value: cf });
  const res = await worker.fetch(request, env, { waitUntil: (p) => pending.push(p) });
  await Promise.all(pending);
  mock.timers.reset();
  return res;
}
const events = (env) => env.DB.raw.prepare("SELECT * FROM download_events ORDER BY id").all();
const admin = { Authorization: "Bearer admin-secret" };
const totalsBody = (o = {}, updatedAt = "2027-01-02T12:58:00Z") => JSON.stringify({ platforms: { ios: 1, android: 2, macos: 3, windows: 4, ...o }, updatedAt });
const post = (env, body, opts = {}) => call(env, "/api/public-totals", { method: "POST", headers: admin, body, ...opts });

test("release gate: 403 before release on both paths and both methods, nothing counted", async () => {
  const env = makeEnv();
  for (const path of ["/macos", "/download/macos", "/macos?now=2028-01-01&releaseAt=2000-01-01"]) {
    for (const method of ["GET", "HEAD"]) {
      const res = await call(env, path, { method, now: RELEASE - 1, headers: { Date: "Sat, 01 Jan 2028 00:00:00 GMT", Range: "bytes=0-" } });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("Cache-Control"), "no-store");
      const text = await res.text();
      if (method === "GET") assert.deepEqual(JSON.parse(text), { available: false, releaseAt: RELEASE_AT, message: "Coming soon" });
      else assert.equal(text, "");
    }
  }
  assert.equal(events(env).length, 0);
  assert.equal(env.DOWNLOADS_BUCKET.gets.length, 0);
  assert.equal((await call(env, "/macos", { now: RELEASE })).status, 200);
});

test("preview: tokens work before release, never count; bad or missing secrets deny", async () => {
  const env = makeEnv();
  for (const token of ["preview-secret", "admin-secret"]) {
    for (const now of [RELEASE - 1000, AFTER]) {
      assert.equal((await call(env, "/macos", { now, headers: { "X-Preview-Token": token } })).status, 200);
    }
  }
  assert.equal(events(env).length, 0);
  for (const token of ["wrong", "preview-secre", ""]) {
    assert.equal((await call(env, "/macos", { now: RELEASE - 1000, headers: { "X-Preview-Token": token } })).status, 403);
  }
  const bare = makeEnv({ PREVIEW_TOKEN: undefined, ADMIN_TOKEN: "" });
  for (const token of ["undefined", "preview-secret", ""]) {
    assert.equal((await call(bare, "/macos", { now: RELEASE - 1000, headers: { "X-Preview-Token": token } })).status, 403);
  }
});

// Ways in which the macos store state cannot be read.
const breakDb = (env) => {
  const { prepare } = env.DB;
  env.DB.prepare = (sql) => {
    if (sql.includes("store_release_state")) throw new Error("D1_ERROR: internal error");
    return prepare(sql);
  };
};

test("MYS-143: after the instant the DMG opens unless macos is held; preview keeps working", async () => {
  const log = mock.method(console, "error", () => {});
  // held, or state unreadable: closed, before and after the instant.
  const CLOSED = {
    held: (env) => setStates(env, HELD),
    "D1 error": breakDb,
  };
  for (const [name, close] of Object.entries(CLOSED)) {
    const env = makeEnv();
    close(env);
    for (const path of ["/macos", "/download/macos"]) {
      for (const now of [RELEASE, AFTER, Date.parse("2027-06-01T00:00:00Z")]) {
        const res = await call(env, path, { now });
        assert.equal(res.status, 403, name);
        assert.deepEqual(await res.json(), { available: false, releaseAt: RELEASE_AT, message: "Coming soon" }, name);
        const head = await call(env, path, { now, method: "HEAD" });
        assert.deepEqual([head.status, await head.text()], [403, ""], name);
        assert.equal((await call(env, path, { now, headers: { "X-Preview-Token": "wrong" } })).status, 403, name);
      }
    }
    assert.equal(env.DOWNLOADS_BUCKET.gets.length, 0, name);
    for (const token of ["preview-secret", "admin-secret"]) {
      for (const now of [RELEASE - 1, AFTER]) {
        for (const method of ["GET", "HEAD"]) {
          assert.equal((await call(env, "/macos", { now, method, headers: { "X-Preview-Token": token } })).status, 200, name);
        }
      }
    }
    assert.equal(events(env).length, 0, name);
  }
  log.mock.restore();

  // Before the instant: closed whatever the state.
  for (const state of ["pending", "released", "held"]) {
    const env = makeEnv();
    setStates(env, { macos: state });
    assert.equal((await call(env, "/macos", { now: RELEASE - 1 })).status, 403, state);
  }
  // From the instant: pending (no row, missing table) or released opens; held stays closed.
  for (const [name, setup] of Object.entries({
    pending: (env) => setStates(env, { macos: "pending" }),
    released: (env) => setStates(env, { macos: "released" }),
    "no row": (env) => env.DB.raw.exec("DELETE FROM store_release_state"),
    "missing table": (env) => env.DB.raw.exec("DROP TABLE store_release_state"),
  })) {
    const env = makeEnv();
    setup(env);
    assert.equal((await call(env, "/macos", { now: RELEASE })).status, 200, name);
  }
  const held = makeEnv();
  setStates(held, { macos: "held" });
  assert.equal((await call(held, "/macos")).status, 403);
});

test("MYS-143: the macos instant can be moved in D1 without a deploy; held still closes it", async () => {
  const env = makeEnv();
  setStates(env, { macos: "pending", rustore: "pending" });
  const later = "2027-01-05T03:00:00Z";
  const set = await call(env, "/api/store-release", { method: "POST", headers: { ...admin, "Content-Type": "application/json" },
    body: JSON.stringify({ store: "macos", action: "schedule", releaseAt: later }) });
  assert.equal(set.status, 200);
  assert.equal((await set.json()).stores.macos.releaseAt, later);
  assert.equal((await call(env, "/macos", { now: AFTER })).status, 403); // old instant passed, new one not yet
  assert.deepEqual(await (await call(env, "/macos", { now: AFTER })).json(), { available: false, releaseAt: later, message: "Coming soon" });
  const totals = await (await call(env, "/api/public-totals", { now: AFTER })).json();
  assert.equal(totals.storeReleaseAt.macos, later);
  assert.equal(totals.released, false);
  assert.equal((await call(env, "/macos", { now: Date.parse(later) })).status, 200);
  setStates(env, { macos: "held" });
  assert.equal((await call(env, "/macos", { now: Date.parse(later) })).status, 403);
  // schedule does not change the state
  assert.equal(env.DB.raw.prepare("SELECT state FROM store_release_state WHERE store = 'macos'").get().state, "held");
  // null returns to the instant fixed in code
  const clear = await call(env, "/api/store-release", { method: "POST", headers: { ...admin, "Content-Type": "application/json" },
    body: JSON.stringify({ store: "macos", action: "schedule", releaseAt: null }) });
  assert.equal((await clear.json()).stores.macos.releaseAt, RELEASE_AT);
  for (const bad of [{ store: "macos", action: "schedule", releaseAt: "2027-01-05" }, { store: "macos", action: "schedule" },
    { store: "nope", action: "schedule", releaseAt: later }]) {
    assert.equal((await call(env, "/api/store-release", { method: "POST", headers: { ...admin, "Content-Type": "application/json" }, body: JSON.stringify(bad) })).status, 400);
  }
  assert.equal((await call(env, "/api/store-release", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ store: "macos", action: "schedule", releaseAt: later }) })).status, 401);
  // Column missing (migration 0005 not applied): the fixed instant is used.
  const old = makeEnv();
  setStates(old, { macos: "pending" });
  // (schema without migration 0005)
  assert.equal((await call(old, "/macos", { now: AFTER })).status, 200);
});

test("MYS-143: totals stay unpublished while no store is released, in public-totals and in stats", async () => {
  const env = makeEnv();
  await post(env, totalsBody());
  const read = async (now = AFTER) => (await call(env, "/api/public-totals", { now })).json();
  const stats = async () => (await (await call(env, "/api/stats", { headers: admin })).json()).publicTotals;
  setStates(env, HELD);
  const held = await read();
  assert.deepEqual([held.released, held.platforms, held.total], [false, { ios: 0, android: 0, macos: 0, windows: 0 }, 0]);
  assert.deepEqual([held.storeStates, held.releaseAt, held.updatedAt], [HELD, RELEASE_AT, "2027-01-02T12:58:00.000Z"]);
  assert.deepEqual([(await stats()).released, (await stats()).total], [false, 49]); // MYS-164: android floor 41 (stats is not gated)
  setStates(env, { android: "released" }); // any store is enough
  assert.deepEqual([(await read()).released, (await read()).total, (await stats()).released], [true, 49, true]); // MYS-164: android floor 41
  assert.equal((await read(RELEASE - 1)).released, false); // and the instant still counts
});

const CLOSED = {
  held: (env) => setStates(env, HELD),
  pending: (env) => setStates(env, { macos: "pending", rustore: "pending" }),
  "no row": (env) => env.DB.raw.exec("DELETE FROM store_release_state"),
  "missing table": (env) => env.DB.raw.exec("DROP TABLE store_release_state"),
  "D1 error": breakDb,
};

test("MYS-143: rustore first opens need the rustore store released", async () => {
  const log = mock.method(console, "error", () => {});
  for (const [name, close] of Object.entries(CLOSED)) {
    const env = makeEnv();
    close(env);
    const res = await firstOpen(env);
    assert.deepEqual([res.status, await res.json()], [403, { error: "not_released" }], name);
    assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM rustore_first_opens").get().n, 0, name);
  }
  log.mock.restore();
});

test("file headers and streaming; missing or wrong-sized object is 503", async () => {
  const env = makeEnv();
  const res = await call(env, "/download/macos");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("Content-Type"), "application/x-apple-diskimage");
  assert.equal(res.headers.get("Content-Disposition"), 'attachment; filename="TecnoTarot-1.0.0-4507.dmg"');
  assert.equal(res.headers.get("Accept-Ranges"), "bytes");
  assert.equal(res.headers.get("ETag"), '"abc123"');
  assert.equal(res.headers.get("X-Content-SHA256"), FILE_SHA256);
  assert.equal(res.headers.get("Content-Length"), String(FILE_SIZE));
  assert.match(res.headers.get("Cache-Control"), /no-store/);
  assert.equal(await res.text(), "dmg");

  const bad = makeEnv({ DOWNLOADS_BUCKET: r2(12) });
  assert.equal((await call(bad, "/macos")).status, 503);
  assert.equal(events(bad).length, 0);
});

test("ranges: 206, suffix, 416, If-Range, HEAD, and which of them count", async () => {
  const run = async (headers, method = "GET") => {
    const env = makeEnv();
    const res = await call(env, "/macos", { method, headers });
    return { res, counted: events(env).length, gets: env.DOWNLOADS_BUCKET.gets };
  };
  const last = FILE_SIZE - 1;
  const cases = [
    [{}, 200, null, 1],
    [{ Range: "bytes=0-" }, 206, `bytes 0-${last}/${FILE_SIZE}`, 1],
    [{ Range: "bytes=0-999" }, 206, `bytes 0-999/${FILE_SIZE}`, 1],
    [{ Range: "bytes=1000-" }, 206, `bytes 1000-${last}/${FILE_SIZE}`, 0],
    [{ Range: "bytes=5-999999999999" }, 206, `bytes 5-${last}/${FILE_SIZE}`, 0],
    [{ Range: "bytes=-500" }, 206, `bytes ${FILE_SIZE - 500}-${last}/${FILE_SIZE}`, 0],
    [{ Range: `bytes=-${FILE_SIZE * 2}` }, 206, `bytes 0-${last}/${FILE_SIZE}`, 0],
    [{ Range: `bytes=${FILE_SIZE}-` }, 416, `bytes */${FILE_SIZE}`, 0],
    [{ Range: "bytes=-0" }, 416, `bytes */${FILE_SIZE}`, 0],
    [{ Range: "bytes=9-2" }, 200, null, 0],
    [{ Range: "bytes=0-abc" }, 200, null, 0],
    [{ Range: "bytes=0-1,5-9" }, 200, null, 0],
    [{ Range: "bytes=100-", "If-Range": '"abc123"' }, 206, `bytes 100-${last}/${FILE_SIZE}`, 0],
    [{ Range: "bytes=100-", "If-Range": '"old"' }, 200, null, 0],
    [{ Range: "bytes=100-", "If-Range": 'W/"abc123"' }, 200, null, 0],
    [{ Range: "bytes=100-", "If-Range": "Mon, 28 Dec 2026 00:00:00 GMT" }, 206, `bytes 100-${last}/${FILE_SIZE}`, 0],
  ];
  for (const [headers, status, contentRange, counted] of cases) {
    const r = await run(headers);
    const label = JSON.stringify(headers);
    assert.equal(r.res.status, status, label);
    assert.equal(r.res.headers.get("Content-Range"), contentRange, label);
    assert.equal(r.counted, counted, label);
  }
  const partial = await run({ Range: "bytes=10-19" });
  assert.deepEqual(partial.gets[0].opts, { range: { offset: 10, length: 10 } });
  assert.equal(partial.res.headers.get("Content-Length"), "10");

  const head = await run({ Range: "bytes=0-9" }, "HEAD");
  assert.equal(head.res.status, 206);
  assert.equal(head.res.headers.get("Content-Length"), "10");
  assert.equal(head.counted, 0);
  assert.equal(head.gets.length, 0);
  assert.equal(parseRange("items=0-1", 10), null);
});

test("counting: bots, prefetch and missing salt are ignored", async () => {
  const env = makeEnv();
  const bots = ["", "Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)", "facebookexternalhit/1.1", "Twitterbot/1.0", "WhatsApp/2.23", "curl/8.5.0", "SomeCrawler", "Baiduspider", "HeadlessChrome/120"];
  for (const ua of bots) assert.equal((await call(env, "/macos", { headers: { "User-Agent": ua } })).status, 200);
  await call(env, "/macos", { headers: { "Sec-Purpose": "prefetch" } });
  assert.equal(events(env).length, 0);

  const noSalt = makeEnv({ DAILY_HASH_SALT: "" });
  const log = mock.method(console, "error", () => {});
  assert.equal((await call(noSalt, "/macos")).status, 200);
  assert.equal(events(noSalt).length, 0);
  assert.ok(!JSON.stringify(log.mock.calls.map((c) => c.arguments)).includes(IP));
  log.mock.restore();
});

test("uniques are per visitor per BRT day, including concurrent requests", async () => {
  const env = makeEnv();
  mock.timers.enable({ apis: ["Date"], now: AFTER });
  const pending = [];
  await Promise.all(Array.from({ length: 8 }, () =>
    worker.fetch(new Request("https://x/macos", { headers: { "User-Agent": UA, "CF-Connecting-IP": IP } }), env, { waitUntil: (p) => pending.push(p) })));
  await Promise.all(pending);
  mock.timers.reset();
  assert.equal(events(env).length, 8);
  assert.equal(events(env).filter((e) => e.is_unique_day).length, 1);

  await call(env, "/macos", { ip: "198.51.100.9" });
  await call(env, "/macos", { now: Date.parse("2027-01-03T02:59:59Z") }); // still Jan 2 in BRT
  await call(env, "/macos", { now: Date.parse("2027-01-03T03:00:00Z") });
  const all = events(env);
  assert.deepEqual(all.slice(8).map((e) => [e.day_brt, e.is_unique_day]), [["2027-01-02", 1], ["2027-01-02", 0], ["2027-01-03", 1]]);
});

test("metadata is stored sanitized and no raw IP reaches the database", async () => {
  const env = makeEnv();
  await call(env, `/macos?lang=pt-BR&utm_source=instagram&utm_medium=${IP}&utm_campaign=x-203-0-113-77`, {
    headers: { Referer: `https://news.example.com/a?ip=${IP}` },
    cf: { country: "BR", region: "São Paulo", city: "Osasco" },
  });
  await call(env, "/macos?utm_source=2001%3Adb8%3A%3A1&locale=" + IP, {
    ip: "2001:db8::1", headers: { Referer: `http://${IP}/x`, "Accept-Language": "fr-FR,fr;q=0.9" },
  });
  const [a, b] = events(env);
  assert.deepEqual(
    [a.locale, a.utm_source, a.utm_medium, a.utm_campaign, a.referer_host, a.country, a.region, a.city, a.version, a.file_key],
    ["pt-BR", "instagram", null, null, "news.example.com", "BR", "São Paulo", "Osasco", "1.0.0-4507", FILE_KEY]);
  assert.deepEqual([b.locale, b.utm_source, b.referer_host], ["fr-FR", null, null]);
  assert.match(a.visitor_hash, /^[0-9a-f]{64}$/);
  const dump = JSON.stringify(events(env));
  for (const ip of [IP, "203-0-113-77", "2001:db8"]) assert.ok(!dump.includes(ip), ip);
  assert.equal(clean("summer_2027-launch"), "summer_2027-launch");
  assert.equal(clean("a@b.com"), null);
});

test("public totals: strict payload, auth, size limit", async () => {
  const env = makeEnv();
  for (const headers of [{}, { Authorization: "Bearer preview-secret" }, { Authorization: "Bearer " }, { Authorization: "admin-secret" }]) {
    assert.equal((await post(env, totalsBody(), { headers })).status, 401);
  }
  assert.equal((await post(makeEnv({ ADMIN_TOKEN: undefined }), totalsBody())).status, 401);

  const good = JSON.parse(totalsBody());
  const invalid = [
    { ...good, sales: 3 },
    { ...good, platforms: { ...good.platforms, decks: 1 } },
    { ...good, platforms: { ios: 1, android: 1, macos: 1 } },
    ...[-1, 1.5, "1", null, true, 1e20].map((v) => ({ ...good, platforms: { ...good.platforms, ios: v } })),
    ...["yesterday", "2027-02-30T00:00:00Z", "2027-01-02T12:00:00", "2027-01-02T12:00:00-03:00", "2099-01-01T00:00:00Z", 5].map((v) => ({ ...good, updatedAt: v })),
    [], null,
  ];
  for (const body of invalid) assert.equal((await post(env, JSON.stringify(body))).status, 400, JSON.stringify(body));
  assert.equal((await post(env, "{nope")).status, 400);
  assert.equal((await post(env, totalsBody() + " ".repeat(3000))).status, 413);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM public_download_totals").get().n, 0);
});

test("public totals: max for macOS, stale rejection, atomic write, CORS and pre-release zeros", async () => {
  const env = makeEnv();
  for (let i = 0; i < 5; i++) await call(env, "/macos");
  assert.equal((await post(env, totalsBody())).status, 200);

  const read = async (opts) => (await call(env, "/api/public-totals", opts)).json();
  const { stores, storeStates, storeReleaseAt, decks, ...first } = await read(); // MYS-140 and MYS-143 fields: see store-release.test.mjs
  assert.deepEqual([Object.keys(stores), Object.keys(storeStates)], Array(2).fill(["android", "windows", "rustore", "ios", "macos"]));
  assert.deepEqual(decks, { chinese: { collectors: 0 } }); // TA-362
  let data = first;
  assert.deepEqual(data, { platforms: { ios: 1, android: 41, macos: 5, windows: 4 }, total: 51, releaseAt: RELEASE_AT, released: true, updatedAt: "2027-01-02T12:58:00.000Z" });
  assert.equal((await post(env, totalsBody({ macos: 40 }, "2027-01-02T13:58:00Z"))).status, 200);
  assert.equal((await read()).platforms.macos, 40);

  const stale = await post(env, totalsBody({ ios: 999 }, "2027-01-02T12:58:00Z"));
  assert.equal(stale.status, 409);
  assert.equal((await read()).platforms.ios, 1);
  assert.equal((await post(env, totalsBody({ ios: 7 }, "2027-01-02T13:58:00.000Z"))).status, 200); // same instant: retry is fine
  assert.equal((await read()).platforms.ios, 7);

  data = await read({ now: RELEASE - 1 });
  assert.deepEqual([data.platforms, data.total, data.released], [{ ios: 0, android: 0, macos: 0, windows: 0 }, 0, false]);

  for (const origin of ["https://tecnotarot.com", "https://www.tecnotarot.com"]) {
    const res = await call(env, "/api/public-totals", { headers: { Origin: origin } });
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), origin);
    assert.equal(res.headers.get("Cache-Control"), "public, max-age=60");
  }
  const other = await call(env, "/api/public-totals", { headers: { Origin: "https://evil.example" } });
  assert.equal(other.headers.get("Access-Control-Allow-Origin"), null);
});

test("stats: auth, window selection and shape", async () => {
  const env = makeEnv();
  await call(env, "/macos?utm_source=ig", { cf: { country: "BR", region: "SP", city: "Osasco" } });
  await call(env, "/macos?utm_source=ig", { cf: { country: "BR", region: "SP", city: "Osasco" } });
  assert.equal((await call(env, "/api/stats")).status, 401);
  assert.equal((await call(env, "/api/stats", { headers: { Authorization: "Bearer nope" } })).status, 401);
  for (const q of ["days=0", "days=abc", "from=2027-01-01", "from=2027-01-05&to=2027-01-01", "from=2027-02-30&to=2027-03-01"]) {
    assert.equal((await call(env, `/api/stats?${q}`, { headers: admin })).status, 400, q);
  }
  const s = await (await call(env, "/api/stats?days=3", { headers: admin })).json();
  assert.deepEqual([s.downloads, s.total, s.allTime], [2, 2, { downloads: 2, uniqueDownloads: 1 }]);
  assert.deepEqual(s.daily.map((d) => [d.day, d.downloads, d.uniques]), [["2026-12-31", 0, 0], ["2027-01-01", 0, 0], ["2027-01-02", 2, 1]]);
  assert.deepEqual(s.top.cities, [{ country: "BR", region: "SP", city: "Osasco", downloads: 2, uniques: 1 }]);
  assert.deepEqual(s.top.utmSources, [{ utm_source: "ig", downloads: 2, uniques: 1 }]);
  assert.equal(s.publicTotals.platforms.macos, 2);

  const past = await (await call(env, "/api/stats?from=2027-01-03&to=2027-01-04", { headers: admin })).json();
  assert.deepEqual([past.downloads, past.range.downloads], [2, 0]);
});

test("backup: previous BRT day, paginated, written to private backups/", async () => {
  const env = makeEnv();
  const insert = env.DB.raw.prepare("INSERT INTO download_events (ts_utc, day_brt, platform, version, file_key, visitor_hash, is_unique_day) VALUES ('t', ?, 'macos', 'v', 'k', ?, 0)");
  for (let i = 0; i < 2345; i++) insert.run("2027-01-01", `h${i}`);
  insert.run("2027-01-02", "today");
  let scheduled;
  await worker.scheduled({ scheduledTime: Date.parse("2027-01-02T03:15:00Z") }, env, { waitUntil: (p) => (scheduled = p) });
  assert.equal(await scheduled, "backups/downloads-2027-01-01.json");
  const snapshot = JSON.parse(env.DOWNLOADS_BUCKET.puts.get("backups/downloads-2027-01-01.json"));
  assert.equal(snapshot.events.length, 2345);
  assert.equal(new Set(snapshot.events.map((e) => e.id)).size, 2345);
  assert.equal(snapshot.cumulative.downloads, 2346);
  assert.deepEqual(snapshot.publicDownloadTotals, []);
  assert.equal(env.DB.queries.filter((q) => q.includes("id > ?")).length, 3);
  assert.equal(typeof backup, "function");
});

test("no other keys or methods are exposed", async () => {
  const env = makeEnv();
  for (const path of ["/", "/backups/downloads-2027-01-01.json", `/${FILE_KEY}`, "/macos/../backups/x", "/api"]) {
    assert.equal((await call(env, path)).status, 404, path);
  }
  assert.equal((await call(env, "/macos?key=backups/x")).status, 200);
  assert.deepEqual(env.DOWNLOADS_BUCKET.gets.map((g) => g.key), [FILE_KEY]);
  assert.equal((await call(env, "/macos", { method: "POST", body: "x" })).status, 405);
  assert.equal((await call(env, "/api/stats", { method: "POST", body: "x" })).status, 405);
});

const firstOpen = (env, opts = {}) => call(env, "/api/rustore/first-open", { method: "POST", headers: { "X-Tecno-Tarot": "first-open" }, ...opts });
const installs = async (env) => (await call(env, "/api/rustore/installs", { headers: admin })).json();

test("rustore: first opens are one number per BRT day, with nothing about the person", async () => {
  const env = makeEnv();
  assert.deepEqual(await installs(env), { downloads: 0, daily: [] });
  for (const now of [RELEASE, AFTER, AFTER]) assert.equal((await firstOpen(env, { now })).status, 204);
  assert.deepEqual(await installs(env), { downloads: 3, daily: [{ day: "2027-01-01", opens: 1 }, { day: "2027-01-02", opens: 2 }] });
  assert.deepEqual(env.DB.raw.prepare("PRAGMA table_info(rustore_first_opens)").all().map((c) => c.name), ["day_brt", "opens"]);
  assert.equal(events(env).length, 0);
});

test("rustore: never added to the public totals or to the macOS count", async () => {
  const env = makeEnv();
  await post(env, totalsBody());
  await firstOpen(env);
  const pub = await (await call(env, "/api/public-totals")).json();
  assert.deepEqual([pub.platforms, pub.total], [{ ios: 1, android: 41, macos: 3, windows: 4 }, 49]); // MYS-164 floor
  assert.equal((await (await call(env, "/api/stats", { headers: admin })).json()).downloads, 0);
});

test("rustore: refused before release, without the header, over the limit or with another method", async () => {
  let allowed = true;
  const keys = [];
  const env = makeEnv({ FIRST_OPEN_LIMIT: { limit: async ({ key }) => (keys.push(key), { success: allowed }) } });
  assert.equal((await firstOpen(env, { now: Date.parse(RUSTORE_RELEASE_AT) - 1 })).status, 403);
  assert.equal((await firstOpen(env, { headers: {} })).status, 400);
  assert.equal((await firstOpen(env, { method: "GET" })).status, 405);
  allowed = false;
  assert.equal((await firstOpen(env)).status, 429);
  allowed = true;
  assert.equal((await firstOpen(env)).status, 204);
  assert.deepEqual(keys, [IP, IP]);
  assert.equal((await call(env, "/api/rustore/installs")).status, 401);
  assert.equal((await installs(env)).downloads, 1);
});

test("rustore: the backup carries the aggregate and survives a missing table", async () => {
  const env = makeEnv();
  await firstOpen(env);
  await backup(env, AFTER);
  const read = () => JSON.parse(env.DOWNLOADS_BUCKET.puts.get("backups/downloads-2027-01-01.json")).rustoreFirstOpens;
  assert.deepEqual(read(), [{ day: "2027-01-02", opens: 1 }]);
  env.DB.raw.exec("DROP TABLE rustore_first_opens");
  await backup(env, AFTER);
  assert.equal(read(), null);
});

test("rustore: counted from the RuStore launch (31/12/2026 18:00 BRT), on BRT day 2026-12-31", async () => {
  assert.equal(RUSTORE_RELEASE_AT, "2026-12-31T21:00:00Z");
  assert.equal(RELEASE_AT, "2027-01-01T03:00:00Z");
  const start = Date.parse(RUSTORE_RELEASE_AT);
  const env = makeEnv();
  assert.equal((await firstOpen(env, { now: start - 1 })).status, 403); // 17:59:59.999 BRT
  assert.deepEqual(await installs(env), { downloads: 0, daily: [] });
  assert.equal((await firstOpen(env, { now: start })).status, 204); // 18:00:00 BRT
  assert.equal((await firstOpen(env, { now: RELEASE - 1 })).status, 204); // before the general release
  assert.deepEqual(await installs(env), { downloads: 2, daily: [{ day: "2026-12-31", opens: 2 }] });
  // the general release gate is unchanged: the macOS download is still closed before 01/01/2027 00:00 BRT
  assert.equal((await call(env, "/macos", { now: start })).status, 403);
  assert.equal((await (await call(env, "/api/public-totals", { now: start })).json()).released, false);
});
