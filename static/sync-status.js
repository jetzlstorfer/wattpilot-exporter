(function (root) {
    function derive({ snapshot, online, busy, checking, verified, refreshState, error, paused, canSync, pendingCalculation, now = Date.now() }) {
        const updated = Date.parse(snapshot?.dataUpdatedAt);
        const expires = Date.parse(snapshot?.dataExpiresAt);
        const hasData = !!snapshot && !snapshot.error;
        const knownAge = Number.isFinite(updated) && Number.isFinite(expires) && expires > updated;
        const outdated = hasData && (snapshot.dataFallback || (knownAge && now >= expires));
        let state = "needs-sync";
        let icon = "pending";
        let label = hasData ? "Saved locally" : canSync ? "Waiting" : "Not connected";
        let detail = canSync ? "This month updates automatically." : "No export key is connected on this device.";

        if (!online) {
            state = outdated ? "outdated" : "needs-sync";
            icon = "offline";
            label = "Offline";
            detail = hasData ? "Offline. Showing saved data." : "Offline. This month is not saved on this device.";
        } else if (paused) {
            detail = "The offline copy was cleared.";
        } else if ((busy && !checking) || refreshState === "refreshing") {
            state = "syncing";
            icon = "syncing";
            label = "Syncing";
            detail = hasData ? "Checking for updates. Your saved data stays visible." : "Fetching your charging data.";
        } else if (error || refreshState === "failed" || snapshot?.dataFallback) {
            state = outdated ? "outdated" : "needs-sync";
            icon = "attention";
            label = "Update unavailable";
            detail = error || "The update failed. Saved data is still available.";
        } else if (pendingCalculation) {
            label = "Saved locally";
            detail = "Saved views update automatically when recalculation completes.";
        } else if (outdated) {
            state = "outdated";
            icon = "attention";
            label = "Saved locally";
            detail = canSync ? "Showing saved data until the automatic refresh completes." : "Showing saved data from this device.";
        } else if (hasData && knownAge && now >= updated && verified) {
            state = "up-to-date";
            icon = "current";
            label = "Up to date";
            detail = "This month's charging data is up to date. Updates sync automatically.";
        } else if (checking) {
            state = "checking";
            label = "Checking";
            detail = "Checking the latest charging data.";
        } else if (hasData && !knownAge) {
            detail = canSync ? "Showing saved data while waiting for the automatic check." : "Showing saved data without a connected export key.";
        }
        return { state, icon, label, detail };
    }

    root.WattpilotSyncStatus = { derive };
})(globalThis);
