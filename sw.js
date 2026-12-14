/* Renovio local-first app shell. Cloud/API requests are deliberately never cached. */
const CACHE_NAME = "renovio-shell-v9";

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") void self.skipWaiting();
});
const SHELL_URLS = ["/", "/manifest.webmanifest", "/renovio-mark.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(SHELL_URLS);
    // Take over immediately: users stuck on an ancient cache-first shell cannot
    // wait for every old tab to close — that deadlock is exactly what we break.
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("renovio-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
    // Force every open window through a fresh navigation. A page that loaded a
    // broken cached shell (missing chunks, endless spinner) has no live JS left
    // to recover itself, so the worker reloads it over the network instead.
    const clients = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of clients) {
      try {
        const url = new URL(client.url);
        if (url.origin === self.location.origin) await client.navigate(url.href);
      } catch { /* client may be gone or not navigable — nothing to fix there */ }
    }
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/_next/webpack-hmr")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put("/", response.clone());
        return response;
      } catch {
        return (await cache.match(request)) || (await cache.match("/")) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith("/_next/static/") || /\.(?:css|js|svg|png|jpg|jpeg|webp|woff2?)$/i.test(url.pathname)) {
    // Network-first: chunk file names are content-hashed, so a fresh deploy is
    // never shadowed by a stale cached copy; the cache remains an offline fallback.
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const response = await fetch(request);
        if (response.ok && response.type === "basic") void cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        return cached || Response.error();
      }
    })());
  }
});
