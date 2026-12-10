window.WattpilotSettings = function (signal) {
    const app = window.WattpilotLocal;
    const defaults = JSON.parse(document.getElementById("default-settings").textContent);
    const main = document.querySelector('main[data-page="settings"]');
    const appearance = main.querySelector(".appearance-options");
    if (appearance) window.WattpilotAppearance(appearance, signal);
    const form = main.querySelector("form.settings-form");
    const status = document.getElementById("settings-status");
    const actions = document.getElementById("local-action-status");
    const keyInput = document.getElementById("wattpilot-key");
    const fullSync = document.getElementById("full-sync");
    const fields = {
        carModel: "carModel", networkFee: "networkFeeMonthly", liveChargingWindowMinutes: "liveChargingWindowMinutes",
        dataTTLMinutes: "dataTTLMinutes", homeAddress: "homeAddress", homeLatitude: "homeLatitude",
        homeLongitude: "homeLongitude", pvPeakKW: "pvPeakKw", pvPerformanceFactor: "pvPerformanceFactor",
        forecastTTLMinutes: "forecastTTLMinutes", batteryCapacity: "batteryCapacityKwh", consumption: "consumptionKwhPer100Km",
    };
    const message = (text) => { status.textContent = text; status.hidden = !text; };
    const label = { official: "official rate", purchase: "purchase price" };
    function addRow(section, month = "", price = "") {
        const container = document.getElementById(section + "_entries");
        if (container.children.length >= 200) { message("At most 200 price entries are supported."); return null; }
        const row = document.createElement("div");
        row.className = "settings-price-row rate-row";
        const key = document.createElement("input");
        key.type = "text"; key.placeholder = "YYYY-MM or YYYY"; key.value = month;
        key.required = true; key.maxLength = 7; key.pattern = "20[0-9]{2}(-(0[1-9]|1[0-2]))?";
        key.setAttribute("aria-label", `${label[section]} month or year`);
        const affix = document.createElement("div");
        affix.className = "affix";
        const euro = document.createElement("span");
        euro.textContent = "€"; euro.setAttribute("aria-hidden", "true");
        const value = document.createElement("input");
        value.type = "number"; value.step = "0.00001"; value.min = "0"; value.max = "100"; value.value = price; value.required = true;
        value.placeholder = "0.00000";
        value.setAttribute("aria-label", `${label[section]} per kWh`);
        affix.append(euro, value);
        const remove = document.createElement("button");
        remove.type = "button"; remove.dataset.removePrice = section;
        remove.className = "icon-button settings-remove"; remove.setAttribute("aria-label", `Remove ${label[section]}`);
        remove.innerHTML = '<svg class="ic" aria-hidden="true"><use href="#i-trash"></use></svg>';
        row.append(key, affix, remove);
        container.append(row);
        return row;
    }
    const unsubscribe = app.subscribe((saved) => {
        if (signal.aborted) return;
        fullSync.disabled = !app.canSync();
        if (!saved) { message("Local storage is unavailable. Nothing has been saved."); return; }
        document.getElementById("key-status").textContent = saved.reconnectPending
            ? saved.key ? "A reconnect key is saved, but this restored profile has not been verified yet. Correct its key here without losing history or settings."
                : "Restored profile: reconnect with its own Wattpilot key to keep saved history and settings."
            : saved.key ? "A key is saved on this browser. It is not shown here." : "No key saved.";
        document.getElementById("key-save").textContent = saved.reconnectPending ? "Reconnect restored profile" : "Save / replace key";
        if (main.dataset.scope === saved.scope) return; // Never replace an unsaved form during sync.
        main.dataset.scope = saved.scope;
        main.dataset.settingsRevision = String(saved.settingsRevision);
        keyInput.value = "";
        message("");
        for (const [id, key] of Object.entries(fields)) document.getElementById(id).value = saved.settings[key] ?? defaults[key];
        for (const section of ["official", "purchase"]) {
            document.getElementById(`${section}_entries`).replaceChildren();
            for (const [month, price] of Object.entries(saved.settings[`${section}Prices`]).sort()) addRow(section, month, price);
        }
    });
    const usingSharedKey = window.WattpilotDeviceShare?.(main, signal);
    window.addEventListener("online", () => { fullSync.disabled = !app.canSync(); }, { signal });
    fullSync.addEventListener("click", async () => {
        actions.textContent = "";
        const scope = main.dataset.scope;
        if (await app.fullSync() && !signal.aborted && main.dataset.scope === scope) {
            actions.textContent = "Full charging history synced to this browser.";
        }
    }, { signal });
    form.addEventListener("click", (event) => {
        const add = event.target.closest("[data-add-price]");
        if (add) addRow(add.dataset.addPrice);
        const remove = event.target.closest("[data-remove-price]");
        if (remove) remove.closest(".settings-price-row").remove();
    }, { signal });
    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const settings = {};
        for (const [id, key] of Object.entries(fields)) {
            const input = document.getElementById(id);
            settings[key] = input.type === "number" ? (input.value === "" ? NaN : Number(input.value)) : input.value;
        }
        for (const section of ["official", "purchase"]) {
            const prices = {};
            for (const row of document.getElementById(`${section}_entries`).children) {
                const [key, value] = row.querySelectorAll("input");
                if (Object.hasOwn(prices, key.value)) { message("Remove duplicate rate months or years before saving."); return; }
                prices[key.value] = Number(value.value);
            }
            settings[`${section}Prices`] = prices;
        }
        const button = event.submitter;
        button.disabled = true;
        try {
            const saved = await app.saveSettings(settings, main.dataset.scope, Number(main.dataset.settingsRevision));
            if (signal.aborted) return;
            main.dataset.settingsRevision = String(saved.settingsRevision);
            message(saved.data ? "Settings saved on this device. Recalculation needs a connection; previous views stay visible until it succeeds." : "Settings saved on this device.");
        } catch (error) { if (!signal.aborted) message(error.message); }
        finally { button.disabled = false; }
    }, { signal });
    document.getElementById("key-form").addEventListener("submit", async (event) => {
        event.preventDefault();
        const reconnect = app.get()?.reconnectPending === true;
        if (reconnect) {
            if (!confirm("Reconnect this restored profile with the key for the same Wattpilot account? Saved history and settings will be kept, including if refresh fails. For a different account, cancel and clear local data first.")) return;
        } else if ((app.get()?.key || app.get()?.data) && !confirm("Replacing the key clears history, views and settings in all tabs. Continue?")) return;
        const button = event.submitter;
        button.disabled = true;
        try {
            await app.replaceKey(keyInput.value.trim(), { reconnect, fromShare: usingSharedKey?.() });
            keyInput.value = "";
            actions.textContent = reconnect
                ? "Reconnect key saved. Restored history and settings are kept. Check the sync status for refresh results."
                : "Key saved locally. Check the sync status for the full history download.";
        }
        catch (error) { actions.textContent = error.message; }
        finally { button.disabled = false; }
    }, { signal });
    document.getElementById("clear-local").addEventListener("click", () => void app.clear(), { signal });
    document.getElementById("backup-data").addEventListener("click", () => {
        void app.backup().catch((error) => { actions.textContent = error.message; });
    }, { signal });
    document.getElementById("restore-data").addEventListener("change", async (event) => {
        try { await app.restore(event.target.files[0]); }
        catch (error) { actions.textContent = error.message; }
        finally { event.target.value = ""; }
    }, { signal });
    document.getElementById("fetchPriceBtn").addEventListener("click", async (event) => {
        const scope = main.dataset.scope;
        const button = event.currentTarget;
        const label = document.getElementById("fetchPriceStatus");
        button.disabled = true;
        try {
            const result = await app.request("tariff", {}, signal);
            if (signal.aborted || main.dataset.scope !== scope) return;
            if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(result.month) || !Number.isFinite(result.price)) throw new Error("Invalid tariff response.");
            const existing = [...document.getElementById("purchase_entries").children].find((row) => row.querySelector("input").value === result.month);
            if (existing) { label.textContent = "A price for this month is already in your draft. It has not been overwritten."; return; }
            addRow("purchase", result.month, result.price.toFixed(5));
            label.textContent = "Price added to your draft. Save on this device to keep it.";
        } catch (error) { if (!signal.aborted) label.textContent = error.message; }
        finally { button.disabled = false; }
    }, { signal });
    document.getElementById("geocode-address").addEventListener("click", async (event) => {
        const button = event.currentTarget;
        const scope = main.dataset.scope;
        const address = document.getElementById("homeAddress").value;
        button.disabled = true;
        try {
            const result = await app.request("geocode", { address }, signal);
            if (signal.aborted || main.dataset.scope !== scope || document.getElementById("homeAddress").value !== address) return;
            if (!Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) throw new Error("Invalid geocoding response.");
            // Five decimals is about 1 m: ample for weather and PV, and readable in the form.
            document.getElementById("homeLatitude").value = result.latitude.toFixed(5);
            document.getElementById("homeLongitude").value = result.longitude.toFixed(5);
            message("Coordinates added to your draft. Save on this device to keep them.");
        } catch (error) { if (!signal.aborted) message(error.message); }
        finally { button.disabled = false; }
    }, { signal });
    signal.addEventListener("abort", () => { unsubscribe(); keyInput.value = ""; }, { once: true });
};
