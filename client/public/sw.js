const BUILD_ID = '__BUILD_ID__';
const CACHE_NAME = 'buyo-shell-' + BUILD_ID;
const BUILD_CORE_ASSETS = /* __PRECACHE_ASSETS__ */ [];
const MAX_CACHE_ENTRIES = 100;
const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/site.webmanifest',
  '/favicon.ico',
  '/favicon.svg',
  '/favicon-16x16.png',
  '/favicon-32x32.png',
  '/favicon.png',
  '/apple-app-icon.svg',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-256.png',
  '/icon-512.png',
  '/icon-maskable-192.png',
  '/icon-maskable-512.png',
  '/mstile-150x150.png',
  '/logo.png',
  '/logo-circle.png',
  '/theme-init.js',
];
const PROTECTED_SHELL_PATHS = new Set([...APP_SHELL_URLS, ...BUILD_CORE_ASSETS]);

function isCacheableStaticPath(pathname) {
  return (
    PROTECTED_SHELL_PATHS.has(pathname) ||
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/fonts/') ||
    pathname.startsWith('/icons/') ||
    pathname.startsWith('/ocr/') ||
    pathname.startsWith('/pdfjs/')
  );
}

async function trimCache(cacheName, maxEntries) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    // Never evict core App Shell assets so offline launch always succeeds
    const evictable = keys.filter((req) => {
      try {
        return !PROTECTED_SHELL_PATHS.has(new URL(req.url).pathname);
      } catch (_) {
        return true;
      }
    });
    const excess = keys.length - maxEntries;
    for (let i = 0; i < Math.min(excess, evictable.length); i++) {
      await cache.delete(evictable[i]);
    }
  } catch (_) {}
}

const CORE_SHELL_URLS = [
  '/',
  '/index.html',
  '/site.webmanifest',
  '/theme-init.js',
];

self.addEventListener('install', (event) => {
  // A new worker may not activate until the complete required shell is cached.
  // Keep the old worker/cache intact if the network or storage fails mid-install.
  event.waitUntil((async () => {
    try {
      const cache = await caches.open(CACHE_NAME);
      const required = [...new Set([...CORE_SHELL_URLS, ...BUILD_CORE_ASSETS])];
      const results = await Promise.allSettled(required.map(async (url) => {
        const res = await fetch(url, { cache: 'reload' });
        if (!res.ok || (url.startsWith('/assets/') && /text\/html/i.test(res.headers.get('content-type') || ''))) {
          throw new Error('Incomplete application shell: ' + url);
        }
        if ((url === '/' || url === '/index.html') && /^[0-9a-f]{12}$/.test(BUILD_ID)) {
          const html = await res.clone().text();
          if (!html.includes(`content="${BUILD_ID}"`) && !html.includes(`content='${BUILD_ID}'`)) {
            throw new Error('Application shell does not match service worker build');
          }
        }
        await cache.put(url, res);
      }));
      if (results.some((result) => result.status === 'rejected')) throw new Error('Incomplete application shell');
    } catch (err) {
      await caches.delete(CACHE_NAME).catch(() => {});
      throw err;
    }
  })());
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'GET_BUILD_ID' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ buildId: BUILD_ID });
  }
});

async function purgePoisonedAssetEntries(cacheName) {
  try {
    const cache = await caches.open(cacheName);
    const keys = await cache.keys();
    await Promise.all(
      keys.map(async (req) => {
        try {
          const u = new URL(req.url);
          if (!u.pathname.startsWith('/assets/')) return;
          const res = await cache.match(req);
          const ct = (res && res.headers.get('content-type') || '').toLowerCase();
          if (ct.includes('text/html')) {
            await cache.delete(req);
          }
        } catch (_) {}
      })
    );
  } catch (_) {}
}

self.addEventListener('activate', (event) => {
  const cleanOldCaches = caches.keys().then(async (keys) => {
    // Preserve the immediately previous shell for open older tabs; CacheStorage
    // key order is creation order, build identifiers themselves are not sorted.
    const previous = keys.filter((key) => key.startsWith('buyo-shell-') && key !== CACHE_NAME).at(-1);
    await Promise.all(keys
      .filter((key) => key.startsWith('buyo-shell-') && key !== CACHE_NAME && key !== previous)
      .map((key) => caches.delete(key)));
    await purgePoisonedAssetEntries(CACHE_NAME);
  }).catch(() => {});

  const enableNavPreload = self.registration.navigationPreload
    ? self.registration.navigationPreload.enable().catch(() => {})
    : Promise.resolve();

  // Claim clients & enable Navigation Preload in parallel with old-cache cleanup
  event.waitUntil(Promise.all([self.clients.claim(), cleanOldCaches, enableNavPreload]).catch(() => {}));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/version.json') return;

  // Navigation requests: Navigation Preload -> network-first with offline fallback to cached shell
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const preloaded = await Promise.resolve(event.preloadResponse).catch(() => undefined);
          const res = preloaded || (await fetch(req, { cache: 'no-cache' }));
          if (res && res.ok) return res;
          // Do not overwrite the validated build-specific HTML with HTML from a
          // newer deployment while a previous worker is still active.
          if (res && res.status < 500) return res;
          return (await (await caches.open(CACHE_NAME)).match('/index.html')) || res || Response.error();
        } catch {
          return (await (await caches.open(CACHE_NAME)).match('/index.html')) || Response.error();
        }
      })()
    );
    return;
  }

  if (!isCacheableStaticPath(url.pathname)) return;

  // The OCR magic-header probe requests four bytes only. Re-use a full
  // cached binary for offline use, otherwise forward the range request with
  // no CacheStorage write/clone. A 206 must never poison the full asset cache.
  if (url.pathname.startsWith('/ocr/ort/') && req.headers?.get('range') === 'bytes=0-3') {
    event.respondWith(caches.match(url.href).then(cached => cached?.status === 200 ? cached : fetch(req)));
    return;
  }

  // Versioned hashed assets (/assets/*): cache-first with strict MIME check to prevent SPA HTML cache poisoning
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) {
          const cachedType = (cached.headers.get('content-type') || '').toLowerCase();
          if (!cachedType.includes('text/html')) return cached;
          event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.delete(req)).catch(() => {}));
        }
        return fetch(req)
          .then((res) => {
            if (!res || !res.ok) return res || Response.error();
            const contentType = (res.headers.get('content-type') || '').toLowerCase();
            if (contentType.includes('text/html')) {
              return Response.error();
            }
            const copy = res.clone();
            event.waitUntil(caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(CACHE_NAME, MAX_CACHE_ENTRIES)))
              .catch(() => {}));
            return res;
          })
          .catch(() => Response.error());
      })
    );
    return;
  }

  // Manifest & brand icons: network-first so taskbar/favicon/logo updates propagate immediately
  if (
    url.pathname === '/site.webmanifest' ||
    /^\/(favicon|icon-|apple-touch-icon|apple-app-icon|mstile-|logo|og-image)/.test(url.pathname)
  ) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            event.waitUntil(caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(CACHE_NAME, MAX_CACHE_ENTRIES)))
              .catch(() => {}));
          }
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok && !/text\/html/i.test(res.headers.get('content-type') || '')) {
            const copy = res.clone();
            event.waitUntil(caches
              .open(CACHE_NAME)
              .then((cache) => cache.put(req, copy).then(() => trimCache(CACHE_NAME, MAX_CACHE_ENTRIES)))
              .catch(() => {}));
            return res;
          }
          return cached || Response.error();
        })
        .catch(() => cached || Response.error());
      if (cached) {
        event.waitUntil(fetchPromise.catch(() => {}));
        return cached;
      }
      return fetchPromise;
    })
  );
});
