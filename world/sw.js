// Service worker for the standalone "Around the World" map app (/world/), 26/12/2026, Alexandre.
// Scope: /world/ only (registered with { scope: "/world/" }), so it never intercepts the rest of tecnotarot.com.
// - Live stats (stats.tecnotarot.com): network-only, never cached, so the map is always fresh.
// - /world/ shell: network-first (newest code when online), cache fallback only when offline.
// - Other same-origin GET assets used by the map (shared JS/CSS/SVG/i18n/fonts): network-first too,
//   cached only so the app can still open offline.
const CACHE = "tecno-world-pwa-v22-chinese-mobile";
const SHELL = [
  "/world/",
  "/world/index.html",
  "/world/world-pwa.css?v=20270102-mys165e",
  "/js/world-map.js?v=20270102-mys165e",
  "/world/world-pwa.js?v=20261226-mys91",
  "/world/manifest.webmanifest",
  "/world/icon-180.png?v=20261226-mys91b",
  "/world/icon-192.png?v=20261226-mys91b",
  "/world/icon-512.png?v=20261226-mys91b",
  "/world/icon-maskable-512.png?v=20261226-mys91b"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("tecno-world-pwa-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === "basic") {
      cache.put(fallbackKey || request, response.clone()).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = (await cache.match(fallbackKey || request, { ignoreSearch: !!fallbackKey })) ||
      (fallbackKey ? await cache.match(fallbackKey) : null);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  // Live data: always straight to the network, never stored.
  if (url.hostname === "stats.tecnotarot.com") return;

  if (url.origin !== self.location.origin) return; // fonts etc.: default browser handling

  // Only handle requests coming from pages inside /world/ (defensive; scope already guarantees this).
  if (request.mode === "navigate") {
    if (!url.pathname.startsWith("/world/")) return;
    event.respondWith(networkFirst(request, "/world/"));
    return;
  }

  if (url.pathname.startsWith("/world/") ||
      url.pathname.startsWith("/js/") ||
      url.pathname.startsWith("/css/") ||
      url.pathname.startsWith("/i18n/") ||
      url.pathname.startsWith("/assets/") ||
      url.pathname.startsWith("/data/")) {
    event.respondWith(networkFirst(request));
  }
});
