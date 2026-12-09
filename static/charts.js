window.WattpilotChartPage = function (signal) {
    const content = document.getElementById("charts-content");
    const empty = content.innerHTML;
    let child;
    let last = null;
    const unsubscribe = window.WattpilotLocal.subscribe((saved) => {
        const markup = saved?.bundle?.chartsMarkup || empty;
        if (markup === last) return;
        last = markup;
        child?.abort();
        // Fragments originate only from same-origin Go html/template, never a backup.
        content.innerHTML = markup;
        child = new AbortController();
        sortableLedger(child.signal);
    });
    signal.addEventListener("abort", () => { unsubscribe(); child?.abort(); }, { once: true });
};

function sortableLedger(signal) {
    const table = document.getElementById("monthlyBreakdownTable");
    if (!table) return;
    const tbody = table.querySelector("tbody");
    const headers = [...table.querySelectorAll("th[data-col]")];
    let column = 0;
    let ascending = false;
    const value = (row) => {
        const text = row.getAttribute(`data-sort-${column}`) || "";
        // YYYY-MM strings sort chronologically; every other column is numeric.
        return column === 0 ? text : Number(text);
    };
    function sort() {
        for (const th of headers) {
            th.setAttribute("aria-sort", Number(th.dataset.col) === column ? (ascending ? "ascending" : "descending") : "none");
        }
        const rows = [...tbody.rows].sort((a, b) => {
            const left = value(a), right = value(b);
            if (left < right) return ascending ? -1 : 1;
            if (left > right) return ascending ? 1 : -1;
            return 0;
        });
        tbody.append(...rows);
    }
    for (const th of headers) {
        th.querySelector("button")?.addEventListener("click", () => {
            const next = Number(th.dataset.col);
            ascending = next === column ? !ascending : false;
            column = next;
            sort();
        }, { signal });
    }
    sort();
}