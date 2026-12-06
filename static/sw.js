const CACHE_NAME = "wattpilot-shell-v1";
const OFFLINE_DB = "wattpilot-offline-v1";
const SHELL_FILES = [
    "/static/offline.html",
    "/static/offline.css",
    "/static/offline.js",
    "/static/manifest.json",
    "/static/icon-192.png",
];

self.addEventListener("install", (event) => {
    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((key) => key.startsWith("wattpilot-shell-") && key !== CACHE_NAME)
                .map((key) => caches.delete(key))))
            .then(() => self.clients.claim()),
    );
});

function clearOfflineData() {
    return new Promise((resolve) => {
        const request = indexedDB.deleteDatabase(OFFLINE_DB);
        request.onsuccess = resolve;
        request.onerror = resolve;
        request.onblocked = resolve;
    });
}

function fetchBeforeStartupFallback(request) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Dashboard is still starting")), 1500);
        fetch(request).then(
            (response) => { clearTimeout(timer); resolve(response); },
            (error) => { clearTimeout(timer); reject(error); },
        );
    });
}

self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || event.request.method !== "GET") return;

    if (url.pathname === "/.auth/logout") {
        event.respondWith(clearOfflineData().then(() => fetch(event.request)));
        return;
    }

    if (SHELL_FILES.includes(url.pathname)) {
        event.respondWith((async () => {
            const cache = await caches.open(CACHE_NAME);
            return (await cache.match(url.pathname)) || fetch(event.request);
        })());
        return;
    }

    if (event.request.mode !== "navigate" || url.pathname !== "/") return;
    event.respondWith((async () => {
        try {
            const response = await fetchBeforeStartupFallback(event.request);
            if (response.status >= 500) return (await caches.match("/static/offline.html")) || response;
            return response;
        } catch {
            return (await caches.match("/static/offline.html")) || Response.error();
        }
    })());
});
