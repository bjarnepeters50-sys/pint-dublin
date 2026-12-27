"use strict";

/* Service Worker: hält die App ohne Netz startklar.
   Eigene Dateien: erst Netz, sonst die gespeicherte Kopie. Updates kommen so sofort an.
   Kartenkacheln werden bewusst nicht gespeichert (Regeln von OpenStreetMap). */
const CACHE = "fyp-v2";
const LEAFLET = [
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
];
const SHELL = [
  "./", "index.html", "style.css?v=9", "app.js?v=12", "friends.js?v=2", "pubs.js", "wrapped.css?v=1", "wrapped.js?v=1",
  "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
];

self.addEventListener("install", (e) => {
  const files = SHELL.map((url) => new Request(url, { cache: "reload" })).concat(LEAFLET);
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(files)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  /* nur eigene alte Speicher löschen, die Adresse teilen sich alle deine GitHub-Seiten */
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("fyp-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function fresh(request) {
  const cache = await caches.open(CACHE);
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 4000); // bei schlechtem Netz nicht ewig warten
  const saved = async () => (await cache.match(request)) || cache.match(request, { ignoreSearch: true });
  try {
    const response = await fetch(request.url, { cache: "no-cache", signal: abort.signal });
    if (!response.ok) return (await saved()) || response; // 404 oder Serverfehler: lieber die Kopie
    await cache.put(request, response.clone());
    return response;
  } catch (err) {
    const hit = await saved();
    if (hit) return hit;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener("fetch", (e) => {
  const { request } = e;
  if (request.method !== "GET") return;
  if (LEAFLET.includes(request.url)) {
    e.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
  } else if (new URL(request.url).origin === location.origin) {
    e.respondWith(fresh(request));
  }
});
