# tecnotarot-downloads

Delivers the macOS Direct installer and publishes download-only counters. Separate from the `tecnotarot-direct` Worker (checkout, licences, paid decks). One self-contained file, `worker.js`; no build step.

- Primary: `https://downloads.tecnotarot.com` · Fallback: `https://tecnotarot-downloads.rangel-ce2.workers.dev`
- Release instant: `2027-01-01T03:00:00Z` (`RELEASE_AT`), fixed in code. It is only the earliest moment: nothing opens by the clock.

## Launch hold (MYS-143, 31/12/2026)

The launch is on hold in every store until build 4507 is approved. All five store states are `held`, and no date is announced. Correction by Alexandre (31/12/2026 00:59 BRT): macOS Direct is the only one that opens by the clock; it opens when its instant has passed and `macos` is not `held`. The other stores need `released`.

| What | Opens when | Otherwise |
| --- | --- | --- |
| `/macos`, `/download/macos` without a preview token | macos instant passed AND `macos` not `held` | `403`, "Coming soon" |
| `POST /api/rustore/first-open` | `rustore` | `403 {"error":"not_released"}` |
| `released`, `platforms` and `total` in `public-totals` | from `RELEASE_AT` on with at least one store `released`, or macOS Direct open | `false` and zeros |
| Badges of the site | macOS: instant passed and not `held`; others: instant passed and `released` | "Coming soon!" and the waitlist |

For `/macos`, an unreadable D1 counts as closed; a missing table or row means `pending`, which opens by the clock. For `first-open`, anything other than `released` stays closed. The instant of a store can be changed without a deploy with `{"store":"macos","action":"schedule","releaseAt":"<ISO UTC or null>"}` (column `release_at_utc`, migration 0005); `public-totals` returns `storeReleaseAt`. The 4507 DMG still needs a deploy, because key, size and SHA-256 are fixed in `worker.js`. Automatic checks only act on `pending` stores, so they never undo a hold. **Do not `reset` a store during the hold**: `windows` and `rustore` would go back to `pending` and could be released automatically. Once the instants have passed, `release` opens that store right away (`public-totals` is cached for up to 60 seconds).

## Deploy

| Item | Value |
| --- | --- |
| R2 binding `DOWNLOADS_BUCKET` | `tecnotarot-macos-private` (public access off) |
| D1 binding `DB` | `tecnotarot-downloads`, `f4cd9138-4e64-49bb-b20c-eb9c2f279743` |
| Secrets | `ADMIN_TOKEN`, `PREVIEW_TOKEN`, `DAILY_HASH_SALT` (long random values) |
| Cron | `15 3 * * *` (UTC, daily backup) and `*/5 * * * *` (store release checks) |
| Installer object | `macos/1.0.0-4507/TecnoTarot-1.0.0-4507.dmg`, 333177108 bytes |

SHA-256 of the installer: `531d20d059486498bc43f9086489cf2cdab3c9e57f4d3c1eee05229f354cd466`

1. Apply `migrations/*.sql` to D1, in order. `0004_store_release_state.sql` is also created by the Worker on the first write if it is missing.
2. Upload the DMG to the key above. Verify its SHA-256 before uploading. If Wrangler refuses the file size, use the S3-compatible multipart API.
3. Set the three secrets.
4. Upload `worker.js` as an ES module with the two bindings, add both crons and the custom domain.
5. Leave Workers request logging / Logpush off: platform invocation logs can contain client IPs.

Test: `node --test test/*.test.mjs` (Node 22.13+).

## JSON contract

All responses are JSON with `Cache-Control: no-store` unless noted. Errors are `{"error":"<code>"}`, sometimes with `"message"`: 400, 401, 404, 405, 409, 413, 500, 503.

### `GET|HEAD /macos` and `/download/macos`

Before the macos `releaseAt`, or while the `macos` store is `held`, without a valid preview token: `403`

```json
{"available":false,"releaseAt":"2027-01-01T03:00:00Z","message":"Coming soon"}
```

From the macos `releaseAt` on while the `macos` store is not `held` (or at any time with `X-Preview-Token: <PREVIEW_TOKEN or ADMIN_TOKEN>`): the DMG, streamed, with `200`, `206` or `416`; `Content-Type: application/x-apple-diskimage`, `Content-Disposition: attachment; filename="TecnoTarot-1.0.0-4507.dmg"`, `ETag`, `Accept-Ranges: bytes`, `X-Content-SHA256`. Single ranges, suffix ranges and `If-Range` are supported; multiple or malformed ranges are ignored (full file). `503 {"error":"file_unavailable"}` if the object is missing or has the wrong size.

Optional query parameters, recorded with the event: `lang` or `locale`, `utm_source`, `utm_medium`, `utm_campaign`.

**What counts:** a `GET` with no `Range`, or with a valid `bytes=0-…` range. Not counted: `HEAD`, resumes, suffix or invalid ranges, preview requests (dry run, nothing stored), prefetches, empty User-Agent, bots, link previews, and automated clients (including `curl` and `wget`). A count records a started download, not a completed one.

### `GET /api/public-totals` (public)

CORS: `https://tecnotarot.com`, `https://www.tecnotarot.com`. `Cache-Control: public, max-age=60`.

```json
{"platforms":{"ios":0,"android":0,"macos":0,"windows":0},"total":0,"releaseAt":"2027-01-01T03:00:00Z","released":false,"updatedAt":null,"stores":{"android":false,"windows":false,"rustore":false,"ios":false,"macos":false},"storeStates":{"android":"pending","windows":"pending","rustore":"pending","ios":"pending","macos":"pending"}}
```

`stores` is `true` when the store state is `released`; `storeStates` is `pending`, `released` or `held` (see `/api/store-release`). They do not depend on the release instant: a store released by hand before it is already `true` here, and the site waits for the instant by itself. The top-level `released` is `true` from `releaseAt` on with at least one store `released`, or when macOS Direct is open by the clock (instant passed, `macos` not `held`); until then all counts and `total` are published as `0`, whatever is stored. `updatedAt` is the last accepted POST (`null` if none). After release `macos = max(posted macos, D1 macOS Direct count)`, never a sum.

### `POST /api/public-totals`

`Authorization: Bearer <ADMIN_TOKEN>`. Body (at most 2048 bytes), exactly these fields:

```json
{"platforms":{"ios":0,"android":0,"macos":0,"windows":0},"updatedAt":"2027-01-01T12:58:00Z"}
```

- Values are cumulative downloads consolidated across stores; `macos` includes macOS Direct. Downloads only: never send sales. Unknown fields are rejected.
- All four platforms are required, as non-negative integers.
- `updatedAt` is ISO 8601 UTC (`Z`), at most 10 minutes ahead of server time.
- Older than the stored `updatedAt`: `409 {"error":"stale_update","updatedAt":"…"}`, nothing written. Equal is accepted (safe retry).

Success: `200`

```json
{"ok":true,"platforms":{"ios":0,"android":0,"macos":0,"windows":0},"total":0,"updatedAt":"2027-01-01T12:58:00.000Z"}
```

### `POST /api/rustore/first-open` (called by the RuStore app)

Header `X-Tecno-Tarot: first-open`, no body. `204` when counted, `403 {"error":"not_released"}` before the RuStore instant (`2026-12-31T21:00:00Z`; the general `RELEASE_AT` is unchanged) or while the `rustore` store is not `released` (the app tries again on a later launch), `400` without the header, `429` over the limit. Adds 1 to the BRT day in `rustore_first_opens`; nothing else about the request is stored.

### `GET /api/rustore/installs`

`Authorization: Bearer <ADMIN_TOKEN>`. All-time total for `lojas_coletores.py`. It is **not** part of `android` in `public-totals`: the dashboard adds each store once and posts the sum.

```json
{"downloads":2,"daily":[{"day":"2027-01-02","opens":2}]}
```

### `POST /api/presskit/download` and `GET /api/presskit/downloads` (MYS-133, 30/12/2026)

Anonymous press kit download count per language, PDF and ZIP apart, since 30/12/2026 and independent of `RELEASE_AT`. The site posts `{"slug":"pt-br","format":"pdf"}` as `text/plain` from tecnotarot.com; `204` when counted or ignored as a robot, `403` from another origin, `400` for a bad slug or format, `429` over 30 per minute per address (`PRESSKIT_LIMIT`, namespace `3332`). Slugs such as `pt-pt`, `es-es` and `es-419` are accepted. Only `presskit_downloads (day_brt, slug, format, downloads)` is stored. The GET needs `ADMIN_TOKEN` and returns `total`, `pdf`, `zip`, `languages` (largest first) and `daily`. Never added to the app download totals.

### `GET|POST /api/store-release` (MYS-140)

`Authorization: Bearer <ADMIN_TOKEN>`. Release state of each store, used by the site to show "Available Now!" only when the app is really published. No redeploy needed.

| Store | Release instant (UTC) | Automatic release |
| --- | --- | --- |
| `android` (Google Play) | `2027-01-01T03:00:00Z` | **No, manual only.** Its page answered 200 before publication; the check is recorded for information. |
| `windows` (Microsoft Store) | `2027-01-01T03:00:00Z` | Yes: product `9NRX3ZPSVCS2` in the public catalog |
| `rustore` | `2026-12-31T21:00:00Z` | Yes: app page answers 200 and contains the app id |
| `ios` | `2027-01-01T03:00:00Z` | No. The badge is disabled on the site. |
| `macos` | `2027-01-01T03:00:00Z` | No, manual only. Gates the badge and the `/macos` download. |

POST body, exactly these fields: `{"store":"android","action":"release"}`

- `release`: `released`, and it stays released. Accepted before the instant, but the site still waits for it.
- `hold`: `held`, even if it was released (emergencies). Never released automatically. `hold` on `macos` closes the badge on the site and the `/macos` download, except with a preview token.
- `reset`: back to `pending`; automatic checks may release it again.

```bash
curl -X POST https://downloads.tecnotarot.com/api/store-release \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"store":"android","action":"release"}'
```

GET and POST answer the full state (POST adds `"ok":true`). `401` without the token, `400` for a bad body, `405` for other methods.

```json
{"stores":{"windows":{"state":"released","source":"auto","changedAt":"2027-01-01T03:10:00.000Z","releaseAt":"2027-01-01T03:00:00Z","autoDetect":true,"lastCheck":{"at":"2027-01-01T03:10:00.000Z","published":true,"result":"in_catalog"}}}}
```

Checks run every 5 minutes, only from the store's instant on and only while it is `pending`. As a fallback, `GET /api/public-totals` starts a check in the background when the last one is older than 2 minutes. A missing table or row means `pending`.

### `GET /api/stats`

`Authorization: Bearer <ADMIN_TOKEN>`. `?days=30` (default 30, max 3660) or `?from=YYYY-MM-DD&to=YYYY-MM-DD` (inclusive). Days are BRT.

Top-level `downloads` and `total` are both the **all-time macOS Direct download count**, independent of the date window (for `downloads_sync.py`). `range`, `daily` and `top` follow the window. "Unique" means one visitor per BRT day, summed over days. Each `top` list has at most 20 entries.

```json
{
  "downloads": 2,
  "total": 2,
  "platform": "macos",
  "version": "1.0.0-4507",
  "allTime": {"downloads": 2, "uniqueDownloads": 1},
  "range": {"from": "2027-01-02", "to": "2027-01-02", "downloads": 2, "uniqueDownloads": 1},
  "daily": [{"day": "2027-01-02", "downloads": 2, "uniques": 1}],
  "top": {
    "countries": [{"country": "BR", "downloads": 2, "uniques": 1}],
    "regions": [{"country": "BR", "region": "São Paulo", "downloads": 2, "uniques": 1}],
    "cities": [{"country": "BR", "region": "São Paulo", "city": "Osasco", "downloads": 2, "uniques": 1}],
    "languages": [{"locale": "pt-BR", "downloads": 2, "uniques": 1}],
    "utmSources": [{"utm_source": "instagram", "downloads": 2, "uniques": 1}],
    "utmMediums": [{"utm_medium": "social", "downloads": 2, "uniques": 1}],
    "utmCampaigns": [{"utm_campaign": "launch", "downloads": 2, "uniques": 1}],
    "referers": [{"referer_host": "tecnotarot.com", "downloads": 2, "uniques": 1}]
  },
  "publicTotals": {
    "platforms": {"ios": 0, "android": 0, "macos": 2, "windows": 0},
    "total": 2,
    "posted": {"ios": 0, "android": 0, "macos": 0, "windows": 0},
    "updatedAt": null,
    "released": true
  }
}
```

The counts in `publicTotals` are not gated; its `released` follows the same rule as in `public-totals`.

## Backup

At 00:15 BRT the cron writes `backups/downloads-YYYY-MM-DD.json` (the BRT day that just ended) to the private bucket:

```json
{"generatedAt":"…","day":"YYYY-MM-DD","cumulative":{"downloads":0,"uniqueDownloads":0},"publicDownloadTotals":[],"events":[]}
```

`publicDownloadTotals` and `events` hold the raw D1 rows.

## Privacy

The raw IP is never stored or logged. `visitor_hash = SHA-256(ip|user-agent|day_brt|DAILY_HASH_SALT)`; without the salt the file is served but nothing is tracked. Only the referer host is kept, and metadata that looks like an IP address is dropped.

### MYS-164: public download floors (02/01/2027)

The public number of a platform is `max(posted/automatic value, floor)`, never a sum. `macos` has no floor.
Floors live in the D1 table `public_download_floors` (migration `0006_public_download_floors.sql`), so they change without a deploy:

```sql
UPDATE public_download_floors SET floor = 3, updated_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE platform = 'windows';
```

`floor = 0` switches a floor off. Initial values: android 41, windows 1. If the table is missing, the Worker uses the built-in defaults `{ android: 41, windows: 1 }`. `publicTotals.posted` in `/api/stats` stays the raw posted value, so the hourly sync never writes a floor back.

### MYS-172: RuStore added to the public Android number (02/01/2027)

`android = max(Google Play, Google Ads floor) + RuStore`. Google Ads is never summed with Google Play. `total` includes the result.

- The parts live in D1 `public_android_parts` (migration `0007_android_download_parts.sql`): `google_play` is written by the Worker `tecnotarot-store-stats`, `rustore` by this Worker.

### Chinese deck collectors (TA-362)

`public-totals` returns `decks.chinese.collectors`: deck sales in all stores, from D1 `public_deck_sales` (migration `0008_public_deck_sales.sql`). The Worker `tecnotarot-store-stats` writes it, one row per store, and it only goes up. It is never part of `platforms` or `total`.
- `rustore` is the all-time sum of `rustore_first_opens`, copied once per BRT day on the existing `*/5 * * * *` cron. After an error the previous value stays and the next run tries again. It never goes down.
- The posted `android` (dashboard and store-stats) already mixes Google Play and RuStore. It is never a term of the sum, only a permanent lower bound: `max(max(Play, Ads) + RuStore, posted)`.
- Initial rows: `deploy/seed.sql`. Without the table, the rule before MYS-172 applies: `max(posted, floor)`.
- `GET /api/stats` shows the parts in `publicTotals.androidParts`. `GET /api/public-totals` keeps its format.
