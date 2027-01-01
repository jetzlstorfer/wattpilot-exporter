const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { IDBFactory } = require("fake-indexeddb");
const { webcrypto } = require("node:crypto");

const source = (name) => readFileSync(path.join(__dirname, "..", "static", name), "utf8");
const defaults = {
    carModel: "Synthetic EV", officialPrices: { "2024": .33182 }, purchasePrices: { "2024": .2824 },
    networkFeeMonthly: 4.2, liveChargingWindowMinutes: 5, dataTTLMinutes: 30,
    homeAddress: "", homeLatitude: 0, homeLongitude: 0, pvPeakKw: 0, pvPerformanceFactor: .82, forecastTTLMinutes: 120,
};
const data = { columns: [{ key: "energy" }], data: [{
    session_identifier: "", id_chip: "", id_chip_name: "", seconds_total: "", seconds_charged: "",
    start: "01.06.2024 10:00:00", end: "01.06.2024 11:00:00", energy: 10, eco: 0,
}] };
// Fixed mid-month clock: the app under test never depends on the real date (no flakiness around month boundaries).
const NOW = Date.parse("2026-06-15T12:00:00Z");
const nowIso = () => new Date(NOW).toISOString();
class FixedDate extends Date {
    constructor(...args) { if (args.length) super(...args); else super(NOW); }
    static now() { return NOW; }
}
const month = "2026-06";
function bundle(energy = 10) {
    const view = { date: "2024-06", markup: `<p>${energy}</p>`, markupVersion: 3, sessions: [], totalEnergy: energy, totalPrice: 3, totalMargin: 1, chargingSessions: 1 };
    const views = { "2024-06": view, [month]: { ...view, date: month } };
    return { schema: 1, data: { ...data, data: [{ ...data.data[0], energy }] },
        views, charts: Object.keys(views).map(Month => ({ Month })), chartsMarkup: "<p>Chart</p>", fetchedAt: nowIso() };
}
function delta(energy = 25) {
    const b = bundle(energy);
    delete b.views["2024-06"];
    const date = `01.${month.slice(5)}.${month.slice(0, 4)}`;
    b.data.data = energy ? [{ ...b.data.data[0], start: `${date} 10:00:00`, end: `${date} 11:00:00` }] : [];
    return b;
}
const json = (body) => new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } });
const flush = () => new Promise(setImmediate);
async function eventually(fn) {
    for (let i = 0; i < 100; i++) { if (fn()) return; await flush(); }
    assert.fail("condition did not become true");
}

async function app({ idb = new IDBFactory(), seed = false, mutateSeed, responses = [], online = true } = {}) {
    const calls = [], updates = [], notices = [], frames = [], downloads = [];
    const elements = new Map();
    const window = {
        addEventListener() {},
        WattpilotShell: { updateSync: (s) => updates.push(s), notice: (s) => notices.push(s) },
    };
    const context = {
        window, Date: FixedDate, navigator: { onLine: online }, crypto: webcrypto, indexedDB: idb,
        document: {
            hidden: false, addEventListener() {},
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, { textContent: JSON.stringify(defaults), addEventListener() {} });
                return elements.get(id);
            },
            createElement: () => ({ click() {} }),
        },
        confirm: () => true, setInterval() {}, setTimeout, clearTimeout, AbortController, AbortSignal,
        requestAnimationFrame: (fn) => frames.push(fn), Blob, structuredClone,
        URL: { createObjectURL(blob) { downloads.push(blob); return "blob:test"; }, revokeObjectURL() {} },
        fetch: async (url, options) => {
            calls.push({ url, options });
            assert.ok(responses.length, "unexpected fetch");
            const response = await responses.shift();
            if (response instanceof Error) throw response;
            return response;
        },
    };
    runInNewContext(source("offline-storage.js"), context);
    window.WattpilotOfflineStorage = context.WattpilotOfflineStorage;
    const storage = window.WattpilotOfflineStorage;
    if (seed) {
        const initial = await storage.ensure(defaults);
        await storage.change(initial, (s) => ({ ...s, key: "synthetic-only", data, bundle: bundle(), fetchedAt: nowIso() }));
    }
    if (mutateSeed) await storage.change(await storage.read(), mutateSeed);
    runInNewContext(source("local-app.js"), context);
    await window.WattpilotLocal.ready;
    await flush();
    return { api: window.WattpilotLocal, storage, calls, updates, notices, frames, context, downloads };
}

test("saved structured data and views are available before any network request", async () => {
    const a = await app({ seed: true });
    assert.equal(a.api.get().data.data[0].energy, 10);
    assert.equal(a.calls.length, 0);
    a.frames[0]();
    await flush();
    assert.equal(a.calls.length, 0, "fresh history does not refetch on startup");
});

test("invalid saved metadata or history is not rendered, overwritten or refreshed", async () => {
    for (const mutateSeed of [
        (s) => ({ ...s, fetchedAt: "not a date" }),
        (s) => ({ ...s, fetchedAt: "+275760-09-13T00:00:00.000Z" }),
        (s) => ({ ...s, data: { columns: [], data: [] } }),
        (s) => ({ ...s, settings: { ...s.settings, dataTTLMinutes: -1 } }),
        (s) => ({ ...s, forecast: { markup: 42 } }),
    ]) {
        const a = await app({ seed: true, mutateSeed });
        const before = await a.storage.read();
        assert.equal(a.api.get(), null);
        assert.equal(a.updates.at(-1).verified, false);
        assert.equal(a.updates.at(-1).refreshState, "failed");
        a.frames[0]();
        await flush();
        assert.equal(a.calls.length, 0);
        assert.deepEqual(await a.storage.read(), before);
        await a.api.clear();
        assert.equal(a.api.get().data, null, "an explicit clear can recover a damaged record");
        assert.notEqual(a.api.get().scope, before.scope);
    }
});

test("blocked storage is reported without network requests or a false saved state", async () => {
    const a = await app({ idb: { open() { throw new Error("Storage denied"); } } });
    assert.equal(a.api.get(), null);
    assert.equal(a.updates.at(-1).checking, false);
    assert.equal(a.updates.at(-1).verified, false);
    assert.equal(a.calls.length, 0);
    await assert.rejects(a.api.replaceKey("synthetic"), /storage is unavailable/);
});

test("expired data automatically refreshes only the current month, including an empty replacement", async () => {
    const a = await app({ seed: true, mutateSeed: s => ({ ...s, fetchedAt: new Date(NOW - 3 * 3600000).toISOString(), settings: { ...s.settings, dataTTLMinutes: 1 } }),
        responses: [json(delta()), json(delta(0))] });
    const savedView = a.api.get().bundle.views["2024-06"];
    a.frames[0]();
    await eventually(() => a.calls.length && !a.updates.at(-1).busy);
    assert.equal(a.calls[0].url, "/api/fetch");
    assert.equal(a.calls[0].options.method, "POST");
    const body = JSON.parse(a.calls[0].options.body);
    assert.equal(body.key, "synthetic-only");
    assert.equal(body.month, month);
    assert.deepEqual(body.previousCharts, [{ Month: "2024-06" }]);
    assert.equal(body.data, undefined);
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [10, 25]);
    assert.equal(a.updates.at(-1).verified, true);
    await a.api.sync(true);
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [10]);
    assert.deepEqual(a.api.get().bundle.views["2024-06"], savedView);
});

test("data last fetched in an earlier month is fully re-downloaded, so the previous month's last sessions are not lost", async () => {
    const a = await app({ seed: true, mutateSeed: s => ({ ...s, fetchedAt: "2024-06-01T10:00:00Z" }), responses: [json(bundle(77))] });
    a.frames[0]();
    await eventually(() => a.calls.length && !a.updates.at(-1).busy);
    assert.equal(a.calls[0].url, "/api/fetch");
    assert.equal(JSON.parse(a.calls[0].options.body).month, undefined);
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [77]);
});

test("explicit full history sync replaces earlier months instead of merging them", async () => {
    const a = await app({ seed: true, responses: [json(bundle(99))] });
    await a.api.fullSync();
    assert.equal(JSON.parse(a.calls[0].options.body).month, undefined);
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [99]);
});

test("views drawn by an earlier shell are rebuilt from saved data once, without claiming freshness", async () => {
    const legacy = (s) => ({ ...s, bundle: { ...s.bundle, views: { ...s.bundle.views, "2024-06": { ...s.bundle.views["2024-06"], markupVersion: 2 } } } });
    const a = await app({ seed: true, mutateSeed: legacy, responses: [json({ ...bundle(), fetchedAt: undefined })] });
    const fetchedAt = a.api.get().fetchedAt;
    assert.ok(a.notices.at(-1).includes("earlier version"), "stale saved views are explained");
    a.frames[0]();
    await eventually(() => a.calls.length === 1 && !a.updates.at(-1).busy);
    assert.equal(a.calls[0].url, "/api/calculate");
    const body = JSON.parse(a.calls[0].options.body);
    assert.equal(body.key, undefined);
    assert.deepEqual(body.months.sort(), ["2024-06", month].sort());
    const saved = await a.storage.read();
    assert.ok(Object.values(saved.bundle.views).every((view) => view.markupVersion === 3));
    assert.equal(saved.fetchedAt, fetchedAt, "redrawing is not an upstream check");
});

test("an older host that cannot redraw views is not asked again, and a month refresh keeps them stale", async () => {
    const legacy = (s) => ({ ...s, fetchedAt: new Date(NOW - 3 * 3600000).toISOString(), settings: { ...s.settings, dataTTLMinutes: 1 }, bundle: { ...s.bundle, views: { ...s.bundle.views, "2024-06": { ...s.bundle.views["2024-06"], markupVersion: undefined } } } });
    const oldHost = bundle();
    for (const view of Object.values(oldHost.views)) delete view.markupVersion;
    const a = await app({ seed: true, mutateSeed: legacy, responses: [json({ ...oldHost, fetchedAt: undefined }), json(delta())] });
    a.frames[0]();
    await eventually(() => a.calls.length === 2 && !a.updates.at(-1).busy);
    assert.deepEqual(a.calls.map(c => c.url), ["/api/calculate", "/api/fetch"]);
    const views = (await a.storage.read()).bundle.views;
    assert.equal(views[month].markupVersion, 3);
    assert.equal(views["2024-06"].markupVersion, undefined, "one fresh month cannot mark older views current");
});

test("a newly added key downloads the full history", async () => {
    const a = await app({ responses: [json(bundle(42))] });
    await a.api.replaceKey("synthetic-new-key");
    await eventually(() => a.calls.length === 1 && !a.updates.at(-1).busy);
    const body = JSON.parse(a.calls[0].options.body);
    assert.equal(body.key, "synthetic-new-key");
    assert.equal(body.month, undefined);
    assert.equal(body.previousCharts, undefined);
    const saved = await a.storage.read();
    assert.deepEqual(Object.keys(saved.bundle.views).sort(), ["2024-06", month].sort());
    assert.equal(a.updates.at(-1).verified, true);
});

test("a failed refresh is retried on the next automatic check even inside the TTL", async () => {
    const a = await app({ seed: true, responses: [new Response("", { status: 503 }), json(delta())] });
    await a.api.sync(true);
    assert.equal(a.updates.at(-1).refreshState, "failed");
    await a.api.sync();
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [10, 25]);
    assert.equal(a.updates.at(-1).refreshState, "idle");
});

test("a missing current month is fetched automatically even inside the refresh interval", async () => {
    const a = await app({ seed: true, responses: [json(delta())], mutateSeed: s => ({
        ...s, bundle: { ...s.bundle, views: { "2024-06": s.bundle.views["2024-06"] }, charts: [{ Month: "2024-06" }] },
    }) });
    await a.api.sync();
    assert.equal(JSON.parse(a.calls[0].options.body).month, month);
    assert.deepEqual((await a.storage.read()).data.data.map(e => e.energy), [10, 25]);
});

test("failed, malformed and persistence-failed refreshes preserve the last valid history", async () => {
    for (const response of [new TypeError("offline"), new Response("bad", { status: 502 }), json({ schema: 1 }), json(bundle(99)), json(delta())]) {
        const a = await app({ seed: true, responses: [response] });
        const before = a.api.get();
        if (response instanceof Response && response.status === 200) {
            const body = await response.clone().json();
            if (body.data && Object.keys(body.views).length === 1) {
                const change = a.storage.change;
                let count = 0;
                a.storage.change = (...args) => ++count === 2 ? Promise.reject(new Error("quota exceeded")) : change(...args);
            }
        }
        await a.api.sync(true);
        const after = await a.storage.read();
        assert.deepEqual(after.data, before.data);
        assert.equal(after.fetchedAt, before.fetchedAt);
        assert.equal(a.updates.at(-1).refreshState, "failed");
    }
});

test("clear rotates the durable scope and late refresh cannot resurrect a key or old data", async () => {
    let finish;
    const a = await app({ seed: true, responses: [new Promise((resolve) => { finish = resolve; })] });
    const old = a.api.get().scope;
    const pending = a.api.sync(true);
    await eventually(() => a.calls.length === 1);
    await a.api.clear();
    finish(json(bundle(99)));
    await pending;
    const current = await a.storage.read();
    assert.notEqual(current.scope, old);
    assert.equal(current.key, "");
    assert.equal(current.data, null);
});

test("another tab's replacement wins even when an old tab misses its broadcast", async () => {
    let finish;
    const idb = new IDBFactory();
    const a = await app({ idb, seed: true, responses: [new Promise((resolve) => { finish = resolve; })] });
    const b = await app({ idb, online: false });
    const pending = a.api.sync(true);
    await eventually(() => a.calls.length === 1);
    await b.api.replaceKey("second-synthetic-key");
    finish(json(bundle(999)));
    await pending;
    const current = await a.storage.read();
    assert.equal(current.key, "second-synthetic-key");
    assert.equal(current.data, null);
});

test("offline settings persist without refetch and retain previous views as pending calculation", async () => {
    const a = await app({ seed: true, online: false });
    const before = a.api.get();
    const settings = { ...before.settings, carModel: "Offline draft", networkFeeMonthly: 0 };
    const saved = await a.api.saveSettings(settings, before.scope, before.settingsRevision);
    assert.equal(saved.settings.carModel, "Offline draft");
    assert.equal(saved.pendingCalculation, true);
    assert.equal(saved.bundle.views["2024-06"].totalEnergy, 10);
    assert.equal(a.calls.length, 0);
    await assert.rejects(a.api.saveSettings(settings, before.scope, before.settingsRevision), /another tab/);
});

test("recalculation sends saved data without the key and never advances upstream freshness", async () => {
    const a = await app({ seed: true, online: false, responses: [json(bundle(10))] });
    const before = a.api.get();
    await a.api.saveSettings({ ...before.settings, carModel: "Other" }, before.scope, before.settingsRevision);
    a.context.navigator.onLine = true;
    await a.api.sync();
    assert.equal(a.calls[0].url, "/api/calculate");
    assert.equal(JSON.parse(a.calls[0].options.body).key, undefined);
    assert.equal(a.api.get().fetchedAt, before.fetchedAt);
});

test("a new calendar month recalculates saved history even without a key", async () => {
    const a = await app({ seed: true, responses: [json(bundle())], mutateSeed: (s) => ({
        ...s, key: "", bundle: { ...s.bundle, views: { "2024-06": s.bundle.views["2024-06"] }, charts: [{ Month: "2024-06" }] },
    }) });
    const before = a.api.get();
    await a.api.sync();
    assert.equal(a.calls[0].url, "/api/calculate");
    assert.equal(JSON.parse(a.calls[0].options.body).key, undefined);
    assert.equal(a.api.get().fetchedAt, before.fetchedAt);
    assert.ok(Object.keys(a.api.get().bundle.views).length > 1);
});

test("live sign-in survives history sync without changing its revision; stale writes cannot undo forget or clear", async () => {
    const idb = new IDBFactory();
    const a = await app({ idb, seed: true, responses: [json(delta())] });
    const b = await app({ idb });
    const { scope, revision } = a.api.get();
    const before = await a.storage.readLive(scope);
    const credentials = { serial: "DemoV200", secret: "s".repeat(32) };
    const saved = await a.storage.saveLive(before, credentials);
    assert.equal((await a.storage.read()).revision, revision);
    assert.equal(await a.api.sync(true), true);
    assert.equal(a.calls[0].options.body.includes(credentials.secret), false);
    assert.equal((await b.storage.readLive(scope)).secret, credentials.secret);
    const forgotten = await b.storage.saveLive(saved, null);
    await assert.rejects(a.storage.saveLive(before, credentials), /changed/);
    assert.equal((await a.storage.readLive(scope)).secret, undefined);
    const restored = await a.storage.saveLive(forgotten, credentials);
    await a.api.clear();
    await assert.rejects(b.storage.saveLive(restored, credentials), /changed/);
    await assert.rejects(b.storage.readLive(scope), /changed/);
    assert.equal((await a.storage.readLive(a.api.get().scope)).serial, undefined);
});

test("backup excludes keys and HTML; restore cannot inject markup or claim verified freshness", async () => {
    const a = await app({ seed: true, online: false, responses: [json(bundle())] });
    const old = await a.storage.readLive(a.api.get().scope);
    await a.storage.saveLive(old, { serial: "DemoV200", secret: "s".repeat(32) });
    await a.api.backup();
    const backup = JSON.parse(await a.downloads[0].text());
    assert.deepEqual(Object.keys(backup), ["format", "version", "settings", "data", "months"]);
    assert.deepEqual(backup.months, ["2024-06", month]);
    assert.equal(JSON.stringify(backup).includes("synthetic-only"), false);
    assert.doesNotMatch(JSON.stringify(backup), /DemoV200|s{32}/);
    await assert.rejects(a.api.restore(new Blob([JSON.stringify({ ...backup, markup: "<script>bad</script>" })])), /Unsupported backup/);
    await a.api.restore(new Blob([JSON.stringify(backup)]));
    const restored = await a.storage.read();
    assert.equal(restored.key, "");
    assert.equal((await a.storage.readLive(restored.scope)).secret, undefined);
    assert.equal(restored.bundle, null);
    assert.equal(restored.fetchedAt, "");
    assert.equal(restored.pendingCalculation, true);
    assert.deepEqual(restored.restoredMonths, backup.months);
    a.context.navigator.onLine = true;
    await a.api.sync();
    assert.deepEqual(JSON.parse(a.calls[0].options.body).months.sort(), backup.months);
    assert.equal(a.api.get().fetchedAt, "");
});

test("explicit restore reconnect keeps the profile during successful and failed refreshes", async () => {
    for (const succeeds of [true, false]) {
        let finish;
        const responses = [json(bundle()), new Promise((resolve) => { finish = resolve; })];
        const a = await app({ online: false, responses });
        const restoredSettings = { ...defaults, carModel: "Restored EV", networkFeeMonthly: 9 };
        await a.api.restore(new Blob([JSON.stringify({ format: "wattpilot-backup", version: 1, settings: restoredSettings, data })]));
        a.context.navigator.onLine = true;
        await a.api.sync(); // Rebuild trusted views without a key.
        const restored = a.api.get();
        await a.api.replaceKey("synthetic-reconnected", { reconnect: true });
        await eventually(() => a.calls.length === 2);
        assert.deepEqual(a.api.get().data, restored.data);
        assert.deepEqual(a.api.get().bundle, restored.bundle);
        assert.deepEqual(a.api.get().settings, restored.settings);
        assert.notEqual(a.api.get().scope, restored.scope);
        assert.equal(a.api.get().reconnectPending, true);
        assert.equal(a.api.get().fetchedAt, "");
        assert.equal(JSON.parse(a.calls[1].options.body).settings.carModel, "Restored EV");
        finish(succeeds ? json(delta(99)) : new Response("outage", { status: 502 }));
        await eventually(() => !a.updates.at(-1).busy);
        const current = await a.storage.read();
        assert.deepEqual(current.settings, restored.settings);
        assert.equal(current.key, "synthetic-reconnected");
        assert.deepEqual(current.data.data.map(e => e.energy), succeeds ? [10, 99] : [10]);
        assert.equal(!!current.fetchedAt, succeeds);
        assert.equal(current.reconnectPending, !succeeds);
        assert.equal(a.updates.at(-1).refreshState, succeeds ? "idle" : "failed");
        if (!succeeds) {
            assert.deepEqual(current.bundle, restored.bundle);
            responses.push(json(delta(99)));
            await a.api.replaceKey("synthetic-corrected-key", { reconnect: true });
            await eventually(() => !!a.api.get().fetchedAt);
            assert.deepEqual(a.api.get().settings, restored.settings);
            assert.equal(a.api.get().data.data.at(-1).energy, 99);
            assert.equal(a.api.get().reconnectPending, false);
        }
        await assert.rejects(a.api.replaceKey("synthetic-other", { reconnect: true }), /Only a restored profile/);
        a.context.navigator.onLine = false;
        await a.api.replaceKey("synthetic-other");
        const replacement = await a.storage.read();
        assert.notEqual(replacement.scope, current.scope);
        assert.equal(replacement.data, null);
        assert.equal(replacement.bundle, null);
        assert.equal(replacement.fetchedAt, "");
        assert.equal(replacement.settings.carModel, defaults.carModel);
    }
});

test("a restored profile's reconnect eligibility persists but cannot override another tab's replacement", async () => {
    const idb = new IDBFactory();
    const a = await app({ idb, online: false });
    await a.api.restore(new Blob([JSON.stringify({ format: "wattpilot-backup", version: 1, settings: defaults, data })]));
    const b = await app({ idb, online: false });
    assert.equal(b.api.get().reconnectPending, true);
    await b.api.replaceKey("synthetic-different-account");
    await assert.rejects(a.api.replaceKey("synthetic-restored", { reconnect: true }), /active key changed/);
    const current = await a.storage.read();
    assert.equal(current.key, "synthetic-different-account");
    assert.equal(current.data, null);
});

test("a late restored-profile fetch cannot resurrect an account replaced in another tab", async () => {
    let finish;
    const idb = new IDBFactory();
    const a = await app({ idb, online: false, responses: [new Promise((resolve) => { finish = resolve; })] });
    await a.api.restore(new Blob([JSON.stringify({ format: "wattpilot-backup", version: 1, settings: defaults, data })]));
    a.context.navigator.onLine = true;
    await a.api.replaceKey("synthetic-restored", { reconnect: true });
    await eventually(() => a.calls.length === 1);
    const b = await app({ idb, online: false });
    await b.api.replaceKey("synthetic-different-account");
    finish(json(bundle(99)));
    await eventually(() => !a.updates.at(-1).busy);
    const current = await a.storage.read();
    assert.equal(current.key, "synthetic-different-account");
    assert.equal(current.data, null);
    assert.equal(current.reconnectPending, false);
});

test("IndexedDB compare-and-write rejects stale revisions and does not touch the legacy database", async () => {
    const idb = new IDBFactory();
    const a = await app({ idb });
    const old = await a.storage.read();
    await a.storage.change(old, (s) => ({ ...s, key: "new" }));
    await assert.rejects(a.storage.change(old, (s) => ({ ...s, key: "old" })), /Local data changed/);
    assert.equal((await a.storage.read()).key, "new");
    assert.deepEqual((await idb.databases()).map((d) => d.name), ["wattpilot-local-v1"]);
});

test("export keys and data.wattpilot.io links normalize to the same key", async () => {
    const a = await app();
    Object.assign(a.context, { URL, URLSearchParams });
    const { normalizeKey } = a.api;
    const ok = [
        ["synthetic-key_123", "synthetic-key_123"],
        ["  synthetic-key  ", "synthetic-key"],
        ["https://data.wattpilot.io/export?e=synthetic-key", "synthetic-key"],
        ["https://data.wattpilot.io/api/v1/direct_json?e=synthetic-key&from=1&to=2", "synthetic-key"],
        ["data.wattpilot.io/export?e=synthetic-key", "synthetic-key"],
        ["?e=synthetic-key", "synthetic-key"],
        ["e=synthetic-key", "synthetic-key"],
        ["synthetic%2Dkey", "synthetic-key"],
    ];
    for (const [input, want] of ok) assert.equal(normalizeKey(input), want, input);
    for (const bad of ["", "https://example.com/export?e=synthetic", "https://data.wattpilot.io/export", "ftp://data.wattpilot.io/?e=x", "synthetic key", "x".repeat(2049)]) {
        assert.throws(() => normalizeKey(bad), /Wattpilot export key/, bad);
    }
});

test("an authentication redirect is reported as sign-in, not an unreachable host", async () => {
    const redirect = Object.defineProperty(new Response(null, { status: 200 }), "type", { value: "opaqueredirect" });
    const a = await app({ responses: [redirect] });
    await assert.rejects(a.api.request("/api/fetch", {}), /requires sign-in/);
    assert.equal(a.calls[0].options.credentials, "same-origin");
    assert.equal(a.calls[0].options.redirect, "manual");
});

test("sync diagnostics distinguish host rejection and bad provider data without exposing response bodies", async () => {
    const sensitiveBody = "untrusted upstream details";
    const a = await app({ responses: [new Response(sensitiveBody, { status: 403 }),
        new Response(sensitiveBody, { status: 502, headers: { "X-Wattpilot-Error": "provider-data" } })] });
    for (const expected of [/host denied.*403/, /export did not contain valid charging data/]) {
        await assert.rejects(a.api.request("fetch", {}), e => expected.test(e.message) && !e.message.includes(sensitiveBody));
    }
});

test("API month keys use the Vienna calendar at a UTC month boundary", async () => {
    const a = await app();
    assert.equal(a.api.viennaMonth(new Date("2026-11-30T23:15:00Z")), "2026-12");
    assert.equal(a.api.viennaMonth(new Date("2026-11-30T22:45:00Z")), "2026-11");
});
