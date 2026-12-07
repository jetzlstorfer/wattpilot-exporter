const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const context = {};
runInNewContext(readFileSync(path.join(__dirname, '..', 'static', 'sync-status.js'), 'utf8'), context);
const { derive } = context.WattpilotSyncStatus;
const now = Date.parse('2026-12-06T12:00:00Z');
const snapshot = {
    dataUpdatedAt: '2026-12-06T11:50:00Z',
    dataExpiresAt: '2026-12-06T12:20:00Z',
};
const current = { snapshot, now, online: true, verified: true, refreshState: 'idle' };

for (const [name, inputs, state, icon] of [
    ['verified data inside its TTL', {}, 'up-to-date', 'current'],
    ['a request in progress', { busy: true }, 'syncing', 'syncing'],
    ['a background check retains verified fresh status', { busy: true, checking: true }, 'up-to-date', 'current'],
    ['initial freshness is unknown, not a sync failure', { snapshot: null, verified: false, checking: true }, 'checking', 'pending'],
    ['a background check of an unverified saved copy', { busy: true, checking: true, verified: false }, 'checking', 'pending'],
    ['a background check does not hide expired data', { busy: true, checking: true, now: Date.parse(snapshot.dataExpiresAt) }, 'outdated', 'attention'],
    ['an actual upstream refresh remains visible during a check', { busy: true, checking: true, refreshState: 'refreshing' }, 'syncing', 'syncing'],
    ['a failed background check remains visible', { checking: true, error: 'Server unavailable' }, 'needs-sync', 'attention'],
    ['upstream refresh still in progress after the snapshot request completes', { refreshState: 'refreshing' }, 'syncing', 'syncing'],
    ['successfully downloading an expired snapshot', { now: Date.parse(snapshot.dataExpiresAt) }, 'outdated', 'attention'],
    ['a saved copy not yet checked online', { verified: false }, 'needs-sync', 'pending'],
    ['a failed sync is not a success even when the saved data is recent', { error: 'Server unavailable' }, 'needs-sync', 'attention'],
    ['a failed upstream refresh is not a successful sync', { refreshState: 'failed' }, 'needs-sync', 'attention'],
    ['upstream fallback data is not fresh', { snapshot: { ...snapshot, dataFallback: true } }, 'outdated', 'attention'],
    ['offline overrides a pending request', { online: false, busy: true }, 'needs-sync', 'offline'],
    ['offline overrides an initial freshness check', { online: false, checking: true, snapshot: null }, 'needs-sync', 'offline'],
    ['offline data past its TTL stays outdated', { online: false, now: Date.parse(snapshot.dataExpiresAt) }, 'outdated', 'offline'],
    ['no saved data', { snapshot: null }, 'needs-sync', 'pending'],
    ['legacy snapshots without expiry metadata', { snapshot: { dataUpdatedAt: snapshot.dataUpdatedAt } }, 'needs-sync', 'pending'],
    ['an invalid update timestamp', { snapshot: { ...snapshot, dataUpdatedAt: 'invalid' } }, 'needs-sync', 'pending'],
    ['a future update timestamp', { now: Date.parse('2026-12-06T11:40:00Z') }, 'needs-sync', 'pending'],
    ['a cleared offline copy stays paused', { paused: true }, 'needs-sync', 'pending'],
]) {
    test(name, () => {
        const actual = derive({ ...current, ...inputs });
        assert.equal(actual.state, state);
        assert.equal(actual.icon, icon);
        assert.ok(actual.label && actual.label !== 'Needs sync');
        assert.doesNotMatch(actual.detail, /choose sync|sync to /i);
        assert.ok(actual.detail);
    });
}

test('freshness uses the server-configured expiry rather than a fixed browser interval', () => {
    const shortTTL = { ...snapshot, dataExpiresAt: '2026-12-06T11:55:00Z' };
    assert.equal(derive({ ...current, snapshot: shortTTL }).state, 'outdated');
    assert.equal(derive({ ...current, now: Date.parse(snapshot.dataExpiresAt) - 1 }).state, 'up-to-date');
});
