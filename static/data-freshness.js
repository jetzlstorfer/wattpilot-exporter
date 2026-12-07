window.WattpilotFreshness = function (signal) {
    const snapshot = document.getElementById('data-freshness');
    const shell = window.WattpilotShell;
    if (!snapshot && !shell) return;
    const warning = document.getElementById('data-fallback-warning');

    // Compare against the snapshot actually rendered, not a later status read:
    // a background refresh can finish while the server is rendering the page.
    const renderedAt = snapshot?.dataset.updatedAt;
    let timer;
    let checking = false;

    async function check(force = false) {
        clearTimeout(timer);
        if (signal.aborted || document.hidden || checking || !navigator.onLine) return;
        checking = true;
        shell?.updateSync({ busy: true, checking: !force, error: '', canSync: true, paused: false, clearing: false });
        let delay = 30000;
        try {
            if (force) {
                const refreshed = await fetch('/refresh', {
                    method: 'POST', cache: 'no-store', credentials: 'same-origin',
                    signal: AbortSignal.any([signal, AbortSignal.timeout(40000)]),
                });
                if (signal.aborted) return;
                if (refreshed.status === 401 || refreshed.status === 403 || refreshed.redirected) {
                    throw new Error('Sign in again to sync. Your displayed data has been kept.');
                }
                if (refreshed.status !== 204) throw new Error('Live refresh failed. Your displayed data has been kept; try Sync now again.');
            }
            const response = await fetch('/data-status', {
                cache: 'no-store',
                credentials: 'same-origin',
                signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
            });
            if (signal.aborted) return;
            if (response.status === 401 || response.status === 403 || response.redirected) {
                throw new Error('Sign in again to sync. Your displayed data has been kept.');
            }
            if (response.status !== 204) {
                throw new Error(`Freshness check returned HTTP ${response.status}`);
            }
            const updatedAt = response.headers.get('X-Wattpilot-Data-Updated-At');
            // Only refresh screens that render charging data, never an unsaved settings form.
            if (snapshot && updatedAt && updatedAt !== renderedAt) {
                const refreshed = await window.WattpilotNavigation.refresh();
                if (refreshed === false && !signal.aborted) {
                    throw new Error('New charging data is available, but this screen could not be updated. Your displayed data has been kept.');
                }
                return;
            }
            const state = response.headers.get('X-Wattpilot-Refresh-Status');
            const updated = new Date(updatedAt);
            shell?.updateSync({
                snapshot: updatedAt ? {
                    dataUpdatedAt: updatedAt,
                    dataExpiresAt: response.headers.get('X-Wattpilot-Data-Expires-At'),
                    dataUpdatedLabel: Number.isFinite(updated.getTime())
                        ? `${updated.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`
                        : '',
                    dataFallback: state === 'failed',
                } : null,
                verified: true, refreshState: state, error: '',
            });
            if (state === 'refreshing') {
                delay = 1000;
            } else if (state === 'failed') {
                if (warning) warning.hidden = false;
                console.warn('Charging data refresh failed; keeping cached data and retrying automatically.');
            }
        } catch (error) {
            if (signal.aborted) return;
            console.warn('Unable to check charging data freshness', error);
            shell?.updateSync({
                verified: false, refreshState: 'failed',
                error: error.name === 'TimeoutError' || error.name === 'TypeError'
                    ? 'The server could not be reached. Your displayed data has been kept; retry when connected.'
                    : error.message,
            });
        } finally {
            checking = false;
            if (!signal.aborted) {
                shell?.updateSync({ busy: false, checking: false });
                if (!document.hidden && navigator.onLine) timer = setTimeout(() => check(), delay);
            }
        }
    }

    document.addEventListener('visibilitychange', () => check(), { signal });
    window.addEventListener('pageshow', () => check(), { signal });
    window.addEventListener('online', () => check(), { signal });
    window.addEventListener('offline', () => clearTimeout(timer), { signal });
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    if (shell) document.getElementById('sync-now').addEventListener('click', () => check(true), { signal });
    check();
};
