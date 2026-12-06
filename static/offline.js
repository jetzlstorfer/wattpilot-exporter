(function () {
    const databaseName = "wattpilot-offline-v1";
    let requestedMonth = new URLSearchParams(location.search).get("date");
    const status = document.getElementById("sync-status");
    const notice = document.getElementById("notice");
    const select = document.getElementById("month-select");
    const emptyState = document.getElementById("empty-state");
    const dashboard = document.getElementById("dashboard");
    const number = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    let activeSnapshot;
    let snapshots = [];
    let syncTask;
    let syncController;
    let syncEnabled = true;
    let retryDelay = 60_000;
    let retryTimer;

    function openDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(databaseName, 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore("snapshots", { keyPath: "key" });
                request.result.createObjectStore("metadata", { keyPath: "key" });
            };
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    function readSnapshots(database) {
        return new Promise((resolve, reject) => {
            const transaction = database.transaction(["snapshots", "metadata"], "readonly");
            const entries = transaction.objectStore("snapshots").getAll();
            const scope = transaction.objectStore("metadata").get("activeScope");
            transaction.oncomplete = () => resolve({
                values: entries.result || [],
                scope: scope.result?.value,
            });
            transaction.onerror = () => reject(transaction.error);
        });
    }

    function saveSnapshot(snapshot) {
        return openDatabase().then((database) => new Promise((resolve, reject) => {
            const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
            const snapshotsStore = transaction.objectStore("snapshots");
            const metadataStore = transaction.objectStore("metadata");
            const scopeRequest = metadataStore.get("activeScope");
            scopeRequest.onsuccess = () => {
                if (scopeRequest.result && scopeRequest.result.value !== snapshot.cacheScope) snapshotsStore.clear();
                const key = `${snapshot.cacheScope}:${snapshot.date}`;
                const existing = snapshotsStore.get(key);
                existing.onsuccess = () => {
                    if (existing.result?.dataUpdatedAt > snapshot.dataUpdatedAt) return;
                    snapshotsStore.put({ ...snapshot, key });
                    metadataStore.put({ key: "activeScope", value: snapshot.cacheScope });
                };
            };
            transaction.oncomplete = () => { database.close(); resolve(); };
            transaction.onerror = () => { database.close(); reject(transaction.error); };
        }));
    }

    function setText(id, value) {
        document.getElementById(id).textContent = value;
    }

    function render(snapshot) {
        activeSnapshot = snapshot;
        if (!snapshot) {
            dashboard.hidden = true;
            emptyState.hidden = false;
            select.disabled = true;
            return;
        }

        dashboard.hidden = false;
        emptyState.hidden = true;
        setText("month-title", snapshot.formattedDate || snapshot.date);
        setText("energy", number.format(snapshot.totalEnergy || 0));
        setText("cost", number.format(snapshot.totalPrice || 0));
        setText("margin", number.format(snapshot.totalMargin || 0));
        setText("count", String(snapshot.chargingSessions || 0));
        setText("updated-at", snapshot.dataUpdatedLabel
            ? `Snapshot updated ${snapshot.dataUpdatedLabel}`
            : "Snapshot update time unavailable");
        const company = document.getElementById("company-card");
        company.hidden = !snapshot.chargingSessions;
        setText("company-total", `€ ${number.format(snapshot.totalPrice || 0)}`);
        const sessions = document.getElementById("sessions");
        sessions.replaceChildren();
        for (const session of snapshot.sessions || []) {
            const item = document.createElement("li");
            item.textContent = `${session.endTime}: ${number.format(session.energy)} kWh · €${number.format(session.price)}`;
            sessions.append(item);
        }
        document.getElementById("full-dashboard").href = `/?date=${encodeURIComponent(snapshot.date)}`;
        if (snapshot.error || snapshot.dataFallback) {
            notice.hidden = false;
            notice.textContent = snapshot.error || "Showing saved charging data; a newer snapshot is not available yet.";
        } else {
            notice.hidden = true;
        }
    }

    function renderMonthOptions() {
        const current = activeSnapshot?.date;
        select.replaceChildren();
        for (const snapshot of [...snapshots].sort((a, b) => b.date.localeCompare(a.date))) {
            const option = document.createElement("option");
            option.value = snapshot.date;
            option.textContent = snapshot.formattedDate || snapshot.date;
            select.append(option);
        }
        select.disabled = snapshots.length === 0;
        if (current) select.value = current;
    }

    async function loadLocalSnapshot() {
        const database = await openDatabase();
        try {
            const local = await readSnapshots(database);
            snapshots = local.scope ? local.values.filter((item) => item.cacheScope === local.scope) : [];
        } finally {
            database.close();
        }
        const wanted = snapshots.find((item) => item.date === requestedMonth);
        const latest = [...snapshots].sort((a, b) => b.dataUpdatedAt.localeCompare(a.dataUpdatedAt))[0];
        render(wanted || latest);
        renderMonthOptions();
    }

    function showOfflineStatus() {
        status.textContent = activeSnapshot
            ? `Offline · showing data from ${activeSnapshot.dataUpdatedLabel || "the last saved snapshot"}`
            : "Waiting for a connection to load Wattpilot.";
    }

    function sync() {
        if (syncTask) return syncTask;
        if (!syncEnabled || document.hidden) return Promise.resolve();
        if (!navigator.onLine) {
            showOfflineStatus();
            return Promise.resolve();
        }
        syncTask = fetchSnapshot().finally(() => { syncTask = undefined; });
        return syncTask;
    }

    async function fetchSnapshot() {
        syncController = new AbortController();
        status.textContent = "Syncing in the background…";
        try {
            const url = requestedMonth ? `/offline-snapshot?date=${encodeURIComponent(requestedMonth)}` : "/offline-snapshot";
            const response = await fetch(url, {
                cache: "no-store",
                credentials: "same-origin",
                signal: AbortSignal.any([syncController.signal, AbortSignal.timeout(10000)]),
            });
            if (!response.ok) throw new Error(`Snapshot request returned HTTP ${response.status}`);
            const snapshot = await response.json();
            if (snapshot.error) {
                notice.hidden = false;
                notice.textContent = snapshot.error;
                throw new Error(snapshot.error);
            }
            await saveSnapshot(snapshot);
            snapshots = snapshots.filter((item) => item.cacheScope === snapshot.cacheScope && item.date !== snapshot.date);
            snapshots.push(snapshot);
            render(snapshot);
            renderMonthOptions();
            const refreshing = response.headers.get("X-Wattpilot-Refresh-Status") === "refreshing";
            status.textContent = refreshing
                ? "Showing saved data · refreshing in the background…"
                : snapshot.dataFallback
                    ? `Saved data · updated ${snapshot.dataUpdatedLabel || "earlier"}`
                    : `Synced · ${snapshot.dataUpdatedLabel || "snapshot time unavailable"}`;
            retryDelay = refreshing ? 1_000 : 60_000;
        } catch (error) {
            if (!syncEnabled) return;
            console.warn("Unable to sync the dashboard snapshot", error);
            if (!navigator.onLine) {
                showOfflineStatus();
            } else {
                status.textContent = activeSnapshot
                    ? "Unable to sync · showing the last saved dashboard."
                    : "Unable to sync · retrying when the server is available.";
            }
            retryDelay = 5_000;
        } finally {
            syncController = undefined;
            clearTimeout(retryTimer);
            if (syncEnabled && !document.hidden) retryTimer = window.setTimeout(() => void sync(), retryDelay);
        }
    }

    select.addEventListener("change", () => {
        const snapshot = snapshots.find((item) => item.date === select.value);
        if (!snapshot) return;
        requestedMonth = snapshot.date;
        history.replaceState(null, "", `/?date=${encodeURIComponent(snapshot.date)}`);
        render(snapshot);
        renderMonthOptions();
        void sync();
    });
    const syncButton = document.getElementById("sync-now");
    syncButton.addEventListener("click", () => {
        syncEnabled = true;
        void sync();
    });
    document.getElementById("clear-data").addEventListener("click", async () => {
        if (!window.confirm("Clear the saved dashboard data from this device?")) return;
        syncEnabled = false;
        syncButton.disabled = true;
        clearTimeout(retryTimer);
        syncController?.abort();
        status.textContent = "Clearing the offline copy…";
        try {
            await syncTask;
            const database = await openDatabase();
            try {
                await new Promise((resolve, reject) => {
                    const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
                    transaction.objectStore("snapshots").clear();
                    transaction.objectStore("metadata").clear();
                    transaction.oncomplete = resolve;
                    transaction.onerror = () => reject(transaction.error);
                });
            } finally {
                database.close();
            }
            snapshots = [];
            render(null);
            renderMonthOptions();
            notice.hidden = true;
            status.textContent = "Offline copy cleared. Use Sync now to save it again.";
        } catch (error) {
            console.warn("Unable to clear the offline dashboard", error);
            status.textContent = "Unable to clear the offline copy. Please try again.";
        } finally {
            syncButton.disabled = false;
        }
    });

    window.addEventListener("online", () => void sync());
    window.addEventListener("offline", () => {
        if (syncEnabled) showOfflineStatus();
    });
    window.addEventListener("focus", () => void sync());
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void sync();
    });
    void loadLocalSnapshot().then(() => void sync()).catch(() => {
        emptyState.hidden = false;
        status.textContent = "Local dashboard storage is unavailable.";
    });
})();
