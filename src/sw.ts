/// <reference lib="webworker" />
// MJ Music service worker (injectManifest). Hand-written so the app
// controls: offline shell, runtime caching, background sync,
// notification clicks, push (ready), and update activation that
// never kills a playing song (the page decides when to reload).

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: { url: string; revision?: string | null }[];
};

const VERSION = 'mj-sw-v5';
const PRECACHE = `${VERSION}-precache`;
const RUNTIME = `${VERSION}-runtime`;
const ART = `${VERSION}-art`;
const API = `${VERSION}-api`;

const manifest = self.__WB_MANIFEST || [];
let clearGeneration = 0; // bumped on MJ_CLEAR_RUNTIME
const precacheUrls = [...new Set([
  '/',
  '/index.html',
  '/manifest-v7.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/maskable-512.png',
  '/icons/apple-touch-icon.png',
  ...manifest.map((e) => (e.url.startsWith('/') ? e.url : `/${e.url}`)),
])];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PRECACHE);
    // Cache individually so one missing file cannot fail the install.
    await Promise.allSettled(precacheUrls.map(async (url) => {
      const res = await fetch(url, { cache: 'reload' });
      if (res.ok) await cache.put(url, res);
    }));
    // Do NOT skipWaiting here: the page prompts / applies the update
    // when playback is stopped, so a song is never cut mid-play.
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([PRECACHE, RUNTIME, ART, API]);
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !keep.has(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
    // Navigation preload: faster first paint when online.
    try { await self.registration.navigationPreload?.enable(); } catch { /* noop */ }
  })());
});

self.addEventListener('message', (event) => {
  const type = (event.data as { type?: string })?.type;
  if (type === 'SKIP_WAITING') void self.skipWaiting();
  if (type === 'MJ_CLEAR_RUNTIME') {
    clearGeneration++;
    event.waitUntil(Promise.all([caches.delete(RUNTIME), caches.delete(API)]));
  }
});

const ART_HOSTS = /(mzstatic\.com|dzcdn\.net|c\.saavncdn\.com|flagcdn\.com)$/;
const API_HOSTS = /(saavn|saavnx|jiosaavnsearch-up)\.vercel\.app$|^itunes\.apple\.com$|^api\.audius\.co$|^lrclib\.net$|^api\.listenbrainz\.org$|^musicbrainz\.org$/;

async function trimCache(name: string, max: number) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  if (keys.length > max)
    await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
}

async function cacheFirst(req: Request, cacheName: string, max: number) {
  const gen = clearGeneration;
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreVary: true });
  if (hit) return hit;
  const res = await fetch(req);
  if ((res.ok || res.type === 'opaque') && gen === clearGeneration) {
    void cache.put(req, res.clone()).then(() => trimCache(cacheName, max));
  }
  return res;
}

async function staleWhileRevalidate(req: Request, cacheName: string, max: number) {
  const gen = clearGeneration;
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req, { ignoreVary: true });
  const network = fetch(req).then(async (res) => {
    if (res.ok && gen === clearGeneration) {
      await cache.put(req, res.clone());
      void trimCache(cacheName, max);
    }
    return res;
  }).catch(() => null);
  if (hit) { void network; return hit; }
  const res = await network;
  if (res) return res;
  return new Response(JSON.stringify({ offline: true }), {
    status: 503, headers: { 'content-type': 'application/json' },
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // App shell / navigations: network-first, offline fallback to the
  // precached shell so the installed app opens with no connection
  // (library, downloads and local files live in IndexedDB).
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const preload = await event.preloadResponse;
        if (preload) return preload;
        return await fetch(req);
      } catch {
        const cache = await caches.open(PRECACHE);
        return (await cache.match('/index.html')) ||
          (await cache.match('/')) ||
          new Response('MJ Music is offline', { status: 503 });
      }
    })());
    return;
  }

  // Same-origin static assets: cache-first (hashed by Vite).
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/')) return; // never cache import API
    event.respondWith(cacheFirst(req, PRECACHE, 120));
    return;
  }

  if (ART_HOSTS.test(url.hostname)) {
    event.respondWith(cacheFirst(req, ART, 900));
    return;
  }
  if (API_HOSTS.test(url.hostname)) {
    event.respondWith(staleWhileRevalidate(req, API, 240));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(req, RUNTIME, 60));
  }
  // Audio streams are never cached here (range requests); downloads
  // are explicit IndexedDB blobs managed by the app.
});

/* ---------- background sync: ask an open client to sync ---------- */
async function notifyClientsToSync() {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  clients.forEach((c) => c.postMessage({ type: 'mj-sync-request' }));
  // No client: nothing to do — the next app open syncs (pending flag
  // is persisted by the page). Auth tokens never live in the SW.
}

self.addEventListener('sync', (event) => {
  const e = event as ExtendableEvent & { tag: string };
  if (e.tag === 'mj-library-sync') e.waitUntil(notifyClientsToSync());
});

self.addEventListener('periodicsync', (event) => {
  const e = event as ExtendableEvent & { tag: string };
  if (e.tag === 'mj-daily-refresh') {
    e.waitUntil((async () => {
      // Refresh the shell in the background for the next open.
      try {
        const cache = await caches.open(PRECACHE);
        const res = await fetch('/index.html', { cache: 'reload' });
        if (res.ok) await cache.put('/index.html', res);
      } catch { /* offline */ }
      await notifyClientsToSync();
    })());
  }
});

/* ---------- notifications / push ---------- */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data as { url?: string })?.url || '/';
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of clients) {
      if ('focus' in client) {
        await client.focus();
        client.postMessage({ type: 'mj-open', url: target });
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

self.addEventListener('push', (event) => {
  let title = 'MJ Music';
  let body = '';
  let url = '/';
  try {
    const data = event.data?.json() as { title?: string; body?: string; url?: string };
    title = data.title || title;
    body = data.body || body;
    url = data.url || url;
  } catch { body = event.data?.text() || ''; }
  event.waitUntil(self.registration.showNotification(title, {
    body, icon: '/icons/icon-192.png', badge: '/icons/icon-192.png',
    tag: 'mj-music', data: { url },
  }));
});
