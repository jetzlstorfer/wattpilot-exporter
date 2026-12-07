const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(path.join(__dirname, '../static/navigation.js'), 'utf8');
const origin = 'https://wattpilot.example';
const flush = () => new Promise(setImmediate);
const response = (page, extra = {}, status = 200) => new Response(JSON.stringify({ page, ...extra }), {
    status, headers: { 'Content-Type': 'text/html' },
});

function browser(responses = [], initialURL = '/dashboard?date=2026-12') {
    const listeners = new Map();
    const requests = [];
    const warnings = [];
    const assignments = [];
    const mounts = [];
    const unmounts = [];
    let replaceCalls = 0;
    const location = new URL(initialURL, origin);
    location.assign = (url) => assignments.push(url);
    const listen = (target, event, fn) => {
        const key = `${target}:${event}`;
        listeners.set(key, [...listeners.get(key) || [], fn]);
    };
    const dispatch = (target, event, properties = {}) => {
        const detail = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...properties };
        for (const fn of listeners.get(`${target}:${event}`) || []) fn(detail);
        return detail;
    };
    function element() {
        const attributes = new Map();
        return {
            attributes,
            setAttribute: (name, value) => attributes.set(name, value),
            removeAttribute: (name) => attributes.delete(name),
            hasAttribute: (name) => attributes.has(name),
            focus() { document.activeElement = this; },
        };
    }
    const links = ['dashboard', 'charts', 'settings', 'info'].map((name) => ({
        ...element(), href: `${origin}/${name}`, target: '',
    }));
    const navigation = { querySelectorAll: () => links };
    const shell = { closeMenu() {} };
    const notice = { hidden: true, textContent: '' };
    let main;
    function screen(page, invalidData = false, offline = false) {
        return {
            ...element(), dataset: { page }, heading: element(),
            querySelector() { return this.heading; },
            querySelectorAll: () => invalidData ? [{ textContent: '{broken' }]
                : offline ? [{ id: 'dashboard-data', textContent: '{"offlineShell":true}' }] : [],
            replaceWith(next) { main = next; },
        };
    }
    main = screen(location.pathname.slice(1));
    const document = {
        title: main.dataset.page,
        querySelector: (selector) => selector === 'main[data-page]' ? main : { content: '7' },
        getElementById: (id) => id === 'app-navigation' ? navigation : id === 'navigation-notice' ? notice : null,
        addEventListener: (event, fn) => listen('document', event, fn),
    };
    const entries = [{ url: location.href, state: null }];
    let index = 0;
    const history = {
        get state() { return entries[index].state; },
        pushState(state, _title, url) {
            entries.splice(index + 1);
            entries.push({ state, url: new URL(url, location.href).href });
            index++;
            location.href = entries[index].url;
        },
        replaceState(state, _title, url) {
            replaceCalls++;
            entries[index] = { state, url: new URL(url, location.href).href };
            location.href = entries[index].url;
        },
    };
    const mount = (name, signal) => {
        mounts.push(name);
        signal.addEventListener('abort', () => unmounts.push(name), { once: true });
    };
    const window = {
        scrollX: 0, scrollY: 0,
        scrollTo(x, y) { this.scrollX = x; this.scrollY = y; },
        addEventListener: (event, fn) => listen('window', event, fn),
        WattpilotShell: shell,
        WattpilotDashboard: (signal) => { mount('dashboard', signal); return () => true; },
        WattpilotChartPage: (signal) => mount('charts', signal),
        WattpilotSettings: (signal) => mount('settings', signal),
        WattpilotFreshness: (signal) => mount('freshness', signal),
        WattpilotLocal: { get: () => ({ scope: 'test-scope' }) },
    };
    runInNewContext(script, {
        document, window, location, history, URL, URLSearchParams, AbortController, AbortSignal,
        FormData: class {
            constructor(form) { this.entries = form.entries; }
            [Symbol.iterator]() { return this.entries[Symbol.iterator](); }
        },
        requestAnimationFrame: (fn) => { queueMicrotask(fn); return 1; },
        console: { warn: (...args) => warnings.push(args) },
        DOMParser: class {
            parseFromString(text) {
                const data = JSON.parse(text);
                const next = data.page ? screen(data.page, data.invalidData, data.offline) : null;
                return {
                    title: `${data.page} title`,
                    querySelector: (selector) => selector === 'main[data-page]' ? next : { content: data.version || '7' },
                    getElementById: () => data.public ? null : {},
                };
            }
        },
        fetch: async (url, options) => {
            requests.push({ url, options });
            assert.ok(responses.length, 'unexpected page fetch');
            const result = await responses.shift();
            if (result instanceof Error) throw result;
            return result;
        },
    });
    return {
        document, window, location, history, navigation, shell, notice, links, requests, warnings,
        assignments, mounts, unmounts, entries,
        get main() { return main; },
        get replaceCalls() { return replaceCalls; },
        navigate: window.WattpilotNavigation.navigate,
        click(url, options = {}, attributes = []) {
            const { target = '', ...eventOptions } = options;
            const link = { ...element(), href: new URL(url, origin).href, target };
            attributes.forEach((name) => link.setAttribute(name, ''));
            return dispatch('document', 'click', { button: 0, target: { closest: () => link }, ...eventOptions });
        },
        submit(entries) {
            const form = { matches: () => true, action: `${origin}/settings`, entries };
            const button = { disabled: false };
            dispatch('document', 'submit', { target: form, submitter: button });
            return button;
        },
        async back() {
            index--;
            location.href = entries[index].url;
            dispatch('window', 'popstate');
            await flush();
        },
        async forward() {
            index++;
            location.href = entries[index].url;
            dispatch('window', 'popstate');
            await flush();
        },
        async scroll(y) {
            window.scrollY = y;
            dispatch('window', 'scroll');
            await flush();
        },
    };
}

test('a slow screen switch keeps the outgoing screen and mounted shell until the response is ready', async () => {
    let finish;
    const page = browser([new Promise((resolve) => { finish = resolve; })]);
    const before = page.main;
    const shell = page.window.WattpilotShell;
    assert.equal(page.click('/charts').defaultPrevented, true);
    assert.equal(page.main, before);
    assert.equal(before.attributes.get('aria-busy'), 'true');
    assert.equal(page.location.pathname, '/dashboard');
    assert.equal(page.unmounts.length, 0);
    finish(response('charts'));
    await flush();
    assert.notEqual(page.main, before);
    assert.equal(page.main.dataset.page, 'charts');
    assert.equal(page.window.WattpilotShell, shell);
    assert.equal(page.navigation, page.document.getElementById('app-navigation'));
    assert.deepEqual(page.unmounts, ['dashboard']);
    assert.deepEqual(page.mounts, ['dashboard', 'charts']);
    assert.equal(page.document.title, 'charts title');
    assert.equal(page.document.activeElement, page.main.heading);
    assert.equal(page.links[1].attributes.get('aria-current'), 'page');
    assert.equal(page.main.attributes.get('aria-busy'), 'false');
    assert.equal(page.requests[0].options.cache, 'no-store');
    assert.equal(page.requests[0].options.headers['X-Wattpilot-Navigation'], '1');
    assert.deepEqual(page.assignments, []);
});

test('rapid navigation cancels stale responses, including a return to the current screen', async () => {
    let finish;
    const page = browser([new Promise((resolve) => { finish = resolve; }), response('settings')]);
    const first = page.navigate('/charts');
    await page.navigate('/settings');
    assert.equal(page.requests[0].options.signal.aborted, true);
    finish(response('charts'));
    await first;
    assert.equal(page.main.dataset.page, 'settings');
    assert.equal(page.location.pathname, '/settings');
    assert.deepEqual(page.mounts, ['dashboard', 'settings']);

    let release;
    const back = browser([new Promise((resolve) => { release = resolve; })]);
    const before = back.main;
    const pending = back.navigate('/charts');
    await back.navigate('/dashboard?date=2026-12');
    release(response('charts'));
    await pending;
    assert.equal(back.main, before);
    assert.equal(back.entries.length, 1);
});

test('failed or malformed navigation leaves the current screen, URL and lifecycle intact', async () => {
    for (const failure of [
        new TypeError('Network unavailable'), response('charts', {}, 503), response(null),
        response('settings'), response('charts', { invalidData: true }),
        new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
    ]) {
        const page = browser([failure]);
        const before = page.main;
        assert.equal(await page.navigate('/charts'), false);
        assert.equal(page.main, before);
        assert.equal(page.location.pathname, '/dashboard');
        assert.equal(page.entries.length, 1);
        assert.equal(page.notice.hidden, false);
        assert.match(page.notice.textContent, /current screen has been kept/);
        assert.equal(page.warnings.length, 1);
        assert.deepEqual(page.unmounts, []);
    }
});

test('unexpected redirects preserve the screen and incompatible shells use real navigation', async () => {
    const redirected = response('charts');
    Object.defineProperty(redirected, 'redirected', { value: true });
    for (const [incoming, target] of [
        [response('charts', {}, 401), '/charts'], [response('charts', {}, 403), '/charts'], [redirected, '/charts'],
        [response('charts', { version: '8' }), '/charts'], [response('info', { public: true }), '/info'],
    ]) {
        const page = browser([incoming]);
        const before = page.main;
        await page.navigate(target);
        assert.equal(page.main, before);
        assert.deepEqual(page.assignments, incoming.status === 401 || incoming.status === 403 || incoming.redirected ? [] : [origin + target]);
        assert.deepEqual(page.unmounts, []);
    }
});

test('legacy host sign-in is diagnosed without following a cross-origin redirect or submitting a key', async () => {
    const redirected = response('settings');
    Object.defineProperty(redirected, 'type', { value: 'opaqueredirect' });
    for (const incoming of [redirected, response('settings', {}, 401)]) {
        const page = browser([incoming]);
        const before = page.main;
        assert.equal(await page.navigate('/settings'), false);
        assert.equal(page.main, before);
        assert.equal(page.requests[0].options.redirect, 'manual');
        assert.equal(page.requests[0].options.method, 'GET');
        assert.match(page.notice.textContent, /host still requires sign-in.*hosting configuration/);
        assert.deepEqual(page.assignments, []);
    }
});
test('history restores screens and scroll without full navigation or intercepting month history', async () => {
    const page = browser([response('charts'), response('settings'), response('charts'), response('settings')]);
    const beforeScroll = page.replaceCalls;
    await page.scroll(310);
    assert.equal(page.replaceCalls, beforeScroll, 'scroll sampling must not exhaust Safari history limits');
    await page.navigate('/charts');
    await page.scroll(420);
    await page.navigate('/settings');
    await page.scroll(125);
    await page.back();
    assert.equal(page.main.dataset.page, 'charts');
    assert.equal(page.window.scrollY, 420);
    await page.forward();
    assert.equal(page.main.dataset.page, 'settings');
    assert.equal(page.window.scrollY, 125);
    assert.deepEqual(page.assignments, []);
    const dashboard = browser();
    dashboard.window.WattpilotNavigation.setURL('/dashboard?date=2026-11');
    await dashboard.back();
    assert.equal(dashboard.requests.length, 0, 'dashboard controller owns month restoration');
});

test('offline shell navigation uses already loaded local state without a second storage read', async () => {
    const page = browser([response('dashboard', { offline: true })], '/settings');
    page.window.WattpilotOfflineStorage = { read: () => assert.fail('state is owned by local-app') };
    const pending = page.navigate('/dashboard');
    await flush();
    assert.equal(await pending, true);
    assert.equal(page.main.dataset.page, 'dashboard');
});

test('background refresh cannot supersede a user navigation or reload an active settings tab', async () => {
    let finish;
    const page = browser([new Promise((resolve) => { finish = resolve; })]);
    const pending = page.navigate('/settings');
    assert.equal(await page.window.WattpilotNavigation.refresh(), null);
    finish(response('settings'));
    await pending;
    const formScreen = page.main;
    await page.navigate('/settings');
    assert.equal(page.main, formScreen);
    assert.equal(page.requests.length, 1);
});

test('downloads, auth, external links, modified clicks, and dashboard month controls are not captured', () => {
    const page = browser();
    for (const [url, options, attributes] of [
        ['/download?date=2026-12'], ['/.auth/login/aad'], ['/.auth/logout'], ['/refresh'],
        ['https://elsewhere.example/charts'], ['/charts', { ctrlKey: true }], ['/charts', { metaKey: true }],
        ['/charts', { shiftKey: true }], ['/charts', { altKey: true }], ['/charts', { button: 1 }],
        ['/charts', { target: '_blank' }], ['/charts', {}, ['download']],
        ['/dashboard?date=2026-11', {}, ['data-month']],
    ]) {
        assert.equal(page.click(url, options, attributes).defaultPrevented, false, url);
    }
    assert.equal(page.requests.length, 0);
});

test('navigation does not submit personal settings to a shared server form endpoint', () => {
    const page = browser([], '/settings');
    page.submit([['carModel', 'EV & test']]);
    assert.equal(page.requests.length, 0);
});
