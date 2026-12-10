const CACHE_NAME = 'sudoku-pwa-v2';
const ASSETS = [
    './',
    './index.html',
    './sodoku.html',
    './killer-solver.js',
    './chess-solver.js',
    './stock-game.js',
    './pwa-updater.js',
    './manifest.webmanifest',
    './favicon.ico',
    './apple-touch-icon.png',
    './icon-192.png',
    './icon-512.png'
];

self.addEventListener('install', function (event) {
    event.waitUntil(
        caches.open(CACHE_NAME).then(function (cache) {
            return cache.addAll(ASSETS);
        })
    );
});

self.addEventListener('activate', function (event) {
    event.waitUntil(
        caches.keys().then(function (keys) {
            return Promise.all(
                keys.map(function (key) {
                    if (key !== CACHE_NAME) {
                        return caches.delete(key);
                    }
                })
            );
        }).then(function () {
            return self.clients.claim();
        })
    );
});

self.addEventListener('fetch', function (event) {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
        caches.match(event.request).then(function (cached) {
            if (cached) return cached;

            return fetch(event.request).catch(function () {
                if (event.request.mode === 'navigate') {
                    return caches.match(event.request, { ignoreSearch: true }).then(function (navMatch) {
                        return navMatch || caches.match('./index.html');
                    });
                }
            });
        })
    );
});

self.addEventListener('message', function (event) {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});
