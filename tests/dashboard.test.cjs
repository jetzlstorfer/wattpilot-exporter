const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(path.join(__dirname, '..', 'static', 'dashboard.js'), 'utf8');
const markup = '\n    <section hidden><canvas id="sessionsChart"></canvas></section>\n';
// The DOM serializes a bare boolean attribute differently from html/template.
const serialize = (html) => html.replace(/ hidden>/g, ' hidden="">');
const initial = {
    checkFreshness: true, cacheScope: 'fixture-account', date: '2024-07',
    dataUpdatedAt: '2026-12-06T12:00:00Z', dataExpiresAt: '2026-12-06T12:30:00Z',
    sessions: [{ endTime: '01.07.2024', energy: 20 }], forecast: { Hours: [] },
};
const snapshot = { ...initial, viewVersion: 2, markup };
const response = (data = snapshot) => new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json', 'X-Wattpilot-Refresh-Status': 'idle' },
});

async function browser(responses, { launch = false, local = [] } = {}) {
    const elements = new Map();
    const listeners = {};
    const timers = new Map();
    const requests = [];
    const syncUpdates = [];
    const chartRenders = [];
    const lifecycle = new AbortController();
    let timerID = 0;
    let replacements = 0;
    let clears = 0;
    let saved = local;
    const urls = [];
    const redirects = [];

    function element(id = '') {
        return {
            id, dataset: {}, options: [], value: '', textContent: '',
            parentElement: { parentElement: { classList: { add() {} } } },
            addEventListener: (event, fn) => { listeners[`${id}:${event}`] = fn; },
            querySelector: () => ({}),
            setAttribute() {},
            focus() {},
            contains: () => false,
            replaceChildren(...children) {
                if (id === 'dashboard-content') replacements++;
                else this.options = children;
            },
            append(child) { this.options.push(child); },
        };
    }

    function getElementById(id) {
        if (!elements.has(id)) elements.set(id, element(id));
        return elements.get(id);
    }
    getElementById('dashboard-data').textContent = JSON.stringify(launch
        ? { offlineShell: true, checkFreshness: true } : initial);
    getElementById('dashboard-content').innerHTML = serialize(markup);
    getElementById('prev-month').dataset.month = '2024-06';
    getElementById('next-month').dataset.month = '2024-08';
    const document = {
        hidden: false, documentElement: {}, activeElement: {},
        getElementById, querySelectorAll: () => [],
        addEventListener: (event, fn) => { listeners[`document:${event}`] = fn; },
        createElement(tag) {
            if (tag !== 'template') return element();
            let html = '';
            return {
                get innerHTML() { return html; },
                set innerHTML(value) { html = serialize(value); },
                get content() { return { html }; },
            };
        },
    };
    const context = {
        document, navigator: { onLine: true },
        location: {
            pathname: launch ? '/offline-shell' : '/dashboard', search: launch ? '' : '?date=2024-07',
            replace: (target) => redirects.push(target),
        },
        window: {
            WattpilotNavigation: { setURL: (target) => urls.push(target) },
            WattpilotShell: { updateSync: (state) => syncUpdates.push(state), notice() {} },
            WattpilotOfflineStorage: {
                read: async () => saved,
                save: async (data) => {
                    saved = data ? [data] : [];
                    return data;
                },
            },
            WattpilotCharts: { render: (data) => chartRenders.push(data), clear: () => { clears++; } },
            addEventListener: (event, fn) => { listeners[`window:${event}`] = fn; },
        },
        fetch: async (url, options) => {
            requests.push({ url, options });
            assert.ok(responses.length, 'unexpected additional snapshot request');
            return responses.shift();
        },
        MutationObserver: class { observe() {} disconnect() {} },
        URLSearchParams, AbortController, AbortSignal,
        console: { warn: (...args) => assert.fail(`unexpected warning: ${args.join(' ')}`) },
        setTimeout: (fn) => { timers.set(++timerID, fn); return timerID; },
        clearTimeout: (id) => timers.delete(id),
    };
    runInNewContext(script, context);
    const restoreMonth = context.window.WattpilotDashboard(lifecycle.signal);
    const flush = () => new Promise(setImmediate);
    await flush();
    return {
        requests, syncUpdates, chartRenders, restoreMonth, urls, redirects, select: getElementById('month-select'),
        get replacements() { return replacements; },
        get clears() { return clears; },
        get timerCount() { return timers.size; },
        unmount() { lifecycle.abort(); },
        async tick() {
            assert.equal(timers.size, 1);
            const [id, fn] = [...timers.entries()][0];
            timers.delete(id);
            fn();
            await flush();
        },
        async sync() {
            listeners['sync-now:click']();
            await flush();
        },
    };
}

test('launch shows a saved month before sync and adopts the server default even on an empty device', async () => {
    for (const local of [[snapshot], []]) {
        let finish;
        const page = await browser([new Promise(resolve => { finish = resolve; })], { launch: true, local });
        assert.equal(page.syncUpdates.at(-1).snapshot?.date, local[0]?.date);
        assert.equal(page.syncUpdates.at(-1).verified, false);
        assert.equal(page.requests[0].url, '/offline-snapshot');
        finish(response({ ...snapshot, date: '2024-08' }));
        await new Promise(setImmediate);
        assert.equal(page.urls.at(-1), '/dashboard?date=2024-08');
        assert.equal(page.syncUpdates.at(-1).snapshot.date, '2024-08');
        assert.equal(page.syncUpdates.at(-1).verified, true);
    }
});

test('choosing a month during launch wins over a late default-month response', async () => {
    let finish;
    const page = await browser([new Promise(resolve => { finish = resolve; }), response({ ...snapshot, date: '2024-06' })],
        { launch: true, local: [snapshot] });
    page.restoreMonth(new URL('https://wattpilot.example/dashboard?date=2024-06'));
    assert.equal(page.requests[1].url, '/offline-snapshot?date=2024-06');
    finish(response({ ...snapshot, date: '2024-08' }));
    await new Promise(setImmediate);
    assert.equal(page.syncUpdates.at(-1).snapshot.date, '2024-06');
    assert.ok(!page.urls.includes('/dashboard?date=2024-08'));
});

test('an installed launch needing authentication opens the protected dashboard in the browser', async () => {
    for (const denied of [new Response(null, { status: 401 }), new Response(null, { status: 403 }), { type: 'opaqueredirect' }]) {
        const page = await browser([denied], { launch: true, local: [snapshot] });
        assert.equal(page.requests[0].options.redirect, 'manual');
        assert.deepEqual(page.redirects, ['/dashboard?online=1']);
    }
});

test('initial and repeated unchanged snapshots preserve content, charts, and month options', async () => {
    const page = await browser([response(), response()]);
    assert.equal(page.replacements, 0, 'server HTML serialization must not replace the rendered dashboard');
    assert.equal(page.clears, 0);
    assert.equal(page.chartRenders.length, 1);
    const option = page.select.options[0];
    await page.tick();
    assert.equal(page.replacements, 0);
    assert.equal(page.chartRenders.length, 1);
    assert.equal(page.select.options[0], option, 'a freshness check must not rebuild an open month picker');
    assert.ok(page.syncUpdates.some((state) => state.busy && state.checking));
});

test('changed template content is applied even when the charging snapshot timestamp is unchanged', async () => {
    const updated = { ...snapshot, markup: '<section><p>Updated price</p><canvas id="sessionsChart"></canvas></section>' };
    const page = await browser([response(), response(updated)]);
    await page.tick();
    assert.equal(page.replacements, 1);
    assert.equal(page.clears, 1);
    assert.equal(page.chartRenders.length, 2);
});

test('changed chart data redraws the charts without replacing identical dashboard markup', async () => {
    const updated = { ...snapshot, sessions: [{ endTime: '01.07.2024', energy: 25 }] };
    const page = await browser([response(), response(updated)]);
    await page.tick();
    assert.equal(page.replacements, 0);
    assert.equal(page.chartRenders.length, 2);
    assert.equal(page.chartRenders.at(-1).sessions[0].energy, 25);
});

test('manual refresh still reports syncing and sends the explicit refresh request', async () => {
    const page = await browser([response(), new Response(null, { status: 204 }), response()]);
    await page.sync();
    assert.equal(page.requests[1].url, '/refresh');
    assert.equal(page.requests[1].options.method, 'POST');
    assert.ok(page.syncUpdates.some((state) => state.busy && state.checking === false));
    assert.equal(page.syncUpdates.at(-1).busy, false);
    assert.equal(page.syncUpdates.at(-1).checking, false);
});

test('leaving the dashboard aborts its poller and ignores a late snapshot', async () => {
    let finish;
    const page = await browser([new Promise((resolve) => { finish = resolve; })]);
    const updates = page.syncUpdates.length;
    page.unmount();
    assert.equal(page.requests[0].options.signal.aborted, true);
    finish(response({ ...snapshot, markup: '<section>Late dashboard</section>' }));
    await new Promise(setImmediate);
    assert.equal(page.replacements, 0);
    assert.equal(page.chartRenders.length, 1);
    assert.equal(page.clears, 1, 'charts must be released when their screen is removed');
    assert.equal(page.timerCount, 0);
    assert.equal(page.syncUpdates.length, updates, 'the old page must not overwrite the persistent cloud state');
});

test('only valid month history is handled locally; invalid dates and page errors go to the server', async () => {
    const page = await browser([response()]);
    for (const target of ['/charts', '/dashboard?date=invalid', '/dashboard?error=refresh-failed']) {
        assert.equal(page.restoreMonth(new URL(target, 'https://wattpilot.example')), false);
    }
    assert.equal(page.restoreMonth(new URL('https://wattpilot.example/dashboard?date=2024-07')), true);
    assert.equal(page.requests.length, 1);
});
