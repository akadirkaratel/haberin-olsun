const CACHE = "haberin-olsun-v1";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add("/")).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

async function networkFirst(request, key) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    const saved = await cache.match(key);
    if (saved) return saved;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(request);
  if (saved) return saved;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate") event.respondWith(networkFirst(request, "/"));
  else if (url.pathname.startsWith("/assets/")) event.respondWith(cacheFirst(request));
  // Çevrimdışı okuma için yalnızca ilk sayfalar saklanır.
  else if (/^\/api\/(articles|important|sources|journalists|posts)$/.test(url.pathname) && !url.searchParams.has("before")) {
    event.respondWith(networkFirst(request, request.url));
  }
});

self.addEventListener("push", (event) => {
  const notice = event.data?.json() ?? {};
  event.waitUntil(
    self.registration.showNotification(notice.title ?? "Haberin Olsun", {
      body: notice.body,
      tag: notice.tag,
      icon: "/icons/icon-192.png",
      badge: "/icons/badge-96.png",
      requireInteraction: Boolean(notice.urgent),
      data: { url: notice.url },
    }),
  );
});

async function showImportant() {
  const [open] = await self.clients.matchAll({ type: "window" });
  if (!open) return self.clients.openWindow("/#onemli");
  open.postMessage("onemli");
  return open.focus();
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url ?? "/";
  // iPhone'da başka sitenin adresi bildirimden güvenilir biçimde açılmıyor; haber Önemli sekmesinde gösterilir.
  const inApp = /iPhone|iPad/.test(self.navigator.userAgent) && new URL(url, location.origin).origin !== location.origin;
  event.waitUntil(inApp ? showImportant() : self.clients.openWindow(url));
});
