const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const script = readFileSync(path.join(__dirname, "..", "static", "pwa-register.js"), "utf8");

async function browser({ waiting = true, installing = false, fail = false } = {}) {
    const events = {}, workerEvents = {}, registrationEvents = {}, elements = new Map(), messages = [];
    let reloads = 0, timeout;
    const worker = {
        postMessage(message) {
            if (fail) throw new Error("Worker unavailable");
            messages.push(message.type);
        },
        addEventListener: (name, fn) => { workerEvents[name] = fn; },
    };
    const registration = {
        waiting: waiting ? worker : null,
        installing: installing ? worker : null,
        addEventListener: (name, fn) => { registrationEvents[name] = fn; },
    };
    runInNewContext(script, {
        navigator: { serviceWorker: {
            register: async () => registration,
            addEventListener: (name, fn) => { events[name] = fn; },
        } },
        window: { addEventListener: (name, fn) => { events[name] = fn; }, location: { reload() { reloads++; } } },
        document: {
            createElement() { return {
                hidden: false, disabled: false, textContent: "",
                set id(value) { elements.set(value, this); },
                setAttribute() {}, append() {},
                addEventListener(name, fn) { this[name] = fn; },
            }; },
            getElementById: () => ({ after() {} }),
        },
        console: { warn() {} },
        setTimeout: (fn) => { timeout = fn; return 1; },
        clearTimeout: () => { timeout = undefined; },
    });
    await events.load();
    await Promise.resolve();
    return {
        events, workerEvents, registrationEvents, registration, worker, elements, messages,
        get reloads() { return reloads; },
        expire: () => timeout(),
        click: () => elements.get("apply-app-update").click(),
    };
}

test("a waiting update is actionable without forcing a reload", async () => {
    const page = await browser();
    assert.equal(page.elements.get("app-update-notice").hidden, false);
    page.events.controllerchange();
    assert.equal(page.reloads, 0, "another tab's update does not discard this tab's draft");
    page.click();
    page.click();
    assert.deepEqual(page.messages, ["SKIP_WAITING"]);
    assert.equal(page.elements.get("apply-app-update").disabled, true);
    assert.equal(page.reloads, 0, "wait for activation before reloading");
    page.events.controllerchange();
    page.events.controllerchange();
    assert.equal(page.reloads, 1);
});

test("first installation stays quiet and updates discovered during or after registration show the button", async () => {
    for (const installing of [true, false]) {
        const page = await browser({ waiting: false, installing });
        assert.equal(page.elements.get("app-update-notice").hidden, true);
        if (!installing) {
            page.registration.installing = page.worker;
            page.registrationEvents.updatefound();
        }
        page.workerEvents.statechange();
        assert.equal(page.elements.get("app-update-notice").hidden, true);
        page.registration.waiting = page.worker;
        page.workerEvents.statechange();
        assert.equal(page.elements.get("app-update-notice").hidden, false);
    }
});

test("an update activated by another tab can be used by reloading on click", async () => {
    const page = await browser();
    page.registration.waiting = null;
    page.click();
    assert.equal(page.reloads, 1);
    assert.deepEqual(page.messages, []);
});

test("failed or stalled activation shows a retry without reloading", async () => {
    for (const fail of [true, false]) {
        const page = await browser({ fail });
        page.click();
        if (!fail) page.expire();
        assert.equal(page.elements.get("apply-app-update").disabled, false);
        assert.match(page.elements.get("app-update-message").textContent, /could not be applied/);
        page.events.controllerchange();
        assert.equal(page.reloads, 0);
    }
});
