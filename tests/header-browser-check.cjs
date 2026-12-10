// Isolated profiles and synthetic history only; never contact the provider.
const assert = require("node:assert/strict");
const { chromium, webkit, devices } = require("playwright");
const { mkdirSync } = require("node:fs");
const path = require("node:path");
const base = process.env.WATTPILOT_TEST_URL || "http://localhost:18087";
const assets = process.env.WATTPILOT_TEST_ASSETS || path.join(__dirname, "..", "assets");
const fixture = {
    columns: [{ key: "energy", caption: "Energy (kWh)" }],
    data: [18.5, 24.2, 12.8].map((energy, i) => ({
        session_number: i + 1, session_identifier: `synthetic-header-${i}`, id_chip: "", id_chip_name: "Demo EV",
        start: `0${i + 1}.06.2024 10:00:00`, end: `0${i + 1}.06.2024 12:00:00`,
        seconds_total: "7200", seconds_charged: "6000", eco: i % 2 ? 100 : 0, energy,
    })),
};

async function assertHeaderClearsContent(page) {
    await page.waitForFunction(() => {
        const header = document.querySelector(".app-header").getBoundingClientRect();
        const content = document.querySelector(".sky-inner").getBoundingClientRect();
        const reserved = parseFloat(getComputedStyle(document.querySelector(".sky-field")).paddingTop);
        return content.top >= header.bottom && reserved === Math.ceil(header.height);
    }, null, { timeout: 3000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "no horizontal overflow");
}

async function check(engine) {
    const browser = await engine.launch({ headless: true });
    const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
    const errors = [];
    try {
        await context.route("**/*", (route) => {
            assert.equal(new URL(route.request().url()).origin, new URL(base).origin, "no live upstream requests");
            return route.continue();
        });
        const page = await context.newPage();
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(base + "/dashboard?date=2024-06");
        await page.evaluate(async (data) => {
            await window.WattpilotLocal.ready;
            const current = window.WattpilotLocal.get();
            const bundle = await window.WattpilotLocal.request("calculate", {
                data, months: ["2024-06"], settings: current.settings,
            });
            await window.WattpilotOfflineStorage.change(current, (saved) => ({
                ...saved, data: bundle.data, bundle,
            }));
        }, fixture);
        await page.reload();
        await page.locator("#cost").waitFor();
        await page.evaluate(() => window.WattpilotShell.notice(""));
        await assertHeaderClearsContent(page);

        const cdp = engine === chromium ? await context.newCDPSession(page) : null;
        const insets = { top: 0, right: 0, bottom: 0, left: 0 };
        async function safeArea(top) {
            if (cdp) {
                await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { ...insets, top } });
            } else {
                // Playwright WebKit cannot override env(); exercise the same padding-only resize.
                await page.locator(".app-header").evaluate((header, value) => {
                    header.style.paddingTop = `${value}px`;
                }, top);
            }
            await assertHeaderClearsContent(page);
        }

        // A padding-only safe-area change leaves the header's content box unchanged.
        await safeArea(59);
        mkdirSync(assets, { recursive: true });
        if (engine === chromium) await page.screenshot({ path: path.join(assets, "iphone-header-safe-area.png") });
        for (const route of ["/charts", "/settings", "/info", "/dashboard"]) {
            await page.locator(`#app-navigation a[href="${route}"]`).click();
            await page.waitForFunction((name) => document.querySelector("main").dataset.page === name, route.slice(1));
            for (const top of [0, 59]) await safeArea(top);
            await page.evaluate(() => window.WattpilotShell.notice("Synthetic offline notice that wraps on a narrow phone. Saved charging history remains available."));
            await assertHeaderClearsContent(page);
            await page.evaluate(() => window.WattpilotShell.notice(""));
            await assertHeaderClearsContent(page);
        }
        await page.locator("#month-select").selectOption("2024-06");
        await page.locator("#cost").waitFor();
        await page.evaluate(() => document.documentElement.classList.add("dark"));
        await page.locator("#month-select").blur();
        await assertHeaderClearsContent(page);
        if (engine === chromium) await page.screenshot({ path: path.join(assets, "iphone-header-safe-area-dark.png") });
        await page.locator("#sync-menu-toggle").click();
        await page.locator("#sync-menu").waitFor({ state: "visible" });
        await page.locator("#sync-menu-close").click();
        await page.setViewportSize({ width: 844, height: 390 });
        await safeArea(0);
        await page.setViewportSize({ width: 1440, height: 1100 });
        await assertHeaderClearsContent(page);
        assert.deepEqual(errors, [], "no browser errors");
        console.log(`${engine.name()}: header clears content across safe-area changes, navigation, notices, and rotation`);
    } finally {
        await context.close();
        await browser.close();
    }
}

(async () => {
    for (const engine of [chromium, webkit]) await check(engine);
})().catch((error) => { console.error(error); process.exitCode = 1; });
