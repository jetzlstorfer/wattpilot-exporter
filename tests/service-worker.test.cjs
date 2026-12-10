const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const script = readFileSync(path.join(__dirname, "..", "static", "sw.js"), "utf8");
const origin = "https://wattpilot.example";

async function worker(invalid = false) {
    const events = {}, saved = new Map(), deleted = [];
    let network = 0, claimed = false, skipped = false;
    const cache = {
        put: async (key, response) => saved.set(key, response),
        match: async (key) => saved.get(key)?.clone(),
        addAll: async (keys) => keys.forEach((key) => saved.set(key, new Response(key))),
    };
    runInNewContext(script, {
        URL,
        self: { location: { origin }, addEventListener: (key, fn) => { events[key] = fn; }, clients: { claim: async () => { claimed = true; } },
            skipWaiting: async () => { skipped = true; } },
        indexedDB: { deleteDatabase() { assert.fail("must not delete user storage"); } },
        caches: { open: async () => cache, keys: async () => ["wattpilot-shell-v7", "wattpilot-shell-v8", "wattpilot-shell-v9", "wattpilot-shell-v10", "wattpilot-shell-v11", "wattpilot-shell-v12", "unrelated"], delete: async (key) => deleted.push(key) },
        fetch: async (request) => { network++; return new Response(request, { headers: invalid ? {} : { "X-Wattpilot-App-Shell": "12" } }); },
    });
    let promise;
    events.install({ waitUntil: (p) => { promise = p; } });
    await promise;
    network = 0;
    return {
        saved, deleted, get network() { return network; }, get skipped() { return skipped; },
        async message(data) { promise = undefined; events.message({ data, waitUntil: (p) => { promise = p; } }); await promise; },
        async activate() { events.activate({ waitUntil: (p) => { promise = p; } }); await promise; assert.ok(claimed); },
        request(pathname, method = "GET", base = origin) {
            let result;
            events.fetch({ request: { url: base + pathname, method }, respondWith: (p) => { result = p; } });
            return result;
        },
    };
}
test("every page starts cache-first without waiting for a slow or offline server", async () => {
    const sw = await worker();
    for (const page of ["/", "/dashboard", "/dashboard?date=2024-06", "/charts", "/settings", "/info", "/offline-shell"]) {
        const response = await sw.request(page);
        assert.ok(response);
        assert.equal(response.headers.get("X-Wattpilot-App-Shell"), "12");
    }
    assert.equal(sw.network, 0);
});
test("installed launch uses the cached shell, falling back to the network if absent", async () => {
    const sw = await worker();
    const manifest = JSON.parse(readFileSync(path.join(__dirname, "..", "static", "manifest.json"), "utf8"));
    assert.equal(manifest.id, "/");
    assert.equal(manifest.start_url, "/offline-shell");
    assert.equal((await sw.request(manifest.start_url)).headers.get("X-Wattpilot-App-Shell"), "12");
    assert.equal(sw.network, 0);
    sw.saved.delete(manifest.start_url);
    assert.ok(await sw.request(manifest.start_url));
    assert.equal(sw.network, 1);
});
test("POST APIs and external origins never enter shell caching", async () => {
    const sw = await worker();
    for (const page of ["/api/fetch", "/api/calculate", "/api/export"]) {
        assert.equal(sw.request(page, "POST"), undefined);
        assert.equal(sw.request(page), undefined);
    }
    assert.equal(sw.request("/dashboard", "GET", "https://other.invalid"), undefined);
});
test("upgrades remove only obsolete owned caches, never legacy or local-first IndexedDB", async () => {
    const sw = await worker();
    await sw.activate();
    assert.deepEqual(sw.deleted, ["wattpilot-shell-v7", "wattpilot-shell-v8", "wattpilot-shell-v9", "wattpilot-shell-v10", "wattpilot-shell-v11"]);
    assert.ok(sw.saved.has("/static/app-v12/local-app.js"));
});
test("installation rejects a personalized or redirected legacy shell marker", async () => {
    await assert.rejects(worker(true), /Public local-first shell unavailable/);
});
test("updates activate early only on an explicit apply-update message", async () => {
    const sw = await worker();
    assert.equal(sw.skipped, false);
    await sw.message(null);
    await sw.message({ type: "OTHER" });
    assert.equal(sw.skipped, false);
    await sw.message({ type: "SKIP_WAITING" });
    assert.equal(sw.skipped, true);
});
