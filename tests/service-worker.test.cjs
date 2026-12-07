const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(path.join(__dirname, '..', 'static', 'sw.js'), 'utf8');
const origin = 'https://wattpilot.example';

async function worker(fetchResponse = async () => { throw new Error('offline'); }, shellResponse) {
    const listeners = {};
    const saved = new Map();
    const requests = [];
    const timers = new Map();
    let timerId = 0;
    const cache = {
        addAll: async (files) => files.forEach((file) => saved.set(file, new Response(`shell:${file}`))),
        match: async (file) => saved.get(file)?.clone(),
        put: async (file, response) => saved.set(file, response),
    };
    runInNewContext(script, {
        URL, Response,
        self: {
            location: { origin },
            addEventListener: (name, handler) => { listeners[name] = handler; },
            skipWaiting: async () => {},
        },
        caches: { open: async () => cache, match: cache.match },
        fetch: async (request) => {
            if (request === '/offline-shell') {
                return shellResponse || new Response('shell:/offline-shell', {
                    headers: { 'X-Wattpilot-App-Shell': '1' },
                });
            }
            requests.push(request);
            return fetchResponse(request);
        },
        setTimeout: (fn, delay) => {
            timers.set(++timerId, { fn, delay });
            return timerId;
        },
        clearTimeout: (id) => timers.delete(id),
    });
    let installation;
    listeners.install({ waitUntil: (promise) => { installation = promise; } });
    await installation;
    return {
        saved, requests, timers,
        request(pathname, { method = 'GET', mode = 'cors', requestOrigin = origin, headers = {} } = {}) {
            let response;
            listeners.fetch({
                request: { url: `${requestOrigin}${pathname}`, method, mode, headers: new Headers(headers) },
                respondWith: (promise) => { response = promise; },
            });
            return response;
        },
    };
}

test('the offline shell and all its precached assets work without an HTTP cache or network', async () => {
    const sw = await worker();
    for (const file of ['/static/app-v7/app-shell.js', '/static/app-v7/navigation.js', '/static/app-v7/charts.js', '/static/app-v7/settings.js', '/static/app-icons.svg', '/static/app-v7/offline-storage.js']) {
        assert.ok(sw.saved.has(file), `${file} is needed by offline navigation and the cloud menu`);
    }
    for (const file of sw.saved.keys()) {
        const response = await sw.request(file);
        assert.ok(response, `${file} must be served by the service worker`);
        assert.equal(await response.text(), `shell:${file}`);
    }
    assert.equal(sw.requests.length, 0);
});

test('a responsive dashboard stays on the network and cancels the startup timer', async () => {
    const sw = await worker(async () => new Response('live dashboard'));
    const response = await sw.request('/dashboard?date=2026-12', { mode: 'navigate' });
    assert.equal(await response.text(), 'live dashboard');
    assert.equal(sw.timers.size, 0);
});

test('the installed launch serves the identity-free shell without starting or waiting for a network request', async () => {
    const sw = await worker(async () => new Response('network response'));
    const { start_url } = JSON.parse(readFileSync(path.join(__dirname, '..', 'static', 'manifest.json'), 'utf8'));
    const launch = await sw.request(start_url, { mode: 'navigate' });
    assert.equal(await launch.text(), 'shell:/offline-shell');
    assert.equal(launch.headers.get('X-Wattpilot-App-Shell'), '1');
    assert.equal(sw.requests.length, 0);
    assert.equal(sw.timers.size, 0);

    sw.saved.delete('/offline-shell');
    const uncached = await sw.request(start_url, { mode: 'navigate' });
    assert.equal(await uncached.text(), 'network response');
    assert.equal(sw.requests[0].url, origin + start_url);
});

test('a slow dashboard falls back after 1.5 seconds without waiting for the server', async () => {
    let finishFetch;
    const sw = await worker(() => new Promise((resolve) => { finishFetch = resolve; }));
    const response = sw.request('/dashboard', { mode: 'navigate' });
    assert.equal(sw.timers.size, 1);
    const timer = [...sw.timers.values()][0];
    assert.equal(timer.delay, 1500);
    timer.fn();
    assert.equal(await (await response).text(), 'shell:/offline-shell');
    finishFetch(new Response('late dashboard'));
    await new Promise(setImmediate);
    assert.equal(sw.timers.size, 0);
});

test('offline and server failures use the shell, but authentication failures are not hidden', async () => {
    for (const status of [0, 500, 503, 401, 403]) {
        const sw = await worker(async () => {
            if (status === 0) throw new Error('offline');
            return new Response('server response', { status });
        });

        const response = await sw.request('/dashboard', { mode: 'navigate' });
        assert.equal(await response.text(), status === 0 || status >= 500
            ? 'shell:/offline-shell'
            : 'server response');
        assert.equal(sw.timers.size, 0);
    }
});

test('in-app dashboard navigation has the same offline fallback without caching private pages', async () => {
    for (const status of [0, 200, 401, 403, 503]) {
        const sw = await worker(async () => {
            if (!status) throw new Error('offline');
            return new Response('live response', { status });
        });
        const response = await sw.request('/dashboard?date=2026-12', {
            headers: { 'X-Wattpilot-Navigation': '1' },
        });
        assert.equal(await response.text(), status === 0 || status >= 500 ? 'shell:/offline-shell' : 'live response');
        assert.equal(sw.saved.has('/dashboard?date=2026-12'), false);
        assert.equal(sw.request('/charts', { headers: { 'X-Wattpilot-Navigation': '1' } }), undefined);
        assert.equal(sw.request('/dashboard', { method: 'POST', headers: { 'X-Wattpilot-Navigation': '1' } }), undefined);
    }
});

test('the public home waits for its redirect instead of showing a saved dashboard during startup', async () => {
    let finishFetch;
    const sw = await worker(() => new Promise((resolve) => { finishFetch = resolve; }));
    const response = sw.request('/', { mode: 'navigate' });
    assert.equal(sw.timers.size, 0);
    finishFetch(new Response('public Info'));
    assert.equal(await (await response).text(), 'public Info');
    assert.ok(!sw.saved.has('/'));
});

test('live home responses and authentication failures are never replaced with dashboard data', async () => {
    for (const status of [200, 303, 401, 403, 500, 503]) {
        const sw = await worker(async () => new Response('home response', { status }));
        const response = await sw.request('/', { mode: 'navigate' });
        assert.equal(response.status, status);
        assert.equal(await response.text(), 'home response');
        assert.equal(sw.timers.size, 0);
    }
});

test('old installed apps that start at home can still read saved months while offline', async () => {
    const sw = await worker();
    const response = await sw.request('/?date=2024-06', { mode: 'navigate' });
    assert.equal(await response.text(), 'shell:/offline-shell');
    assert.equal(sw.timers.size, 0);
});

test('private data endpoints, other pages, writes, and external origins are never served from the shell cache', async () => {
    const sw = await worker();
    for (const [pathname, options] of [
        ['/offline-snapshot?date=2026-12', {}],
        ['/data-status', {}],
        ['/info', { mode: 'navigate' }],
        ['/settings', { mode: 'navigate' }],
        ['/dashboard?online=1', { mode: 'navigate' }],
        ['/download', { mode: 'navigate' }],
        ['/', { method: 'POST', mode: 'navigate' }],
        ['/static/app-v7/dashboard.js', { requestOrigin: 'https://other.example' }],
    ]) {
        assert.equal(sw.request(pathname, options), undefined);
    }
    assert.equal(sw.requests.length, 0);
});

test('installation rejects a login page or server error instead of caching it as the dashboard', async () => {
    for (const response of [
        new Response('sign in'),
        new Response('server error', { status: 503 }),
        new Response('private dashboard'),
    ]) {
        await assert.rejects(worker(undefined, response), /identity-free dashboard shell/);
    }
});
