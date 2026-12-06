(function () {
    const initial = JSON.parse(document.getElementById("dashboard-data").textContent);
    const content = document.getElementById("dashboard-content");
    const panel = document.getElementById("sync-panel");
    const syncButton = document.getElementById("sync-now");
    const clearButton = document.getElementById("clear-data");
    const dateQuery = new URLSearchParams(location.search).get("date");
    const currentMonth = () => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    };
    const validMonth = (month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
    const monthLabel = (month) => validMonth(month)
        ? new Date(`${month}-01T12:00:00`).toLocaleDateString("en", { month: "long", year: "numeric" })
        : "Monthly overview";
    let requestedMonth = dateQuery || initial.date || currentMonth();
    let activeSnapshot = !initial.offlineShell && initial.dataUpdatedAt && !initial.error
        ? { ...initial, viewVersion: 2, markup: content.innerHTML }
        : null;
    let snapshots = [];
    let verified = !!activeSnapshot;
    let refreshState = initial.refreshState || "idle";
    let error = initial.error || "";
    let syncEnabled = true;
    let busy = false;
    let clearing = false;
    let syncTask;
    let controller;
    let timer;
    let generation = 0;

    function setText(id, value) {
        const element = document.getElementById(id);
        if (element && element.textContent !== value) element.textContent = value;
    }

    function deviceNotice(message) {
        setText("device-notice", message);
        document.getElementById("device-notice").hidden = !message;
    }

    function updateStatus() {
        const online = navigator.onLine;
        const view = window.WattpilotSyncStatus.derive({
            snapshot: activeSnapshot, online, busy, verified, refreshState, error, paused: !syncEnabled,
        });
        panel.dataset.state = view.state;
        panel.dataset.connection = online ? "online" : "offline";
        panel.setAttribute("aria-busy", String(view.state === "syncing"));
        document.getElementById("sync-glyph").setAttribute("href", `/static/sync-icons.svg#${view.icon}`);
        setText("sync-status", clearing ? "Clearing offline copy" : view.label);
        setText("sync-detail", view.detail);
        const updated = activeSnapshot?.dataUpdatedLabel;
        setText("sync-updated", updated ? `Data updated ${updated}` : "Data update time not yet known");
        setText("connection-status", online ? "Online" : "Offline");
        syncButton.disabled = !online || busy || clearing || refreshState === "refreshing" || !validMonth(requestedMonth);
        syncButton.textContent = view.state === "syncing" ? "Syncing..." : "Sync now";
        clearButton.disabled = clearing;
        for (const link of document.querySelectorAll("[data-online-only]")) {
            link.setAttribute("aria-disabled", String(!online));
            if (!online) link.title = "Available when connected";
            else link.removeAttribute("title");
        }
        for (const note of document.querySelectorAll(".saved-forecast-note")) {
            note.hidden = online && verified && !error;
            note.textContent = online
                ? "Showing the last saved forecast while checking for updates."
                : "Saved forecast, not live weather. Reconnect to update it.";
        }
    }

    function openDatabase() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open("wattpilot-offline-v1", 1);
            request.onupgradeneeded = () => {
                request.result.createObjectStore("snapshots", { keyPath: "key" });
                request.result.createObjectStore("metadata", { keyPath: "key" });
            };
            request.onsuccess = () => {
                request.result.onversionchange = () => request.result.close();
                resolve(request.result);
            };
            request.onerror = () => reject(request.error);
            request.onblocked = () => reject(new Error("Local storage is blocked by another tab."));
        });
    }

    async function readSnapshots() {
        const database = await openDatabase();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = database.transaction(["snapshots", "metadata"], "readonly");
                const entries = transaction.objectStore("snapshots").getAll();
                const scope = transaction.objectStore("metadata").get("activeScope");
                transaction.oncomplete = () => resolve((entries.result || [])
                    .filter((item) => item.cacheScope === scope.result?.value));
                transaction.onabort = transaction.onerror = () => reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    async function saveSnapshot(snapshot, scope = snapshot.cacheScope) {
        const database = await openDatabase();
        try {
            return await new Promise((resolve, reject) => {
                const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
                const store = transaction.objectStore("snapshots");
                const metadata = transaction.objectStore("metadata");
                const activeScope = metadata.get("activeScope");
                let saved = snapshot;
                activeScope.onsuccess = () => {
                    if (activeScope.result?.value !== scope) store.clear();
                    metadata.put({ key: "activeScope", value: scope });
                    if (!snapshot) return;
                    const key = `${scope}:${snapshot.date}`;
                    const existing = store.get(key);
                    existing.onsuccess = () => {
                        if (Date.parse(existing.result?.dataUpdatedAt) > Date.parse(snapshot.dataUpdatedAt)) {
                            saved = existing.result;
                        } else {
                            store.put({ ...snapshot, key });
                        }
                    };
                };
                transaction.oncomplete = () => resolve(saved);
                transaction.onabort = transaction.onerror = () => reject(transaction.error);
            });
        } finally {
            database.close();
        }
    }

    function renderMonthOptions() {
        const select = document.getElementById("month-select");
        const months = new Set(snapshots.map((snapshot) => snapshot.date).filter(validMonth));
        if (validMonth(requestedMonth)) months.add(requestedMonth);
        const date = new Date(`${currentMonth()}-01T12:00:00`);
        while (date >= new Date("2024-06-01T12:00:00")) {
            months.add(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
            date.setMonth(date.getMonth() - 1);
        }
        select.replaceChildren();
        for (const month of [...months].sort().reverse()) {
            const option = document.createElement("option");
            option.value = month;
            const saved = snapshots.some((snapshot) => snapshot.date === month) || activeSnapshot?.date === month;
            option.textContent = `${monthLabel(month)}${!navigator.onLine && !saved ? " (not saved)" : ""}`;
            select.append(option);
        }
        select.value = requestedMonth;
    }

    // Older installations have structured snapshots but no shared-template fragment.
    function renderLegacy(snapshot) {
        const hasData = !!snapshot;
        const number = (value) => Number(value || 0).toFixed(2);
        document.getElementById("dashboard").hidden = !hasData;
        document.getElementById("empty-state").hidden = hasData;
        setText("month-title", snapshot?.formattedDate || monthLabel(requestedMonth));
        setText("energy", number(snapshot?.totalEnergy));
        setText("cost", number(snapshot?.totalPrice));
        setText("margin", number(snapshot?.totalMargin));
        setText("count", String(snapshot?.chargingSessions || 0));
        setText("company-total", `€ ${number(snapshot?.totalPrice)}`);
        setText("company-description", `Amount to invoice your employer for ${snapshot?.formattedDate || monthLabel(requestedMonth)}`);
        setText("latest-session", snapshot?.latestSession || "");
        document.getElementById("company-card").hidden = !snapshot?.chargingSessions;
        document.getElementById("sessions-card").hidden = !snapshot?.sessions?.length;
        document.getElementById("latest-session-card").hidden = !snapshot?.latestSession || snapshot.isCharging;
        document.getElementById("charging-banner").hidden = !(snapshot?.isCurrentMonth && snapshot.isCharging);
        document.getElementById("forecast-panel").hidden = true;
        const warning = document.getElementById("data-fallback-warning");
        if (warning) warning.hidden = !snapshot?.dataFallback;
        for (const [id, month] of [["prev-month", snapshot?.prevMonth], ["next-month", snapshot?.nextMonth]]) {
            const link = document.getElementById(id);
            link.hidden = !month;
            link.dataset.month = month || "";
            link.href = `?date=${encodeURIComponent(month || "")}`;
            link.textContent = id === "prev-month" ? `← ${month}` : `${month} →`;
        }
        document.getElementById("download-month").href = `/download?date=${encodeURIComponent(requestedMonth)}`;
    }

    function render(snapshot) {
        const sameContent = snapshot?.viewVersion === 2 && snapshot.markup && activeSnapshot?.markup === snapshot.markup;
        const sameCharts = sameContent &&
            JSON.stringify(activeSnapshot.sessions) === JSON.stringify(snapshot.sessions) &&
            JSON.stringify(activeSnapshot.forecast?.Hours) === JSON.stringify(snapshot.forecast?.Hours);
        const focusedID = content.contains(document.activeElement) ? document.activeElement.id : "";
        activeSnapshot = snapshot;
        if (!sameContent && snapshot?.viewVersion === 2 && snapshot.markup) {
            window.WattpilotCharts.clear();
            // Only our same-origin html/template output is saved here, never upstream HTML.
            const fragment = document.createElement("template");
            fragment.innerHTML = snapshot.markup;
            content.replaceChildren(fragment.content);
        } else if (!sameContent) {
            renderLegacy(snapshot);
        }
        renderMonthOptions();
        if (!sameCharts) window.WattpilotCharts.render(snapshot);
        if (focusedID) document.getElementById(focusedID)?.focus({ preventScroll: true });
        updateStatus();
    }

    function cancelSync() {
        generation++;
        clearTimeout(timer);
        controller?.abort();
        busy = false;
        refreshState = "idle";
        const pending = syncTask;
        syncTask = undefined;
        return pending;
    }

    async function fetchSnapshot(force, currentGeneration) {
        const requestController = new AbortController();
        controller = requestController;
        let delay = 30_000;
        try {
            if (force) {
                const response = await fetch("/refresh", {
                    method: "POST", cache: "no-store", credentials: "same-origin",
                    signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(40_000)]),
                });
                if (response.status === 401 || response.status === 403 || response.redirected) {
                    throw new Error("Sign in again to sync. Your saved data is still available on this device.");
                }
                if (response.status !== 204) throw new Error("Live refresh failed. Your saved data has been kept; try Sync now again.");
            }
            const response = await fetch(`/offline-snapshot?date=${encodeURIComponent(requestedMonth)}`, {
                cache: "no-store", credentials: "same-origin",
                signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(10_000)]),
            });
            if (response.status === 401 || response.status === 403 || response.redirected) {
                throw new Error("Sign in again to sync. Your saved data is still available on this device.");
            }
            if (!response.ok) throw new Error(`The server could not sync (HTTP ${response.status}). Your saved data has been kept.`);
            if (!response.headers.get("Content-Type")?.includes("application/json")) {
                throw new Error("The server did not return dashboard data. Sign in again or try Sync now.");
            }
            const snapshot = await response.json();
            if (!snapshot || typeof snapshot.cacheScope !== "string" || !snapshot.cacheScope ||
                snapshot.date !== requestedMonth || !validMonth(snapshot.date)) {
                throw new Error("The server returned an invalid snapshot. Your saved data has been kept.");
            }
            if (!syncEnabled || currentGeneration !== generation) return;
            const previousScope = activeSnapshot?.cacheScope || snapshots[0]?.cacheScope;
            if (previousScope && previousScope !== snapshot.cacheScope) {
                snapshots = [];
                verified = false;
                render(null);
                await saveSnapshot(null, snapshot.cacheScope);
            }
            if (!syncEnabled || currentGeneration !== generation) return;
            if (snapshot.error) throw new Error(snapshot.error);
            let saved = snapshot;
            try {
                saved = await saveSnapshot(snapshot);
                deviceNotice("");
            } catch (storageError) {
                console.warn("Unable to save the offline dashboard", storageError);
                deviceNotice("Data is loaded, but could not be saved on this device. Offline access may be unavailable.");
            }
            if (!syncEnabled || currentGeneration !== generation) return;
            snapshots = snapshots.filter((item) => item.cacheScope === saved.cacheScope && item.date !== saved.date);
            snapshots.push(saved);
            verified = saved.dataUpdatedAt === snapshot.dataUpdatedAt;
            refreshState = response.headers.get("X-Wattpilot-Refresh-Status") || snapshot.refreshState || "idle";
            error = "";
            render(saved);
            delay = refreshState === "refreshing" ? 1_000 : 30_000;
        } catch (failure) {
            if (!syncEnabled || currentGeneration !== generation) return;
            console.warn("Unable to sync the dashboard", failure);
            verified = false;
            refreshState = "failed";
            error = failure.name === "TimeoutError" || failure.name === "TypeError"
                ? "The server could not be reached. Your saved data stays visible; retry when connected."
                : failure.message;
            delay = 5_000;
        } finally {
            if (currentGeneration === generation) {
                busy = false;
                controller = undefined;
                syncTask = undefined;
                updateStatus();
                if (syncEnabled && navigator.onLine && !document.hidden) {
                    clearTimeout(timer);
                    timer = setTimeout(() => void sync(), delay);
                }
            }
        }
    }

    function sync(force = false) {
        if (syncTask) return syncTask;
        if (!syncEnabled || document.hidden || !navigator.onLine || !validMonth(requestedMonth)) {
            updateStatus();
            return Promise.resolve();
        }
        clearTimeout(timer);
        busy = true;
        error = "";
        updateStatus();
        syncTask = fetchSnapshot(force, generation);
        return syncTask;
    }

    function navigateMonth(month, push = true) {
        if (!validMonth(month)) return;
        cancelSync();
        requestedMonth = month;
        verified = false;
        error = "";
        if (push) history.pushState(null, "", `/?date=${encodeURIComponent(month)}`);
        render(snapshots.find((snapshot) => snapshot.date === month) || null);
        void sync();
    }

    async function initialize() {
        if (!initial.offlineShell && !initial.checkFreshness) {
            error = initial.error;
            updateStatus();
            return;
        }
        const startingGeneration = generation;
        try {
            if (initial.cacheScope) await saveSnapshot(activeSnapshot, initial.cacheScope);
            const local = await readSnapshots();
            if (!syncEnabled || generation !== startingGeneration) return;
            snapshots = local;
            if (!activeSnapshot) {
                const wanted = snapshots.find((snapshot) => snapshot.date === requestedMonth);
                const latest = !dateQuery && !initial.date
                    ? [...snapshots].sort((a, b) => Date.parse(b.dataUpdatedAt) - Date.parse(a.dataUpdatedAt))[0]
                    : null;
                const saved = wanted || latest || null;
                if (saved) {
                    requestedMonth = saved.date;
                    history.replaceState(null, "", `/?date=${encodeURIComponent(saved.date)}`);
                }
                render(saved);
            }
        } catch (storageError) {
            console.warn("Unable to load local dashboard storage", storageError);
            deviceNotice("Local storage is unavailable. You can still use the dashboard online, but data may not be saved for offline use.");
        }
        if (syncEnabled && generation === startingGeneration) {
            renderMonthOptions();
            void sync();
        }
    }

    syncButton.addEventListener("click", () => {
        syncEnabled = true;
        void sync(true);
    });
    clearButton.addEventListener("click", async () => {
        if (!window.confirm("Clear saved dashboard data from this device?")) return;
        syncEnabled = false;
        clearing = true;
        const pending = cancelSync();
        updateStatus();
        try {
            await Promise.all([pending, bootTask]);
            const database = await openDatabase();
            try {
                await new Promise((resolve, reject) => {
                    const transaction = database.transaction(["snapshots", "metadata"], "readwrite");
                    transaction.objectStore("snapshots").clear();
                    transaction.objectStore("metadata").clear();
                    transaction.oncomplete = resolve;
                    transaction.onabort = transaction.onerror = () => reject(transaction.error);
                });
            } finally {
                database.close();
            }
            snapshots = [];
            verified = false;
            error = "";
            deviceNotice("");
            render(null);
        } catch (storageError) {
            console.warn("Unable to clear the offline dashboard", storageError);
            deviceNotice("The offline copy could not be cleared. Please try again.");
        } finally {
            clearing = false;
            updateStatus();
        }
    });
    content.addEventListener("change", (event) => {
        if (event.target.id === "month-select") navigateMonth(event.target.value);
    });
    document.addEventListener("click", (event) => {
        const link = event.target.closest("a");
        if (link?.hasAttribute("data-online-only") && !navigator.onLine) {
            event.preventDefault();
            deviceNotice("Charts, settings and downloads need a connection. Your saved dashboard remains available.");
        } else if (link?.dataset.month && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            navigateMonth(link.dataset.month);
        }
    });
    const hamburger = document.getElementById("hamburger");
    const navLinks = document.getElementById("navLinks");
    hamburger.addEventListener("click", () => {
        hamburger.setAttribute("aria-expanded", String(navLinks.classList.toggle("open")));
    });
    document.addEventListener("click", (event) => {
        if (!hamburger.contains(event.target) && !navLinks.contains(event.target)) {
            navLinks.classList.remove("open");
            hamburger.setAttribute("aria-expanded", "false");
        }
    });
    window.addEventListener("popstate", () => navigateMonth(new URLSearchParams(location.search).get("date") || currentMonth(), false));
    window.addEventListener("online", () => { renderMonthOptions(); void sync(); });
    window.addEventListener("offline", () => {
        cancelSync();
        verified = false;
        renderMonthOptions();
        updateStatus();
    });
    window.addEventListener("focus", () => void sync());
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void sync();
        else clearTimeout(timer);
    });
    new MutationObserver(() => window.WattpilotCharts.render(activeSnapshot))
        .observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    setInterval(() => { if (!document.hidden) updateStatus(); }, 15_000);
    window.WattpilotCharts.render(activeSnapshot);
    updateStatus();
    const bootTask = initialize();
})();
