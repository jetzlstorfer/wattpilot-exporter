(function (root) {
    function derive({ snapshot, online, busy, checking, verified, refreshState, error, paused, now = Date.now() }) {
        const updated = Date.parse(snapshot?.dataUpdatedAt);
        const expires = Date.parse(snapshot?.dataExpiresAt);
        const hasData = !!snapshot && !snapshot.error;
        const knownAge = Number.isFinite(updated) && Number.isFinite(expires) && expires > updated;
        const outdated = hasData && (snapshot.dataFallback || (knownAge && now >= expires));
        let state = "needs-sync";
        let icon = "pending";
        let label = "Needs sync";
        let detail = hasData ? "Check for newer charging data." : "Sync to load this month's charging data.";

        if (!online) {
            state = outdated ? "outdated" : "needs-sync";
            icon = "offline";
            label = outdated ? "Outdated" : "Needs sync";
            detail = hasData ? "Offline. Showing saved data; reconnect to check for updates." : "Offline. This month is not saved on this device.";
        } else if (paused) {
            detail = "Offline copy cleared. Choose Sync now to save it again.";
        } else if ((busy && !checking) || refreshState === "refreshing") {
            state = "syncing";
            icon = "syncing";
            label = "Syncing";
            detail = hasData ? "Checking for updates. Your saved data stays visible." : "Fetching your charging data.";
        } else if (error || refreshState === "failed" || snapshot?.dataFallback) {
            state = outdated ? "outdated" : "needs-sync";
            icon = "attention";
            label = outdated ? "Outdated" : "Needs sync";
            detail = error || "Live refresh failed. Saved data is still available; try Sync now.";
        } else if (outdated) {
            state = "outdated";
            icon = "attention";
            label = "Outdated";
            detail = "This snapshot has passed its refresh interval. Sync to update it.";
        } else if (hasData && knownAge && now >= updated && verified) {
            state = "up-to-date";
            icon = "current";
            label = "Up to date";
            detail = "Latest available charging data. New updates sync automatically.";
        } else if (checking) {
            state = "checking";
            label = "Checking";
            detail = "Checking the latest charging data.";
        } else if (hasData && !knownAge) {
            detail = "The age of this saved copy is unknown. Sync to check its freshness.";
        }
        return { state, icon, label, detail };
    }

    root.WattpilotSyncStatus = { derive };
})(globalThis);
