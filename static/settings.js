window.WattpilotSettings = function (signal) {
    const form = document.querySelector("form.settings-form");

    function addRow(section) {
        const container = document.getElementById(section + "_entries");
        const idx = container.children.length;
        const row = document.createElement("div");
        row.className = "settings-price-row";
        row.innerHTML = `
            <input type="text" name="${section}_month_${idx}" placeholder="YYYY-MM or YYYY"
                class="w-full sm:w-40 px-4 py-3 rounded-xl bg-gray-800 border border-white/10 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all" required>
            <input type="number" step="0.00001" name="${section}_price_${idx}" placeholder="\u20ac/kWh"
                class="w-full sm:w-44 px-4 py-3 rounded-xl bg-gray-800 border border-white/10 text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent transition-all" required>
            <button type="button" data-remove-price="${section}" aria-label="Remove ${section === "official" ? "official rate" : "purchase price"}" class="icon-button settings-remove">&times;</button>
        `;
        container.appendChild(row);
        return row;
    }

    function reindex(section) {
        const rows = document.getElementById(section + "_entries").children;
        for (let i = 0; i < rows.length; i++) {
            const inputs = rows[i].querySelectorAll("input");
            inputs[0].name = section + "_month_" + i;
            inputs[1].name = section + "_price_" + i;
        }
    }

    form.addEventListener("click", (event) => {
        const add = event.target.closest("[data-add-price]");
        if (add) addRow(add.dataset.addPrice);
        const remove = event.target.closest("[data-remove-price]");
        if (remove) {
            const section = remove.dataset.removePrice;
            remove.parentElement.remove();
            reindex(section);
        }
    }, { signal });

    const button = document.getElementById("fetchPriceBtn");
    const status = document.getElementById("fetchPriceStatus");
    button.addEventListener("click", async () => {
        button.disabled = true;
        button.textContent = "\u23f3 Fetching\u2026";
        status.textContent = "";
        try {
            const response = await fetch("/settings/fetch-price", {
                cache: "no-store", credentials: "same-origin",
                signal: AbortSignal.any([signal, AbortSignal.timeout(40_000)]),
            });
            if (signal.aborted) return;
            if (response.redirected || response.status === 401 || response.status === 403) {
                throw new Error("Sign in again to fetch a price. Your unsaved settings have been kept.");
            }
            const data = await response.json();
            if (signal.aborted) return;
            if (!response.ok || data.error) throw new Error(data.error || `Price request returned HTTP ${response.status}`);
            if (typeof data.month !== "string" || !Number.isFinite(data.price)) {
                throw new Error("The server returned an invalid price.");
            }
            const inputs = addRow("purchase").querySelectorAll("input");
            inputs[0].value = data.month;
            inputs[1].value = data.price.toFixed(5);
            status.textContent = "\u2705 Added " + data.month + ": " + (data.price * 100).toFixed(2) + " ct/kWh \u2014 click Save Settings to persist";
            status.className = "self-center text-sm text-emerald-400";
        } catch (error) {
            if (signal.aborted) return;
            status.textContent = "\u274c " + error.message;
            status.className = "self-center text-sm text-red-400";
        } finally {
            if (!signal.aborted) {
                button.disabled = false;
                button.textContent = "\u26a1 Fetch SteirerStrom Flex";
            }
        }
    }, { signal });
};
