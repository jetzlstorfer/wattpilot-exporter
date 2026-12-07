const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const script = readFileSync(path.join(__dirname, '..', 'static', 'app-shell.js'), 'utf8');
const shellTemplate = readFileSync(path.join(__dirname, '..', 'templates', 'app-shell.html'), 'utf8');

test('initial theme honors the saved preference before the page is painted', () => {
    const initialTheme = shellTemplate.match(/{{ define "initial-theme" }}\s*<script>([\s\S]*?)<\/script>/)[1];
    for (const [stored, prefersDark, expectedDark] of [
        ['dark', false, true],
        ['light', true, false],
        [null, true, true],
        [null, false, false],
    ]) {
        const classes = new Set();
        runInNewContext(initialTheme, {
            localStorage: { getItem: () => stored },
            window: { matchMedia: () => ({ matches: prefersDark }) },
            document: { documentElement: { classList: classes } },
        });
        assert.equal(classes.has('dark'), expectedDark, `stored=${stored}, prefersDark=${prefersDark}`);
    }
});

function browser(online) {
    const elements = new Map();
    const attributes = new Map([['title', 'Download monthly report as Excel']]);
    const link = {
        getAttribute: (name) => attributes.get(name) ?? null,
        setAttribute: (name, value) => attributes.set(name, value),
        removeAttribute: (name) => attributes.delete(name),
        set title(value) { attributes.set('title', value); },
    };
    const navigator = { onLine: online };
    const window = {
        addEventListener() {},
        WattpilotSyncStatus: { derive: () => ({ state: 'checking', label: 'Checking', detail: '', icon: 'needs-sync' }) },
    };
    runInNewContext(script, {
        navigator, window, setInterval() {},
        ResizeObserver: class { observe() {} },
        document: {
            documentElement: { style: { setProperty() {} } },
            addEventListener() {},
            querySelector: () => ({ getBoundingClientRect: () => ({ bottom: 64 }) }),
            querySelectorAll: () => [link],
            getElementById(id) {
                if (!elements.has(id)) elements.set(id, {
                    dataset: {}, textContent: '', setAttribute() {}, addEventListener() {}, showPopover() {},
                });
                return elements.get(id);
            },
        },
    });
    return { attributes, navigator, shell: window.WattpilotShell };
}

test('initial and repeated online checks leave server-rendered download markup untouched', () => {
    const page = browser(true);
    assert.deepEqual([...page.attributes], [['title', 'Download monthly report as Excel']]);
    page.shell.updateSync({ busy: true, checking: true });
    page.shell.updateSync({ busy: false, checking: false });
    assert.deepEqual([...page.attributes], [['title', 'Download monthly report as Excel']]);
});

test('offline-only link changes are removed when the connection returns', () => {
    const page = browser(false);
    assert.equal(page.attributes.get('aria-disabled'), 'true');
    assert.equal(page.attributes.get('title'), 'Available when connected');
    page.navigator.onLine = true;
    page.shell.updateSync();
    assert.equal(page.attributes.has('aria-disabled'), false);
    assert.equal(page.attributes.has('title'), false);
});
