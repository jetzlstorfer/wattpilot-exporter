const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(path.join(__dirname, '../static/data-freshness.js'), 'utf8');
const oldVersion = '2026-10-28T12:00:00.123456Z';
const newVersion = '2026-10-28T12:00:00.654321Z';

function response(version = oldVersion, state = 'idle', status = 204) {
    return {
        status,
        headers: new Map([
            ['X-Wattpilot-Data-Updated-At', version],
            ['X-Wattpilot-Refresh-Status', state],
            ['X-Wattpilot-Data-Expires-At', '2026-10-28T12:30:00Z'],
        ]),
    };
}

async function browser(responses, { renderedAt = oldVersion, hidden = false, element = true, shell = false, refreshResult = true } = {}) {
    const snapshot = { dataset: { updatedAt: renderedAt } };
    const warning = { hidden: true };
    Object.defineProperty(snapshot, 'textContent', {
        set() { assert.fail('freshness checks must not write UI status text'); },
    });
    const listeners = {};
    const timers = new Map();
    const requests = [];
    const warnings = [];
    const syncUpdates = [];
    const navigator = { onLine: true };
    let timerId = 0;
    let refreshes = 0;
    const lifecycle = new AbortController();
    const document = {
        hidden,
        getElementById: (id) => id === 'sync-now'
            ? { addEventListener: (_event, fn) => { listeners.sync = fn; } }
            : !element ? null : id === 'data-freshness' ? snapshot : warning,
        addEventListener: (event, fn) => { listeners[event] = fn; },
    };
    const context = {
        document, navigator,
        window: {
            WattpilotShell: shell ? { updateSync: (update) => syncUpdates.push(update) } : undefined,
            location: { reload: () => assert.fail('freshness must not reload the document') },
            WattpilotNavigation: { refresh: async () => { refreshes++; return refreshResult; } },
            addEventListener: (event, fn) => { listeners[event] = fn; },
        },
        fetch: async (url, options) => {
            requests.push({ url, options });
            const result = responses.shift();
            if (result instanceof Error) throw result;
            assert.ok(result, 'unexpected extra freshness request');
            return result;
        },
        AbortSignal,
        console: { warn: (...args) => warnings.push(args) },
        setTimeout: (fn, delay) => {
            timers.set(++timerId, { fn, delay });
            return timerId;
        },
        clearTimeout: (id) => timers.delete(id),
    };
    runInNewContext(script, context);
    context.window.WattpilotFreshness(lifecycle.signal);
    const flush = () => new Promise(setImmediate);
    await flush();
    return {
        document, navigator, requests, warnings, listeners, warning, syncUpdates,
        get refreshes() { return refreshes; },
        get delay() { return [...timers.values()][0]?.delay; },
        unmount() { lifecycle.abort(); },
        async tick() {
            assert.equal(timers.size, 1, 'checks must not overlap');
            const [id, timer] = [...timers.entries()][0];
            timers.delete(id);
            await timer.fn();
        },
        async event(name) {
            await listeners[name]();
            await flush();
        },
    };
}

test('fresh snapshots are checked every 30 seconds without browser caching or reloads', async () => {
    const page = await browser([response(), response()]);
    assert.equal(page.delay, 30000);
    assert.equal(page.warnings.length, 0);
    await page.tick();
    assert.equal(page.refreshes, 0);
    assert.equal(page.requests.length, 2);
    assert.equal(page.requests[0].url, '/data-status');
    assert.equal(page.requests[0].options.cache, 'no-store');
    assert.ok(page.requests[0].options.signal instanceof AbortSignal);
});

test('an in-flight refresh updates the open page as soon as the new snapshot arrives', async () => {
    const page = await browser([response(oldVersion, 'refreshing'), response(newVersion)]);
    assert.equal(page.warnings.length, 0);
    assert.equal(page.delay, 1000);
    await page.tick();
    assert.equal(page.refreshes, 1);
});

test('a refresh completed during rendering is detected on the first check', async () => {
    const page = await browser([response(newVersion)]);
    // Both versions are in the same second; do not truncate the snapshot token.
    assert.equal(page.refreshes, 1);
});

test('a page rendered without data recovers automatically', async () => {
    const page = await browser([response(newVersion)], { renderedAt: '' });
    assert.equal(page.refreshes, 1);
});

test('a failed in-place chart update does not claim the old screen is up to date', async () => {
    const page = await browser([response(newVersion)], { shell: true, refreshResult: false });
    const failure = page.syncUpdates.find((update) => update.refreshState === 'failed');
    assert.equal(failure.verified, false);
    assert.match(failure.error, /screen could not be updated/);
    assert.equal(page.delay, 30000);
});

test('refresh failures retain cached data and continue checking for recovery', async () => {
    const page = await browser([response(oldVersion, 'failed'), response(newVersion)]);
    assert.equal(page.refreshes, 0);
    assert.equal(page.warnings.length, 1);
    assert.equal(page.warning.hidden, false);
    assert.match(page.warnings[0][0], /refresh failed.*cached data.*retrying automatically/);
    assert.equal(page.delay, 30000);
    await page.tick();
    assert.equal(page.refreshes, 1);
});

test('network failures and authentication redirects are reported and retried', async () => {
    for (const failure of [new Error('offline'), response(null, null, 200)]) {
        const page = await browser([failure, response()]);
        assert.equal(page.refreshes, 0);
        assert.equal(page.warnings.length, 1);
        assert.match(page.warnings[0][0], /Unable to check charging data freshness/);
        assert.equal(page.delay, 30000);
        await page.tick();
        assert.equal(page.warnings.length, 1);
    }
});

test('hidden tabs pause checks and check immediately on returning or restoring', async () => {
    const page = await browser([response(), response(), response()]);
    page.document.hidden = true;
    await page.event('visibilitychange');
    assert.equal(page.delay, undefined);
    assert.equal(page.requests.length, 1);
    page.document.hidden = false;
    await page.event('visibilitychange');
    assert.equal(page.requests.length, 2);
    assert.equal(page.delay, 30000);
    await page.event('pageshow');
    assert.equal(page.requests.length, 3);
    assert.equal(page.delay, 30000);
});

test('a tab opened in the background does not poll until visible', async () => {
    const page = await browser([response()], { hidden: true });
    assert.equal(page.requests.length, 0);
    page.document.hidden = false;
    await page.event('visibilitychange');
    assert.equal(page.requests.length, 1);
});

test('pages without snapshot metadata do not poll', async () => {
    const page = await browser([], { element: false });
    assert.equal(page.requests.length, 0);
    assert.equal(page.delay, undefined);
});

test('the cloud menu checks freshness without reloading settings or info', async () => {
    const page = await browser([response(), response(newVersion)], { element: false, shell: true });
    assert.equal(page.syncUpdates[0].busy, true);
    assert.equal(page.syncUpdates[0].checking, true);
    await page.tick();
    assert.equal(page.refreshes, 0);
    assert.equal(page.requests.length, 2);
    const latest = page.syncUpdates.filter((update) => update.snapshot).at(-1);
    assert.equal(latest.snapshot.dataUpdatedAt, newVersion);
    assert.equal(latest.snapshot.dataExpiresAt, '2026-10-28T12:30:00Z');
    assert.equal(latest.verified, true);
    assert.equal(page.syncUpdates.at(-1).checking, false);
});

test('manual cloud sync posts a refresh and preserves an unsaved settings page', async () => {
    const page = await browser([response(), response(), response(newVersion)], { element: false, shell: true });
    await page.event('sync');
    assert.equal(page.requests[1].url, '/refresh');
    assert.equal(page.requests[1].options.method, 'POST');
    assert.equal(page.requests[2].url, '/data-status');
    assert.equal(page.refreshes, 0);
    assert.equal(page.syncUpdates.filter((update) => update.snapshot).at(-1).snapshot.dataUpdatedAt, newVersion);
    assert.equal(page.syncUpdates.at(-1).busy, false);
    assert.equal(page.syncUpdates.at(-1).checking, false);
    assert.ok(page.syncUpdates.some((update) => update.busy && update.checking === false),
        'manual refresh must still show syncing rather than a quiet background check');
});

test('failed manual sync reports the error without replacing the last status snapshot', async () => {
    const page = await browser([response(), response(null, null, 502)], { element: false, shell: true });
    await page.event('sync');
    assert.equal(page.requests.length, 2);
    assert.equal(page.refreshes, 0);
    assert.equal(page.syncUpdates.filter((update) => update.snapshot).length, 1);
    const failure = page.syncUpdates.find((update) => update.refreshState === 'failed');
    assert.equal(failure.verified, false);
    assert.match(failure.error, /Live refresh failed/);
});

test('the cloud menu pauses offline and checks immediately on reconnect', async () => {
    const page = await browser([response(), response(newVersion)], { element: false, shell: true });
    page.navigator.onLine = false;
    await page.event('offline');
    await page.event('pageshow');
    assert.equal(page.requests.length, 1);
    assert.equal(page.delay, undefined);
    page.navigator.onLine = true;
    await page.event('online');
    assert.equal(page.requests.length, 2);
    assert.equal(page.refreshes, 0);
});

test('leaving a screen aborts freshness work without updating the next screen or scheduling a retry', async () => {
    let finish;
    const page = await browser([new Promise((resolve) => { finish = resolve; })], { shell: true });
    const updates = page.syncUpdates.length;
    page.unmount();
    assert.equal(page.requests[0].options.signal.aborted, true);
    finish(response(newVersion));
    await new Promise(setImmediate);
    assert.equal(page.refreshes, 0);
    assert.equal(page.syncUpdates.length, updates);
    assert.equal(page.delay, undefined);
    assert.equal(page.warnings.length, 0);
});
