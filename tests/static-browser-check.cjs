// Serve the exported frontend only. All API requests deliberately remain pending.
const assert = require("node:assert/strict");
const { readFileSync, statSync } = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");
const path = require("node:path");
const { chromium } = require("playwright");
const root = path.resolve(__dirname, "..", "dist");
const assets = process.env.WATTPILOT_TEST_ASSETS || path.join(__dirname, "..", "assets");
const config = JSON.parse(readFileSync(path.join(root, "staticwebapp.config.json"), "utf8"));
const mime = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css",
    ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };
const pending = new Set();
let apiRequests = 0, protectSettings = false;
const server = http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (protectSettings && url.pathname === "/settings") {
        res.writeHead(302, { Location: "https://login.example.invalid/sign-in" });
        res.end();
        return;
    }
    const route = config.routes.find((rule) =>
        (rule.route.endsWith("*") ? url.pathname.startsWith(rule.route.slice(0, -1)) : rule.route === url.pathname) &&
        (!rule.methods || rule.methods.includes(req.method)));
    if (url.pathname.startsWith("/api/")) {
        apiRequests++;
        pending.add(res);
        res.on("close", () => pending.delete(res));
        return;
    }
    if (route?.statusCode) {
        res.writeHead(route.statusCode);
        res.end();
        return;
    }
    const file = path.resolve(root, "." + (route?.rewrite || url.pathname));
    if (!file.startsWith(root + path.sep)) {
        res.writeHead(404);
        res.end();
        return;
    }
    try {
        if (!statSync(file).isFile()) {
            res.writeHead(404);
            res.end();
            return;
        }
        res.writeHead(200, { ...config.globalHeaders, ...route?.headers,
            "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
        res.end(readFileSync(file));
    } catch (error) {
        if (error.code !== "ENOENT") throw error;
        res.writeHead(404);
        res.end();
    }
});

async function seedSavedProfile(page) {
    await page.evaluate(async () => {
        await window.WattpilotLocal.ready;
        const current = window.WattpilotLocal.get();
        const month = window.WattpilotLocal.viennaMonth();
        const day = `01.${month.slice(5)}.${month.slice(0, 4)}`;
        const session = {
            session_number: 1, session_identifier: "synthetic-static", id_chip: "", id_chip_name: "Synthetic EV",
            start: `${day} 10:00:00`, end: `${day} 12:00:00`,
            seconds_total: "7200", seconds_charged: "6000", eco: 100, energy: 12.5,
        };
        const data = { columns: [{ key: "energy", caption: "Energy" }], data: [session] };
        const shell = new DOMParser().parseFromString(await (await fetch("/dashboard")).text(), "text/html");
        const content = shell.getElementById("dashboard-content");
        const heading = content.querySelector("#empty-state h2");
        heading.id = "static-saved-fixture";
        heading.textContent = "Saved synthetic charging history";
        // Only a synthetic saved view, never markup or credentials from a real profile.
        const bundle = {
            schema: 1, data, charts: [{ Month: month }], chartsMarkup: "",
            views: { [month]: {
                date: month, sessions: [], totalEnergy: 12.5, totalPrice: 0, totalMargin: 0, chargingSessions: 1,
                markup: content.innerHTML, markupVersion: window.WattpilotLocal.markupVersion,
            } },
        };
        const next = {
            ...current, key: "synthetic-static-only", data, bundle, fetchedAt: "",
            pendingCalculation: false, revision: current.revision + 1,
        };
        await new Promise((resolve, reject) => {
            const request = indexedDB.open("wattpilot-local-v1");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                const db = request.result;
                const tx = db.transaction("state", "readwrite");
                tx.objectStore("state").put(next, "active");
                tx.oncomplete = () => { db.close(); resolve(); };
                tx.onerror = () => { db.close(); reject(tx.error); };
            };
        });
    });
}

(async () => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
        browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge", headless: true });
        for (const serviceWorkers of ["block", "allow"]) {
            const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers });
            await context.route("https://login.example.invalid/**", (route) =>
                route.fulfill({ contentType: "text/html", body: "Synthetic legacy sign-in" }));
            const errors = [], apiBefore = apiRequests;
            let page = await context.newPage();
            page.on("pageerror", (e) => errors.push(e.message));
            let start = performance.now();
            await page.goto(origin + "/settings", { waitUntil: "domcontentloaded" });
            await page.locator("#wattpilot-key").fill("synthetic-not-saved");
            const firstUseMs = performance.now() - start;
            assert.ok(firstUseMs < 2000, `first-use settings took ${firstUseMs.toFixed(0)}ms`);
            if (serviceWorkers === "allow") await page.waitForFunction(() => !!navigator.serviceWorker.controller);
            await seedSavedProfile(page);
            await page.close();

            page = await context.newPage();
            page.on("pageerror", (e) => errors.push(e.message));
            start = performance.now();
            await page.goto(origin + "/offline-shell", { waitUntil: "domcontentloaded" });
            await page.locator("#static-saved-fixture").waitFor();
            await page.locator('#app-navigation a[href="/settings"]').click();
            await page.locator("#carModel").fill("Local draft with API stalled");
            const savedStartupAndTapMs = performance.now() - start;
            assert.ok(savedStartupAndTapMs < 2000, `saved startup and tap took ${savedStartupAndTapMs.toFixed(0)}ms`);
            for (const screen of ["charts", "info", "dashboard", "settings"]) {
                await page.locator(`#app-navigation a[href="/${screen}"]`).click();
                await page.waitForURL(origin + "/" + screen);
            }
            assert.equal(await page.locator("#carModel").inputValue(), "Local draft with API stalled");
            assert.equal(await page.locator("#navigation-notice").isVisible(), false);
            assert.ok(apiRequests > apiBefore && pending.size > 0, "sync must actually be waiting on an unavailable backend");

            if (serviceWorkers === "block") {
                await page.locator('#app-navigation a[href="/dashboard"]').click();
                await page.waitForURL(origin + "/dashboard");
                protectSettings = true;
                await page.locator('#app-navigation a[href="/settings"]').click();
                await page.getByRole("alert").filter({ hasText: "The host still requires sign-in" }).waitFor();
                assert.equal(new URL(page.url()).pathname, "/dashboard");
                assert.equal(await page.locator("#static-saved-fixture").isVisible(), true);
                await page.screenshot({ path: path.join(assets, "host-access-settings-error.png") });
                protectSettings = false;
                await page.locator('#app-navigation a[href="/settings"]').click();
                await page.waitForURL(origin + "/settings");
                page.on("dialog", (dialog) => void dialog.accept());
                await page.locator("#wattpilot-key").fill("synthetic-static-replacement");
                await page.locator("#key-save").click();
                await page.waitForFunction(() => window.WattpilotLocal.get()?.key === "synthetic-static-replacement");
                await page.getByText("Key saved locally. Check the sync status for the full history download.", { exact: true }).waitFor();
            }
            if (serviceWorkers === "allow") {
                await context.setOffline(true);
                await page.reload({ waitUntil: "domcontentloaded" });
                await page.locator('#app-navigation a[href="/dashboard"]').click();
                await page.locator("#static-saved-fixture").waitFor();
                for (const screen of ["charts", "info", "settings"]) {
                    await page.locator(`#app-navigation a[href="/${screen}"]`).click();
                    await page.waitForURL(origin + "/" + screen);
                }
                assert.equal(await page.locator("#navigation-notice").isVisible(), false);
                const cached = await page.evaluate(async () => {
                    const cache = await caches.open("wattpilot-shell-v12");
                    return (await cache.keys()).map((request) => new URL(request.url).pathname);
                });
                assert.ok(!cached.some((url) => url.startsWith("/api/")));
            }
            assert.deepEqual(errors, []);
            console.log(JSON.stringify({ serviceWorkers, firstUseMs: Math.round(firstUseMs),
                savedStartupAndTapMs: Math.round(savedStartupAndTapMs), apiRequests: apiRequests - apiBefore }));
            await context.close();
        }
    } finally {
        if (browser) await browser.close();
        for (const res of pending) res.destroy();
        await new Promise((resolve) => server.close(resolve));
    }
})().catch((error) => { console.error(error); process.exitCode = 1; });
