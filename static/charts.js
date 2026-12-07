window.WattpilotChartPage = function (signal) {
    let child;
    let last = null;
    const unsubscribe = window.WattpilotLocal.subscribe((saved) => {
        const markup = saved?.bundle?.chartsMarkup;
        if (markup === last) return;
        last = markup;
        child?.abort();
        const content = document.getElementById("charts-content");
        if (!markup) {
            content.replaceChildren();
            const message = document.createElement("p");
            message.className = "card rounded-2xl p-6";
            message.textContent = "No saved charts yet. Set up a key, or restore a backup and connect to calculate views.";
            content.append(message);
            return;
        }
        content.innerHTML = markup;
        child = new AbortController();
        renderChartPage(child.signal, saved.bundle.charts);
    });
    signal.addEventListener("abort", () => { unsubscribe(); child?.abort(); }, { once: true });
};

function renderChartPage(signal, data) {
    const charts = [];

    function render() {
        while (charts.length) charts.pop().destroy();
        const isDark = document.documentElement.classList.contains("dark");
        const gridColor = isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.10)";
        const tickColor = isDark ? "#6B7280" : "#4B5563";
        const tooltipStyle = isDark
            ? {
                backgroundColor: "rgba(17,24,39,0.95)", borderColor: "rgba(255,255,255,0.08)",
                borderWidth: 1, titleColor: "#F9FAFB", bodyColor: "#D1D5DB",
            }
            : {
                backgroundColor: "rgba(255,255,255,0.98)", borderColor: "rgba(15,23,42,0.15)",
                borderWidth: 1, titleColor: "#0F172A", bodyColor: "#334155",
            };
        const labels = data.map((month) => month.Month);
        charts.push(new Chart(document.getElementById("monthlyChart"), {
            type: "bar",
            data: {
                labels,
                datasets: [
                    {
                        label: "Energy (kWh)", data: data.map((month) => month.Energy),
                        backgroundColor: "rgba(59,130,246,0.75)", borderRadius: 5, yAxisID: "y",
                    },
                    {
                        label: "Cost (\u20ac)", data: data.map((month) => month.Price),
                        backgroundColor: "rgba(168,85,247,0.7)", borderRadius: 5, yAxisID: "y1",
                    },
                ],
            },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                interaction: { mode: "index", intersect: false },
                plugins: {
                    legend: { labels: { color: "#9CA3AF", font: { family: "system-ui" } } },
                    tooltip: tooltipStyle,
                },
                scales: {
                    x: { ticks: { color: tickColor }, grid: { color: gridColor } },
                    y: {
                        type: "linear", position: "left", ticks: { color: tickColor }, grid: { color: gridColor },
                        title: { display: true, text: "kWh", color: tickColor },
                    },
                    y1: {
                        type: "linear", position: "right", ticks: { color: tickColor }, grid: { drawOnChartArea: false },
                        title: { display: true, text: "\u20ac", color: tickColor },
                    },
                },
            },
        }));
        charts.push(new Chart(document.getElementById("marginChart"), {
            type: "bar",
            data: {
                labels,
                datasets: [{
                    label: "Savings (\u20ac)", data: data.map((month) => month.Margin),
                    backgroundColor: "rgba(16,185,129,0.75)", borderRadius: 5,
                }],
            },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false,
                plugins: {
                    legend: { labels: { color: "#9CA3AF", font: { family: "system-ui" } } },
                    tooltip: tooltipStyle,
                },
                scales: {
                    x: { ticks: { color: tickColor }, grid: { color: gridColor } },
                    y: { ticks: { color: tickColor }, grid: { color: gridColor } },
                },
            },
        }));
    }

    const table = document.getElementById("monthlyBreakdownTable");
    const tbody = table.querySelector("tbody");
    const headers = table.querySelectorAll("th.sortable-header");
    let sortCol = 0;
    let sortAsc = false;

    function cellValue(row, col) {
        const text = row.cells[col].textContent.trim();
        // YYYY-MM strings sort chronologically without losing the month.
        if (col === 0) return text;
        const num = parseFloat(text.replace(/,/g, "."));
        return isNaN(num) ? text.toLowerCase() : num;
    }

    function sortTable() {
        headers.forEach((th) => {
            const active = Number(th.dataset.col) === sortCol;
            th.setAttribute("aria-sort", active ? (sortAsc ? "ascending" : "descending") : "none");
            th.classList.toggle("text-white", active);
            th.classList.toggle("text-gray-500", !active);
            const icon = th.querySelector(".sort-icon");
            if (icon) {
                icon.textContent = active ? (sortAsc ? "\u2191" : "\u2193") : "\u21c5";
                icon.classList.toggle("opacity-50", !active);
            }
        });
        const rows = Array.from(tbody.querySelectorAll("tr"));
        rows.sort((a, b) => {
            const av = cellValue(a, sortCol);
            const bv = cellValue(b, sortCol);
            if (av < bv) return sortAsc ? -1 : 1;
            if (av > bv) return sortAsc ? 1 : -1;
            return 0;
        });
        rows.forEach((row) => tbody.appendChild(row));
    }

    headers.forEach((th) => th.addEventListener("click", () => {
        const col = Number(th.dataset.col);
        if (sortCol === col) sortAsc = !sortAsc;
        else { sortCol = col; sortAsc = true; }
        sortTable();
    }, { signal }));
    const themeObserver = new MutationObserver(render);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    signal.addEventListener("abort", () => {
        themeObserver.disconnect();
        while (charts.length) charts.pop().destroy();
    }, { once: true });
    sortTable();
    render();
};
