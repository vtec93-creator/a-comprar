const CACHE_NAME = 'acomprar-offline-v1';

// Archivos propios de la app que siempre queremos tener listos sin conexión
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './logo.jpeg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const url of APP_SHELL) {
        try {
          await cache.add(url);
        } catch (err) {
          // Si algún archivo opcional no existe (ej. manifest.json), no bloquea la instalación
          console.warn('No se pudo precachear:', url, err);
        }
      }
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1) Peticiones a Firestore / Google APIs de tiempo real: siempre red (sin cachear en SW)
  if (
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com')
  ) {
    return;
  }

  // 2) Navegación a la app (abrir la página o el APK): red primero con fallback a index.html en caché
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copia = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copia));
          return res;
        })
        .catch(async () => {
          const cachedIndex = await caches.match('./index.html');
          return cachedIndex || caches.match('./');
        })
    );
    return;
  }

  // 3) Recursos estáticos propios o CDNs (Tailwind, fuentes, Firebase JS, logo): caché primero, luego red
  const esMismoOrigen = url.origin === self.location.origin;
  const esCdnConocido =
    url.hostname.includes('cdn.tailwindcss.com') ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('gstatic.com');

  if (esMismoOrigen || esCdnConocido) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) {
          // Actualiza en segundo plano si hay conexión
          fetch(req)
            .then((networkRes) => {
              if (networkRes && networkRes.ok) {
                caches.open(CACHE_NAME).then((cache) => cache.put(req, networkRes.clone()));
              }
            })
            .catch(() => {});
          return cached;
        }
        return fetch(req).then((networkRes) => {
          if (networkRes && networkRes.ok) {
            const copia = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copia));
          }
          return networkRes;
        });
      })
    );
    return;
  }

  // 4) Resto de imágenes externas (por ejemplo, las del buscador): red normal; si no hay conexión, falla sin romper la app
});
