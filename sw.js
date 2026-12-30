/* Neptuno Service Worker — primero la red; la copia guardada solo sin conexión */
const CACHE = "neptuno-shell-v2.8";

const SHELL = [
  "./",
  "./index.html",
  "./style.css",
  "./ia.js",
  "./errores.js",
  "./proyectos.js",
  "./guia.js",
  "./fondo.css",
  "./sugerencias.js",
  "./panel.html",
  "./panel.css",
  "./panel.js",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-dark.svg",
  "./icons/icon-light.svg",
  "./proteo.html",
  "./proteo.css",
  "./proteo.js",
  "./triton.html",
  "./triton.css",
  "./triton.js",
  "./triton-math.js",
  "./triton-grafico.js",
  "./triton-leccion.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Solo archivos propios; las APIs externas van directo a la red.
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) return;

  event.respondWith(
    // "no-cache" obliga a preguntar al servidor si el archivo cambió.
    fetch(request, { cache: "no-cache" })
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          event.waitUntil(caches.open(CACHE).then((c) => c.put(request, clone)));
        }
        return res;
      })
      .catch(() =>
        caches.match(request).then((cached) => {
          if (cached) return cached;
          return request.mode === "navigate" ? caches.match("./index.html") : Response.error();
        })
      )
  );
});