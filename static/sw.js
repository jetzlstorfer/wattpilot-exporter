const CACHE_NAME = "wattpilot-shell-v12";
// Shell release 12.3. Change this marker for compatible asset releases so installed workers refresh this cache generation.
const PAGES = ["/dashboard", "/charts", "/settings", "/info", "/offline-shell"];
const FILES = [
    "/static/fonts/bricolage-grotesque-latin.woff2",
    "/static/manifest.json", "/static/icon-192.png", "/static/icon-512.png", "/static/favicon-32x32.png",
    "/static/apple-touch-icon.png", "/favicon.svg",
    ...["almanac.css", "theme-init.js", "theme.js", "sync-status.js", "offline-storage.js", "app-shell.js",
        "local-app.js", "sky.js", "live.js", "dashboard.js", "charts.js", "device-share.js", "vendor/qrcode-generator.js",
        "settings.js", "navigation.js", "pwa-register.js"]
        .map((file) => `/static/app-v12/${file}`),
];
self.addEventListener("install", (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        for (const page of PAGES) {
            const response = await fetch(page, { cache: "no-store", credentials: "omit" });
            if (!response.ok || response.redirected || response.headers.get("X-Wattpilot-App-Shell") !== "12") {
                throw new Error("Public local-first shell unavailable");
            }
            await cache.put(page, response);
        }
        await cache.addAll(FILES);
        // Wait for old clients to close unless the user explicitly applies the update.
    })());
});
self.addEventListener("message", (event) => {
    if (event.data?.type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
    event.waitUntil((async () => {
        for (const key of await caches.keys()) {
            if (key.startsWith("wattpilot-shell-") && key !== CACHE_NAME) await caches.delete(key);
        }
        // Legacy identity-scoped snapshots have no provable owner under the new key model.
        // Leave that database untouched and never display or silently import it.
        await self.clients.claim();
    })());
});
self.addEventListener("fetch", (event) => {
    const url = new URL(event.request.url);
    if (url.origin !== self.location.origin || event.request.method !== "GET") return;
    const path = url.pathname === "/" ? "/dashboard" : url.pathname;
    if (!PAGES.includes(path) && !FILES.includes(path)) return;
    event.respondWith((async () => {
        const cache = await caches.open(CACHE_NAME);
        // Public shells only. No private POST response ever enters CacheStorage.
        return (await cache.match(path)) || fetch(event.request);
    })());
});
