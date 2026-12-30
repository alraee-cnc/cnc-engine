// الراعي ل CNC — offline shell. The app owns update detection (build.json);
// this worker only serves what it already has and stores what the app fetches.
const CACHE = 'alraee-cnc-v4';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './icon-512-maskable.png'];
const SHELL_PATHS = SHELL.map(function (p) { return new URL(p, self.registration.scope).pathname; });

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE)
      .then(function (c) { return c.keys().then(function (k) { return k.length ? null : c.addAll(SHELL); }); })
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

// A plain launch opens from the stored copy and downloads nothing. A request
// that carries a query string is the app reloading onto a build it just found
// in build.json: that one goes to the network and becomes the new stored copy.
// Only the app's own files are stored, one entry per file.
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

  const fresh = url.search.length > 1;

  function store(c, res) {
    if (res && res.ok) {
      const copy = res.clone();
      return c.put(key, copy).catch(function () {});
    }
  }

  if (fresh) {
    const cacheOpen = caches.open(CACHE);
    const network = fetch(req);
    event.waitUntil(
      Promise.all([cacheOpen, network]).then(function (r) { return store(r[0], r[1]); }).catch(function () {})
    );
    event.respondWith(
      network.catch(function () {
        return caches.open(CACHE).then(function (c) {
          return c.match(key).then(function (hit) {
            return hit || new Response('offline', { status: 503, headers: { 'content-type': 'text/plain' } });
          });
        });
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE).then(function (c) {
      return c.match(key).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (res) {
          return store(c, res).then(function () { return res; });
        }).catch(function () {
          return c.match('./').then(function (shell) {
            return shell || new Response('offline', { status: 503, headers: { 'content-type': 'text/plain' } });
          });
        });
      });
    })
  );
});
