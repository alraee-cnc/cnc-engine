// الراعي ل CNC — offline shell + self-update
const CACHE = 'alraee-cnc-v3';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-512-maskable.png'];
const SHELL_PATHS = SHELL.map(function (p) { return new URL(p, self.registration.scope).pathname; });

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

// Open from the stored copy instantly, refresh it in the background. The newest
// build is what opens on the next launch. Only the app's own files are stored,
// and every navigation maps to one key, so query strings cannot grow the cache.
self.addEventListener('fetch', function (event) {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  const isNav = req.mode === 'navigate';
  const key = isNav
    ? new URL('./', self.registration.scope).href
    : (SHELL_PATHS.indexOf(url.pathname) !== -1 ? url.origin + url.pathname : null);
  if (!key) return;

  const network = fetch(req).then(function (res) {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then(function (c) { return c.put(key, copy); }).catch(function () {});
    }
    return res;
  });

  event.waitUntil(network.then(function () {}, function () {}));

  event.respondWith(
    caches.open(CACHE).then(function (c) {
      return c.match(key).then(function (cached) {
        if (cached) return cached;
        return network.catch(function () {
          return c.match('./').then(function (shell) {
            return shell || new Response('offline', { status: 503, headers: { 'content-type': 'text/plain' } });
          });
        });
      });
    })
  );
});
