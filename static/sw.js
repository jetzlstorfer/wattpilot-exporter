const CACHE_NAME = "wattpilot-shell-v8";
const OFFLINE_DB = "wattpilot-offline-v1";
const SHELL_URL = "/offline-shell";
const SHELL_FILES = [
    SHELL_URL,
    "/static/tailwind.css",
    "/static/app-v7/dashboard.css",
    "/static/app-v7/app-shell.js",
    "/static/app-v7/navigation.js",
    "/static/app-icons.svg",
    "/static/app-v7/offline-storage.js",
    "/static/app-v7/dashboard.js",
    "/static/app-v7/dashboard-charts.js",
    "/static/app-v7/charts.js",
    "/static/app-v7/settings.js",
    "/static/app-v7/data-freshness.js",
    "/static/chart.min.js",
    "/static/app-v7/theme.js",
    "/static/app-v7/sync-status.js",
    "/static/sync-icons.svg",
    "/static/pwa-register.js",
    "/static/manifest.json",
    "/static/icon-192.png",
    "/static/icon-512.png",
    "/static/favicon-32x32.png",
    "/static/apple-touch-icon.png",
    "/favicon.svg",
];

self.addEventListener("install", (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(CACHE_NAME);
        const shell = await fetch(SHELL_URL, { cache: "no-store", credentials: "same-origin" });
        // Never cache an authentication redirect or a personalized dashboard as the shell.
        if (!shell.ok || shell.redirected || shell.headers.get("X-Wattpilot-App-Shell") !== "1") {
            throw new Error("The identity-free dashboard shell is unavailable");
        }
        await cache.addAll(SHELL_FILES.filter((file) => file !== SHELL_URL));
        await cache.put(SHELL_URL, shell);
        await self.skipWaiting();
    })());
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

    const dashboardNavigation = url.pathname === "/dashboard";
    // After an explicit auth rejection, show the live challenge or denial, never the offline copy.
    if (dashboardNavigation && url.searchParams.get("online") === "1") return;
    const inAppNavigation = dashboardNavigation && event.request.headers.get("X-Wattpilot-Navigation") === "1";
    if ((!inAppNavigation && event.request.mode !== "navigate") || (!dashboardNavigation && url.pathname !== "/")) return;
    event.respondWith((async () => {
        try {
            // Old installations start at /. Never replace its live public redirect with a startup fallback.
            const response = dashboardNavigation
                ? await fetchBeforeStartupFallback(event.request)
                : await fetch(event.request);
            if (dashboardNavigation && response.status >= 500) return (await caches.match(SHELL_URL)) || response;
            return response;
        } catch {
            return (await caches.match(SHELL_URL)) || Response.error();
        }
    })());
});
