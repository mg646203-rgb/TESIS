// Service worker de CanCha Smart-Complex.
// Guarda la aplicación para que cargue sin conexión. Las llamadas a la API nunca se guardan en caché,
// porque los pases QR y la disponibilidad deben ser siempre actuales.
const VERSION = 'cancha-v1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (evento) => {
  evento.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches.keys().then((claves) =>
      Promise.all(claves.filter((k) => k !== VERSION).map((k) => caches.delete(k))),
    ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (evento) => {
  const url = new URL(evento.request.url);
  if (evento.request.method !== 'GET' || url.pathname.includes('/api/')) return;
  evento.respondWith(
    fetch(evento.request)
      .then((resp) => {
        const copia = resp.clone();
        caches.open(VERSION).then((c) => c.put(evento.request, copia));
        return resp;
      })
      .catch(() => caches.match(evento.request)),
  );
});
