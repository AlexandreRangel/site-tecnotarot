// tecnotarot-downloads: macOS Direct installer delivery and public download counters.
// Self-contained ES module (no imports, no build step). Contract: see README.md.
// Raw client IPs are never stored or logged.

export const RELEASE_AT = "2027-01-01T03:00:00Z"; // 01/01/2027 00:00 BRT
// RuStore launch: 31/12/2026 18:00 BRT. Only /api/rustore/first-open uses this; RELEASE_AT stays unchanged.
export const RUSTORE_RELEASE_AT = "2026-12-31T21:00:00Z";
const RUSTORE_RELEASE_MS = Date.parse(RUSTORE_RELEASE_AT);
const RELEASE_MS = Date.parse(RELEASE_AT);
const RELEASE_MESSAGE = "Coming soon"; // MYS-143: no date is announced

export const VERSION = "1.0.1-4508";
export const FILE_NAME = "TecnoTarot-1.0.1-4508.dmg";
export const FILE_KEY = "macos/1.0.1-4508/TecnoTarot-1.0.1-4508.dmg";
export const FILE_SIZE = 333997648;
export const FILE_SHA256 = "d839b67487406b4c21869fdd5c7da44d47f4115b6c8999fabad407634b17384d";

const APPCAST_KEY = "macos/appcast.xml"; // update feed of macOS Direct, in DOWNLOADS_BUCKET
const PLATFORMS = ["ios", "android", "macos", "windows"];
const ALLOWED_ORIGINS = new Set(["https://tecnotarot.com", "https://www.tecnotarot.com"]);
const DOWNLOAD_PATHS = new Set(["/macos", "/download/macos"]);
const MAX_BODY_BYTES = 2048;
const MAX_COUNT = 1_000_000_000_000;
const MAX_FUTURE_MS = 10 * 60 * 1000;
const BACKUP_PAGE = 1000;
const TOP_LIMIT = 20;
const BRT_OFFSET_MS = 3 * 60 * 60 * 1000; // Brazil has no daylight saving time
const DAY_MS = 24 * 60 * 60 * 1000;

const BOT_UA = /bot\b|bot[\/;)_-]|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-externalagent|whatsapp|skypeuripreview|bingpreview|google-read-aloud|googleother|google-inspectiontool|mediapartners|feedfetcher|embedly|headless|phantomjs|lighthouse|pingdom|uptime|monitor|scanner|curl\/|wget\/|python|aiohttp|httpx|go-http-client|okhttp|java\/|libwww|node-fetch|axios|undici|postman|insomnia/i;

export const dayBrt = (ms) => new Date(ms - BRT_OFFSET_MS).toISOString().slice(0, 10);

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

async function sha256(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

// Constant-time comparison (over fixed-length digests). Missing secrets always deny.
async function sameSecret(given, secret) {
  if (typeof given !== "string" || !given || typeof secret !== "string" || !secret) return false;
  const [a, b] = await Promise.all([sha256(given), sha256(secret)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function isAdmin(request, env) {
  const match = /^Bearer[ ]+(.+)$/i.exec(request.headers.get("Authorization") || "");
  return sameSecret(match ? match[1] : "", env.ADMIN_TOKEN);
}

async function isPreview(request, env) {
  const token = request.headers.get("X-Preview-Token");
  if (!token) return false;
  const [preview, admin] = await Promise.all([sameSecret(token, env.PREVIEW_TOKEN), sameSecret(token, env.ADMIN_TOKEN)]);
  return preview || admin;
}

/* ---------- metadata sanitizing ---------- */

const IPV4 = /(?:\d{1,3}[.\-_ +~]){3}\d{1,3}/;
const IPV6 = /(?:[0-9a-f]{0,4}:){2,}[0-9a-f]{0,4}|(?:\b[0-9a-f]{1,4}[.\-_ +~]){4,}[0-9a-f]{1,4}\b/i;

export function clean(value, ip = "") {
  if (typeof value !== "string") return null;
  const v = value.normalize("NFKC").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!v || v.length > 100) return null;
  if (IPV4.test(v) || IPV6.test(v) || (ip && v.toLowerCase().includes(ip.toLowerCase()))) return null;
  // Letters (any script), digits and a small punctuation set; no "@", "/", ":", "=" or "%".
  return /^[\p{L}\p{M}\p{N} ._\-~+'(),|]+$/u.test(v) ? v : null;
}

function localeOf(request, url, ip) {
  const tag = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
  const candidates = [
    url.searchParams.get("lang"),
    url.searchParams.get("locale"),
    (request.headers.get("Accept-Language") || "").split(",")[0].split(";")[0],
  ];
  for (const c of candidates) {
    const v = (c || "").trim();
    if (tag.test(v) && clean(v, ip)) return v;
  }
  return null;
}

function refererHost(request, ip) {
  try {
    const u = new URL(request.headers.get("Referer") || "");
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase();
    if (host.startsWith("[") || /^[\d.]+$/.test(host)) return null; // IP literal
    return clean(host, ip);
  } catch {
    return null;
  }
}

/* ---------- tracking ---------- */

function shouldCount(request) {
  const ua = request.headers.get("User-Agent") || "";
  if (!ua || BOT_UA.test(ua)) return false;
  return !/prefetch|preview/i.test(`${request.headers.get("Sec-Purpose") || ""} ${request.headers.get("Purpose") || ""}`);
}

async function recordDownload(request, url, env, now) {
  if (!env.DAILY_HASH_SALT) {
    console.error("download not tracked: DAILY_HASH_SALT is not configured");
    return;
  }
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ua = request.headers.get("User-Agent") || "";
  const day = dayBrt(now);
  const hash = hex(await sha256(`${ip}|${ua}|${day}|${env.DAILY_HASH_SALT}`));
  const cf = request.cf || {};
  // One statement, so D1 applies the uniqueness check and the insert atomically.
  await env.DB.prepare(
    `INSERT INTO download_events (ts_utc, day_brt, platform, version, file_key, country, region, city, locale,
       utm_source, utm_medium, utm_campaign, referer_host, visitor_hash, is_unique_day)
     VALUES (?, ?, 'macos', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
       NOT EXISTS (SELECT 1 FROM download_events WHERE day_brt = ? AND platform = 'macos' AND visitor_hash = ?))`
  ).bind(
    new Date(now).toISOString(), day, VERSION, FILE_KEY,
    clean(cf.country, ip), clean(cf.region, ip), clean(cf.city, ip), localeOf(request, url, ip),
    clean(url.searchParams.get("utm_source"), ip), clean(url.searchParams.get("utm_medium"), ip),
    clean(url.searchParams.get("utm_campaign"), ip), refererHost(request, ip), hash,
    day, hash
  ).run();
}

/* ---------- file delivery ---------- */

// null: no usable range (serve the whole file). { unsatisfiable: true }: 416.
export function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (suffix === 0) return { unsatisfiable: true };
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }
  const start = Number(m[1]);
  const last = m[2] === "" ? size - 1 : Number(m[2]);
  if (m[2] !== "" && last < start) return null; // syntactically invalid: ignored
  if (start >= size) return { unsatisfiable: true };
  return { start, end: Math.min(last, size - 1) };
}

function ifRangeMatches(value, etag, uploaded) {
  if (value.startsWith('"')) return value === etag;
  if (value.startsWith("W/")) return false;
  const date = Date.parse(value);
  return Number.isFinite(date) && !!uploaded && date === Math.floor(uploaded.getTime() / 1000) * 1000;
}

async function download(request, url, env, ctx) {
  const now = Date.now();
  const preview = await isPreview(request, env);
  // MYS-143 (correction 31/12 00:59): macOS Direct opens by the clock unless its store is "held".
  // The instant is RELEASE_AT unless the admin set another one for macos (release_at_utc in D1).
  const gate = preview ? { open: true } : await macosGate(env, now);
  if (!gate.open) {
    const body = { available: false, releaseAt: gate.releaseAt, message: RELEASE_MESSAGE };
    const res = json(body, 403);
    return request.method === "HEAD" ? new Response(null, res) : res;
  }

  const head = await env.DOWNLOADS_BUCKET.head(FILE_KEY);
  if (!head || head.size !== FILE_SIZE) {
    console.error("installer missing from R2 or size mismatch");
    return json({ error: "file_unavailable" }, 503);
  }

  const headers = new Headers({
    "Content-Type": "application/x-apple-diskimage",
    "Content-Disposition": `attachment; filename="${FILE_NAME}"`,
    "Cache-Control": "no-store, no-transform",
    "Accept-Ranges": "bytes",
    ETag: head.httpEtag,
    "X-Content-SHA256": FILE_SHA256,
    "X-Content-Type-Options": "nosniff",
  });
  if (head.uploaded) headers.set("Last-Modified", head.uploaded.toUTCString());

  const rangeHeader = request.headers.get("Range");
  let range = rangeHeader ? parseRange(rangeHeader, FILE_SIZE) : null;
  const ifRange = request.headers.get("If-Range");
  if (range && ifRange && !ifRangeMatches(ifRange, head.httpEtag, head.uploaded)) range = null;

  if (range && range.unsatisfiable) {
    headers.delete("Content-Disposition");
    headers.delete("Content-Type");
    headers.set("Content-Range", `bytes */${FILE_SIZE}`);
    return new Response(null, { status: 416, headers });
  }

  const length = range ? range.end - range.start + 1 : FILE_SIZE;
  const status = range ? 206 : 200;
  headers.set("Content-Length", String(length));
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${FILE_SIZE}`);
  if (request.method === "HEAD") return new Response(null, { status, headers });

  const object = await env.DOWNLOADS_BUCKET.get(FILE_KEY, range ? { range: { offset: range.start, length } } : undefined);
  if (!object) return json({ error: "file_unavailable" }, 503);

  // Count new downloads only: no Range, or a valid range written as "bytes=0-...". Resumes are skipped.
  const fromStart = !rangeHeader || (/^bytes=0-\d*$/.test(rangeHeader.trim()) && parseRange(rangeHeader, FILE_SIZE) !== null);
  if (!preview && fromStart && shouldCount(request)) {
    ctx.waitUntil(recordDownload(request, url, env, now).catch(() => console.error("download tracking failed")));
  }
  return new Response(object.body, { status, headers }); // streamed, never buffered
}

// TA-347: installed apps read the update feed even while macos is held, so there is no gate here. Never counted.
async function appcast(request, env) {
  const headOnly = request.method === "HEAD";
  const object = headOnly ? await env.DOWNLOADS_BUCKET.head(APPCAST_KEY) : await env.DOWNLOADS_BUCKET.get(APPCAST_KEY);
  if (!object) {
    const res = json({ error: "not_found" }, 404);
    return headOnly ? new Response(null, res) : res;
  }
  const headers = new Headers({
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "Content-Length": String(object.size),
  });
  if (object.httpEtag) headers.set("ETag", object.httpEtag);
  return new Response(headOnly ? null : object.body, { headers });
}

/* ---------- totals ---------- */

async function macosCounts(env) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS downloads, COALESCE(SUM(is_unique_day), 0) AS uniques FROM download_events WHERE platform = 'macos'"
  ).first();
  return { downloads: Number(row.downloads), uniqueDownloads: Number(row.uniques) };
}

// MYS-164: floors live in D1 table public_download_floors (migration 0006), so they change without a deploy.
// Without the table, the defaults below apply. With the table, a platform without a row has no floor.
const DEFAULT_FLOORS = { android: 41, windows: 1 };

async function readFloors(env) {
  try {
    const { results } = await env.DB.prepare("SELECT platform, floor FROM public_download_floors").all();
    const floors = {};
    for (const row of results) {
      const n = Number(row.floor);
      if (PLATFORMS.includes(row.platform) && row.platform !== "macos" && Number.isSafeInteger(n) && n >= 0) floors[row.platform] = n;
    }
    return floors;
  } catch {
    return { ...DEFAULT_FLOORS };
  }
}

// MYS-172 (Alexandre, 02/01/2027): Android shown = max(Google Play, Google Ads floor) + RuStore.
// Google Ads is NEVER summed with Google Play. RuStore is another store, so it is added once, after the max.
// The parts are in D1 public_android_parts: google_play (Worker tecnotarot-store-stats) and rustore (daily snapshot).
// The posted android row (dashboard and store-stats) is already Google Play + RuStore, and may hold numbers the parts
// do not have (a RuStore console value typed in the dashboard). It is only a lower bound, never a term of the sum.
async function readAndroidParts(env) {
  try {
    const { results } = await env.DB.prepare("SELECT source, downloads, checked_day_brt FROM public_android_parts").all();
    const parts = {};
    for (const row of results) {
      const n = Number(row.downloads);
      if (Number.isSafeInteger(n) && n >= 0) parts[row.source] = { downloads: n, day: row.checked_day_brt };
    }
    return parts;
  } catch (error) {
    if (!missingTable(error)) throw error;
    return {}; // no table: max(posted, floor), the rule before MYS-172
  }
}

const androidShown = (parts, floor, combined) =>
  Math.max(Math.max(parts.google_play?.downloads ?? 0, floor) + (parts.rustore?.downloads ?? 0), combined);

// RuStore has no statistics API: the source is the anonymous first-open counter. Runs on the five-minute cron but
// writes once per BRT day; after an error the previous value stays. All-time total, never accumulated, never lower.
export async function refreshRustoreDaily(env, now = Date.now()) {
  const day = dayBrt(now);
  const last = await env.DB.prepare("SELECT checked_day_brt FROM public_android_parts WHERE source = 'rustore'").first();
  if (last && last.checked_day_brt >= day) return false;
  const row = await env.DB.prepare("SELECT COALESCE(SUM(opens), 0) AS n FROM rustore_first_opens").first();
  const n = Number(row?.n ?? NaN);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("invalid RuStore count");
  const result = await env.DB.prepare(
    `INSERT INTO public_android_parts (source, downloads, checked_day_brt, updated_at_utc) VALUES ('rustore', ?, ?, ?)
     ON CONFLICT(source) DO UPDATE SET downloads = MAX(public_android_parts.downloads, excluded.downloads),
       checked_day_brt = excluded.checked_day_brt, updated_at_utc = excluded.updated_at_utc
     WHERE public_android_parts.checked_day_brt < excluded.checked_day_brt`
  ).bind(n, day, new Date(now).toISOString()).run();
  return result.meta.changes > 0;
}

async function readTotals(env) {
  const { results } = await env.DB.prepare("SELECT platform, downloads, updated_at_utc FROM public_download_totals").all();
  const posted = Object.fromEntries(PLATFORMS.map((p) => [p, 0]));
  let updatedAt = null;
  for (const row of results) {
    if (!PLATFORMS.includes(row.platform)) continue;
    posted[row.platform] = Number(row.downloads);
    if (!updatedAt || row.updated_at_utc > updatedAt) updatedAt = row.updated_at_utc;
  }
  const actual = await macosCounts(env);
  // Never a sum: the posted macOS number already includes macOS Direct.
  const platforms = { ...posted, macos: Math.max(posted.macos, actual.downloads) };
  // MYS-164: initial floors (Android/Windows) so the bubbles do not show zero while the store reports catch up.
  // Displayed = max(value, floor). Never a sum. macos has no floor. Android also adds RuStore after the max (MYS-172).
  const floors = await readFloors(env);
  for (const p of PLATFORMS) {
    if (p !== "macos" && p !== "android" && floors[p] > platforms[p]) platforms[p] = floors[p];
  }
  const androidParts = await readAndroidParts(env);
  platforms.android = androidShown(androidParts, floors.android ?? 0, posted.android);
  const total = PLATFORMS.reduce((sum, p) => sum + platforms[p], 0);
  const android = {
    googlePlay: androidParts.google_play?.downloads ?? null,
    adsFloor: floors.android ?? 0,
    rustore: androidParts.rustore?.downloads ?? null,
    rustoreDay: androidParts.rustore?.day ?? null,
  };
  return { platforms, total, updatedAt, posted, actual, android };
}

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const headers = { Vary: "Origin" };
  if (ALLOWED_ORIGINS.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

// TA-362 (02/01/2027): decks.chinese.collectors = sales of the Chinese deck in all stores, never part of the download totals.
// Written by the Worker tecnotarot-store-stats in D1 table public_deck_sales (migration 0008), one row per store; it only goes up.
// Without the table the answer is 0. Any other read error leaves the field out: downloads must not fail because of it.
async function readDecks(env) {
  try {
    const row = await env.DB.prepare("SELECT COALESCE(SUM(sales), 0) AS n FROM public_deck_sales WHERE deck = 'chinese'").first();
    const n = Number(row?.n ?? 0);
    return Number.isSafeInteger(n) && n >= 0 ? { decks: { chinese: { collectors: n } } } : {};
  } catch (error) {
    return missingTable(error) ? { decks: { chinese: { collectors: 0 } } } : {};
  }
}

async function getPublicTotals(request, env, ctx) {
  const now = Date.now();
  const totals = await readTotals(env);
  const storeRows = await readStoreRows(env);
  const released = launched(storeRows, now);
  // Fallback for a late or missed cron. It never delays or breaks this answer.
  for (const store of Object.keys(STORE_DETECTORS)) {
    if (storeCheckDue(storeRows[store], store, now, STORE_CHECK_STALE_MS)) ctx.waitUntil(checkStore(env, store, now, STORE_CHECK_STALE_MS));
  }
  const storeStates = Object.fromEntries(STORES.map((s) => [s, storeRows[s].state]));
  const stores = Object.fromEntries(STORES.map((s) => [s, storeStates[s] === "released"]));
  // Before release, or while no store is released, every count is published as zero.
  const platforms = released ? totals.platforms : Object.fromEntries(PLATFORMS.map((p) => [p, 0]));
  const res = json(
    { platforms, total: released ? totals.total : 0, releaseAt: RELEASE_AT, released, updatedAt: totals.updatedAt, stores, storeStates,
      storeReleaseAt: Object.fromEntries(STORES.map((s) => [s, isoOf(storeReleaseMsOf(storeRows, s))])), ...(await readDecks(env)) },
    200,
    { ...corsHeaders(request), "Cache-Control": "public, max-age=60" }
  );
  return request.method === "HEAD" ? new Response(null, res) : res;
}

async function readLimited(request) {
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const hasExactKeys = (obj, keys) => Object.keys(obj).length === keys.length && keys.every((k) => Object.hasOwn(obj, k));

export function validateTotals(body, now = Date.now()) {
  if (!isPlainObject(body) || !hasExactKeys(body, ["platforms", "updatedAt"])) return { error: "expected exactly: platforms, updatedAt" };
  const { platforms, updatedAt } = body;
  if (!isPlainObject(platforms) || !hasExactKeys(platforms, PLATFORMS)) return { error: "platforms must contain exactly: ios, android, macos, windows" };
  for (const p of PLATFORMS) {
    const n = platforms[p];
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_COUNT) return { error: `platforms.${p} must be a non-negative integer` };
  }
  const m = typeof updatedAt === "string" && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d{1,3})?Z$/.exec(updatedAt);
  const ms = m ? Date.parse(updatedAt) : NaN;
  // The round-trip rejects dates such as February 30th.
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== m[1]) return { error: "updatedAt must be an ISO 8601 UTC timestamp" };
  if (ms > now + MAX_FUTURE_MS) return { error: "updatedAt is in the future" };
  return { platforms, updatedAt: new Date(ms).toISOString() };
}

async function postPublicTotals(request, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const text = await readLimited(request);
  if (text === null) return json({ error: "body_too_large" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  const valid = validateTotals(body);
  if (valid.error) return json({ error: "invalid_payload", message: valid.error }, 400);

  // A single statement writes all four rows or none; nothing is written if stored data is newer.
  const rows = PLATFORMS.map(() => "(?, ?, 'dashboard', ?)").join(", ");
  const result = await env.DB.prepare(
    `WITH incoming(platform, downloads, source, updated_at_utc) AS (VALUES ${rows})
     INSERT INTO public_download_totals (platform, downloads, source, updated_at_utc)
     SELECT platform, downloads, source, updated_at_utc FROM incoming
     WHERE NOT EXISTS (SELECT 1 FROM public_download_totals WHERE updated_at_utc > ?)
     ON CONFLICT(platform) DO UPDATE SET downloads = excluded.downloads, source = excluded.source,
       updated_at_utc = excluded.updated_at_utc`
  ).bind(...PLATFORMS.flatMap((p) => [p, valid.platforms[p], valid.updatedAt]), valid.updatedAt).run();

  const totals = await readTotals(env);
  if (!result.meta.changes) return json({ error: "stale_update", updatedAt: totals.updatedAt }, 409);
  return json({ ok: true, platforms: totals.platforms, total: totals.total, updatedAt: totals.updatedAt });
}

/* ---------- stats ---------- */

function validDay(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || "")) return false;
  const ms = Date.parse(`${s}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s;
}

export function statsWindow(params, now = Date.now()) {
  const from = params.get("from");
  const to = params.get("to");
  const days = params.get("days");
  const shift = (day, delta) => new Date(Date.parse(`${day}T00:00:00Z`) + delta * DAY_MS).toISOString().slice(0, 10);
  if (from !== null || to !== null) {
    if (days !== null || !validDay(from) || !validDay(to) || from > to || shift(from, 3660) < to) return null;
    return { from, to };
  }
  const n = days === null ? 30 : /^\d{1,4}$/.test(days) ? Number(days) : 0;
  if (n < 1 || n > 3660) return null;
  const today = dayBrt(now);
  return { from: shift(today, 1 - n), to: today };
}

async function getStats(request, url, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const window = statsWindow(url.searchParams);
  if (!window) return json({ error: "invalid_range", message: "use days=1..3660, or from=YYYY-MM-DD&to=YYYY-MM-DD" }, 400);
  const where = "platform = 'macos' AND day_brt BETWEEN ? AND ?";
  const counts = "COUNT(*) AS downloads, COALESCE(SUM(is_unique_day), 0) AS uniques";
  const query = async (sql) => (await env.DB.prepare(sql).bind(window.from, window.to).all()).results;
  const top = (cols) => query(
    `SELECT ${cols.join(", ")}, ${counts} FROM download_events WHERE ${where} AND ${cols.at(-1)} IS NOT NULL
     GROUP BY ${cols.join(", ")} ORDER BY downloads DESC, ${cols.join(", ")} LIMIT ${TOP_LIMIT}`
  );

  const rows = await query(`SELECT day_brt AS day, ${counts} FROM download_events WHERE ${where} GROUP BY day_brt`);
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const daily = [];
  for (let t = Date.parse(`${window.from}T00:00:00Z`); t <= Date.parse(`${window.to}T00:00:00Z`); t += DAY_MS) {
    const day = new Date(t).toISOString().slice(0, 10);
    daily.push({ day, downloads: byDay.get(day)?.downloads ?? 0, uniques: byDay.get(day)?.uniques ?? 0 });
  }

  const [countries, regions, cities, languages, utmSources, utmMediums, utmCampaigns, referers, totals, storeRows] = await Promise.all([
    top(["country"]), top(["country", "region"]), top(["country", "region", "city"]), top(["locale"]),
    top(["utm_source"]), top(["utm_medium"]), top(["utm_campaign"]), top(["referer_host"]), readTotals(env), readStoreRows(env),
  ]);
  const all = totals.actual;

  return json({
    downloads: all.downloads, // all-time macOS Direct downloads (read by downloads_sync.py)
    total: all.downloads,
    platform: "macos",
    version: VERSION,
    allTime: all,
    range: {
      ...window,
      downloads: daily.reduce((s, d) => s + d.downloads, 0),
      uniqueDownloads: daily.reduce((s, d) => s + d.uniques, 0),
    },
    daily,
    top: { countries, regions, cities, languages, utmSources, utmMediums, utmCampaigns, referers },
    publicTotals: {
      platforms: totals.platforms,
      total: totals.total,
      posted: totals.posted,
      androidParts: totals.android, // MYS-172, admin only
      updatedAt: totals.updatedAt,
      released: launched(storeRows, Date.now()),
    },
  });
}

/* ---------- RuStore first opens (TA-333) ---------- */

// The app sends one empty POST after the first launch. Only a number per BRT day is stored: no IP, hash, user agent or event.
async function postFirstOpen(request, env) {
  if (request.headers.get("X-Tecno-Tarot") !== "first-open") return json({ error: "invalid_request" }, 400);
  const now = Date.now();
  // MYS-143: same rule as the RuStore badge of the site, instant passed AND store "released". "release" is accepted
  // before the instant, so the clock check stays. The app tries again on a later launch.
  if (now < RUSTORE_RELEASE_MS || !(await isStoreReleased(env, "rustore"))) return json({ error: "not_released" }, 403);
  if (env.FIRST_OPEN_LIMIT) {
    // The address is only a short-lived counter key against abuse. It is never written to D1 or to a log.
    const { success } = await env.FIRST_OPEN_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "" });
    if (!success) return json({ error: "rate_limited" }, 429);
  }
  await env.DB.prepare(
    "INSERT INTO rustore_first_opens (day_brt, opens) VALUES (?, 1) ON CONFLICT(day_brt) DO UPDATE SET opens = opens + 1"
  ).bind(dayBrt(now)).run();
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

const firstOpenRows = async (env) =>
  (await env.DB.prepare("SELECT day_brt AS day, opens FROM rustore_first_opens ORDER BY day_brt").all()).results;

async function getRustoreInstalls(request, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const daily = await firstOpenRows(env);
  return json({ downloads: daily.reduce((s, r) => s + Number(r.opens), 0), daily });
}

/* ---------- press kit downloads per language (MYS-133) ---------- */

// The site sends one small POST when a visitor clicks the PDF or the ZIP link of the press kit popup.
// Only day (BRT), language slug, format and a count are stored: no IP, hash, user agent or event.
// Counted from the day of the deploy, independent of RELEASE_AT. Never added to the app download totals.
const PRESSKIT_SLUG = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/; // en, pt-br, zh-hans, and the coming pt-pt, es-es, es-419
const PRESSKIT_FORMATS = new Set(["pdf", "zip"]);
const PRESSKIT_MAX_BODY = 256;
const PRESSKIT_HOSTS = new Set(["tecnotarot.com", "www.tecnotarot.com"]);

function presskitCors(request) {
  return { ...corsHeaders(request), "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" };
}

// Simple browser check: the request must come from a page of tecnotarot.com (Origin, or Referer when Origin is absent).
function presskitFromSite(request) {
  const origin = request.headers.get("Origin");
  if (origin) return ALLOWED_ORIGINS.has(origin);
  try {
    return PRESSKIT_HOSTS.has(new URL(request.headers.get("Referer") || "").hostname);
  } catch {
    return false;
  }
}

async function postPresskitDownload(request, env) {
  const cors = presskitCors(request);
  const noContent = () => new Response(null, { status: 204, headers: { "Cache-Control": "no-store", ...cors } });
  if (!presskitFromSite(request)) return json({ error: "forbidden" }, 403, cors);
  const text = await request.text();
  if (text.length > PRESSKIT_MAX_BODY) return json({ error: "payload_too_large" }, 413, cors);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid_request" }, 400, cors);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_request" }, 400, cors);
  const slug = typeof body.slug === "string" ? body.slug.toLowerCase() : "";
  const format = typeof body.format === "string" ? body.format.toLowerCase() : "";
  if (!PRESSKIT_SLUG.test(slug) || !PRESSKIT_FORMATS.has(format)) return json({ error: "invalid_request" }, 400, cors);
  // Robots and automated browsers are answered but not counted.
  if (!shouldCount(request) || body.automated === true) return noContent();
  if (env.PRESSKIT_LIMIT) {
    // The address is only a short-lived counter key against abuse. It is never written to D1 or to a log.
    const { success } = await env.PRESSKIT_LIMIT.limit({ key: request.headers.get("CF-Connecting-IP") || "" });
    if (!success) return json({ error: "rate_limited" }, 429, cors);
  }
  await env.DB.prepare(
    "INSERT INTO presskit_downloads (day_brt, slug, format, downloads) VALUES (?, ?, ?, 1) " +
      "ON CONFLICT(day_brt, slug, format) DO UPDATE SET downloads = downloads + 1"
  ).bind(dayBrt(Date.now()), slug, format).run();
  return noContent();
}

const presskitRows = async (env) =>
  (await env.DB.prepare("SELECT day_brt AS day, slug, format, downloads FROM presskit_downloads ORDER BY day_brt, slug, format").all()).results;

async function getPresskitDownloads(request, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const daily = await presskitRows(env);
  const bySlug = new Map();
  let pdf = 0, zip = 0;
  for (const r of daily) {
    const n = Number(r.downloads);
    const row = bySlug.get(r.slug) || { slug: r.slug, downloads: 0, pdf: 0, zip: 0 };
    row.downloads += n;
    row[r.format] = (row[r.format] || 0) + n;
    bySlug.set(r.slug, row);
    if (r.format === "pdf") pdf += n;
    else if (r.format === "zip") zip += n;
  }
  const languages = [...bySlug.values()].sort((a, b) => b.downloads - a.downloads || a.slug.localeCompare(b.slug));
  return json({ total: pdf + zip, pdf, zip, languages, daily });
}

/* ---------- store release state (MYS-140) ---------- */

// The site shows "Available Now!" only from the release instant on AND when the store is "released" here.
// pending: default. released: locked. held: manual hold, never released automatically.
const STORES = ["android", "windows", "rustore", "ios", "macos"];
const STORE_ACTIONS = { release: "released", hold: "held", reset: "pending" };
const STORE_CHECK_CRON = "*/5 * * * *";
const BACKUP_CRON = "15 3 * * *";
const STORE_CHECK_TIMEOUT_MS = 8000;
const STORE_CHECK_STALE_MS = 2 * 60 * 1000;
const WINDOWS_PRODUCT_ID = "9NRX3ZPSVCS2";
const ANDROID_APP_ID = "org.quasecinema.tarot";
const storeReleaseMs = (store) => (store === "rustore" ? RUSTORE_RELEASE_MS : RELEASE_MS);

async function storeFetch(url) {
  const res = await fetch(url, {
    redirect: "manual", // a redirect is never a published app
    cache: "no-store",
    headers: { "User-Agent": "Mozilla/5.0 (compatible; StoreReleaseCheck/1.0)" },
    signal: AbortSignal.timeout(STORE_CHECK_TIMEOUT_MS), // also covers reading the body
  });
  if (res.status !== 200) await res.body?.cancel();
  return res;
}

// Only these stores can be released automatically. Each one returns { published, result }.
const STORE_DETECTORS = {
  async windows() {
    const res = await storeFetch(`https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${WINDOWS_PRODUCT_ID}&market=US&languages=en-us`);
    if (res.status !== 200) return { published: false, result: `http_${res.status}` };
    const products = (await res.json())?.Products;
    const published = Array.isArray(products) && products.some((p) => String(p?.ProductId).toUpperCase() === WINDOWS_PRODUCT_ID);
    return { published, result: published ? "in_catalog" : "not_in_catalog" };
  },
  async rustore() {
    const res = await storeFetch(`https://www.rustore.ru/catalog/app/${ANDROID_APP_ID}`);
    if (res.status !== 200) return { published: false, result: `http_${res.status}` };
    const published = (await res.text()).includes(ANDROID_APP_ID);
    return { published, result: published ? "page_found" : "app_id_not_in_page" };
  },
};

// Google Play already answered 200 with an Install button before publication, so this is information only.
async function androidInfo() {
  const res = await storeFetch(`https://play.google.com/store/apps/details?id=${ANDROID_APP_ID}`);
  await res.body?.cancel();
  return { published: null, result: `http_${res.status}_info_only` };
}

const missingTable = (error) => /no such table/i.test(`${error?.message} ${error?.cause?.message}`);

function parseDetail(text) {
  try {
    const detail = JSON.parse(text);
    return isPlainObject(detail) ? detail : {};
  } catch {
    return {};
  }
}

// One entry per store. Without the table, or without a row, a store is pending.
async function readStoreRows(env) {
  let results = [];
  try {
    try {
      ({ results } = await env.DB.prepare("SELECT store, state, source, changed_at_utc, detail, release_at_utc FROM store_release_state").all());
    } catch (error) {
      if (!/no such column/i.test(`${error?.message} ${error?.cause?.message}`)) throw error;
      // Migration 0005 not applied yet: no store has its own instant.
      ({ results } = await env.DB.prepare("SELECT store, state, source, changed_at_utc, detail FROM store_release_state").all());
    }
  } catch (error) {
    if (!missingTable(error)) throw error;
  }
  const rows = Object.fromEntries(STORES.map((s) => [s, { state: "pending", source: null, changed_at_utc: null, detail: null, release_at_utc: null }]));
  for (const row of results) if (Object.hasOwn(rows, row.store)) rows[row.store] = row;
  return rows;
}

// MYS-143: gate of the /macos download and of the RuStore first opens. Fails closed: without the table, without a row
// or on any D1 error the store counts as not released.
async function isStoreReleased(env, store) {
  try {
    return (await readStoreRows(env))[store].state === "released";
  } catch {
    console.error("store release state unavailable");
    return false;
  }
}

// MYS-143: release instant of a store: its own release_at_utc when set (admin "schedule"), else the fixed one.
const defaultReleaseMs = (store) => (store === "rustore" ? RUSTORE_RELEASE_MS : RELEASE_MS);
function storeReleaseMsOf(rows, store) {
  const own = Date.parse(rows[store]?.release_at_utc || "");
  return Number.isFinite(own) ? own : defaultReleaseMs(store);
}
const isoOf = (ms) => new Date(ms).toISOString().replace(/\.000Z$/, "Z");

// MYS-143: macOS Direct opens when its instant has passed and its state is not "held" (pending or released).
// Fails closed: if the state cannot be read, the download stays closed.
async function macosGate(env, now) {
  try {
    const rows = await readStoreRows(env);
    const at = storeReleaseMsOf(rows, "macos");
    return { open: now >= at && rows.macos.state !== "held", releaseAt: isoOf(at) };
  } catch {
    console.error("store release state unavailable");
    return { open: false, releaseAt: RELEASE_AT };
  }
}

// MYS-143: public totals are published once something is open: a store "released" from RELEASE_AT on,
// or macOS Direct open by the clock (instant passed, not held).
const launched = (storeRows, now) =>
  (now >= RELEASE_MS && STORES.some((s) => storeRows[s].state === "released"))
  || (now >= storeReleaseMsOf(storeRows, "macos") && storeRows.macos.state !== "held");

// Creates the table on the first write if migration 0004 was not applied yet.
async function writeStoreRow(env, sql, ...args) {
  const run = () => env.DB.prepare(sql).bind(...args).run();
  try {
    return await run();
  } catch (error) {
    if (!missingTable(error)) throw error;
    await env.DB.prepare(
      "CREATE TABLE IF NOT EXISTS store_release_state (store TEXT PRIMARY KEY, " +
        "state TEXT NOT NULL CHECK (state IN ('pending', 'released', 'held')), source TEXT, changed_at_utc TEXT, detail TEXT)"
    ).run();
    return run();
  }
}

function storeCheckDue(row, store, now, minAgeMs) {
  if (now < storeReleaseMs(store) || row.state !== "pending") return false;
  const last = Date.parse(parseDetail(row.detail).lastCheckAt);
  return !(now - last < minAgeMs); // also due when it was never checked
}

// Runs one check. It never throws, never runs before the release instant and never touches a store that
// is not pending, even if the state changes by hand while the check is running.
async function checkStore(env, store, now, minAgeMs = 0) {
  try {
    const row = (await readStoreRows(env))[store];
    if (!storeCheckDue(row, store, now, minAgeMs)) return;
    // Claims the check first, so that simultaneous visitors start a single request to the store.
    const claimed = JSON.stringify({ ...parseDetail(row.detail), lastCheckAt: new Date(now).toISOString(), result: "checking" });
    const claim = await writeStoreRow(env,
      `INSERT INTO store_release_state (store, state, detail) VALUES (?, 'pending', ?)
       ON CONFLICT(store) DO UPDATE SET detail = excluded.detail
       WHERE store_release_state.state = 'pending' AND store_release_state.detail IS ?`,
      store, claimed, row.detail);
    if (!claim.meta.changes) return;

    let check;
    try {
      check = await (store === "android" ? androidInfo() : STORE_DETECTORS[store]());
    } catch (error) {
      check = { published: store === "android" ? null : false, result: error?.name === "TimeoutError" ? "timeout" : "check_failed" };
    }
    const detail = JSON.stringify({ lastCheckAt: new Date(now).toISOString(), ...check });
    if (check.published === true && Object.hasOwn(STORE_DETECTORS, store)) {
      await env.DB.prepare(
        `UPDATE store_release_state SET state = 'released', source = 'auto', changed_at_utc = ?, detail = ?
         WHERE store = ? AND state = 'pending'`
      ).bind(new Date().toISOString(), detail, store).run();
    } else {
      await env.DB.prepare("UPDATE store_release_state SET detail = ? WHERE store = ? AND state = 'pending'").bind(detail, store).run();
    }
  } catch {
    console.error("store release check failed");
  }
}

const checkStores = (env, now = Date.now()) =>
  Promise.all([...Object.keys(STORE_DETECTORS), "android"].map((store) => checkStore(env, store, now)));

async function storeReleaseReport(env) {
  const rows = await readStoreRows(env);
  return {
    stores: Object.fromEntries(STORES.map((s) => {
      const { lastCheckAt = null, published = null, result = null } = parseDetail(rows[s].detail);
      return [s, {
        state: rows[s].state,
        source: rows[s].source,
        changedAt: rows[s].changed_at_utc,
        releaseAt: isoOf(storeReleaseMsOf(rows, s)),
        autoDetect: Object.hasOwn(STORE_DETECTORS, s),
        lastCheck: lastCheckAt && { at: lastCheckAt, published, result },
      }];
    })),
  };
}

async function getStoreRelease(request, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  return json(await storeReleaseReport(env));
}

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d{1,3})?Z$/;

async function scheduleStoreRelease(body, env) {
  const bad = (message) => json({ error: "invalid_payload", message }, 400);
  if (!hasExactKeys(body, ["store", "action", "releaseAt"]) || !STORES.includes(body.store)) {
    return bad(`expected exactly {"store":"${STORES.join("|")}","action":"schedule","releaseAt":"<ISO UTC or null>"}`);
  }
  let value = null;
  if (body.releaseAt !== null) {
    const ms = typeof body.releaseAt === "string" && ISO_UTC.test(body.releaseAt) ? Date.parse(body.releaseAt) : NaN;
    if (!Number.isFinite(ms)) return bad("releaseAt must be ISO 8601 UTC ending in Z, or null");
    value = isoOf(ms);
  }
  const sql = `INSERT INTO store_release_state (store, state, release_at_utc) VALUES (?, 'pending', ?)
     ON CONFLICT(store) DO UPDATE SET release_at_utc = excluded.release_at_utc`;
  try {
    await env.DB.prepare(sql).bind(body.store, value).run();
  } catch (error) {
    const text = `${error?.message} ${error?.cause?.message}`;
    if (missingTable(error)) {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS store_release_state (store TEXT PRIMARY KEY, " +
          "state TEXT NOT NULL CHECK (state IN ('pending', 'released', 'held')), source TEXT, changed_at_utc TEXT, detail TEXT)"
      ).run();
    } else if (!/no such column|has no column named/i.test(text)) {
      throw error;
    }
    try {
      await env.DB.prepare("ALTER TABLE store_release_state ADD COLUMN release_at_utc TEXT").run();
    } catch (again) {
      if (!/duplicate column/i.test(`${again?.message} ${again?.cause?.message}`)) throw again;
    }
    await env.DB.prepare(sql).bind(body.store, value).run();
  }
  return json({ ok: true, ...(await storeReleaseReport(env)) });
}

async function postStoreRelease(request, env) {
  if (!(await isAdmin(request, env))) return json({ error: "unauthorized" }, 401, { "WWW-Authenticate": "Bearer" });
  const text = await readLimited(request);
  if (text === null) return json({ error: "body_too_large" }, 413);
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }
  // MYS-143: {"store":"macos","action":"schedule","releaseAt":"2027-01-05T03:00:00Z"} sets the instant of one store;
  // releaseAt null goes back to the instant fixed in code. The state is not changed.
  if (isPlainObject(body) && body.action === "schedule") return scheduleStoreRelease(body, env);
  if (!isPlainObject(body) || !hasExactKeys(body, ["store", "action"]) || !STORES.includes(body.store)
    || typeof body.action !== "string" || !Object.hasOwn(STORE_ACTIONS, body.action)) {
    return json({ error: "invalid_payload", message: `expected {"store":"${STORES.join("|")}","action":"release|hold|reset"} or {"store":"macos","action":"schedule","releaseAt":"<ISO UTC or null>"}` }, 400);
  }
  // The last check stays in detail. A reset clears the source, and automatic checks may release the store again.
  await writeStoreRow(env,
    `INSERT INTO store_release_state (store, state, source, changed_at_utc) VALUES (?, ?, ?, ?)
     ON CONFLICT(store) DO UPDATE SET state = excluded.state, source = excluded.source, changed_at_utc = excluded.changed_at_utc`,
    body.store, STORE_ACTIONS[body.action], body.action === "reset" ? null : "manual", new Date().toISOString());
  return json({ ok: true, ...(await storeReleaseReport(env)) });
}

/* ---------- daily backup ---------- */

export async function backup(env, now = Date.now()) {
  const day = dayBrt(now - DAY_MS); // the BRT day that just ended
  const events = [];
  let lastId = 0;
  for (;;) {
    const { results } = await env.DB.prepare(
      "SELECT * FROM download_events WHERE day_brt = ? AND id > ? ORDER BY id LIMIT ?"
    ).bind(day, lastId, BACKUP_PAGE).all();
    events.push(...results);
    if (results.length < BACKUP_PAGE) break;
    lastId = results[results.length - 1].id;
  }
  const totals = (await env.DB.prepare("SELECT * FROM public_download_totals ORDER BY platform").all()).results;
  const key = `backups/downloads-${day}.json`;
  await env.DOWNLOADS_BUCKET.put(
    key,
    JSON.stringify({
      generatedAt: new Date(now).toISOString(),
      day,
      cumulative: await macosCounts(env),
      publicDownloadTotals: totals,
      rustoreFirstOpens: await firstOpenRows(env).catch(() => null), // never blocks the backup
      presskitDownloads: await presskitRows(env).catch(() => null), // never blocks the backup
      events,
    }),
    { httpMetadata: { contentType: "application/json" } }
  );
  return key;
}

/* ---------- router ---------- */

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const { pathname } = url;
      const method = request.method;
      const read = method === "GET" || method === "HEAD";
      const notAllowed = (allow) => json({ error: "method_not_allowed" }, 405, { Allow: allow });

      if (DOWNLOAD_PATHS.has(pathname)) return read ? await download(request, url, env, ctx) : notAllowed("GET, HEAD");
      if (pathname === "/macos/appcast.xml") return read ? await appcast(request, env) : notAllowed("GET, HEAD");
      if (pathname === "/api/stats") return method === "GET" ? await getStats(request, url, env) : notAllowed("GET");
      if (pathname === "/api/rustore/first-open") return method === "POST" ? await postFirstOpen(request, env) : notAllowed("POST");
      if (pathname === "/api/rustore/installs") return method === "GET" ? await getRustoreInstalls(request, env) : notAllowed("GET");
      if (pathname === "/api/presskit/download") {
        if (method === "POST") return await postPresskitDownload(request, env);
        if (method === "OPTIONS") return new Response(null, { status: 204, headers: presskitCors(request) });
        return notAllowed("POST, OPTIONS");
      }
      if (pathname === "/api/presskit/downloads") return method === "GET" ? await getPresskitDownloads(request, env) : notAllowed("GET");
      if (pathname === "/api/store-release") {
        if (method === "GET") return await getStoreRelease(request, env);
        return method === "POST" ? await postStoreRelease(request, env) : notAllowed("GET, POST");
      }
      if (pathname === "/api/public-totals") {
        if (read) return await getPublicTotals(request, env, ctx);
        if (method === "POST") return await postPublicTotals(request, env);
        if (method === "OPTIONS") {
          return new Response(null, {
            status: 204,
            headers: { ...corsHeaders(request), "Access-Control-Allow-Methods": "GET, HEAD", "Access-Control-Max-Age": "86400" },
          });
        }
        return notAllowed("GET, HEAD, POST, OPTIONS");
      }
      return json({ error: "not_found" }, 404);
    } catch {
      console.error("request failed"); // no request data in logs
      return json({ error: "internal_error" }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const cron = event.cron ?? BACKUP_CRON; // Cloudflare always sends it
    if (cron === BACKUP_CRON) ctx.waitUntil(backup(env, event.scheduledTime));
    if (cron === STORE_CHECK_CRON) {
      ctx.waitUntil(checkStores(env));
      // MYS-172: once per BRT day, no new cron.
      ctx.waitUntil(refreshRustoreDaily(env).catch(() => console.error("rustore daily snapshot failed")));
    }
  },
};
