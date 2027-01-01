(function () {
    const storage = window.WattpilotOfflineStorage;
    const defaults = JSON.parse(document.getElementById("default-settings").textContent);
    // Matches handlers.MarkupVersion. Saved views rendered for an older shell are rebuilt once online.
    const MARKUP_VERSION = 3;
    let state, operation, error = "", clearing = false, started = false, lastAttempt = 0, lastForecastAttempt = 0;
    let markupRebuildBlocked = false, forecastVersionBlocked = false;
    // Any month drawn by another shell version marks the saved views as stale (older tabs merge single months).
    const staleMarkup = (saved) => !!saved?.bundle && Object.values(saved.bundle.views || {}).some((view) => view.markupVersion !== MARKUP_VERSION);
    const listeners = new Set();
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("wattpilot-local-v1") : null;
    const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;
    const monthFormat = new Intl.DateTimeFormat("en", { calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", timeZone: "Europe/Vienna" });
    const viennaMonth = (date = new Date()) => {
        const parts = monthFormat.formatToParts(date);
        return `${parts.find(p => p.type === "year").value}-${parts.find(p => p.type === "month").value}`;
    };
    const sessionMonth = ({ end }) => `${end.slice(6, 10)}-${end.slice(3, 5)}`;
    // One date style everywhere, matching session times: 09.12.2026 10:02 (Vienna).
    const stampFormat = new Intl.DateTimeFormat("en-GB", { calendar: "gregory", numberingSystem: "latn", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/Vienna" });
    const formatTime = (date) => {
        const part = Object.fromEntries(stampFormat.formatToParts(date).map((p) => [p.type, p.value]));
        return `${part.day}.${part.month}.${part.year} ${part.hour}:${part.minute}`;
    };

    function notify() {
        const updated = state?.fetchedAt || "";
        const expires = updated ? new Date(Date.parse(updated) + state.settings.dataTTLMinutes * 60000).toISOString() : "";
        window.WattpilotShell.updateSync({
            snapshot: state?.data ? { dataUpdatedAt: updated, dataExpiresAt: expires, dataUpdatedLabel: updated ? formatTime(new Date(updated)) : "Imported - not verified" } : null,
            busy: !!operation, checking: !started, verified: !!updated, refreshState: error ? "failed" : "idle",
            error, pendingCalculation: !!state?.pendingCalculation,
            clearing, canSync: !!state?.key, paused: false,
        });
        if (state?.pendingCalculation && !error) {
            window.WattpilotShell.notice("Settings or restored data are saved locally. Displayed views use previous settings until online recalculation succeeds.");
        } else if (staleMarkup(state) && !error) {
            window.WattpilotShell.notice("Saved months were drawn by an earlier version of the app. They are redrawn automatically when connected.");
        }
        for (const listener of listeners) listener(state);
    }
    function emit(next) {
        state = next;
        notify();
        channel?.postMessage({ scope: next.scope, revision: next.revision });
    }
    function fail(message) {
        error = message;
        window.WattpilotShell.notice(message);
        notify();
    }
    function cancel() {
        operation?.controller.abort();
        operation = null;
    }
    async function reload() {
        try {
            const next = await storage.read();
            validateState(next);
            if (!state || next.scope !== state.scope || next.revision !== state.revision) {
                cancel();
                error = "";
                state = next;
                notify();
            }
        } catch { cancel(); state = null; fail("Local data could not be read or validated. It has not been overwritten."); }
    }
    channel?.addEventListener("message", () => void reload());

    async function request(action, body, signal) {
        if (!navigator.onLine) throw new Error("This action needs a connection to the Go host. Saved views and settings still work offline.");
        // Cookie-authenticated hosts can require a Referer on browser POSTs. Send only our origin root.
        const response = await fetch(`/api/${action}`, {
            method: "POST", mode: "same-origin", cache: "no-store", credentials: "same-origin", redirect: "manual",
            referrer: "/", referrerPolicy: "same-origin",
            headers: { "Content-Type": "application/json", "X-Wattpilot-Request": "1" },
            body: JSON.stringify(body),
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(35000)]) : AbortSignal.timeout(35000),
        });
        if (response.type === "opaqueredirect" || response.status === 401) {
            throw new Error("The host requires sign-in. Reload the page to sign in again, then retry. Saved data is unchanged.");
        }
        if (!response.ok) {
            if (response.status === 403) throw new Error("The host denied this request (HTTP 403). Saved data is unchanged.");
            if (response.status === 429) throw new Error("The host is busy. Wait 30 seconds before trying again; saved data is unchanged.");
            if (action === "fetch") {
                const reasons = new Map([
                    ["month", "The requested month does not match the host's current month."],
                    ["provider", "The Wattpilot export service could not complete the request."],
                    ["provider-data", "The Wattpilot export did not contain valid charging data."],
                    ["provider-key", "Wattpilot denied access to the export. Check the key in Settings."],
                    ["provider-timeout", "The Wattpilot export timed out."],
                    ["provider-range", "Wattpilot returned sessions for a different month."],
                ]);
                const reason = reasons.get(response.headers.get("X-Wattpilot-Error")) ||
                    `The host could not refresh charging data (HTTP ${response.status}).`;
                throw new Error(`${reason} Saved data is unchanged.`);
            }
            throw new Error("The host could not complete this action. Saved data and settings are unchanged.");
        }
        if (action === "export") {
            if (!response.headers.get("Content-Type")?.includes("spreadsheetml")) throw new Error("Invalid Excel response.");
            return response.blob();
        }
        if (!response.headers.get("Content-Type")?.includes("application/json")) throw new Error("The host returned an invalid response.");
        return response.json();
    }

    function validateData(data) {
        if (!data || !Array.isArray(data.columns) || data.columns.length < 1 || data.columns.length > 32 ||
            !Array.isArray(data.data) || data.data.length > 10000 ||
            Object.keys(data).some((key) => !["columns", "data"].includes(key))) throw new Error("Invalid charging data.");
        const strings = ["session_identifier", "id_chip", "id_chip_name", "start", "end", "seconds_total", "seconds_charged"];
        const numbers = ["session_number", "eco", "nexttrip", "startUnix", "endUnix", "max_power", "max_current", "energy", "eto_start", "eto_end"];
        const seen = new Set();
        for (const column of data.columns) {
            if (!column || typeof column.key !== "string" || !column.key || column.key.length > 64 || seen.has(column.key) ||
                Object.keys(column).some((key) => !["key", "caption", "hide", "hideInCsv", "unit", "type"].includes(key)) ||
                ["caption", "unit", "type"].some((key) => column[key] !== undefined && (typeof column[key] !== "string" || column[key].length > (key === "caption" ? 160 : 40)))) throw new Error("Invalid charging columns.");
            seen.add(column.key);
        }
        const parseDate = (text) => {
            const match = /^(\d{2})\.(\d{2})\.(20\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text);
            if (!match) return NaN;
            const [, day, month, year, hour, minute, second] = match.map(Number);
            const d = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
            if (year < 2024 || d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 ||
                d.getUTCDate() !== day || d.getUTCHours() !== hour || d.getUTCMinutes() !== minute || d.getUTCSeconds() !== second) return NaN;
            return d.getTime();
        };
        for (const entry of data.data) {
            if (!entry || !Number.isFinite(entry.energy) || entry.energy < 0 || entry.energy > 100000 ||
                !Number.isFinite(entry.eco) || entry.eco < 0 || entry.eco > 100 ||
                !Number.isFinite(parseDate(entry.start)) || !Number.isFinite(parseDate(entry.end)) || parseDate(entry.end) < parseDate(entry.start) ||
                Object.keys(entry).some((key) => !strings.includes(key) && !numbers.includes(key)) ||
                numbers.some((key) => entry[key] !== undefined && (!Number.isFinite(entry[key]) || Math.abs(entry[key]) > 1e15)) ||
                strings.some((key) => typeof entry[key] !== "string" || entry[key].length > 256)) throw new Error("Invalid charging session.");
        }
        return data;
    }
    function validateSettings(s) {
        if (!s || Object.keys(s).some((key) => !Object.hasOwn(defaults, key)) ||
            typeof s.carModel !== "string" || s.carModel.length > 160 || typeof s.homeAddress !== "string" || s.homeAddress.length > 300) throw new Error("Invalid vehicle or address.");
        for (const [key, min, max] of [
            ["networkFeeMonthly", 0, 10000], ["homeLatitude", -90, 90], ["homeLongitude", -180, 180],
            ["pvPeakKw", 0, 1000], ["pvPerformanceFactor", 0.1, 1.2], ["liveChargingWindowMinutes", 1, 1440],
            ["dataTTLMinutes", 1, 10080], ["forecastTTLMinutes", 1, 10080],
        ]) {
            if (!Number.isFinite(s[key]) || s[key] < min || s[key] > max ||
                (key.endsWith("Minutes") && !Number.isInteger(s[key]))) throw new Error(`Invalid setting: ${key}.`);
        }
        // Estimate settings are newer than some saved profiles and backups; absent means the default.
        for (const [key, max] of [["batteryCapacityKwh", 1000], ["consumptionKwhPer100Km", 200]]) {
            if (s[key] !== undefined && (!Number.isFinite(s[key]) || s[key] < 0 || s[key] > max)) throw new Error(`Invalid setting: ${key}.`);
        }
        for (const prices of [s.officialPrices, s.purchasePrices]) {
            if (!prices || Array.isArray(prices) || Object.keys(prices).length > 200) throw new Error("Invalid prices.");
            for (const [key, value] of Object.entries(prices)) {
                if (!/^20\d{2}(-(0[1-9]|1[0-2]))?$/.test(key) || !Number.isFinite(value) || value < 0 || value > 100) throw new Error("Use YYYY or YYYY-MM and a rate between 0 and 100.");
            }
        }
        return s;
    }
    function validateBundle(value, fetched) {
        if (!value || value.schema !== 1 || !value.views || typeof value.views !== "object" ||
            Object.keys(value.views).length < 1 || Object.keys(value.views).length > 600 ||
            typeof value.chartsMarkup !== "string" || value.chartsMarkup.length > 2000000 ||
            !Array.isArray(value.charts) || value.charts.length !== Object.keys(value.views).length) throw new Error("Invalid calculated views.");
        validateData(value.data);
        const chartMonths = new Set(value.charts.map((stat) => stat.Month));
        if (chartMonths.size !== value.charts.length) throw new Error("Invalid chart months.");
        for (const [month, view] of Object.entries(value.views)) {
            if (!monthPattern.test(month) || !chartMonths.has(month) || view.date !== month || typeof view.markup !== "string" ||
                view.markup.length > 1000000 || !Array.isArray(view.sessions) ||
                ![view.totalEnergy, view.totalPrice, view.totalMargin, view.chargingSessions].every(Number.isFinite)) throw new Error("Invalid monthly view.");
        }
        if (fetched && (!Number.isFinite(Date.parse(value.fetchedAt)) || Date.parse(value.fetchedAt) > Date.now() + 300000)) throw new Error("Invalid refresh time.");
        return value;
    }
    function validateState(saved) {
        if (!saved || saved.schema !== 1 || typeof saved.scope !== "string" || !saved.scope ||
            !Number.isSafeInteger(saved.revision) || saved.revision < 0 ||
            !Number.isSafeInteger(saved.settingsRevision) || saved.settingsRevision < 0 ||
            typeof saved.key !== "string" || saved.key.length > 2048 ||
            typeof saved.pendingCalculation !== "boolean" ||
            (saved.reconnectPending !== undefined && typeof saved.reconnectPending !== "boolean") ||
            (saved.reconnectPending && saved.fetchedAt !== "") ||
            typeof saved.fetchedAt !== "string" ||
            (saved.fetchedAt && !Number.isFinite(new Date(Date.parse(saved.fetchedAt) + 10080 * 60000).getTime()))) throw new Error("Invalid saved state.");
        validateSettings(saved.settings);
        if (saved.restoredMonths !== undefined) validateMonths(saved.restoredMonths);
        if (saved.data) validateData(saved.data);
        if (saved.bundle) validateBundle(saved.bundle, false);
        if (saved.forecast) validateForecast(saved.forecast);
        if ((saved.bundle || saved.fetchedAt) && !saved.data) throw new Error("Saved views have no charging data.");
        return saved;
    }

    function validateMonths(months) {
        const latest = viennaMonth(new Date());
        if (!Array.isArray(months) || months.length > 600 || new Set(months).size !== months.length ||
            months.some(m => typeof m !== "string" || !monthPattern.test(m) || m < "2024-06" || m > latest)) throw new Error("Invalid saved months.");
    }

    function mergeMonth(saved, delta, month) {
        validateData(delta.data);
        if (Object.keys(delta.views || {}).length !== 1 || !delta.views[month] ||
            delta.data.data.some((entry) => sessionMonth(entry) !== month)) throw new Error("Unexpected month in refresh. Saved history is unchanged.");
        return {
            ...delta,
            data: { columns: delta.data.columns, data: [...(saved.data?.data || []).filter((entry) => sessionMonth(entry) !== month), ...delta.data.data] },
            views: { ...saved.bundle?.views, ...delta.views },
        };
    }

    async function calculate(force = false, { full = false } = {}) {
        await ready;
        if (operation || !state || document.hidden || !navigator.onLine) return;
        const month = viennaMonth(new Date());
        const needsCalculation = state.pendingCalculation || (!state.key && state.data && !state.bundle?.views[month]) ||
            (staleMarkup(state) && !markupRebuildBlocked);
        // After a month change the previous month may have been saved before its last sessions; a single-month refresh would never correct it.
        const monthRolledOver = !needsCalculation && !!state.key && !!state.fetchedAt && viennaMonth(new Date(state.fetchedAt)) !== month;
        full = full || monthRolledOver;
        const fetchData = full || (!needsCalculation && (force || !!error || !state.data || !state.fetchedAt ||
            !state.bundle?.views[month] || viennaMonth(new Date(state.fetchedAt)) !== month ||
            Date.now() - Date.parse(state.fetchedAt) >= state.settings.dataTTLMinutes * 60000));
        if (fetchData && !state.key) return;
        if (!fetchData && !needsCalculation) return;
        const op = { controller: new AbortController() };
        operation = op;
        lastAttempt = Date.now();
        error = "";
        notify();
        try {
            // Reserve a revision before the network call. A later request or local write wins.
            const captured = await storage.change(state, (current) => current);
            if (operation !== op) return;
            state = captured;
            const body = { settings: captured.settings };
            if (fetchData) {
                body.key = captured.key;
                if (!full) {
                    body.month = month;
                    body.previousCharts = (captured.bundle?.charts || []).filter((stat) => stat.Month !== month);
                }
            } else {
                body.data = captured.data;
                // Legacy backups predate partial history: their calculated range starts in June 2024.
                const known = captured.bundle ? Object.keys(captured.bundle.views) : captured.restoredMonths;
                if (known) body.months = [...new Set([month, ...known, ...captured.data.data.map(sessionMonth)])];
            }
            const response = await request(fetchData ? "fetch" : "calculate", body, op.controller.signal);
            const result = validateBundle(fetchData && !full ? mergeMonth(captured, response, month) : response, fetchData);
            // An older host cannot redraw views for this shell; do not ask it again in this session.
            if (!fetchData && staleMarkup({ bundle: result })) markupRebuildBlocked = true;
            if (operation !== op) return;
            const next = await storage.change(captured, ({ restoredMonths, ...current }) => ({
                ...current, data: result.data, bundle: result, pendingCalculation: false,
                fetchedAt: fetchData ? result.fetchedAt : current.fetchedAt,
                reconnectPending: fetchData ? false : !!current.reconnectPending,
            }));
            if (operation !== op) return;
            window.WattpilotShell.notice("");
            emit(next);
            // Rebuilding saved views is not an upstream check. Re-evaluate freshness after committing.
            if (!fetchData && next.key) void calculate(force);
            return true;
        } catch (failure) {
            if (operation === op) fail(failure.name === "TypeError" || failure.name === "TimeoutError"
                ? "The host could not be reached. Your saved data stays visible." : failure.message);
        } finally {
            if (operation === op) { operation = null; notify(); }
        }
    }
    const invalidKey = () => new Error("Enter the Wattpilot export key or paste a data.wattpilot.io export link.");
    function validateKey(value) {
        if (typeof value !== "string" || !value || value.length > 2048 || /\s/.test(value)) throw invalidKey();
        return value;
    }
    // Accepts the bare export key or a data.wattpilot.io link and keeps only its e value.
    function normalizeKey(input) {
        let value = String(input ?? "").trim();
        if (!value || value.length > 4096) throw invalidKey();
        if (value.includes("://") || /^data\.wattpilot\.io/i.test(value)) {
            let url;
            try { url = new URL(value.includes("://") ? value : `https://${value}`); } catch { throw invalidKey(); }
            if (!["https:", "http:"].includes(url.protocol) || url.hostname.toLowerCase() !== "data.wattpilot.io") throw invalidKey();
            value = url.searchParams.get("e") ?? "";
        } else if (value.startsWith("?") || /^e=/i.test(value)) {
            value = new URLSearchParams(value).get("e") ?? "";
        } else if (value.includes("%")) {
            try { value = decodeURIComponent(value); } catch { throw invalidKey(); }
        }
        return validateKey(value);
    }
    async function replaceKey(input, { reconnect = false, fromShare = false } = {}) {
        const scope = state?.scope;
        await ready;
        if (!state) throw new Error("Local storage is unavailable. Nothing was saved.");
        const key = fromShare ? validateKey(input) : normalizeKey(input);
        const current = await storage.read();
        if (current.scope !== scope || current.scope !== state?.scope) throw new Error("The active key changed in another tab. Reopen Settings and try again.");
        if (reconnect && (!current.reconnectPending || current.fetchedAt)) throw new Error("Only a restored profile awaiting its first successful fetch can be reconnected. Replacing an established account clears its data.");
        cancel();
        const next = reconnect
            ? await storage.change(current, (saved) => ({ ...saved, scope: crypto.randomUUID(), key }))
            : await storage.replace(current, defaults, key);
        error = "";
        window.WattpilotShell.notice(reconnect
            ? "Reconnect key saved. Restored history and settings are kept while checking Wattpilot."
            : "Key saved locally. Fetching the full charging history...");
        emit(next);
        // A new account has no saved history, so its first fetch downloads every month.
        void calculate(true, { full: !reconnect });
    }
    async function clear() {
        await ready;
        if (!confirm("Clear the export key, saved charger sign-in, settings, charging history and views from this browser in all tabs? Download a backup first if needed.")) return;
        cancel();
        clearing = true;
        notify();
        try {
            const current = await storage.read();
            if (!current || current.schema !== 1 || !Number.isSafeInteger(current.revision) ||
                (state && current.scope !== state.scope)) throw new Error("The active scope changed or is incompatible.");
            const next = await storage.replace(current, defaults);
            error = "";
            emit(next);
            window.WattpilotShell.notice("Key and local data cleared. No remote copy exists.");
        } catch { fail("Local data could not be cleared. Close other tabs and retry."); }
        finally { clearing = false; notify(); }
    }
    async function saveSettings(settings, scope, settingsRevision) {
        validateSettings(settings);
        const current = await storage.read();
        if (current.scope !== scope || current.settingsRevision !== settingsRevision) throw new Error("Settings changed in another tab. Your draft is kept; reopen Settings to load that change.");
        cancel();
        const next = await storage.change(current, (saved) => ({
            ...saved, settings, settingsRevision: saved.settingsRevision + 1,
            pendingCalculation: !!saved.data, forecast: null,
        }));
        error = "";
        emit(next);
        void calculate();
        return next;
    }
    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url; link.download = filename;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    async function backup() {
        const saved = await storage.read();
        validateSettings(saved.settings);
        if (saved.data) validateData(saved.data);
        // Whitelist fields: no key, scope, executable markup, or raw provider URLs.
        const months = saved.bundle ? Object.keys(saved.bundle.views) : saved.restoredMonths;
        const payload = { format: "wattpilot-backup", version: months ? 2 : 1, settings: saved.settings, data: saved.data, months };
        downloadBlob(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }), "wattpilot-backup.json");
    }
    async function restore(file) {
        const scope = state?.scope;
        if (!file || file.size > 8 * 1024 * 1024) throw new Error("Choose a backup smaller than 8 MiB.");
        const payload = JSON.parse(await file.text());
        const fields = ["format", "version", "settings", "data"];
        if (payload.version === 2) { validateMonths(payload.months); fields.push("months"); }
        if (payload.format !== "wattpilot-backup" || ![1, 2].includes(payload.version) ||
            Object.keys(payload).some((key) => !fields.includes(key))) throw new Error("Unsupported backup. Keys and saved HTML cannot be imported.");
        validateSettings(payload.settings);
        if (payload.data !== null) validateData(payload.data);
        if (!confirm("Replace this browser's settings and history with the backup? This clears the export key and saved charger sign-in. Download the current backup first if needed.")) return;
        cancel();
        const current = await storage.read();
        if (current.scope !== scope) throw new Error("The active key changed during restore. Select the backup again.");
        const next = await storage.change(current, () => ({
            schema: 1, scope: crypto.randomUUID(), revision: 0, settingsRevision: 0, key: "", reconnectPending: true,
            settings: payload.settings, data: payload.data, bundle: null, fetchedAt: "",
            restoredMonths: payload.months,
            pendingCalculation: !!payload.data, forecast: null,
        }));
        error = "";
        emit(next);
        window.WattpilotShell.notice("Backup restored without a key. Connect to rebuild views, then reconnect this restored profile in Settings using its own Wattpilot key. Saved history and settings will be kept.");
        void calculate();
    }
    async function exportMonth(month) {
        const saved = await storage.read();
        if (!saved?.data || !monthPattern.test(month)) throw new Error("Load charging history before exporting.");
        const blob = await request("export", { data: saved.data, settings: saved.settings, month });
        const current = await storage.read();
        if (!storage.matches(current, saved)) throw new Error("Data changed during export. Please try again.");
        downloadBlob(blob, `${month}-wattpilot.xlsx`);
    }
    function validateForecast(result) {
        if (!result?.forecast?.Available || !Array.isArray(result.forecast.Hours) || result.forecast.Hours.length > 1000 ||
            typeof result.markup !== "string" || result.markup.length > 1000000 ||
            !Number.isFinite(Date.parse(result.fetchedAt))) throw new Error("Invalid forecast");
        return result;
    }
    async function refreshForecast() {
        if (!state?.data || operation || !navigator.onLine || document.hidden ||
            (!state.settings.homeLatitude && !state.settings.homeLongitude) ||
            Date.now() - lastForecastAttempt < 60000 ||
            (state.forecast && (state.forecast.markupVersion === MARKUP_VERSION || forecastVersionBlocked) &&
                Date.now() - Date.parse(state.forecast.fetchedAt) < state.settings.forecastTTLMinutes * 60000)) return;
        lastForecastAttempt = Date.now();
        const captured = state;
        try {
            const result = validateForecast(await request("forecast", { settings: captured.settings }));
            // A host on another shell version cannot draw this forecast; fall back to the normal interval.
            forecastVersionBlocked = result.markupVersion !== MARKUP_VERSION;
            const next = await storage.change(captured, (saved) => ({ ...saved, forecast: result }));
            emit(next);
        } catch {
            // Weather failure must not invalidate successfully saved charging data.
            if (state?.scope === captured.scope) window.WattpilotShell.notice("Weather could not be updated. Any saved forecast remains available.");
        }
    }

    const ready = storage.ensure(defaults).then((saved) => {
        state = validateState(saved); started = true; notify();
        return saved;
    }).catch(() => {
        state = null;
        started = true;
        fail("Browser storage is unavailable or saved data is invalid. Existing data has not been replaced.");
    });
    window.WattpilotLocal = {
        ready, request, validateData, validateSettings, validateBundle, validateKey, normalizeKey, replaceKey, clear, saveSettings, backup, restore, exportMonth,
        get: () => state,
        canSync: () => !!state?.key && !operation && !clearing && navigator.onLine,
        subscribe(listener) { listeners.add(listener); if (state) listener(state); return () => listeners.delete(listener); },
        sync: calculate,
        viennaMonth,
        formatTime,
        markupVersion: MARKUP_VERSION,
        fullSync: () => calculate(true, { full: true }),
    };
    document.getElementById("sync-now").addEventListener("click", () => void calculate(true));
    document.getElementById("clear-data").addEventListener("click", () => void clear());
    document.addEventListener("click", (event) => {
        const button = event.target.closest("[data-export-month]");
        if (!button) return;
        event.preventDefault();
        button.disabled = true;
        void exportMonth(button.dataset.exportMonth).catch((e) => fail(e.message)).finally(() => { button.disabled = false; });
    });
    const resume = async () => {
        await ready;
        await reload();
        if (Date.now() - lastAttempt >= 30000) await calculate();
        void refreshForecast();
    };
    window.addEventListener("focus", () => void resume());
    window.addEventListener("pageshow", () => void resume());
    window.addEventListener("online", () => void resume());
    window.addEventListener("offline", () => { cancel(); notify(); });
    document.addEventListener("visibilitychange", () => { if (!document.hidden) void resume(); });
    setInterval(() => { if (!document.hidden) void resume(); }, 60000);
    // First paint of saved state precedes any request.
    void ready.then(() => requestAnimationFrame(() => { void calculate(); }));
})();
