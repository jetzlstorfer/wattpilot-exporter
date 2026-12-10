const assert = require("node:assert/strict");
const { test } = require("node:test");
const { checkPublicHost, waitForPublicHost } = require("../scripts/check-public-host.cjs");

function host(failure, shell = () => "12") {
    const calls = [];
    const pages = { "/": "dashboard", "/dashboard": "dashboard", "/charts": "charts",
        "/settings": "settings", "/info": "info", "/offline-shell": "dashboard" };
    return {
        calls,
        fetch: async (url, options) => {
            const path = url.pathname;
            calls.push({ path, options });
            assert.equal(options.redirect, "manual");
            assert.equal(options.credentials, "omit");
            if (failure?.path === path) return failure.response;
            if (pages[path]) return new Response(`<main id="main-content" data-page="${pages[path]}" class="app-main"></main><script id="default-settings" type="application/json">{}</script>`,
                { headers: { "Content-Type": "text/html", "X-Wattpilot-App-Shell": shell() } });
            if (path.endsWith(".js")) return new Response("// public", { headers: { "Content-Type": "text/javascript" } });
            if (path === "/api/calculate") {
                assert.equal(options.method, "POST");
                assert.equal(options.headers.Origin, "https://app.example");
                const body = JSON.parse(options.body);
                assert.equal(body.key, undefined);
                assert.deepEqual(body.data.data, []);
                return new Response(JSON.stringify({ schema: 1, data: body.data, views: { "2026-12": {} }, charts: [] }),
                    { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
            }
            return new Response("", { status: 410 });
        },
    };
}

test("public deployment check verifies pages, worker, retired routes and a key-free calculation", async () => {
    const live = host();
    const result = await checkPublicHost("https://app.example", live.fetch);
    assert.equal(result.checked.length, 14);
    assert.ok(result.checked.includes("/settings"));
    assert.ok(result.checked.includes("/service-worker.js"));
    assert.equal(live.calls.filter((call) => call.options.method === "POST").length, 1);
});

test("a public home must not hide protected Settings, worker or API endpoints", async () => {
    for (const path of ["/settings", "/service-worker.js", "/api/calculate"]) {
        for (const status of [401, 403, 302]) {
            const live = host({ path, response: new Response("", { status }) });
            await assert.rejects(checkPublicHost("https://app.example", live.fetch),
                /blocking anonymous access.*do not clear browser data/);
        }
    }
});

test("shared routes and API HTML fallbacks fail deployment verification", async () => {
    const shared = host({ path: "/refresh", response: new Response("", { status: 200 }) });
    await assert.rejects(checkPublicHost("https://app.example", shared.fetch), /Do not disable authentication/);
    const fallback = host({ path: "/api/calculate", response: new Response("<html>", { headers: { "Content-Type": "text/html" } }) });
    await assert.rejects(checkPublicHost("https://app.example", fallback.fetch), /synthetic calculation/);
});

test("deployment verification waits for the new revision but not for real failures", async () => {
    let served = "11";
    const sleeps = [];
    const rolling = host(undefined, () => served);
    const result = await waitForPublicHost("https://app.example", {
        fetchRequest: rolling.fetch, intervalMs: 10, timeoutMs: 100,
        sleep: async (ms) => { sleeps.push(ms); served = "12"; }, now: () => sleeps.length,
    });
    assert.equal(result.checked.length, 14);
    assert.deepEqual(sleeps, [10], "an old shell is retried once the new revision answers");

    const stuck = host(undefined, () => "11");
    await assert.rejects(waitForPublicHost("https://app.example", { fetchRequest: stuck.fetch, intervalMs: 10, timeoutMs: 25,
        sleep: async () => {}, now: (() => { let t = 0; return () => (t += 10); })() }), /expected shell generation 12, got 11/);

    let attempts = 0;
    const blocked = host({ path: "/settings", response: new Response("", { status: 403 }) });
    await assert.rejects(waitForPublicHost("https://app.example", { fetchRequest: async (...args) => { attempts++; return blocked.fetch(...args); },
        sleep: async () => assert.fail("access errors must not be retried") }), /blocking anonymous access/);
    assert.ok(attempts > 0);
});
