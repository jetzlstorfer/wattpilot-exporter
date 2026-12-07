window.WattpilotDashboard = function (signal, savedSnapshots) {
    const initial = JSON.parse(document.getElementById("dashboard-data").textContent);
    const content = document.getElementById("dashboard-content");
    const shell = window.WattpilotShell;
    const { read: readSnapshots, save: saveSnapshot } = window.WattpilotOfflineStorage;
    const syncButton = document.getElementById("sync-now");
    const clearButton = document.getElementById("clear-data");
    const dateQuery = new URLSearchParams(location.search).get("date");
    const currentMonth = () => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    };
    const validMonth = (month) => typeof month === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
    const monthLabel = (month) => validMonth(month)
        ? new Date(`${month}-01T12:00:00`).toLocaleDateString("en", { month: "long", year: "numeric" })
        : "Monthly overview";
    let requestedMonth = dateQuery || initial.date || currentMonth();
    let activeSnapshot = !initial.offlineShell && initial.dataUpdatedAt && !initial.error
        ? { ...initial, viewVersion: 2, markup: content.innerHTML }
        : null;
    let renderedMarkup = activeSnapshot?.markup.trim() || null;
    let snapshots = [];
    let verified = !!activeSnapshot;
    // A saved month is a preview until the server supplies its default, unless the user picks a month.
    let loadingDefaultMonth = initial.offlineShell && location.pathname === "/offline-shell" && !dateQuery;
    let refreshState = initial.refreshState || "idle";
    let error = initial.error || "";
    let syncEnabled = true;
    let busy = false;
    let checking = initial.checkFreshness || initial.offlineShell;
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
        shell.notice(message);
    }

    function updateStatus() {
        const online = navigator.onLine;
        shell.updateSync({
            snapshot: activeSnapshot, online, busy, checking, verified, refreshState, error, paused: !syncEnabled,
            clearing, canSync: validMonth(requestedMonth),
        });
        for (const note of document.querySelectorAll(".saved-forecast-note")) {
            note.hidden = online && verified && !error;
            note.textContent = online
                ? "Showing the last saved forecast while checking for updates."
                : "Saved forecast, not live weather. Reconnect to update it.";
        }
    }

    function renderMonthOptions() {
        const select = document.getElementById("month-select");
        select.parentElement.parentElement.classList.add("dashboard-heading");
        const months = new Set(snapshots.map((snapshot) => snapshot.date).filter(validMonth));
        if (validMonth(requestedMonth)) months.add(requestedMonth);
        const date = new Date(`${currentMonth()}-01T12:00:00`);
        while (date >= new Date("2024-06-01T12:00:00")) {
            months.add(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`);
            date.setMonth(date.getMonth() - 1);
        }
        const options = [...months].sort().reverse().map((month) => {
            const saved = snapshots.some((snapshot) => snapshot.date === month) || activeSnapshot?.date === month;
            return { value: month, label: `${monthLabel(month)}${!navigator.onLine && !saved ? " (not saved)" : ""}` };
        });
        if (select.options.length !== options.length || options.some((option, index) =>
            select.options[index].value !== option.value || select.options[index].textContent !== option.label)) {
            select.replaceChildren(...options.map(({ value, label }) => {
                const option = document.createElement("option");
                option.value = value;
                option.textContent = label;
                return option;
            }));
        }
        if (select.value !== requestedMonth) select.value = requestedMonth;
        for (const [id, label, arrow] of [["prev-month", "Previous month", "‹"], ["next-month", "Next month", "›"]]) {
            const link = document.getElementById(id);
            link.textContent = arrow;
            link.href = `/dashboard?date=${encodeURIComponent(link.dataset.month || "")}`;
            link.setAttribute("aria-label", `${label}: ${link.dataset.month}`);
        }
        const download = document.getElementById("download-month");
        if (!download.querySelector(".download-icon")) {
            const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            icon.classList.add("download-icon");
            icon.setAttribute("width", "22");
            icon.setAttribute("height", "22");
            icon.setAttribute("aria-hidden", "true");
            const glyph = document.createElementNS("http://www.w3.org/2000/svg", "use");
            glyph.setAttribute("href", "/static/app-icons.svg#download");
            icon.append(glyph);
            const label = document.createElement("span");
            label.className = "download-label";
            label.textContent = "Excel";
            download.replaceChildren(icon, label);
        }
        download.setAttribute("aria-label", `Download ${monthLabel(requestedMonth)} as Excel`);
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
            link.textContent = id === "prev-month" ? `← ${month}` : `${month} →`;
        }
        document.getElementById("download-month").href = `/download?date=${encodeURIComponent(requestedMonth)}`;
    }

    function render(snapshot) {
        let fragment = null;
        if (snapshot?.viewVersion === 2 && snapshot.markup) {
            fragment = document.createElement("template");
            // Compare browser-normalized HTML, not the server's raw boolean attributes or entities.
            fragment.innerHTML = snapshot.markup.trim();
        }
        const markup = fragment?.innerHTML ?? null;
        const sameContent = markup !== null && renderedMarkup === markup;
        const sameCharts = sameContent &&
            JSON.stringify(activeSnapshot.sessions) === JSON.stringify(snapshot.sessions) &&
            JSON.stringify(activeSnapshot.forecast?.Hours) === JSON.stringify(snapshot.forecast?.Hours);
        const focusedID = content.contains(document.activeElement) ? document.activeElement.id : "";
        activeSnapshot = snapshot;
        renderedMarkup = markup;
        if (!sameContent && fragment) {
            window.WattpilotCharts.clear();
            // Only our same-origin html/template output is saved here, never upstream HTML.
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
        checking = false;
        refreshState = "idle";
        const pending = syncTask;
        syncTask = undefined;
        return pending;
    }

    async function fetchSnapshot(force, currentGeneration) {
        const requestController = new AbortController();
        controller = requestController;
        const month = loadingDefaultMonth ? "" : requestedMonth;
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
            const response = await fetch(month ? `/offline-snapshot?date=${encodeURIComponent(month)}` : "/offline-snapshot", {
                cache: "no-store", credentials: "same-origin", redirect: "manual",
                signal: AbortSignal.any([requestController.signal, AbortSignal.timeout(10_000)]),
            });
            if (!syncEnabled || currentGeneration !== generation) return;
            if (response.status === 401 || response.status === 403 || response.type === "opaqueredirect" || response.redirected) {
                if (loadingDefaultMonth) {
                    // Hand the protected route back to the browser so Easy Auth can complete sign-in.
                    location.replace("/dashboard?online=1");
                    return;
                }
                throw new Error("Sign in again to sync. Your saved data is still available on this device.");
            }
            if (!response.ok) throw new Error(`The server could not sync (HTTP ${response.status}). Your saved data has been kept.`);
            if (!response.headers.get("Content-Type")?.includes("application/json")) {
                throw new Error("The server did not return dashboard data. Sign in again or try Sync now.");
            }
            const snapshot = await response.json();
            if (!snapshot || typeof snapshot.cacheScope !== "string" || !snapshot.cacheScope ||
                !validMonth(snapshot.date) || (month && snapshot.date !== month)) {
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
                if (!syncEnabled || currentGeneration !== generation) return;
                console.warn("Unable to save the offline dashboard", storageError);
                deviceNotice("Data is loaded, but could not be saved on this device. Offline access may be unavailable.");
            }
            if (!syncEnabled || currentGeneration !== generation) return;
            snapshots = snapshots.filter((item) => item.cacheScope === saved.cacheScope && item.date !== saved.date);
            snapshots.push(saved);
            if (loadingDefaultMonth) {
                loadingDefaultMonth = false;
                requestedMonth = saved.date;
                window.WattpilotNavigation.setURL(`/dashboard?date=${encodeURIComponent(saved.date)}`, true);
            }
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
                checking = false;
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
        checking = !force;
        error = "";
        updateStatus();
        syncTask = fetchSnapshot(force, generation);
        return syncTask;
    }

    function navigateMonth(month, push = true) {
        if (!validMonth(month)) return;
        cancelSync();
        loadingDefaultMonth = false;
        requestedMonth = month;
        verified = false;
        error = "";
        if (push) window.WattpilotNavigation.setURL(`/dashboard?date=${encodeURIComponent(month)}`);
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
            const local = savedSnapshots ?? await readSnapshots();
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
                    if (["/", "/dashboard", "/offline-shell"].includes(location.pathname)) {
                        window.WattpilotNavigation.setURL(`/dashboard?date=${encodeURIComponent(saved.date)}`, true);
                    }
                }
                render(saved);
            }
        } catch (storageError) {
            if (signal.aborted) return;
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
    }, { signal });
    clearButton.addEventListener("click", async () => {
        if (!window.confirm("Clear saved dashboard data from this device?")) return;
        syncEnabled = false;
        clearing = true;
        const pending = cancelSync();
        updateStatus();
        try {
            await Promise.all([pending, bootTask]);
            await window.WattpilotOfflineStorage.clear();
            if (signal.aborted) return;
            snapshots = [];
            verified = false;
            error = "";
            deviceNotice("");
            render(null);
        } catch (storageError) {
            if (signal.aborted) return;
            console.warn("Unable to clear the offline dashboard", storageError);
            deviceNotice("The offline copy could not be cleared. Please try again.");
        } finally {
            clearing = false;
            if (!signal.aborted) updateStatus();
        }
    }, { signal });
    content.addEventListener("change", (event) => {
        if (event.target.id === "month-select") navigateMonth(event.target.value);
    }, { signal });
    document.addEventListener("click", (event) => {
        if (event.defaultPrevented) return;
        const link = event.target.closest("a");
        if (link?.dataset.month && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            navigateMonth(link.dataset.month);
        }
    }, { signal });
    window.addEventListener("online", () => { renderMonthOptions(); void sync(); }, { signal });
    window.addEventListener("offline", () => {
        cancelSync();
        verified = false;
        renderMonthOptions();
        updateStatus();
    }, { signal });
    window.addEventListener("focus", () => void sync(), { signal });
    document.addEventListener("visibilitychange", () => {
        if (!document.hidden) void sync();
        else clearTimeout(timer);
    }, { signal });
    const themeObserver = new MutationObserver(() => window.WattpilotCharts.render(activeSnapshot));
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    signal.addEventListener("abort", () => {
        syncEnabled = false;
        cancelSync();
        themeObserver.disconnect();
        window.WattpilotCharts.clear();
    }, { once: true });
    window.WattpilotCharts.render(activeSnapshot);
    updateStatus();
    const bootTask = initialize();
    return (url) => {
        if (url.pathname !== "/dashboard" || [...url.searchParams.keys()].some((key) => key !== "date")) return false;
        const month = url.searchParams.get("date") || currentMonth();
        if (!validMonth(month)) return false;
        if (month !== requestedMonth) navigateMonth(month, false);
        return true;
    };
};
