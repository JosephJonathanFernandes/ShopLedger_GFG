// App-shell cache: static assets load offline; API calls always hit the network.
var CACHE = 'shopledger-v1';
var SHELL = ['/', '/index.html', '/css/style.css', '/js/app.js', '/manifest.webmanifest'];
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }));
});
self.addEventListener('fetch', function (e) {
  if (e.request.url.indexOf('/api/') !== -1) return; // never cache API
  e.respondWith(fetch(e.request).catch(function () { return caches.match(e.request); }));
});
