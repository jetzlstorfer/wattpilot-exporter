// Isolated Chromium profile + synthetic provider interception. Never contact Wattpilot.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { mkdirSync, readFileSync } = require("node:fs");
const http = require("node:http");
const { once } = require("node:events");
const path = require("node:path");
const base = process.env.WATTPILOT_TEST_URL || "http://localhost:18087";
const assets = process.env.WATTPILOT_TEST_ASSETS || path.join(__dirname, "..", "assets");
const month = "2024-06";
const fixture = {
    columns: [{ key: "energy", caption: "Energy (kWh)" }, { key: "end", caption: "End" }, { key: "id_chip_name", caption: "Vehicle" }],
    data: [18.5, 24.2, 12.8, 31.7, 16.4].map((energy, i) => ({
        session_number: i + 1, session_identifier: `synthetic-${i}`, id_chip: "", id_chip_name: "Demo EV",
        start: `${String(i * 5 + 1).padStart(2, "0")}.06.2024 10:00:00`,
        end: `${String(i * 5 + 1).padStart(2, "0")}.06.2024 12:00:00`,
        seconds_total: "7200", seconds_charged: "6000", eco: i % 2 ? 100 : 0, energy,
    })),
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function mockCharger(context) {
    const charger = { connections: 0, active: new Set() };
    await context.routeWebSocket(/.*/, socket => {
        assert.equal(socket.url(), "wss://app.wattpilot.io/app/DemoV200?version=1.2.9");
        charger.connections++;
        charger.active.add(socket);
        const send = message => socket.send(JSON.stringify(message));
        charger.send = send;
        socket.onClose(() => charger.active.delete(socket));
        socket.onMessage(frame => {
            assert.equal(JSON.parse(frame).type, "auth");
            if (charger.connections === 1) return send({ type: "authError" });
            send({ type: "authSuccess" });
            send({ type: "fullStatus", status: {
                car: 2, wh: 12500, whs: 4250, whb: 1100, whg: 7150, who: 0,
                nrg: [...Array(11).fill(0), 7200], ws: 2400, wb: 800, wg: 4000, wo: 0,
            } });
        });
        send({ type: "hello", serial: "DemoV200" });
        send({ type: "authRequired", token1: "a".repeat(32), token2: "b".repeat(32) });
    });
    return charger;
}

async function connectLive(page) {
    await page.locator("#live-serial").fill("DemoV200");
    await page.locator("#live-password").fill("synthetic-only");
    await page.locator("#live-connect button").click();
}

async function checkLive(page, charger) {
    const before = await page.evaluate(() => window.WattpilotLocal.get().revision);
    await page.locator("#live-open").click();
    await page.locator("#live-remember").waitFor();
    assert.equal(await page.locator("#live-remember").isChecked(), true);
    await page.screenshot({ path: path.join(assets, "live-remember-desktop.png"), animations: "disabled" });
    await connectLive(page);
    await page.getByText("34%", { exact: true }).waitFor();
    await page.locator("#live-forget").waitFor();
    assert.equal(await page.evaluate(async () => {
        const stored = await window.WattpilotOfflineStorage.readLive(window.WattpilotLocal.get().scope);
        return stored.serial === "DemoV200" && !!stored.secret && !JSON.stringify(stored).includes("synthetic-only");
    }), true);
    assert.equal(await page.locator("#live-password").inputValue(), "");
    assert.equal(await page.locator('[data-live="power"]').innerText(), "7.200");
    assert.equal(await page.locator('[data-live="whs"]').innerText(), "4.250");
    await page.screenshot({ path: path.join(assets, "live-split-desktop.png"), animations: "disabled" });
    // Some chargers report source energy without instantaneous power by source.
    charger.send({ type: "fullStatus", status: {
        car: 2, wh: 10000, whs: 87, whb: 0, whg: 9913, who: 0, nrg: [...Array(11).fill(0), 7200],
    } });
    await page.getByText("0.87%", { exact: true }).waitFor();
    assert.equal(await page.locator('[data-live="ws"]').innerText(), "—");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    await page.screenshot({ path: path.join(assets, "live-split-mobile.png"), animations: "disabled" });
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await page.locator("#live-session .sheet-scroll").evaluate(el => el.scrollWidth <= el.clientWidth));
    for (const id of ["live-open", "live-close", "live-disconnect", "live-forget"]) {
        const box = await page.locator(`#${id}`).boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 320, id);
    }
    charger.send({ type: "deltaStatus", status: { whs: 0.1 } });
    await page.getByText("<0.01%", { exact: true }).waitFor();
    charger.send({ type: "deltaStatus", status: { whs: null, ws: 0 } });
    await page.getByText("Solar share unavailable").waitFor();
    assert.equal(await page.locator("#live-disc").isVisible(), false);
    assert.equal(await page.locator('[data-live="whs"]').innerText(), "—");
    assert.equal(await page.locator('[data-live="ws"]').innerText(), "0.000");
    assert.equal(charger.active.size, 1);
    await page.keyboard.press("Escape");
    await page.locator("#live-session").waitFor({ state: "hidden" });
    for (let i = 0; i < 50 && charger.active.size; i++) await pause(20);
    assert.equal(charger.active.size, 0);
    assert.equal(await page.locator("#live-share").textContent(), "");
    assert.equal(await page.evaluate(() => window.WattpilotLocal.get().revision), before);
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.emulateMedia({ colorScheme: "light" });
    const connections = charger.connections;
    await page.reload();
    await page.waitForFunction(() => window.WattpilotLocal.get()?.data);
    assert.equal(charger.connections, connections, "a saved sign-in must not stream at startup");
    await page.locator("#live-open").click();
    await page.getByText("34%", { exact: true }).waitFor();
    assert.equal(charger.connections, connections + 1);
    await page.locator("#live-disconnect").click();
    await page.locator("#live-retry").click();
    await page.getByText("34%", { exact: true }).waitFor();
    await page.locator("#live-close").click();
}

async function checkUpgrade(browser) {
    let legacy = true;
    let nextRelease = false;
    const oldWorker = `
        self.addEventListener("install", e => e.waitUntil(caches.open("wattpilot-shell-v7").then(c => c.put("/old", new Response("legacy shell")))));
        self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
    `;
    const server = http.createServer(async (req, res) => {
        try {
            if (req.url === "/service-worker.js") {
                res.writeHead(200, { "Content-Type": "application/javascript", "Cache-Control": "no-store", "Service-Worker-Allowed": "/" });
                res.end(legacy ? oldWorker : readFileSync(path.join(__dirname, "..", "static", "sw.js"), "utf8") + (nextRelease ? "\n// Synthetic next release" : ""));
                return;
            }
            const upstream = await fetch(base + req.url);
            res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([key]) => !["content-encoding", "transfer-encoding", "content-length"].includes(key))));
            res.end(Buffer.from(await upstream.arrayBuffer()));
        } catch { res.writeHead(502); res.end(); }
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const origin = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext();
    try {
        const page = await context.newPage();
        await page.goto(origin + "/settings");
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        const scope = await page.evaluate(async () => {
            await window.WattpilotLocal.ready;
            await new Promise((resolve, reject) => {
                const req = indexedDB.open("wattpilot-offline-v1", 1);
                req.onupgradeneeded = () => req.result.createObjectStore("snapshots");
                req.onerror = () => reject(req.error);
                req.onsuccess = () => {
                    const tx = req.result.transaction("snapshots", "readwrite");
                    tx.objectStore("snapshots").put("synthetic legacy owner", "preserve");
                    tx.oncomplete = () => { req.result.close(); resolve(); };
                };
            });
            await caches.open("unrelated-app");
            return window.WattpilotLocal.get().scope;
        });
        await page.locator("#carModel").fill("Unsaved upgrade draft");
        legacy = false;
        await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
        await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting);
        assert.equal(await page.locator("#carModel").inputValue(), "Unsaved upgrade draft");
        assert.equal(await page.evaluate(() => window.WattpilotLocal.get().scope), scope);
        await page.close();
        const reopened = await context.newPage();
        await reopened.goto(origin + "/dashboard");
        await reopened.waitForFunction(async () => !(await caches.keys()).includes("wattpilot-shell-v7"));
        assert.equal(await reopened.evaluate(async () => { await window.WattpilotLocal.ready; return window.WattpilotLocal.get().scope; }), scope);
        assert.equal(await reopened.evaluate(async () => (await caches.keys()).includes("unrelated-app")), true);
        const legacyValue = await reopened.evaluate(() => new Promise((resolve) => {
            const req = indexedDB.open("wattpilot-offline-v1", 1);
            req.onsuccess = () => {
                const tx = req.result.transaction("snapshots");
                const get = tx.objectStore("snapshots").get("preserve");
                tx.oncomplete = () => { req.result.close(); resolve(get.result); };
            };
        }));
        assert.equal(legacyValue, "synthetic legacy owner");
        assert.ok(!(await reopened.locator("body").innerText()).includes("synthetic legacy owner"));

        const other = await context.newPage();
        await other.goto(origin + "/settings");
        await other.locator("#carModel").fill("Unsaved draft in another tab");
        let otherReloads = 0;
        other.on("load", () => { otherReloads++; });
        nextRelease = true;
        await reopened.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
        await reopened.locator("#app-update-notice:not([hidden])").waitFor();
        await reopened.setViewportSize({ width: 1440, height: 1100 });
        await reopened.screenshot({ path: path.join(assets, "apply-app-update-desktop.png") });
        await reopened.setViewportSize({ width: 390, height: 844 });
        await reopened.screenshot({ path: path.join(assets, "apply-app-update-mobile.png") });
        const button = reopened.locator("#apply-app-update");
        const box = await button.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390);
        await Promise.all([reopened.waitForEvent("load"), button.click()]);
        await reopened.waitForFunction(() => !!navigator.serviceWorker.controller && !!window.WattpilotLocal);
        assert.equal(await reopened.locator("#app-update-notice").isVisible(), false);
        assert.equal(await reopened.evaluate(async () => { await window.WattpilotLocal.ready; return window.WattpilotLocal.get().scope; }), scope);
        assert.equal(await other.locator("#carModel").inputValue(), "Unsaved draft in another tab");
        assert.equal(otherReloads, 0, "applying an update must not reload other tabs");
    } finally { await context.close(); await new Promise((resolve) => server.close(resolve)); }
}

(async () => {
    mkdirSync(assets, { recursive: true });
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: "light", acceptDownloads: true });
    const charger = await mockCharger(context);
    const errors = [];
    context.on("request", request => {
        if (/DemoV200|synthetic-only/.test(request.url() + request.postData())) errors.push("Charger credentials sent over HTTP");
    });
    let behavior = "valid", fetchCount = 0, release;
    await context.route("**/api/fetch", async (route) => {
        fetchCount++;
        const headers = await route.request().allHeaders();
        assert.equal(headers.origin, new URL(base).origin);
        assert.equal(headers.referer, new URL("/", base).href, "host gets a same-origin referrer without the page path or query");
        const request = route.request().postDataJSON();
        assert.ok(request.key.startsWith("synthetic-"), "only synthetic credentials may be used");
        if (behavior === "fail") return route.fulfill({ status: 502, headers: { "X-Wattpilot-Error": "provider" }, body: "Synthetic upstream outage" });
        if (behavior === "delay") await new Promise((resolve) => { release = resolve; });
        const months = request.month ? [...request.previousCharts.map(s => s.Month), request.month] : undefined;
        const response = await context.request.post(base + "/api/calculate", {
            headers: { "X-Wattpilot-Request": "1" },
            data: { data: fixture, months, settings: request.settings },
        });
        assert.equal(response.status(), 200);
        const result = await response.json();
        if (request.month) {
            assert.equal(request.month, new Date().toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", timeZone: "Europe/Vienna" }));
            result.views = { [request.month]: result.views[request.month] };
            result.data.data = [];
        }
        result.fetchedAt = new Date().toISOString();
        await route.fulfill({ contentType: "application/json", body: JSON.stringify(result) });
    });
    // Fail closed on any accidental live provider call.
    await context.route(/https:\/\/(data\.wattpilot\.io|.*open-meteo.*|nominatim\..*)/, () => { throw new Error("Live upstream forbidden"); });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("dialog", (dialog) => void dialog.accept());
    try {
        await page.goto(base + "/dashboard?date=" + month);
        await page.getByText("Your charging data, on this device").waitFor();
        await page.waitForFunction(() => window.WattpilotLocal.get() && document.getElementById("month-select").value === "2024-06");
        await page.screenshot({ path: path.join(assets, "local-first-setup.png") });
        assert.equal(charger.connections, 0);
        await page.locator("#live-open").click();
        await connectLive(page);
        await page.getByText(/Sign-in failed/).waitFor();
        assert.equal(await page.locator("#live-password").inputValue(), "");
        assert.equal(await page.locator("#live-forget").isVisible(), false);
        await page.locator("#live-remember").uncheck();
        await connectLive(page);
        await page.getByText("34%", { exact: true }).waitFor();
        await page.locator("#live-close").click();
        await page.locator("#live-open").click();
        await page.locator("#live-serial").waitFor();
        await page.locator("#live-close").click();
        await page.locator('#app-navigation a[href="/settings"]').click();
        await page.locator("#wattpilot-key").fill("synthetic-browser-only");
        await page.getByRole("button", { name: "Save / replace key" }).click();
        await page.waitForFunction(() => window.WattpilotLocal.get()?.data?.data?.length === 5);
        assert.equal(fetchCount, 1);
        const sync = page.getByRole("button", { name: "Synchronization: Up to date, online" });
        assert.equal((await sync.innerText()).trim(), "", "the sync cloud has a name but no visible label");
        assert.equal(await page.locator(".app-header-actions button:visible").count(), 1);
        await page.getByRole("button", { name: "Sync full history" }).click();
        await page.getByText("Full charging history synced to this browser.").waitFor();
        await page.screenshot({ path: path.join(assets, "current-month-sync-settings.png") });
        await page.locator('#app-navigation a[href="/dashboard"]').click();
        await page.locator("#month-select").selectOption(month);
        await page.waitForFunction(() => document.getElementById("energy")?.textContent === "103.60");
        const sessions = page.locator("#sessions-card .session-entry");
        assert.equal(await sessions.count(), 5, "the ledger shows each charging session");
        assert.equal(await sessions.first().locator(".s-date").textContent(), "Fri 21 Jun", "sessions are newest first");
        assert.equal(await sessions.first().locator(".session-time").textContent(), "10:00 → 12:00");
        const euros = page.getByRole("button", { name: "Show official-rate claim in euros" });
        const kwh = page.getByRole("button", { name: "Show charged energy in kWh" });
        const readout = page.locator(".measure-caption");
        const heading = page.locator(".s-head");
        assert.equal(await euros.getAttribute("aria-pressed"), "true");
        assert.equal(await page.locator("#cost").isVisible(), true);
        assert.equal(await page.locator("#cost").innerText(), "34.38");
        assert.equal(await page.locator("#energy").isVisible(), false);
        assert.equal(await readout.innerText(), "Official-rate amount to claim");
        assert.equal(await heading.innerText(), "Official-rate amount");
        assert.equal((await sessions.first().locator(".s-vals").innerText()).trim(), "€ 5.44");
        const apiCalls = [];
        const observe = (req) => { if (new URL(req.url()).pathname.startsWith("/api/")) apiCalls.push(req.url()); };
        page.on("request", observe);
        await kwh.focus();
        await page.keyboard.press("Enter");
        assert.equal(await kwh.getAttribute("aria-pressed"), "true");
        assert.equal(await page.locator("#energy").innerText(), "103.60");
        assert.equal(await page.locator("#cost").isVisible(), false);
        assert.equal(await readout.innerText(), "Charged this month");
        assert.equal(await heading.innerText(), "Energy charged");
        assert.equal((await sessions.first().locator(".s-vals").innerText()).trim(), "16.40 kWh");
        await page.locator("#next-month").click();
        await page.getByText("No charging in July 2024", { exact: true }).waitFor();
        assert.equal(await page.locator("#sessions-card #download-month").isEnabled(), true, "saved empty months are exportable");
        await page.locator("#prev-month").click();
        assert.equal(await kwh.getAttribute("aria-pressed"), "true", "returning to a month preserves the unit");
        await euros.click();
        assert.deepEqual(apiCalls, [], "changing unit or browsing saved months does not recalculate or sync");
        page.off("request", observe);
        assert.equal((await page.locator(".vehicle-estimates .meta-text").allInnerTexts()).join("; "), "≈ 1.4 battery fills; ≈ 545 km of range");
        assert.equal(await page.locator("#margin").isVisible(), false, "secondary totals start collapsed");
        assert.equal(await page.locator("#count").isVisible(), false);
        const moreTotals = page.locator(".monthly-breakdown > summary");
        await moreTotals.focus();
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("#margin").isVisible(), true, "monthly totals expand with the keyboard");
        assert.equal((await page.locator("#count").textContent()).trim(), "5");
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("#margin").isVisible(), false);
        assert.equal(await page.locator("#forecast-panel").isVisible(), false, "forecast starts collapsed");
        await page.locator("#forecast-disclosure > summary").click();
        assert.equal(await page.getByRole("link", { name: "Configure forecasts", exact: true }).isVisible(), true);
        await page.locator("#forecast-disclosure > summary").click();
        const days = page.locator(".cal-cell.has-disc");
        assert.equal(await days.count(), 5, "every charging day is a disc on the calendar");
        await days.first().click();
        const sheet = page.locator("#day-sheet");
        await sheet.getByText("Official-rate amount").waitFor();
        assert.ok((await sheet.innerText()).includes("2h 0m"), "a day disc opens its session details");
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "hidden" });
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(assets, "calmer-dashboard-desktop.png") });
        await page.screenshot({ path: path.join(assets, "session-ledger-dashboard-desktop.png") });
        await sessions.first().locator("summary").click();
        await sessions.first().locator(".session-details").getByText("2h 0m", { exact: true }).waitFor();
        assert.ok((await sessions.first().locator(".session-details").innerText()).includes("Official-rate amount"));
        await page.screenshot({ path: path.join(assets, "local-first-dashboard-desktop.png") });
        await sessions.first().locator("summary").click();

        await page.locator('#app-navigation a[href="/settings"]').click();
        await page.locator("#carModel").fill("Synthetic offline EV");
        await page.getByLabel("Dark", { exact: true }).check();
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), true);
        await page.locator('#app-navigation a[href="/charts"]').click();
        await page.locator("#year-chart").waitFor();
        await page.locator('#app-navigation a[href="/settings"]').click();
        assert.equal(await page.locator("#carModel").inputValue(), "Synthetic offline EV", "unsaved draft survives navigation");
        assert.equal(await page.getByLabel("Dark", { exact: true }).isChecked(), true);
        await page.getByLabel("Use device setting").check();
        assert.equal(await page.evaluate(() => document.documentElement.classList.contains("dark")), false);
        await page.getByRole("button", { name: "Save on this device" }).click();
        await page.waitForFunction(() => window.WattpilotLocal.get()?.settings.carModel === "Synthetic offline EV" && !window.WattpilotLocal.get()?.pendingCalculation);
        assert.equal(fetchCount, 2, "settings recalculate without upstream");
        const downloadPromise = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download local backup" }).click();
        const backup = await downloadPromise;
        const backupPath = await backup.path();
        const backupText = readFileSync(backupPath, "utf8");
        assert.ok(!backupText.includes("synthetic-browser-only"));
        assert.ok(!backupText.includes("markup"));
        await page.locator('#app-navigation a[href="/dashboard"]').click();
        await page.locator("#month-select").selectOption(month);
        const excelPromise = page.waitForEvent("download");
        await page.locator("#download-month").click();
        const excel = await excelPromise;
        assert.equal(readFileSync(await excel.path()).subarray(0, 2).toString(), "PK");
        behavior = "fail";
        await page.locator("#sync-menu-toggle").click();
        await page.locator("#sync-now").click();
        await page.getByText("The Wattpilot export service could not complete the request. Saved data is unchanged.", { exact: true }).first().waitFor();
        assert.equal(await page.locator("#energy").textContent(), "103.60");
        await page.locator("#sync-menu").screenshot({ path: path.join(assets, "sync-provider-error.png") });
        await page.locator("#sync-menu-close").click();

        await page.evaluate(async () => { await navigator.serviceWorker.ready; });
        await page.reload();
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await page.waitForFunction(() => document.getElementById("energy")?.textContent === "103.60");
        await page.evaluate(() => window.scrollTo(0, 0));
        await checkLive(page, charger);
        await context.setOffline(true);
        const start = Date.now();
        await page.reload();
        await page.waitForFunction(() => document.getElementById("energy")?.textContent === "103.60");
        const offlineMs = Date.now() - start;
        assert.ok(offlineMs < 2500, `offline saved paint took ${offlineMs}ms`);
        await page.locator('#app-navigation a[href="/charts"]').click();
        await page.locator("#year-chart").waitFor();
        await page.locator('#app-navigation a[href="/settings"]').click();
        await page.locator("#networkFee").fill("0");
        await page.getByLabel("Dark", { exact: true }).check();
        await page.getByRole("button", { name: "Save on this device" }).click();
        await page.waitForFunction(() => window.WattpilotLocal.get()?.settings.networkFeeMonthly === 0);
        await page.locator('#app-navigation a[href="/dashboard"]').click();
        await page.locator("#month-select").selectOption(month);
        await page.setViewportSize({ width: 390, height: 844 });
        assert.equal(await page.locator("#download-month").isDisabled(), true);
        assert.equal(await euros.getAttribute("aria-pressed"), "true", "a fresh document starts in euros even offline");
        await kwh.click();
        assert.equal(await page.locator("#energy").isVisible(), true, "saved data switches units offline");
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "mobile horizontal overflow");
        assert.equal(await page.locator("#margin").isVisible(), false, "saved offline view keeps progressive disclosure");
        await page.locator(".monthly-breakdown > summary").click();
        assert.equal(await page.locator("#count").isVisible(), true, "secondary totals remain accessible offline on mobile");
        await page.locator(".monthly-breakdown > summary").click();
        await page.locator("#forecast-disclosure > summary").click();
        assert.equal(await page.locator("#forecast-panel").isVisible(), true, "saved forecast details remain accessible offline");
        await page.locator("#forecast-disclosure > summary").click();
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.screenshot({ path: path.join(assets, "calmer-dashboard-mobile.png") });
        await page.screenshot({ path: path.join(assets, "session-ledger-dashboard-mobile.png") });
        await page.screenshot({ path: path.join(assets, "local-first-dashboard-offline-mobile.png") });
        const connections = charger.connections;
        await page.locator("#live-open").click();
        await page.locator("#live-status").filter({ hasText: /offline/ }).waitFor();
        await page.locator("#live-forget").click();
        await page.locator("#live-serial").waitFor();
        assert.equal(await page.locator("#live-password").inputValue(), "");
        await connectLive(page);
        await page.locator("#live-status").filter({ hasText: /offline/ }).waitFor();
        assert.equal(charger.connections, connections, "offline sign-in must not open a socket");
        await page.locator("#live-close").click();
        await context.setOffline(false);
        behavior = "valid";
        await page.waitForFunction(() => !window.WattpilotLocal.get()?.pendingCalculation);

        // Another tab must detach the old scope and reject an old in-flight response.
        const other = await context.newPage();
        let acceptReconnect = false;
        const confirmations = [];
        other.on("dialog", (dialog) => {
            confirmations.push(dialog.message());
            void (dialog.message().startsWith("Reconnect this restored profile") && !acceptReconnect ? dialog.dismiss() : dialog.accept());
        });
        await other.goto(base + "/settings");
        await other.waitForFunction(() => !!window.WattpilotLocal.get()?.data);
        behavior = "delay";
        await page.locator("#sync-menu-toggle").click();
        await page.locator("#sync-now").click();
        for (let i = 0; i < 100 && !release; i++) await pause(20);
        assert.ok(release);
        if (await page.locator("#sync-menu-close").isVisible()) await page.locator("#sync-menu-close").click();
        await page.locator("#live-open").click();
        await connectLive(page);
        await page.getByText("34%", { exact: true }).waitFor();
        await page.locator("#live-forget").waitFor();
        await other.getByRole("button", { name: "Clear key and local data", exact: true }).last().click();
        await page.waitForFunction(() => window.WattpilotLocal.get()?.data === null);
        assert.equal(await page.locator("#live-session").isVisible(), false);
        assert.equal(await page.locator("#live-share").textContent(), "");
        release();
        await pause(300);
        assert.equal(charger.active.size, 0, "clearing the profile closes the live connection");
        assert.equal(await page.evaluate(() => window.WattpilotLocal.get().data), null);
        behavior = "valid";
        // Restore only data/settings; Go regenerates trusted markup.
        await other.locator("#restore-data").setInputFiles({ name: "synthetic-backup.json", mimeType: "application/json", buffer: Buffer.from(backupText) });
        await other.waitForFunction(() => !!window.WattpilotLocal.get()?.bundle);
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().key), "");
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().fetchedAt), "");
        assert.equal(await other.locator("#carModel").inputValue(), "Synthetic offline EV");
        const restoredScope = await other.evaluate(() => window.WattpilotLocal.get().scope);
        await other.screenshot({ path: path.join(assets, "local-first-restored-profile.png") });
        await other.locator("#wattpilot-key").fill("synthetic-browser-only");
        await other.getByRole("button", { name: "Reconnect restored profile" }).click();
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().scope), restoredScope);
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().key), "", "cancel leaves the restored profile disconnected");
        acceptReconnect = true;
        behavior = "fail";
        await other.getByRole("button", { name: "Reconnect restored profile" }).click();
        await other.locator("#device-notice").filter({ hasText: "The Wattpilot export service could not complete the request. Saved data is unchanged." }).waitFor();
        assert.notEqual(await other.evaluate(() => window.WattpilotLocal.get().scope), restoredScope);
        assert.equal(await other.locator("#carModel").inputValue(), "Synthetic offline EV");
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().data.data.length), 5);
        assert.equal(await other.evaluate(() => window.WattpilotLocal.get().fetchedAt), "");
        assert.ok(confirmations.some((message) => message.includes("same Wattpilot account")));
        behavior = "valid";
        await other.locator("#wattpilot-key").fill("synthetic-corrected-key");
        await other.getByRole("button", { name: "Reconnect restored profile" }).click();
        await other.waitForFunction(() => !!window.WattpilotLocal.get()?.fetchedAt);
        assert.equal(await other.locator("#carModel").inputValue(), "Synthetic offline EV");
        // A later actual account replacement must still discard the old profile.
        await other.locator("#wattpilot-key").fill("synthetic-second-account");
        await other.getByRole("button", { name: "Save / replace key" }).click();
        await other.waitForFunction(() => window.WattpilotLocal.get()?.key === "synthetic-second-account" && !!window.WattpilotLocal.get()?.fetchedAt);
        assert.equal(await other.locator("#carModel").inputValue(), "Volvo EX40", "key replacement clears old settings");
        await other.setViewportSize({ width: 1440, height: 1100 });
        await other.screenshot({ path: path.join(assets, "local-first-settings-desktop.png") });

        const cacheLeak = await other.evaluate(async () => {
            for (const name of await caches.keys()) {
                for (const request of await (await caches.open(name)).keys()) {
                    if (new URL(request.url).pathname.startsWith("/api/")) return true;
                    const response = await (await caches.open(name)).match(request);
                    if (response.headers.get("Content-Type")?.includes("text/html") && (await response.text()).includes("Synthetic offline EV")) return true;
                }
            }
            return false;
        });
        assert.equal(cacheLeak, false);
        assert.deepEqual(errors, []);
        await checkUpgrade(browser);
        console.log(JSON.stringify({ result: "passed", offlineSavedPaintMs: offlineMs, screenshots: 16, syntheticFetches: fetchCount,
            covered: ["setup", "live solar split", "current-month refresh", "full history from Settings", "settings/draft", "charts", "session ledger order/details/energy scale", "keyboard and offline monthly totals disclosure", "forecast disclosure", "calendar day sheet", "Excel", "backup/restore", "restore reconnect confirmation/cancel", "restore reconnect failed/successful sync", "offline reopen", "failure preservation", "cross-tab clear", "late response", "key replacement", "private cache exclusion", "worker upgrade / draft and database preservation"] }, null, 2));
    } finally { await context.close(); await browser.close(); }
})().catch((e) => { console.error(e); process.exitCode = 1; });
