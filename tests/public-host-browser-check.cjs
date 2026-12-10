const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const base = new URL(process.env.WATTPILOT_TEST_URL || "http://localhost:18087").origin;

(async () => {
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || "msedge", headless: true });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    let intercepted = 0;
    const errors = [];
    try {
        await context.route("https://data.wattpilot.io/**", () => { throw new Error("Live provider requests are forbidden."); });
        await context.route("**/api/fetch", async (route) => {
            const input = route.request().postDataJSON();
            assert.equal(input.key, "synthetic-public-host-only");
            intercepted++;
            assert.equal(input.month, undefined, "a new key downloads the full history");
            const month = new Date().toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", timeZone: "Europe/Vienna" }).slice(0, 7);
            const day = `01.${month.slice(5)}.${month.slice(0, 4)}`;
            const data = {
                columns: [{ key: "energy", caption: "Synthetic energy" }],
                data: [{
                    session_number: 1, session_identifier: "synthetic-public-host", id_chip: "",
                    id_chip_name: "Synthetic EV", start: `${day} 10:00:00`, end: `${day} 12:00:00`,
                    seconds_total: "7200", seconds_charged: "6000", eco: 100, energy: 12.5,
                }],
            };
            const response = await context.request.post(base + "/api/calculate", {
                headers: { "X-Wattpilot-Request": "1", Origin: base },
                data: { data, settings: input.settings },
            });
            assert.equal(response.status(), 200);
            const result = await response.json();
            result.fetchedAt = new Date().toISOString();
            await route.fulfill({ contentType: "application/json", body: JSON.stringify(result) });
        });
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(base + "/", { waitUntil: "domcontentloaded" });
        await page.locator('#app-navigation a[href="/settings"]').click();
        await page.locator("#wattpilot-key").fill("synthetic-public-host-only");
        await page.locator("#key-save").click();
        await page.waitForFunction(() => window.WattpilotLocal.get()?.data?.data?.length === 1);
        await page.getByRole("button", { name: "Synchronization: Up to date, online" }).waitFor();
        await page.locator('#app-navigation a[href="/dashboard"]').click();
        await page.locator("#cost").waitFor();
        await page.getByRole("button", { name: "Show charged energy in kWh" }).click();
        await page.locator("#energy").filter({ hasText: "12.50" }).waitFor();
        assert.equal(intercepted, 1);
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await context.setOffline(true);
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.locator("#cost").waitFor();
        await page.getByRole("button", { name: "Show charged energy in kWh" }).click();
        await page.locator("#energy").filter({ hasText: "12.50" }).waitFor();
        await page.locator('#app-navigation a[href="/settings"]').click();
        await page.getByText("A key is saved on this browser. It is not shown here.", { exact: true }).waitFor();
        assert.equal(await page.locator("#navigation-notice").isVisible(), false);
        assert.deepEqual(errors, []);
        console.log("Fresh-profile Settings, synthetic key save/sync, saved dashboard and offline reopen passed.");
    } finally { await context.close(); await browser.close(); }
})().catch((error) => { console.error(error); process.exitCode = 1; });
