const CACHE_NAME = "candle-mind-shell-v1";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/app-icon-192.png",
  "/icons/app-icon-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(APP_SHELL);

    const cachedPage = await cache.match("/");
    const html = cachedPage ? await cachedPage.text() : "";
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)]
      .map((match) => match[1]);

    await Promise.all(assets.map(async (assetPath) => {
      const response = await fetch(assetPath);
      if (response.ok) await cache.put(assetPath, response);
    }));
  })());
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(Promise.all([
    caches.keys().then((cacheNames) => Promise.all(
      cacheNames
        .filter((cacheName) => cacheName.startsWith("candle-mind-") && cacheName !== CACHE_NAME)
        .map((cacheName) => caches.delete(cacheName)),
    )),
    self.clients.claim(),
  ]));
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/") ||
    url.pathname === "/service-worker.js"
  ) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
      .then(async (response) => {
          if (response.ok) {
            const responseCopy = response.clone();
          const cache = await caches.open(CACHE_NAME);
          await cache.put("/", responseCopy);
          }
          return response;
        })
        .catch(() => caches.match("/")),
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response.ok && ["script", "style", "image", "font"].includes(request.destination)) {
          const responseCopy = response.clone();
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, responseCopy);
        }
        return response;
      })
      .catch(async () => (await caches.match(request)) || Response.error()),
  );
});
