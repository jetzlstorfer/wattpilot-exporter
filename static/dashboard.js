window.WattpilotDashboard = function (signal) {
    const app = window.WattpilotLocal;
    const content = document.getElementById("dashboard-content");
    const empty = content.innerHTML;
    const currentMonth = () => new Date().toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", timeZone: "Europe/Vienna" }).slice(0, 7);
    const validMonth = (month) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(month);
    let month = new URLSearchParams(location.search).get("date") || currentMonth();
    let active, lastMarkup;
    function render(saved) {
        if (signal.aborted) return;
        const view = saved?.bundle?.views[month];
        const markup = view?.markup || empty;
        if (markup !== lastMarkup) {
            window.WattpilotCharts.clear();
            // Fragments originate only from same-origin Go html/template, never a backup.
            content.innerHTML = markup;
            lastMarkup = markup;
            active = view || null;
            window.WattpilotCharts.render(active);
        }
        const select = document.getElementById("month-select");
        const months = Object.keys(saved?.bundle?.views || {}).sort().reverse();
        if (!months.includes(month)) months.unshift(month);
        if ([...select.options].map((o) => o.value).join(",") !== months.join(",")) select.replaceChildren(...months.map((value) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = validMonth(value) ? new Date(`${value}-01T12:00:00`).toLocaleDateString("en", { month: "long", year: "numeric" }) : "Invalid month";
            return option;
        }));
        select.value = month;
        for (const id of ["prev-month", "next-month"]) {
            const link = document.getElementById(id);
            link.href = `/dashboard?date=${encodeURIComponent(link.dataset.month)}`;
        }
        document.getElementById("download-month").disabled = !saved?.data || !navigator.onLine || !view;
        if (!view) {
            document.getElementById("empty-detail").textContent = saved?.data
                ? "No calculated view for this month. Connect to recalculate saved history; you do not need to fetch it again."
                : saved?.key ? "Your key is saved. Choose Sync now to fetch initial charging history. Failed requests do not create an empty saved dashboard."
                    : "Add your Wattpilot export key in Settings to get started. No app account is needed.";
        }
        for (const note of content.querySelectorAll(".saved-forecast-note")) note.hidden = false;
        if (saved?.forecast && view) {
            const panel = document.getElementById("forecast-panel");
            if (panel.dataset.revision !== saved.forecast.fetchedAt) {
                panel.innerHTML = saved.forecast.markup;
                panel.dataset.revision = saved.forecast.fetchedAt;
                active = { ...view, forecast: saved.forecast.forecast };
                window.WattpilotCharts.render(active);
                for (const note of panel.querySelectorAll(".saved-forecast-note")) {
                    note.hidden = false;
                    note.textContent = `Saved forecast from ${new Date(saved.forecast.fetchedAt).toLocaleString()}. Not live weather.`;
                }
            }
        }
    }
    function navigate(monthValue, push = true) {
        if (!validMonth(monthValue)) return;
        month = monthValue;
        if (push) window.WattpilotNavigation.setURL(`/dashboard?date=${encodeURIComponent(month)}`);
        render(app.get());
    }
    const unsubscribe = app.subscribe(render);
    content.addEventListener("change", (event) => {
        if (event.target.id === "month-select") navigate(event.target.value);
    }, { signal });
    content.addEventListener("click", (event) => {
        const link = event.target.closest("a[data-month]");
        if (!link || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        navigate(link.dataset.month);
    }, { signal });
    const observer = new MutationObserver(() => window.WattpilotCharts.render(active));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    signal.addEventListener("abort", () => { unsubscribe(); observer.disconnect(); window.WattpilotCharts.clear(); }, { once: true });
    return (url) => {
        if (url.pathname !== "/dashboard") return false;
        navigate(url.searchParams.get("date") || currentMonth(), false);
        return true;
    };
};
